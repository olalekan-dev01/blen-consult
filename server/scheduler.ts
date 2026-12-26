import {
  addAuditEvent,
  claimFollowUpForDispatch,
  enforceDataRetention,
  finalizeFollowUpDispatch,
  isClientSuppressedForOutreach,
  loadWorkspaceData,
  markConsultationReminderSent,
  markOutboundSuppressed,
  recoverExpiredOutboxLeases,
  tryRunWithSchedulerLock,
  updateEnquiry,
  updateWorkflowRunOutcome,
} from './db';
import { dispatchEmailWithOutbox } from './email';
import {
  getBusinessDateInWAT,
  isConsultationWithinReminderWindow,
} from '../src/lib/domain';
import type { EnquiryRecord, OutboundMessageRecord } from '../src/types';

export interface SchedulerTickResult {
  promoted: number;
  processed: number;
  sent: number;
  scheduledAttempt2: number;
  remindersSent: number;
  queued: number;
  failed: number;
  stopped: number;
  uncertain?: number;
  recoveredSent?: number;
  recoveredUncertain?: number;
  skippedOverlap?: boolean;
}

export interface SchedulerStatus {
  enabled: boolean;
  intervalMinutes: number;
  running: boolean;
  lastTickAt: string | null;
}

const DEFAULT_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
let schedulerTimer: NodeJS.Timeout | null = null;
let inFlight = false;
let lastTickAt: string | null = null;

function resolveIntervalMs(): number {
  const parsed = Number(process.env.SCHEDULER_INTERVAL_MS);
  if (Number.isFinite(parsed) && parsed >= 60_000) return parsed;
  return DEFAULT_INTERVAL_MS;
}

export function resolveFollowUpRetryDays(): number {
  const parsed = Number(process.env.FOLLOWUP_RETRY_DAYS);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 30) return Math.floor(parsed);
  return 2;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    return getBusinessDateInWAT(new Date(Date.now() + days * 86_400_000));
  }
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isSchedulerEnabled(): boolean {
  return process.env.SCHEDULER_ENABLED?.trim().toLowerCase() !== 'false';
}

export function getSchedulerStatus(): SchedulerStatus {
  return {
    enabled: isSchedulerEnabled(),
    intervalMinutes: Math.round(resolveIntervalMs() / 60_000),
    running: inFlight,
    lastTickAt,
  };
}

async function syncEnquiryAfterOutboxOutcome(
  enquiry: EnquiryRecord | undefined,
  msg: OutboundMessageRecord,
  outcome: 'uncertain' | 'sent' | 'failed',
  detail: { providerId?: string; sentAt?: string; error?: string },
  actorLabel: string
): Promise<void> {
  if (!enquiry) return;
  if (outcome === 'uncertain') {
    if (enquiry.status !== 'approved_sent' && enquiry.status !== 'auto_handled') {
      enquiry.status = 'delivery_uncertain';
      enquiry.deliveryError =
        detail.error || 'Delivery ended in an uncertain state; verify provider logs before resending.';
      await updateEnquiry(enquiry);
      if (enquiry.workflowRunId) {
        await updateWorkflowRunOutcome(enquiry.workflowRunId, 'delivery_uncertain', {
          node: 'outboundDispatch',
          type: 'deterministic',
          durationMs: 0,
          summary: `Outbound delivery uncertain (${msg.idempotencyKey}); awaiting operator reconciliation.`,
          outcome: 'flagged',
        });
      }
      await addAuditEvent({
        actor: actorLabel,
        action: 'outbox_marked_uncertain',
        entityType: 'enquiry',
        entityId: enquiry.id,
        summary: `Outbox message ${msg.id} marked uncertain (${enquiry.deliveryError}). Blind resend blocked until reconciled.`,
      });
    }
    return;
  }

  if (outcome === 'sent') {
    const nowIso = new Date().toISOString();
    enquiry.status = enquiry.handledBy === 'ai_auto' ? 'auto_handled' : 'approved_sent';
    enquiry.firstResponseAt = enquiry.firstResponseAt || detail.sentAt || nowIso;
    enquiry.resolvedAt = enquiry.resolvedAt || detail.sentAt || nowIso;
    enquiry.deliveryProviderId = detail.providerId;
    enquiry.deliveryError = undefined;
    await updateEnquiry(enquiry);
    if (enquiry.workflowRunId) {
      await updateWorkflowRunOutcome(
        enquiry.workflowRunId,
        enquiry.handledBy === 'ai_auto' ? 'auto_handled' : 'approved_queued',
        {
          node: 'outboundDispatch',
          type: 'deterministic',
          durationMs: 0,
          summary: `Recovered pending outbound message accepted by provider (${detail.providerId}).`,
          outcome: 'ok',
        }
      );
    }
    return;
  }

  enquiry.deliveryError = detail.error || 'Pending outbound recovery failed.';
  if (enquiry.status === 'auto_handled' || enquiry.status === 'approved_queued') {
    enquiry.status = 'delivery_failed';
  }
  await updateEnquiry(enquiry);
}

/**
 * Shared deterministic outbox recovery, follow-up & consultation reminder tick executed
 * by both the background interval worker and manual POST /api/followups/tick requests.
 * Guarded by an in-process lock, a PostgreSQL advisory lock, and per-client outreach
 * advisory locks + claim tokens so concurrent replies, opt-outs, or bookings can never
 * be overwritten or cause duplicate sends.
 */
export async function runFollowUpSchedulerTick(
  actorLabel: string,
  options: { auditWhenEmpty?: boolean; now?: Date } = {}
): Promise<SchedulerTickResult> {
  if (inFlight) {
    return {
      promoted: 0,
      processed: 0,
      sent: 0,
      scheduledAttempt2: 0,
      remindersSent: 0,
      queued: 0,
      failed: 0,
      stopped: 0,
      uncertain: 0,
      recoveredSent: 0,
      recoveredUncertain: 0,
      skippedOverlap: true,
    };
  }
  inFlight = true;
  try {
    const lockOutcome = await tryRunWithSchedulerLock(async (): Promise<SchedulerTickResult> => {
      const now = options.now ?? new Date();
      const nowMs = now.getTime();
      const today = getBusinessDateInWAT(now);
      const retryDays = resolveFollowUpRetryDays();
      let promoted = 0;
      let processed = 0;
      let stopped = 0;
      let sent = 0;
      let scheduledAttempt2 = 0;
      let remindersSent = 0;
      let queued = 0;
      let failed = 0;
      let uncertain = 0;
      let recoveredSent = 0;
      let recoveredUncertain = 0;

      // 1) Recover expired sending leases (mark 'uncertain', never blind-resend)
      //    and dispatch never-attempted transactional 'pending' outbox intents.
      const recovery = await recoverExpiredOutboxLeases();
      let data = await loadWorkspaceData();

      for (const expired of recovery.expiredMarkedUncertain) {
        recoveredUncertain += 1;
        uncertain += 1;
        if (expired.entityType === 'enquiry') {
          const enq = data.enquiries.find((e) => e.id === expired.entityId);
          await syncEnquiryAfterOutboxOutcome(
            enq,
            expired,
            'uncertain',
            { error: expired.error },
            actorLabel
          );
        } else {
          await addAuditEvent({
            actor: actorLabel,
            action: 'outbox_marked_uncertain',
            entityType: expired.entityType === 'followup' ? 'followup' : 'consultation',
            entityId: expired.entityId,
            summary: `Expired outbox lease ${expired.id} (${expired.idempotencyKey}) marked uncertain; blind resend blocked pending operator verification.`,
          });
        }
      }

      for (const pending of recovery.pendingToDispatch) {
        const sup = await isClientSuppressedForOutreach(
          pending.recipientEmail,
          pending.entityType,
          pending.entityId
        );
        if (sup.suppressed) {
          await markOutboundSuppressed(
            pending.idempotencyKey,
            sup.reason || 'Suppressed prior to recovery dispatch.'
          );
          continue;
        }

        if (pending.entityType === 'consultation_reminder') {
          const con = data.consultations.find((c) => c.id === pending.entityId);
          if (!con || !isConsultationWithinReminderWindow(con.date, con.time, now, 24)) {
            await markOutboundSuppressed(
              pending.idempotencyKey,
              'Consultation is outside the valid pre-session reminder window.'
            );
            continue;
          }
          const result = await dispatchEmailWithOutbox({
            idempotencyKey: pending.idempotencyKey,
            entityType: 'consultation_reminder',
            entityId: pending.entityId,
            to: pending.recipientEmail,
            subject: pending.subject,
            text: pending.bodyText,
            senderName: pending.senderName,
          });
          if (result.ok) {
            await markConsultationReminderSent(con.id);
            remindersSent += 1;
            recoveredSent += 1;
          } else if (result.status === 'uncertain') {
            uncertain += 1;
          } else if (result.status === 'not_configured') {
            queued += 1;
          } else if (result.status !== 'suppressed' && result.status !== 'in_flight') {
            failed += 1;
          }
          continue;
        }

        if (pending.entityType === 'enquiry') {
          const enq = data.enquiries.find((e) => e.id === pending.entityId);
          const result = await dispatchEmailWithOutbox({
            idempotencyKey: pending.idempotencyKey,
            entityType: 'enquiry',
            entityId: pending.entityId,
            to: pending.recipientEmail,
            subject: pending.subject,
            text: pending.bodyText,
            senderName: pending.senderName,
          });
          if (result.ok) {
            await syncEnquiryAfterOutboxOutcome(
              enq,
              pending,
              'sent',
              { providerId: result.providerId, sentAt: result.sentAt },
              actorLabel
            );
            recoveredSent += 1;
          } else if (result.status === 'uncertain' || result.status === 'in_flight') {
            await syncEnquiryAfterOutboxOutcome(
              enq,
              pending,
              'uncertain',
              { error: result.error },
              actorLabel
            );
            uncertain += 1;
          } else if (result.status === 'not_configured') {
            queued += 1;
          } else if (result.status !== 'suppressed') {
            await syncEnquiryAfterOutboxOutcome(
              enq,
              pending,
              'failed',
              { error: result.error },
              actorLabel
            );
            failed += 1;
          }
          continue;
        }

        // Pending follow-up rows are handled uniformly through the atomic follow-up claim loop below
      }

      // Refresh workspace snapshot before running follow-up claims & reminders
      data = await loadWorkspaceData();

      // 2) Atomically claim, verify suppression, send, and conditionally finalize follow-ups
      for (const candidate of data.followUps) {
        const isPromotableScheduled =
          candidate.status === 'scheduled' &&
          (candidate.dueDate <= today || candidate.dueDate <= data.settings.businessDate);
        if (!isPromotableScheduled && candidate.status !== 'due') {
          continue;
        }

        const claim = await claimFollowUpForDispatch(candidate.id, {
          businessDate: today >= data.settings.businessDate ? today : data.settings.businessDate,
          allowPromoteScheduled: true,
          nowMs,
        });

        if (claim.action === 'skip') {
          if (claim.reason === 'uncertain') {
            uncertain += 1;
          }
          continue;
        }

        if (isPromotableScheduled) {
          promoted += 1;
        }
        processed += 1;

        if (claim.action === 'stopped') {
          stopped += 1;
          continue;
        }

        const fu = claim.followUp;
        const emailResult = await dispatchEmailWithOutbox({
          idempotencyKey: `fu:${fu.id}:attempt:${claim.attemptNumber}`,
          entityType: 'followup',
          entityId: fu.id,
          to: fu.clientEmail,
          subject: fu.subject,
          text: fu.draftMessage,
          senderName: data.settings.emailSenderName,
        });

        if (emailResult.ok) {
          const nextUnanswered = claim.attemptNumber;
          const reachedMax = nextUnanswered >= fu.maxAttempts;
          const nextDueDate = reachedMax ? fu.dueDate : addDaysToIsoDate(today, retryDays);
          const finalized = await finalizeFollowUpDispatch(fu.id, claim.claimToken, {
            status: reachedMax ? 'stopped_max_attempts' : 'scheduled',
            dueDate: nextDueDate,
            unansweredCount: nextUnanswered,
            lastSentAt: emailResult.sentAt,
            deliveryProviderId: emailResult.providerId,
            deliveryError: undefined,
            stopReason: reachedMax
              ? 'Stopped after 2 unanswered follow-up messages per policy.'
              : `Attempt 1 accepted by provider; Attempt 2 scheduled for ${nextDueDate} if no reply.`,
          });
          if (finalized.applied) {
            if (!reachedMax) {
              scheduledAttempt2 += 1;
            }
            sent += 1;
          } else {
            // Concurrent reply/opt-out/booking suppressed the follow-up while HTTP send was in flight
            stopped += 1;
          }
        } else if (emailResult.status === 'suppressed') {
          await finalizeFollowUpDispatch(fu.id, claim.claimToken, {
            status: 'due',
            dueDate: fu.dueDate,
            unansweredCount: fu.unansweredCount,
            lastSentAt: fu.lastSentAt,
            stopReason: fu.stopReason,
            deliveryProviderId: fu.deliveryProviderId,
            deliveryError: emailResult.error,
          });
          stopped += 1;
        } else if (emailResult.status === 'not_configured') {
          await finalizeFollowUpDispatch(fu.id, claim.claimToken, {
            status: 'due',
            dueDate: fu.dueDate,
            unansweredCount: fu.unansweredCount,
            lastSentAt: fu.lastSentAt,
            stopReason: fu.stopReason,
            deliveryProviderId: fu.deliveryProviderId,
            deliveryError: emailResult.error,
          });
          queued += 1;
        } else if (emailResult.status === 'uncertain' || emailResult.status === 'in_flight') {
          await finalizeFollowUpDispatch(fu.id, claim.claimToken, {
            status: 'due',
            dueDate: fu.dueDate,
            unansweredCount: fu.unansweredCount,
            lastSentAt: fu.lastSentAt,
            stopReason: fu.stopReason,
            deliveryProviderId: fu.deliveryProviderId,
            deliveryError: emailResult.error,
          });
          uncertain += 1;
          failed += 1;
        } else {
          await finalizeFollowUpDispatch(fu.id, claim.claimToken, {
            status: 'due',
            dueDate: fu.dueDate,
            unansweredCount: fu.unansweredCount,
            lastSentAt: fu.lastSentAt,
            stopReason: fu.stopReason,
            deliveryProviderId: fu.deliveryProviderId,
            deliveryError: emailResult.error,
          });
          failed += 1;
        }
      }

      // 3) Send pre-session reminders strictly within the 24-hour pre-session window (WAT)
      //    and never after the consultation start time.
      for (const con of data.consultations) {
        if (con.reminderSent || con.status === 'cancelled' || con.status === 'completed') {
          continue;
        }
        if (!isConsultationWithinReminderWindow(con.date, con.time, now, 24)) {
          continue;
        }
        const client = data.clients.find((c) => c.id === con.clientId);
        if (client?.optedOut) continue;

        const reminderResult = await dispatchEmailWithOutbox({
          idempotencyKey: `con:${con.id}:reminder:${con.date}:${con.time}`,
          entityType: 'consultation_reminder',
          entityId: con.id,
          to: con.clientEmail,
          subject: `Reminder: ${con.title} on ${con.date} at ${con.time} WAT`,
          text: `Hello ${con.clientName}, this is a reminder of your scheduled BLEN Consult session "${con.title}" on ${con.date} at ${con.time} WAT (${con.durationMinutes} minutes). Please reply if you need to reschedule at least 4 hours ahead.`,
          senderName: data.settings.emailSenderName,
        });
        if (reminderResult.ok) {
          await markConsultationReminderSent(con.id);
          remindersSent += 1;
        } else if (reminderResult.status === 'uncertain') {
          uncertain += 1;
        }
      }

      lastTickAt = now.toISOString();

      await enforceDataRetention(data.settings.dataRetentionDays, actorLabel);

      if (
        options.auditWhenEmpty ||
        promoted > 0 ||
        processed > 0 ||
        remindersSent > 0 ||
        recoveredSent > 0 ||
        recoveredUncertain > 0
      ) {
        await addAuditEvent({
          actor: actorLabel,
          action: 'scheduler_tick',
          entityType: 'followup',
          entityId: 'batch',
          summary: `Scheduler promoted ${promoted} scheduled → due, processed ${processed}: ${sent} follow-ups accepted (${scheduledAttempt2} queued Attempt 2), ${remindersSent} consultation reminder(s) sent, ${recoveredSent} recovered, ${recoveredUncertain} lease(s) marked uncertain, ${uncertain} total uncertain, ${queued} awaiting email setup, ${failed} failed, ${stopped} stopped`,
        });
      }

      return {
        promoted,
        processed,
        sent,
        scheduledAttempt2,
        remindersSent,
        queued,
        failed,
        stopped,
        uncertain,
        recoveredSent,
        recoveredUncertain,
      };
    });

    if (!lockOutcome.acquired) {
      return {
        promoted: 0,
        processed: 0,
        sent: 0,
        scheduledAttempt2: 0,
        remindersSent: 0,
        queued: 0,
        failed: 0,
        stopped: 0,
        uncertain: 0,
        recoveredSent: 0,
        recoveredUncertain: 0,
        skippedOverlap: true,
      };
    }

    return lockOutcome.value;
  } finally {
    inFlight = false;
  }
}

export function startBackgroundScheduler(): void {
  if (schedulerTimer || !isSchedulerEnabled()) return;
  const intervalMs = resolveIntervalMs();
  schedulerTimer = setInterval(() => {
    void runFollowUpSchedulerTick('Background Scheduler', { auditWhenEmpty: false }).catch((err) => {
      console.error('Background follow-up scheduler tick failed:', (err as Error)?.message);
    });
  }, intervalMs);
  // Allow Node process to exit cleanly during shutdown or tests
  schedulerTimer.unref?.();
  console.log(`Background follow-up scheduler started (interval: ${Math.round(intervalMs / 60_000)}m)`);
}
