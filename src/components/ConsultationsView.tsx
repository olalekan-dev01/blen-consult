import React, { useMemo, useState } from 'react';
import { Calendar, CalendarClock, CheckCircle2, Clock, Copy, Mail, Plus, X } from 'lucide-react';
import { BUSINESS_SLOTS, getAvailableSlotsForDate, isSlotAvailable } from '../lib/domain';
import type { ConsultationRecord, WorkspacePayload } from '../types';

interface ConsultationsViewProps {
  workspace: WorkspacePayload;
  onBook: (payload: {
    clientName: string;
    clientEmail: string;
    title: string;
    date: string;
    time: string;
    durationMinutes: number;
    bookedAutomatically: boolean;
    consentGiven?: boolean;
    notes?: string;
  }) => Promise<boolean>;
  onReschedule: (
    id: string,
    payload: { date: string; time: string; durationMinutes: number }
  ) => Promise<boolean>;
  onUpdateStatus: (id: string, status: ConsultationRecord['status']) => Promise<void>;
}

function buildReminderTemplate(
  item: ConsultationRecord,
  senderName: string,
  ndpaNotice: string
): { subject: string; body: string } {
  const subject = `Reminder: ${item.title} on ${item.date} at ${item.time} WAT`;
  const body = [
    `Hello ${item.clientName},`,
    '',
    `This is a reminder for your upcoming session with ${senderName}:`,
    `• Session: ${item.title}`,
    `• Date: ${item.date}`,
    `• Time: ${item.time} WAT (${item.durationMinutes} minutes)`,
    '',
    'If you need to reschedule or cancel, simply reply to this email before your slot.',
    '',
    `Best regards,`,
    senderName,
    '',
    `— ${ndpaNotice}`,
  ].join('\n');
  return { subject, body };
}

export function ConsultationsView({
  workspace,
  onBook,
  onReschedule,
  onUpdateStatus,
}: ConsultationsViewProps) {
  const [selectedDate, setSelectedDate] = useState(workspace.settings.businessDate);
  const [showBookModal, setShowBookModal] = useState(false);
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [title, setTitle] = useState('Discovery consultation');
  const [slotTime, setSlotTime] = useState('11:00');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [bookedAutomatically, setBookedAutomatically] = useState(false);
  const [consentGiven, setConsentGiven] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Reschedule modal state
  const [rescheduleTarget, setRescheduleTarget] = useState<ConsultationRecord | null>(null);
  const [rsDate, setRsDate] = useState(workspace.settings.businessDate);
  const [rsTime, setRsTime] = useState('11:00');
  const [rsDuration, setRsDuration] = useState(45);
  const [rsBusy, setRsBusy] = useState(false);

  // Reminder template modal state
  const [reminderTarget, setReminderTarget] = useState<ConsultationRecord | null>(null);
  const [copied, setCopied] = useState(false);

  const openSlots = useMemo(
    () => getAvailableSlotsForDate(selectedDate, workspace.consultations, durationMinutes),
    [selectedDate, workspace.consultations, durationMinutes]
  );

  const rescheduleOpenSlots = useMemo(() => {
    if (!rescheduleTarget) return [];
    const others = workspace.consultations.filter((c) => c.id !== rescheduleTarget.id);
    return getAvailableSlotsForDate(rsDate, others, rsDuration);
  }, [rescheduleTarget, rsDate, rsDuration, workspace.consultations]);

  const normalizedEmail = clientEmail.trim().toLowerCase();
  const isExistingClient = useMemo(
    () => workspace.clients.some((c) => c.email.trim().toLowerCase() === normalizedEmail),
    [workspace.clients, normalizedEmail]
  );

  const sortedConsultations = useMemo(
    () =>
      [...workspace.consultations].sort((a, b) =>
        `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)
      ),
    [workspace.consultations]
  );

  async function handleBook(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    const ok = await onBook({
      clientName: clientName.trim(),
      clientEmail: clientEmail.trim(),
      title: title.trim(),
      date: selectedDate,
      time: slotTime,
      durationMinutes,
      bookedAutomatically,
      consentGiven: isExistingClient ? true : consentGiven,
    });
    setSubmitting(false);
    if (ok) {
      setClientName('');
      setClientEmail('');
      setConsentGiven(false);
      setShowBookModal(false);
    }
  }

  function openReschedule(item: ConsultationRecord) {
    setRescheduleTarget(item);
    setRsDate(item.date);
    setRsTime(item.time);
    setRsDuration(item.durationMinutes);
  }

  async function handleRescheduleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!rescheduleTarget) return;
    setRsBusy(true);
    const ok = await onReschedule(rescheduleTarget.id, {
      date: rsDate,
      time: rsTime,
      durationMinutes: rsDuration,
    });
    setRsBusy(false);
    if (ok) setRescheduleTarget(null);
  }

  const reminderPreview = reminderTarget
    ? buildReminderTemplate(
        reminderTarget,
        workspace.settings.emailSenderName,
        workspace.settings.ndpaNoticeText
      )
    : null;

  async function handleCopyReminder() {
    if (!reminderPreview) return;
    try {
      await navigator.clipboard.writeText(
        `Subject: ${reminderPreview.subject}\n\n${reminderPreview.body}`
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <label htmlFor="calendar-date-input" className="text-[13.5px] font-semibold text-slate-700">
            Check availability for:
          </label>
          <input
            id="calendar-date-input"
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px] tabular-nums focus:border-[#0B63E5] outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            setSlotTime(openSlots[0] || BUSINESS_SLOTS[0]);
            setShowBookModal(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF]"
        >
          <Plus className="h-4 w-4" />
          Book consultation
        </button>
      </div>

      {/* Deterministic slot grid */}
      <section className="rounded-2xl border border-slate-200/80 bg-white px-6 py-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[16.5px] font-bold text-[#081A38]">
            <Clock className="h-5 w-5 text-[#1264D6]" />
            Live calendar slots · {selectedDate} (WAT)
          </h2>
          <span className="text-[13px] font-medium text-slate-600 tabular-nums">
            {openSlots.length} of {BUSINESS_SLOTS.length} open
          </span>
        </div>
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {BUSINESS_SLOTS.map((slot) => {
            const directBooking = workspace.consultations.find(
              (c) => c.date === selectedDate && c.time === slot && c.status !== 'cancelled'
            );
            const slotFree = isSlotAvailable(selectedDate, slot, workspace.consultations, 45);
            return (
              <button
                key={slot}
                type="button"
                disabled={!slotFree}
                onClick={() => {
                  setSlotTime(slot);
                  setShowBookModal(true);
                }}
                className={`rounded-xl border px-3 py-3 text-left transition-colors ${
                  !slotFree
                    ? 'border-slate-200 bg-slate-100 text-slate-500 cursor-not-allowed'
                    : 'border-[#C9DCFA] bg-[#F1F6FF] text-[#0B4DA2] hover:bg-[#E2EEFF]'
                }`}
              >
                <div className="font-mono text-[14.5px] font-semibold tabular-nums">{slot}</div>
                <div className="mt-1 text-[12px] truncate">
                  {directBooking
                    ? `Booked · ${directBooking.clientName}`
                    : !slotFree
                      ? 'Overlaps session'
                      : 'Available'}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Consultations table */}
      <section className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-x-auto">
        <div className="flex items-center gap-2 border-b border-slate-100 px-6 py-4">
          <Calendar className="h-5 w-5 text-[#0D213F]" />
          <h2 className="text-[16.5px] font-bold text-[#081A38]">All scheduled consultations</h2>
        </div>
        <table className="w-full text-left text-[13.5px]">
          <thead className="border-b border-slate-100 bg-slate-50/70 text-[12px] font-semibold text-slate-500">
            <tr>
              <th className="px-5 py-3">Date &amp; Time</th>
              <th className="px-4 py-3">Client</th>
              <th className="px-4 py-3">Session</th>
              <th className="px-4 py-3">Booking mode</th>
              <th className="px-4 py-3">Status &amp; Reminder</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sortedConsultations.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50/60">
                <td className="px-5 py-3.5 font-mono text-[13px] font-medium text-slate-800 tabular-nums whitespace-nowrap">
                  <div>{item.date} · {item.time}</div>
                  <div className="text-[11.5px] font-sans text-slate-500">{item.durationMinutes} min</div>
                </td>
                <td className="px-4 py-3.5">
                  <div className="font-semibold text-[#081A38]">{item.clientName}</div>
                  <div className="text-[12px] text-slate-500">{item.clientEmail}</div>
                </td>
                <td className="px-4 py-3.5 text-slate-700">{item.title}</td>
                <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap">
                  {item.bookedAutomatically ? 'Automated' : 'Manual founder'}
                </td>
                <td className="px-4 py-3.5 whitespace-nowrap">
                  <div className="font-medium text-slate-800 capitalize">
                    {item.status.replace('_', ' ')}
                  </div>
                  <div className={`text-[11.5px] font-medium ${item.reminderSent ? 'text-[#15803D]' : 'text-amber-700'}`}>
                    {item.reminderSent ? 'Reminder accepted' : 'Reminder pending'}
                  </div>
                </td>
                <td className="px-5 py-3.5 text-right whitespace-nowrap space-x-1.5">
                  {item.status !== 'completed' && item.status !== 'cancelled' && (
                    <>
                      <button
                        type="button"
                        onClick={() => openReschedule(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <CalendarClock className="h-3.5 w-3.5 text-[#0B63E5]" />
                        Reschedule
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCopied(false);
                          setReminderTarget(item);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <Mail className="h-3.5 w-3.5 text-slate-600" />
                        Reminder
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateStatus(item.id, 'completed')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
                        Complete
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateStatus(item.id, 'cancelled')}
                        className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[12px] font-semibold text-red-700 hover:bg-red-100"
                      >
                        Cancel
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {sortedConsultations.length === 0 && (
              <tr>
                <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                  No consultations scheduled yet. Click &ldquo;Book consultation&rdquo; to reserve a slot.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      {/* Book Consultation Modal */}
      {showBookModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="book-modal-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h2 id="book-modal-title" className="text-[17px] font-bold text-[#081A38]">
                Book consultation ({selectedDate})
              </h2>
              <button
                type="button"
                onClick={() => setShowBookModal(false)}
                aria-label="Close booking dialog"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleBook} className="space-y-4 px-6 py-5">
              <div>
                <label htmlFor="bk-name" className="block text-[13px] font-semibold text-slate-700">
                  Client name
                </label>
                <input
                  id="bk-name"
                  required
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]"
                />
              </div>
              <div>
                <label htmlFor="bk-email" className="block text-[13px] font-semibold text-slate-700">
                  Email
                </label>
                <input
                  id="bk-email"
                  type="email"
                  required
                  value={clientEmail}
                  onChange={(e) => setClientEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]"
                />
              </div>
              <div>
                <label htmlFor="bk-title" className="block text-[13px] font-semibold text-slate-700">
                  Session title
                </label>
                <input
                  id="bk-title"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bk-slot" className="block text-[13px] font-semibold text-slate-700">
                    Time slot (WAT)
                  </label>
                  <select
                    id="bk-slot"
                    value={slotTime}
                    onChange={(e) => setSlotTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] font-mono"
                  >
                    {BUSINESS_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot} {openSlots.includes(slot) ? '(Open)' : '(Occupied / overlap)'}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="bk-duration" className="block text-[13px] font-semibold text-slate-700">
                    Duration
                  </label>
                  <select
                    id="bk-duration"
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px]"
                  >
                    <option value={30}>30 minutes</option>
                    <option value={45}>45 minutes</option>
                    <option value={60}>60 minutes</option>
                    <option value={90}>90 minutes</option>
                  </select>
                </div>
              </div>
              {!isExistingClient && (
                <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[12.5px] text-slate-700">
                  <input
                    type="checkbox"
                    required
                    checked={consentGiven}
                    onChange={(e) => setConsentGiven(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0B63E5]"
                  />
                  <span>
                    Confirm this new contact gave NDPA 2023 consent to record their details and send booking reminders.
                  </span>
                </label>
              )}
              <label className="flex items-center gap-2 text-[13px] text-slate-700">
                <input
                  type="checkbox"
                  checked={bookedAutomatically}
                  onChange={(e) => setBookedAutomatically(e.target.checked)}
                  className="h-4 w-4 accent-[#0B63E5]"
                />
                Record as automated booking (no manual founder step)
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowBookModal(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13.5px] font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
                >
                  {submitting ? 'Checking slot...' : 'Confirm booking'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reschedule Consultation Modal */}
      {rescheduleTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reschedule-modal-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h2 id="reschedule-modal-title" className="text-[17px] font-bold text-[#081A38]">
                Reschedule · {rescheduleTarget.clientName}
              </h2>
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                aria-label="Close reschedule dialog"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleRescheduleSubmit} className="space-y-4 px-6 py-5">
              <p className="text-[13px] text-slate-600">
                Current slot: <strong className="font-mono">{rescheduleTarget.date} · {rescheduleTarget.time}</strong> ({rescheduleTarget.durationMinutes} min). Moving resets the reminder so a fresh reminder goes out for the new time.
              </p>
              <div>
                <label htmlFor="rs-date" className="block text-[13px] font-semibold text-slate-700">
                  New date
                </label>
                <input
                  id="rs-date"
                  type="date"
                  required
                  value={rsDate}
                  onChange={(e) => setRsDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px] tabular-nums"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="rs-slot" className="block text-[13px] font-semibold text-slate-700">
                    New slot (WAT)
                  </label>
                  <select
                    id="rs-slot"
                    value={rsTime}
                    onChange={(e) => setRsTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] font-mono"
                  >
                    {BUSINESS_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot} {rescheduleOpenSlots.includes(slot) ? '(Open)' : '(Occupied / overlap)'}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="rs-duration" className="block text-[13px] font-semibold text-slate-700">
                    Duration
                  </label>
                  <select
                    id="rs-duration"
                    value={rsDuration}
                    onChange={(e) => setRsDuration(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px]"
                  >
                    <option value={30}>30 minutes</option>
                    <option value={45}>45 minutes</option>
                    <option value={60}>60 minutes</option>
                    <option value={90}>90 minutes</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRescheduleTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13.5px] font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={rsBusy}
                  className="rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
                >
                  {rsBusy ? 'Updating...' : 'Save new slot'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reminder Email Template Preview Modal */}
      {reminderTarget && reminderPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reminder-modal-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h2 id="reminder-modal-title" className="text-[17px] font-bold text-[#081A38]">
                Reminder email template
              </h2>
              <button
                type="button"
                onClick={() => setReminderTarget(null)}
                aria-label="Close reminder preview"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3.5 px-6 py-5 text-[13.5px]">
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2">
                <div className="text-[12px] text-slate-500">To</div>
                <div className="font-medium text-slate-900">
                  {reminderTarget.clientName} &lt;{reminderTarget.clientEmail}&gt;
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2">
                <div className="text-[12px] text-slate-500">Subject</div>
                <div className="font-semibold text-slate-900">{reminderPreview.subject}</div>
              </div>
              <pre className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-4 font-sans text-[13.5px] leading-relaxed text-slate-800 max-h-64 overflow-y-auto">
                {reminderPreview.body}
              </pre>
              <p className="text-[12px] text-slate-500">
                {workspace.health.emailConfigured
                  ? 'Outbound email provider is configured; reminders dispatch automatically before scheduled sessions.'
                  : 'Email provider is not configured in this environment, so copy this template to send manually if needed.'}
              </p>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setReminderTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13.5px] font-medium text-slate-700"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleCopyReminder}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF]"
                >
                  <Copy className="h-4 w-4" />
                  {copied ? 'Copied!' : 'Copy template'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
