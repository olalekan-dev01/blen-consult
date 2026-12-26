import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Calendar,
  CheckCircle2,
  Mail,
  RefreshCw,
  Save,
  Search,
  X,
} from 'lucide-react';
import type { ClientRecord, PipelineStage, WorkspacePayload } from '../types';

interface ClientsViewProps {
  workspace: WorkspacePayload;
  initialStage?: string;
  onUpdateClient: (id: string, patch: { optedOut?: boolean; stage?: PipelineStage; notes?: string }) => Promise<void>;
}

const STAGE_LABELS: Record<PipelineStage, string> = {
  new_enquiry: 'New enquiry',
  qualified: 'Qualified',
  consultation_booked: 'Consultation booked',
  awaiting_followup: 'Awaiting follow-up',
  active_client: 'Active client',
  opted_out: 'Opted out',
};

const STAGE_TABS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'new_enquiry', label: 'New enquiries' },
  { id: 'consultation_booked', label: 'Booked' },
  { id: 'awaiting_followup', label: 'Awaiting follow-up' },
  { id: 'active_client', label: 'Active clients' },
  { id: 'opted_out', label: 'Opted out' },
];

type TimelineEntry = {
  id: string;
  kind: 'enquiry' | 'consultation' | 'followup';
  timestamp: string;
  title: string;
  detail: string;
  meta: string;
};

function formatTimelineDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ClientsView({ workspace, initialStage, onUpdateClient }: ClientsViewProps) {
  const [stageFilter, setStageFilter] = useState(initialStage || 'all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ClientRecord | null>(null);
  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return workspace.clients.filter((c) => {
      if (stageFilter === 'new_enquiry' && c.stage !== 'new_enquiry' && c.stage !== 'qualified') return false;
      if (stageFilter !== 'all' && stageFilter !== 'new_enquiry' && c.stage !== stageFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q) ||
        c.interest.toLowerCase().includes(q)
      );
    });
  }, [workspace.clients, stageFilter, query]);

  const activeClient = selected
    ? workspace.clients.find((c) => c.id === selected.id) ?? selected
    : null;

  useEffect(() => {
    setNotesDraft(activeClient?.notes ?? '');
  }, [activeClient?.id, activeClient?.notes]);

  const timeline = useMemo<TimelineEntry[]>(() => {
    if (!activeClient) return [];
    const emailLower = activeClient.email.trim().toLowerCase();
    const entries: TimelineEntry[] = [];

    for (const e of workspace.enquiries) {
      if (e.clientId === activeClient.id || e.clientEmail.trim().toLowerCase() === emailLower) {
        entries.push({
          id: `enq-${e.id}`,
          kind: 'enquiry',
          timestamp: e.createdAt,
          title: e.subject,
          detail: e.message,
          meta: `${e.channel.replace('_', ' ')} · ${e.status.replace(/_/g, ' ')}`,
        });
      }
    }

    for (const c of workspace.consultations) {
      if (c.clientId === activeClient.id || c.clientEmail.trim().toLowerCase() === emailLower) {
        entries.push({
          id: `con-${c.id}`,
          kind: 'consultation',
          timestamp: `${c.date}T${c.time}:00`,
          title: `${c.title} (${c.durationMinutes} min)`,
          detail: `Scheduled for ${c.date} at ${c.time} WAT · ${c.bookedAutomatically ? 'Automated' : 'Manual founder'}`,
          meta: `Status: ${c.status.replace(/_/g, ' ')} · ${c.reminderSent ? 'Reminder accepted' : 'Reminder pending'}`,
        });
      }
    }

    for (const f of workspace.followUps) {
      if (f.clientId === activeClient.id || f.clientEmail.trim().toLowerCase() === emailLower) {
        entries.push({
          id: `fu-${f.id}`,
          kind: 'followup',
          timestamp: f.lastSentAt || f.createdAt,
          title: f.subject,
          detail: f.draftMessage,
          meta: `Attempt ${f.unansweredCount}/${f.maxAttempts} · ${f.status}${f.stopReason ? ` (${f.stopReason})` : ''}`,
        });
      }
    }

    return entries.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }, [activeClient, workspace.enquiries, workspace.consultations, workspace.followUps]);

  const notesDirty = activeClient ? notesDraft !== (activeClient.notes ?? '') : false;

  async function handleSaveNotes() {
    if (!activeClient) return;
    setSavingNotes(true);
    await onUpdateClient(activeClient.id, { notes: notesDraft.trim() });
    setSavingNotes(false);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-200/70 p-1">
          {STAGE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStageFilter(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors whitespace-nowrap ${
                stageFilter === tab.id
                  ? 'bg-white text-[#081A38] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search clients..."
            aria-label="Search clients"
            className="w-60 rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-[13.5px] focus:border-[#0B63E5] outline-none"
          />
        </div>
      </div>

      <section className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-x-auto">
        <table className="w-full text-left text-[13.5px]">
          <thead className="border-b border-slate-100 bg-slate-50/70 text-[12px] font-semibold text-slate-500">
            <tr>
              <th className="px-5 py-3">Client / Prospect</th>
              <th className="px-4 py-3">Company</th>
              <th className="px-4 py-3">Interest</th>
              <th className="px-4 py-3">Stage</th>
              <th className="px-4 py-3">NDPA Consent</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((client) => (
              <tr key={client.id} className="hover:bg-slate-50/70">
                <td className="px-5 py-3.5">
                  <div className="font-semibold text-[#081A38]">{client.name}</div>
                  <div className="text-[12.5px] text-slate-500">{client.email}</div>
                </td>
                <td className="px-4 py-3.5 text-slate-700">{client.company}</td>
                <td className="px-4 py-3.5 text-slate-700">{client.interest}</td>
                <td className="px-4 py-3.5 font-medium text-slate-800 whitespace-nowrap">
                  {STAGE_LABELS[client.stage]}
                </td>
                <td className="px-4 py-3.5 whitespace-nowrap">
                  {client.optedOut ? (
                    <span className="inline-flex items-center gap-1 font-medium text-red-700">
                      <Ban className="h-3.5 w-3.5" />
                      Opted out
                    </span>
                  ) : client.consentGiven ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[#15803D]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Recorded
                    </span>
                  ) : (
                    <span className="text-slate-500">Pending</span>
                  )}
                </td>
                <td className="px-5 py-3.5 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => setSelected(client)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[12.5px] font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    Open record
                  </button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                  No client records match your search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      {/* Client Record Drawer */}
      {activeClient && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/40"
          role="dialog"
          aria-modal="true"
          aria-labelledby="client-drawer-title"
        >
          <div className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl border-l border-slate-200">
            <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
              <div>
                <h2 id="client-drawer-title" className="text-[19px] font-bold text-[#081A38]">
                  {activeClient.name}
                </h2>
                <p className="text-[13px] text-slate-500">
                  {activeClient.company} · {activeClient.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close client record"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-[13.5px]">
              <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 border border-slate-200 p-4">
                <div>
                  <div className="text-[12px] text-slate-500">Pipeline stage</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{STAGE_LABELS[activeClient.stage]}</div>
                </div>
                <div>
                  <div className="text-[12px] text-slate-500">NDPA consent</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {activeClient.optedOut
                      ? 'Opted out (Do not contact)'
                      : activeClient.consentGiven
                        ? 'Recorded'
                        : 'Missing'}
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="client-stage-select" className="block text-[13px] font-semibold text-slate-700">
                  Update stage
                </label>
                <select
                  id="client-stage-select"
                  value={activeClient.stage}
                  disabled={activeClient.optedOut}
                  onChange={(e) => onUpdateClient(activeClient.id, { stage: e.target.value as PipelineStage })}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] disabled:opacity-60"
                >
                  <option value="new_enquiry">New enquiry</option>
                  <option value="qualified">Qualified</option>
                  <option value="consultation_booked">Consultation booked</option>
                  <option value="awaiting_followup">Awaiting follow-up</option>
                  <option value="active_client">Active client</option>
                </select>
              </div>

              {/* Editable internal notes */}
              <div>
                <label htmlFor="client-notes" className="block text-[13px] font-semibold text-slate-700">
                  Internal team notes
                </label>
                <textarea
                  id="client-notes"
                  rows={3}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  placeholder="Add call takeaways, context, budget constraints, or next steps..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[13.5px] focus:border-[#0B63E5] outline-none"
                />
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[12px] text-slate-500">
                    {notesDirty ? 'Unsaved changes' : 'Saved to client record'}
                  </span>
                  <button
                    type="button"
                    disabled={!notesDirty || savingNotes}
                    onClick={handleSaveNotes}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingNotes ? 'Saving...' : 'Save notes'}
                  </button>
                </div>
              </div>

              {/* Unified chronological timeline */}
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-slate-700">
                    Unified timeline ({timeline.length})
                  </h3>
                  <span className="text-[11.5px] text-slate-500">Enquiries, bookings &amp; follow-ups</span>
                </div>
                <ul className="mt-2.5 space-y-2.5">
                  {timeline.map((item) => {
                    const icon =
                      item.kind === 'consultation' ? (
                        <Calendar className="h-3.5 w-3.5 text-[#1D6CE0]" />
                      ) : item.kind === 'followup' ? (
                        <RefreshCw className="h-3.5 w-3.5 text-[#9A5B00]" />
                      ) : (
                        <Mail className="h-3.5 w-3.5 text-[#166534]" />
                      );
                    const badge =
                      item.kind === 'consultation'
                        ? 'Consultation'
                        : item.kind === 'followup'
                          ? 'Follow-up'
                          : 'Enquiry';
                    return (
                      <li key={item.id} className="rounded-xl border border-slate-200 px-3.5 py-2.5">
                        <div className="flex items-center justify-between gap-2 text-[11.5px] text-slate-500">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                            {icon}
                            {badge}
                          </span>
                          <span className="tabular-nums">{formatTimelineDate(item.timestamp)}</span>
                        </div>
                        <div className="font-semibold text-slate-900 mt-1">{item.title}</div>
                        <div className="text-[12.5px] text-slate-600 mt-0.5 line-clamp-3">{item.detail}</div>
                        <div className="text-[11.5px] text-slate-500 mt-1 capitalize">{item.meta}</div>
                      </li>
                    );
                  })}
                  {timeline.length === 0 && (
                    <li className="text-slate-500 py-2">No recorded interactions yet.</li>
                  )}
                </ul>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="font-semibold text-slate-900">Outreach preference</div>
                <p className="mt-1 text-[12.5px] text-slate-600">
                  Suppressing outreach permanently stops all automated follow-ups for this contact.
                </p>
                <button
                  type="button"
                  onClick={() => onUpdateClient(activeClient.id, { optedOut: !activeClient.optedOut })}
                  className={`mt-3 rounded-lg px-3.5 py-2 text-[13px] font-semibold ${
                    activeClient.optedOut
                      ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                      : 'bg-red-600 text-white hover:bg-red-700'
                  }`}
                >
                  {activeClient.optedOut ? 'Re-enable contact' : 'Mark Do Not Contact (Opt out)'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
