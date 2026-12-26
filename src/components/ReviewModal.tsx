import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  GitBranch,
  Lightbulb,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import type { EnquiryRecord, WorkflowRunRecord } from '../types';

interface ReviewModalProps {
  enquiry: EnquiryRecord | null;
  workflowRun?: WorkflowRunRecord;
  initialMode: 'review' | 'takeover';
  busy: boolean;
  onClose: () => void;
  onSubmit: (action: 'approve_send' | 'take_over' | 'reject' | 'escalate', replyText: string) => void;
}

export function ReviewModal({
  enquiry,
  workflowRun,
  initialMode,
  busy,
  onClose,
  onSubmit,
}: ReviewModalProps) {
  const [replyText, setReplyText] = useState('');

  useEffect(() => {
    if (enquiry) {
      setReplyText(
        initialMode === 'takeover'
          ? `Hello ${enquiry.clientName}, I am stepping in personally to assist with your request regarding ${enquiry.subject.toLowerCase()}.`
          : enquiry.draftReply
      );
    }
  }, [enquiry, initialMode]);

  if (!enquiry) return null;

  const isTakeover = initialMode === 'takeover';
  const isUncertainDelivery = enquiry.status === 'delivery_uncertain';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-modal-title"
    >
      <div className="relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
          <div className="min-w-0">
            <div className="text-[12px] font-semibold tracking-wider text-slate-500">
              {isTakeover ? 'HUMAN TAKEOVER' : 'FOUNDER REVIEW & APPROVAL'}
            </div>
            <h2 id="review-modal-title" className="mt-1 text-[20px] font-bold text-slate-900">
              {enquiry.clientName} · {enquiry.subject}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-slate-500">
              <span>{enquiry.clientEmail}</span>
              <span aria-hidden="true">·</span>
              <span>{enquiry.reasonBadge}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Confidence {Math.round(enquiry.confidence * 100)}%</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close review modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {enquiry.promptInjectionFlag && (
            <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-900">
              <ShieldAlert className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
              <div>
                <div className="font-semibold">Prompt-injection guardrail triggered</div>
                <p className="mt-0.5 text-red-800">
                  This message contained instruction-override wording and was blocked from executing automated tool calls.
                </p>
              </div>
            </div>
          )}

          {isUncertainDelivery && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[13px] text-amber-950">
              <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" />
              <div>
                <div className="font-semibold">Uncertain email delivery — blind resend blocked</div>
                <p className="mt-0.5 text-amber-900">
                  The last send timed out or returned a provider server error. Check email provider logs and reconcile this item in Follow-ups before approving another send.
                </p>
              </div>
            </div>
          )}

          {enquiry.deliveryError && !isUncertainDelivery && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
              <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
              <div>
                <div className="font-semibold">Outbound email not dispatched</div>
                <p className="mt-0.5 text-amber-800">{enquiry.deliveryError}</p>
              </div>
            </div>
          )}

          <div>
            <h3 className="text-[13px] font-semibold text-slate-700">Original enquiry</h3>
            <p className="mt-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[14px] leading-relaxed text-slate-800">
              {enquiry.message}
            </p>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl bg-[#EAF2FF] px-4 py-3 text-[13.5px] text-slate-800">
            <Lightbulb className="h-4 w-4 shrink-0 text-[#0B63E5] mt-0.5" />
            <div>
              <span className="font-semibold text-[#0A4CB3]">AI recommendation: </span>
              <span>{enquiry.aiRecommendation}</span>
            </div>
          </div>

          {enquiry.citations.length > 0 && (
            <div>
              <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-700">
                <BookOpen className="h-4 w-4 text-slate-500" />
                Grounded approved sources
              </h3>
              <ul className="mt-2 space-y-2">
                {enquiry.citations.map((cit) => (
                  <li
                    key={cit.docId}
                    className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13px]"
                  >
                    <div className="flex items-center justify-between gap-2 font-medium text-slate-900">
                      <span>{cit.title}</span>
                      <span className="text-[12px] text-slate-500 tabular-nums">
                        v{cit.version} · score {cit.score}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-600">{cit.excerpt}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <label htmlFor="founder-reply-editor" className="block text-[13px] font-semibold text-slate-700">
              {isTakeover ? 'Direct founder note / reply' : 'Draft response (editable before sending)'}
            </label>
            <textarea
              id="founder-reply-editor"
              rows={5}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] leading-relaxed text-slate-900 focus:border-[#0B63E5] focus:ring-2 focus:ring-[#0B63E5]/15 outline-none"
            />
          </div>

          {workflowRun && workflowRun.steps.length > 0 && (
            <div>
              <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-700">
                <GitBranch className="h-4 w-4 text-slate-500" />
                LangGraph execution trace ({workflowRun.modelUsed})
              </h3>
              <ol className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/70">
                {workflowRun.steps.map((step, index) => (
                  <li key={`${step.node}-${index}`} className="flex items-start justify-between gap-3 px-3.5 py-2 text-[12.5px]">
                    <div>
                      <span className="font-mono font-medium text-slate-800">{step.node}</span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="text-slate-600">{step.summary}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                      {step.durationMs}ms
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/80 px-6 py-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onSubmit('reject', replyText)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              Reject draft
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSubmit('escalate', replyText)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-[13px] font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Keep escalated
            </button>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => onSubmit('take_over', replyText)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#0B63E5] bg-white px-4 py-2 text-[13.5px] font-semibold text-[#0B63E5] hover:bg-[#EAF2FF] disabled:opacity-50"
            >
              <UserCheck className="h-4 w-4" />
              Take over
            </button>
            <button
              type="button"
              disabled={busy || isUncertainDelivery}
              title={
                isUncertainDelivery
                  ? 'Verify provider logs and reconcile this message in Follow-ups first.'
                  : undefined
              }
              onClick={() => onSubmit('approve_send', replyText)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              Approve &amp; send
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
