import React, { useState } from 'react';
import { AlertTriangle, Ban, CheckCircle2, Play, RefreshCw, Send } from 'lucide-react';
import type { FollowUpRecord, OutboundMessageRecord, WorkspacePayload } from '../types';

interface FollowUpsViewProps {
  workspace: WorkspacePayload;
  onAction: (id: string, action: 'send' | 'mark_replied' | 'opt_out') => Promise<void>;
  onRunTick: () => Promise<void>;
  onReconcileOutbox?: (
    id: string,
    payload: {
      resolution: 'confirm_sent' | 'confirm_not_sent_retry' | 'suppress';
      note: string;
      providerId?: string;
    }
  ) => Promise<void>;
}

const STATUS_TEXT: Record<FollowUpRecord['status'], string> = {
  due: 'Due today',
  scheduled: 'Scheduled',
  sending: 'Dispatching...',
  sent: 'Sent (awaiting reply)',
  stopped_replied: 'Stopped · Prospect replied',
  stopped_converted: 'Stopped · Consultation booked',
  stopped_optout: 'Stopped · Opted out',
  stopped_max_attempts: 'Stopped · Max 2 unanswered',
};

const OUTBOX_STATUS_TEXT: Record<OutboundMessageRecord['status'], string> = {
  pending: 'Pending dispatch',
  sending: 'In flight',
  accepted_by_provider: 'Accepted by provider',
  not_configured: 'Email not configured',
  failed: 'Failed (retryable)',
  uncertain: 'Uncertain — verify logs',
  suppressed: 'Suppressed',
};

export function FollowUpsView({
  workspace,
  onAction,
  onRunTick,
  onReconcileOutbox,
}: FollowUpsViewProps) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [providerIds, setProviderIds] = useState<Record<string, string>>({});
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);

  const isFounder = workspace.currentUser.role === 'founder';
  const outboxQueue = (workspace.outboundMessages ?? []).filter(
    (m) =>
      m.status === 'uncertain' ||
      m.status === 'pending' ||
      m.status === 'failed' ||
      m.status === 'sending' ||
      m.status === 'suppressed'
  );

  async function handleReconcile(
    id: string,
    resolution: 'confirm_sent' | 'confirm_not_sent_retry' | 'suppress'
  ) {
    if (!onReconcileOutbox) return;
    const defaultNote =
      resolution === 'confirm_sent'
        ? 'Verified delivery in outbound email provider logs.'
        : resolution === 'confirm_not_sent_retry'
          ? 'Verified message did not reach provider; cleared for retry.'
          : 'Suppressed manually during delivery reconciliation.';
    const note = (notes[id] || '').trim() || defaultNote;
    const providerId = (providerIds[id] || '').trim() || undefined;
    setReconcilingId(id);
    try {
      await onReconcileOutbox(id, { resolution, note, providerId });
    } finally {
      setReconcilingId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D8E5F8] bg-[#EEF4FF] px-5 py-4">
        <div className="text-[13.5px] text-slate-800 space-y-1">
          <div>
            <strong className="font-semibold text-[#081A38]">Active stop rules:</strong> Automated follow-ups stop immediately after{' '}
            <strong>2 unanswered messages</strong>, when a prospect replies, when a consultation is booked, or whenever a contact asks to stop.
          </div>
          {workspace.health.scheduler && (
            <div className="text-[12px] text-slate-600 tabular-nums">
              Background scheduler:{' '}
              <strong>
                {workspace.health.scheduler.enabled
                  ? `Active (every ${workspace.health.scheduler.intervalMinutes} min)`
                  : 'Paused'}
              </strong>
              {workspace.health.scheduler.lastTickAt
                ? ` · Last tick: ${new Date(workspace.health.scheduler.lastTickAt).toLocaleTimeString()}`
                : ' · Waiting for first scheduled tick'}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onRunTick}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] whitespace-nowrap"
        >
          <Play className="h-4 w-4" />
          Run scheduler tick
        </button>
      </div>

      <section className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] divide-y divide-slate-100">
        {workspace.followUps.map((fu) => {
          const isStopped = fu.status.startsWith('stopped_');
          const isSending = fu.status === 'sending';
          return (
            <article
              key={fu.id}
              className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 px-6 py-4"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-slate-500">
                  <span className="font-bold text-[15px] text-[#081A38]">{fu.clientName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{fu.subject}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums font-medium text-slate-700">
                    Attempt {fu.unansweredCount} / {fu.maxAttempts}
                  </span>
                </div>
                <p className="text-[13.5px] text-slate-700">{fu.draftMessage}</p>
                <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      isStopped
                        ? 'text-slate-600'
                        : fu.status === 'due' || isSending
                          ? 'text-[#B45309]'
                          : 'text-[#15803D]'
                    }`}
                  >
                    {isStopped ? (
                      <RefreshCw className="h-3.5 w-3.5" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    {STATUS_TEXT[fu.status]}
                  </span>
                  {fu.stopReason && (
                    <span className="text-slate-500">· {fu.stopReason}</span>
                  )}
                </div>
                {fu.deliveryError && (
                  <p className="text-[12px] font-medium text-[#B45309]">
                    Delivery status: {fu.deliveryError}
                  </p>
                )}
              </div>

              {!isStopped && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() => onAction(fu.id, 'send')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-3.5 py-2 text-[12.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send follow-up
                  </button>
                  <button
                    type="button"
                    onClick={() => onAction(fu.id, 'mark_replied')}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-[12.5px] font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Mark replied
                  </button>
                  <button
                    type="button"
                    onClick={() => onAction(fu.id, 'opt_out')}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700 hover:bg-red-100"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    Opt out
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </section>

      {isFounder && outboxQueue.length > 0 && (
        <section className="rounded-2xl border border-amber-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
          <div className="flex items-center gap-2 border-b border-amber-100 bg-amber-50/70 px-6 py-3.5">
            <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
            <div>
              <h2 className="text-[14px] font-bold text-[#081A38]">
                Outbound delivery &amp; reconciliation queue
              </h2>
              <p className="text-[12px] text-slate-600">
                Uncertain sends are blocked from automatic replay until verified against email provider logs.
              </p>
            </div>
          </div>
          <div className="divide-y divide-slate-100">
            {outboxQueue.map((msg) => {
              const canReconcile =
                msg.status === 'uncertain' || msg.status === 'failed' || msg.status === 'pending';
              const busy = reconcilingId === msg.id;
              return (
                <article key={msg.id} className="px-6 py-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-[13px]">
                        <span className="font-bold text-[#081A38]">{msg.subject}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-600">{msg.recipientEmail}</span>
                        <span className="text-slate-400">·</span>
                        <span
                          className={`font-semibold ${
                            msg.status === 'uncertain'
                              ? 'text-amber-700'
                              : msg.status === 'failed'
                                ? 'text-red-700'
                                : 'text-slate-600'
                          }`}
                        >
                          {OUTBOX_STATUS_TEXT[msg.status]}
                        </span>
                      </div>
                      <div className="font-mono text-[11.5px] text-slate-500">
                        {msg.entityType} · {msg.idempotencyKey} · attempts {msg.attempts}
                      </div>
                      {msg.error && (
                        <p className="text-[12px] text-amber-800">{msg.error}</p>
                      )}
                      {msg.reconciledBy && (
                        <p className="text-[12px] text-slate-500">
                          Reconciled by {msg.reconciledBy}: {msg.reconciliationNote}
                        </p>
                      )}
                    </div>
                  </div>

                  {canReconcile && onReconcileOutbox && (
                    <div className="flex flex-col lg:flex-row lg:items-center gap-2">
                      <input
                        type="text"
                        value={providerIds[msg.id] ?? ''}
                        onChange={(e) =>
                          setProviderIds((prev) => ({ ...prev, [msg.id]: e.target.value }))
                        }
                        placeholder="Provider message ID (optional)"
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-[12.5px] text-slate-900 lg:w-52 focus:border-[#0B63E5] outline-none"
                      />
                      <input
                        type="text"
                        value={notes[msg.id] ?? ''}
                        onChange={(e) =>
                          setNotes((prev) => ({ ...prev, [msg.id]: e.target.value }))
                        }
                        placeholder="Verification note from provider logs"
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-[12.5px] text-slate-900 flex-1 focus:border-[#0B63E5] outline-none"
                      />
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReconcile(msg.id, 'confirm_sent')}
                          className="rounded-lg bg-[#0B63E5] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
                        >
                          Mark sent (verified)
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReconcile(msg.id, 'confirm_not_sent_retry')}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          Confirm not sent (allow retry)
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReconcile(msg.id, 'suppress')}
                          className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[12px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                        >
                          Suppress
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
