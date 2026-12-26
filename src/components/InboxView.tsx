import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Lightbulb,
  Plus,
  Search,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { EnquiryChannel, EnquiryRecord, WorkspacePayload } from '../types';

interface InboxViewProps {
  workspace: WorkspacePayload;
  initialFilter?: string;
  onReview: (enquiry: EnquiryRecord, mode: 'review' | 'takeover') => void;
  onSubmitEnquiry: (payload: {
    clientName: string;
    clientEmail: string;
    company?: string;
    channel: EnquiryChannel;
    subject: string;
    message: string;
    consentGiven: boolean;
  }) => Promise<boolean>;
}

const FILTER_TABS = [
  { id: 'all', label: 'All' },
  { id: 'needs_review', label: 'Needs review' },
  { id: 'escalated', label: 'Escalated' },
  { id: 'auto_handled', label: 'Auto-handled' },
  { id: 'resolved', label: 'Resolved' },
] as const;

const STATUS_LABELS: Record<EnquiryRecord['status'], string> = {
  needs_review: 'Needs review',
  escalated: 'Escalated',
  auto_handled: 'Auto-handled & sent',
  approved_sent: 'Approved & emailed',
  approved_queued: 'Approved (email not configured)',
  delivery_failed: 'Send failed (retryable)',
  delivery_uncertain: 'Uncertain delivery — verify',
  taken_over: 'Taken over',
  rejected: 'Rejected',
  duplicate: 'Duplicate',
};

export function InboxView({ workspace, initialFilter, onReview, onSubmitEnquiry }: InboxViewProps) {
  const [filter, setFilter] = useState<string>(initialFilter || 'all');
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Form state
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [company, setCompany] = useState('');
  const [channel, setChannel] = useState<EnquiryChannel>('website_form');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [consentGiven, setConsentGiven] = useState(false);
  const [formError, setFormError] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return workspace.enquiries.filter((e) => {
      if (filter === 'needs_review' && e.status !== 'needs_review') return false;
      if (filter === 'escalated' && e.status !== 'escalated') return false;
      if (filter === 'auto_handled' && e.status !== 'auto_handled') return false;
      if (
        filter === 'resolved' &&
        e.status !== 'approved_sent' &&
        e.status !== 'approved_queued' &&
        e.status !== 'taken_over' &&
        e.status !== 'rejected'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        e.clientName.toLowerCase().includes(q) ||
        e.clientEmail.toLowerCase().includes(q) ||
        e.subject.toLowerCase().includes(q) ||
        e.message.toLowerCase().includes(q) ||
        e.reasonBadge.toLowerCase().includes(q)
      );
    });
  }, [workspace.enquiries, filter, query]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    if (!clientName.trim() || !clientEmail.trim() || !subject.trim() || !message.trim()) {
      setFormError('Please fill in all required fields.');
      return;
    }
    if (!consentGiven) {
      setFormError('Please confirm the NDPA 2023 privacy notice before submitting.');
      return;
    }
    setSubmitting(true);
    const ok = await onSubmitEnquiry({
      clientName: clientName.trim(),
      clientEmail: clientEmail.trim(),
      company: company.trim() || undefined,
      channel,
      subject: subject.trim(),
      message: message.trim(),
      consentGiven,
    });
    setSubmitting(false);
    if (ok) {
      setClientName('');
      setClientEmail('');
      setCompany('');
      setSubject('');
      setMessage('');
      setConsentGiven(false);
      setShowForm(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-200/70 p-1">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors whitespace-nowrap ${
                filter === tab.id
                  ? 'bg-white text-[#081A38] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search enquiries..."
              aria-label="Search enquiries"
              className="w-56 rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-[13.5px] text-slate-900 focus:border-[#0B63E5] outline-none"
            />
          </div>
          <a
            href="/enquire"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[13.5px] font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <ExternalLink className="h-4 w-4 text-slate-500" />
            Public form
          </a>
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Submit enquiry
          </button>
        </div>
      </div>

      {/* Enquiry List */}
      <section className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <CheckCircle2 className="mx-auto h-9 w-9 text-slate-400" />
            <h3 className="mt-2.5 text-[15px] font-semibold text-slate-800">No enquiries match this filter</h3>
            <p className="mt-1 text-[13.5px] text-slate-500">
              Try another filter or submit a test enquiry to watch the LangGraph workflow run end-to-end.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((item) => {
              const needsAction = item.status === 'needs_review' || item.status === 'escalated';
              return (
                <article
                  key={item.id}
                  className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 px-6 py-4"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-slate-500">
                      <span className="font-bold text-[15px] text-[#081A38]">{item.clientName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.subject}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-700">{STATUS_LABELS[item.status]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Confidence {Math.round(item.confidence * 100)}%</span>
                      {item.promptInjectionFlag && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Injection blocked
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-[13.5px] text-slate-700 line-clamp-2">{item.message}</p>
                    <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[#0B4DA2]">
                      <Lightbulb className="h-3.5 w-3.5 shrink-0" />
                      <span>{item.aiRecommendation}</span>
                      {item.citations.length > 0 && (
                        <span className="text-slate-500">
                          · Source: {item.citations[0].title} v{item.citations[0].version}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {needsAction ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onReview(item, 'review')}
                          className="rounded-lg bg-[#0B63E5] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#0952BF] whitespace-nowrap"
                        >
                          Review &amp; approve
                        </button>
                        <button
                          type="button"
                          onClick={() => onReview(item, 'takeover')}
                          className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[13px] font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                        >
                          Take over
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onReview(item, 'review')}
                        className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        View details
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Public Enquiry Form Simulator Modal (Step 1 of Client Journey) */}
      {showForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-enquiry-title"
        >
          <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-100 px-6 py-4">
              <div>
                <h2 id="submit-enquiry-title" className="text-[18px] font-bold text-[#081A38]">
                  Submit test enquiry (Step 1 → LangGraph)
                </h2>
                <p className="mt-0.5 text-[13px] text-slate-500">
                  Runs the 5-node LangGraph workflow (guardrails, approved RAG, classification, calendar check, and Autonomy Dial routing) plus database audit persistence.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                aria-label="Close enquiry form"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="enq-name" className="block text-[13px] font-semibold text-slate-700">
                    Full name
                  </label>
                  <input
                    id="enq-name"
                    type="text"
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px] focus:border-[#0B63E5] outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="enq-email" className="block text-[13px] font-semibold text-slate-700">
                    Email address
                  </label>
                  <input
                    id="enq-email"
                    type="email"
                    required
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px] focus:border-[#0B63E5] outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="enq-company" className="block text-[13px] font-semibold text-slate-700">
                    Company (optional)
                  </label>
                  <input
                    id="enq-company"
                    type="text"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px] focus:border-[#0B63E5] outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="enq-channel" className="block text-[13px] font-semibold text-slate-700">
                    Source channel
                  </label>
                  <select
                    id="enq-channel"
                    value={channel}
                    onChange={(e) => setChannel(e.target.value as EnquiryChannel)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] focus:border-[#0B63E5] outline-none"
                  >
                    <option value="website_form">Website enquiry</option>
                    <option value="email">Email</option>
                    <option value="manual_entry">Manual entry</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="enq-subject" className="block text-[13px] font-semibold text-slate-700">
                  Subject
                </label>
                <input
                  id="enq-subject"
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px] focus:border-[#0B63E5] outline-none"
                />
              </div>

              <div>
                <label htmlFor="enq-message" className="block text-[13px] font-semibold text-slate-700">
                  Enquiry message
                </label>
                <textarea
                  id="enq-message"
                  rows={3}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px] focus:border-[#0B63E5] outline-none"
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-[12.5px] text-slate-700">
                <input
                  type="checkbox"
                  checked={consentGiven}
                  onChange={(e) => setConsentGiven(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#0B63E5]"
                />
                <span>{workspace.settings.ndpaNoticeText}</span>
              </label>

              {formError && <p className="text-[13px] font-medium text-red-600">{formError}</p>}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13.5px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  {submitting ? 'Running workflow...' : 'Run LangGraph workflow'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
