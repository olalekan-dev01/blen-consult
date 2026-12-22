import {
  addAuditEvent,
  enforceDataRetention,
  loadWorkspaceData,
  tryRunWithSchedulerLock,
  updateFollowUp,
} from './db';
import { dispatchEmailWithOutbox } from './email';
import { evaluateFollowUpRule } from '../src/lib/domain';

export interface SchedulerTickResult {
  promoted: number;
  processed: number;
  sent: number;
  scheduledAttempt2: number;
  queued: number;
  failed: number;
  stopped: number;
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
    return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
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

/**
 * Shared deterministic follow-up tick executed by both the background interval
 * worker and manual POST /api/followups/tick requests. Guarded by both an
 * in-process lock and a PostgreSQL advisory lock so multi-instance deployments
 * never double-send follow-up messages.
 */
export async function runFollowUpSchedulerTick(
  actorLabel: string,
  options: { auditWhenEmpty?: boolean } = {}
): Promise<SchedulerTickResult> {
  if (inFlight) {
    return {
      promoted: 0,
      processed: 0,
      sent: 0,
      scheduledAttempt2: 0,
      queued: 0,
      failed: 0,
      stopped: 0,
      skippedOverlap: true,
    };
  }
  inFlight = true;
  try {
    const lockOutcome = await tryRunWithSchedulerLock(async (): Promise<SchedulerTickResult> => {
      const data = await loadWorkspaceData();
      const today = new Date().toISOString().slice(0, 10);
      const retryDays = resolveFollowUpRetryDays();
      let promoted = 0;
      let processed = 0;
      let stopped = 0;
      let sent = 0;
      let scheduledAttempt2 = 0;
      let queued = 0;
      let failed = 0;

      for (const fu of data.followUps) {
        if (
          fu.status === 'scheduled' &&
          (fu.dueDate <= data.settings.businessDate || fu.dueDate <= today)
        ) {
          fu.status = 'due';
          promoted += 1;
        }
        if (fu.status !== 'due') continue;
        processed += 1;

        const client = data.clients.find((c) => c.id === fu.clientId);
        const rule = evaluateFollowUpRule({
          followUp: fu,
          clientOptedOut: Boolean(client?.optedOut),
          clientReplied: false,
          clientBooked:
            client?.stage === 'consultation_booked' || client?.stage === 'active_client',
        });

        if (!rule.canSend) {
          fu.status = rule.nextStatus;
          fu.stopReason = rule.reason;
          stopped += 1;
        } else {
          const nextAttemptNumber = fu.unansweredCount + 1;
          const emailResult = await dispatchEmailWithOutbox({
            idempotencyKey: `fu:${fu.id}:attempt:${nextAttemptNumber}`,
            entityType: 'followup',
            entityId: fu.id,
            to: fu.clientEmail,
            subject: fu.subject,
            text: fu.draftMessage,
            senderName: data.settings.emailSenderName,
          });
          if (emailResult.ok) {
            fu.unansweredCount += 1;
            fu.lastSentAt = emailResult.sentAt;
            fu.deliveryProviderId = emailResult.providerId;
            fu.deliveryError = undefined;
            if (fu.unansweredCount >= fu.maxAttempts) {
              fu.status = 'stopped_max_attempts';
              fu.stopReason = 'Stopped after 2 unanswered follow-up messages per policy.';
            } else {
              fu.dueDate = addDaysToIsoDate(today, retryDays);
              fu.status = 'scheduled';
              fu.stopReason = `Attempt 1 accepted by provider; Attempt 2 scheduled for ${fu.dueDate} if no reply.`;
              scheduledAttempt2 += 1;
            }
            sent += 1;
          } else if (emailResult.status === 'not_configured') {
            fu.deliveryError = emailResult.error;
            queued += 1;
          } else {
            fu.deliveryError = emailResult.error;
            failed += 1;
          }
        }
        await updateFollowUp(fu);
      }

      lastTickAt = new Date().toISOString();

      await enforceDataRetention(data.settings.dataRetentionDays, actorLabel);

      if (options.auditWhenEmpty || promoted > 0 || processed > 0) {
        await addAuditEvent({
          actor: actorLabel,
          action: 'scheduler_tick',
          entityType: 'followup',
          entityId: 'batch',
          summary: `Scheduler promoted ${promoted} scheduled → due, processed ${processed}: ${sent} accepted by provider (${scheduledAttempt2} queued for Attempt 2), ${queued} awaiting email setup, ${failed} failed, ${stopped} stopped`,
        });
      }

      return { promoted, processed, sent, scheduledAttempt2, queued, failed, stopped };
    });

    if (!lockOutcome.acquired) {
      return {
        promoted: 0,
        processed: 0,
        sent: 0,
        scheduledAttempt2: 0,
        queued: 0,
        failed: 0,
        stopped: 0,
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
