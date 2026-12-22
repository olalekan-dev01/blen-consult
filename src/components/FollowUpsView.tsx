import React from 'react';
import { Ban, CheckCircle2, Play, RefreshCw, Send } from 'lucide-react';
import type { FollowUpRecord, WorkspacePayload } from '../types';

interface FollowUpsViewProps {
  workspace: WorkspacePayload;
  onAction: (id: string, action: 'send' | 'mark_replied' | 'opt_out') => Promise<void>;
  onRunTick: () => Promise<void>;
}

const STATUS_TEXT: Record<FollowUpRecord['status'], string> = {
  due: 'Due today',
  scheduled: 'Scheduled',
  sent: 'Sent (awaiting reply)',
  stopped_replied: 'Stopped · Prospect replied',
  stopped_converted: 'Stopped · Consultation booked',
  stopped_optout: 'Stopped · Opted out',
  stopped_max_attempts: 'Stopped · Max 2 unanswered',
};

export function FollowUpsView({ workspace, onAction, onRunTick }: FollowUpsViewProps) {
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
                      isStopped ? 'text-slate-600' : fu.status === 'due' ? 'text-[#B45309]' : 'text-[#15803D]'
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
                    onClick={() => onAction(fu.id, 'send')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-3.5 py-2 text-[12.5px] font-semibold text-white hover:bg-[#0952BF]"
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
    </div>
  );
}
