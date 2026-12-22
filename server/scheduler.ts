import { addAuditEvent, enforceDataRetention, loadWorkspaceData, updateFollowUp } from './db';
import { sendOutboundEmail } from './email';
import { evaluateFollowUpRule } from '../src/lib/domain';

export interface SchedulerTickResult {
  promoted: number;
  processed: number;
  sent: number;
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
 * worker and manual POST /api/followups/tick requests. Guarded against overlap
 * so concurrent ticks cannot double-send messages.
 */
export async function runFollowUpSchedulerTick(
  actorLabel: string,
  options: { auditWhenEmpty?: boolean } = {}
): Promise<SchedulerTickResult> {
  if (inFlight) {
    return { promoted: 0, processed: 0, sent: 0, queued: 0, failed: 0, stopped: 0, skippedOverlap: true };
  }
  inFlight = true;
  try {
    const data = await loadWorkspaceData();
    const today = new Date().toISOString().slice(0, 10);
    let promoted = 0;
    let processed = 0;
    let stopped = 0;
    let sent = 0;
    let queued = 0;
    let failed = 0;

    for (const fu of data.followUps) {
      if (fu.status === 'scheduled' && (fu.dueDate <= data.settings.businessDate || fu.dueDate <= today)) {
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
        clientBooked: client?.stage === 'consultation_booked' || client?.stage === 'active_client',
      });

      if (!rule.canSend) {
        fu.status = rule.nextStatus;
        fu.stopReason = rule.reason;
        stopped += 1;
      } else {
        const emailResult = await sendOutboundEmail({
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
          fu.status = fu.unansweredCount >= fu.maxAttempts ? 'stopped_max_attempts' : 'sent';
          if (fu.unansweredCount >= fu.maxAttempts) {
            fu.stopReason = 'Stopped after 2 unanswered follow-up messages per policy.';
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
        summary: `Scheduler promoted ${promoted} scheduled → due, processed ${processed}: ${sent} sent, ${queued} awaiting email setup, ${failed} failed, ${stopped} stopped`,
      });
    }

    return { promoted, processed, sent, queued, failed, stopped };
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
