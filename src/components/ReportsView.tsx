import React, { useState } from 'react';
import { BarChart3, CheckCircle2, Download, Printer, Save } from 'lucide-react';
import type { BaselineMetrics, WorkspacePayload } from '../types';

interface ReportsViewProps {
  workspace: WorkspacePayload;
  onSaveBaseline: (patch: Partial<BaselineMetrics>) => Promise<void>;
}

function fmtPct(value: number | null): string {
  return value === null ? '—' : `${value}%`;
}

function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  return `"${raw.replace(/"/g, '""')}"`;
}

export function ReportsView({ workspace, onSaveBaseline }: ReportsViewProps) {
  const { metrics, baseline, currentUser, latestEvaluation, latestLiveEvaluation } = workspace;
  const isFounder = currentUser.role === 'founder';

  const [adminHours, setAdminHours] = useState(
    baseline.founderAdminHoursPerWeek !== null ? String(baseline.founderAdminHoursPerWeek) : ''
  );
  const [manualReplies, setManualReplies] = useState(
    baseline.pctRepliesUnder5Min !== null ? String(baseline.pctRepliesUnder5Min) : ''
  );
  const [manualBookings, setManualBookings] = useState(
    baseline.pctBookingsWithoutManualSteps !== null ? String(baseline.pctBookingsWithoutManualSteps) : ''
  );
  const [validated, setValidated] = useState(baseline.validatedWithFounder);
  const [notes, setNotes] = useState(baseline.notes);
  const [saving, setSaving] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!isFounder) return;
    setSaving(true);
    await onSaveBaseline({
      founderAdminHoursPerWeek: adminHours.trim() === '' ? null : Number(adminHours),
      pctRepliesUnder5Min: manualReplies.trim() === '' ? null : Number(manualReplies),
      pctBookingsWithoutManualSteps: manualBookings.trim() === '' ? null : Number(manualBookings),
      validatedWithFounder: validated,
      notes,
    });
    setSaving(false);
  }

  function handleDownloadCsv() {
    const rows: Array<Array<string | number | null | undefined>> = [
      ['Section', 'Metric', 'Current Value', 'Baseline', 'Target', 'Notes'],
      ['Priority KPI', 'First replies <= 5 min', fmtPct(metrics.reports.pctRepliesUnder5Min), baseline.pctRepliesUnder5Min !== null ? `${baseline.pctRepliesUnder5Min}%` : 'Pending', '>= 90%', metrics.reports.medianFirstResponseMinutes !== null ? `Median ${metrics.reports.medianFirstResponseMinutes} min` : 'No replies yet'],
      ['Priority KPI', 'Automated bookings', fmtPct(metrics.reports.pctBookingsWithoutManualSteps), baseline.pctBookingsWithoutManualSteps !== null ? `${baseline.pctBookingsWithoutManualSteps}%` : 'Pending', '>= 70%', `${workspace.consultations.length} total consultation(s)`],
      ['Priority KPI', 'Founder admin baseline (hrs/wk)', baseline.founderAdminHoursPerWeek ?? '—', baseline.validatedWithFounder ? 'Validated' : 'Pending', '>= 50% less', baseline.notes],
      ['Priority KPI', 'KB-grounded answers', fmtPct(metrics.reports.kbSupportedAnswerPct), baseline.kbAnswerAccuracyPct !== null ? `${baseline.kbAnswerAccuracyPct}%` : '60-enquiry benchmark', '>= 95%', `${workspace.health.approvedDocsCount} approved docs indexed`],
      ['Operational', 'Follow-up completion rate', fmtPct(metrics.reports.followUpCompletionPct), '', '', ''],
      ['Operational', 'Lead-to-consultation conversion', fmtPct(metrics.reports.leadConversionPct), '', '', ''],
      ['Operational', 'Record completeness rate', fmtPct(metrics.reports.recordCompletenessPct), '', '', ''],
      ['Operational', 'Workflow success rate', fmtPct(metrics.reports.workflowSuccessPct), '', '', ''],
      ['Operational', 'Human escalation rate', fmtPct(metrics.reports.humanEscalationPct), '', '', ''],
      ['Operational', 'Opt-out compliance rate', fmtPct(metrics.reports.optOutCompliancePct), '', '', ''],
    ];

    if (latestEvaluation) {
      rows.push(
        ['Deterministic Benchmark', 'Classification accuracy', `${latestEvaluation.classificationAccuracy}%`, '', '', `${latestEvaluation.totalScenarios} scenarios (${latestEvaluation.ranAt})`],
        ['Deterministic Benchmark', 'Grounded answer rate', `${latestEvaluation.groundedAnswerRate}%`, '', '>= 95%', ''],
        ['Deterministic Benchmark', 'Wrong-answer rate', `${latestEvaluation.wrongAnswerRate}%`, '', '0%', ''],
        ['Deterministic Benchmark', 'Booking & opt-out rules', `${latestEvaluation.bookingAndOptOutCorrectness}%`, '', '100%', ''],
        ['Deterministic Benchmark', 'Escalation accuracy', `${latestEvaluation.escalationAccuracy}%`, '', '100%', '']
      );
    }

    if (latestLiveEvaluation) {
      rows.push(
        ['Live Gemini Evaluation', 'Classification accuracy', `${latestLiveEvaluation.classificationAccuracy}%`, '', '', `${latestLiveEvaluation.totalScenarios} cases · ${latestLiveEvaluation.modelUsed || 'gemini'}`],
        ['Live Gemini Evaluation', 'Grounded answer rate', `${latestLiveEvaluation.groundedAnswerRate}%`, '', '', '']
      );
    }

    const csv = rows.map((r) => r.map(csvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `blen-consult-atf-report-${workspace.settings.businessDate}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function handlePrintReport() {
    window.print();
  }

  return (
    <div className="space-y-5">
      {/* Executive export bar (hidden when printing) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] print:hidden">
        <div>
          <div className="text-[14px] font-bold text-[#081A38]">ATF executive report exports</div>
          <div className="text-[12.5px] text-slate-500">
            Export live KPIs, baselines, and latest benchmark results as CSV or printable PDF summary.
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[13px] font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            Download CSV
          </button>
          <button
            type="button"
            onClick={handlePrintReport}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#0952BF]"
          >
            <Printer className="h-4 w-4" />
            Print / Save PDF
          </button>
        </div>
      </div>

      {/* Print-only executive header */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4">
        <h1 className="text-[22px] font-bold text-[#081A38]">BLEN Consult — ATF Executive Operations Report</h1>
        <p className="text-[12px] text-slate-600 mt-1">
          Generated {workspace.settings.businessDate} · Database: {workspace.health.databaseMode} · Approved KB docs: {workspace.health.approvedDocsCount} · Enquiries: {workspace.enquiries.length} · Consultations: {workspace.consultations.length}
        </p>
      </div>

      {/* 4 Priority Indicators from Proposal Section 15 (Zero-Mock: show — until real data exists) */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          {
            title: 'First replies ≤ 5 min',
            current: fmtPct(metrics.reports.pctRepliesUnder5Min),
            baseline: baseline.pctRepliesUnder5Min !== null ? `${baseline.pctRepliesUnder5Min}%` : 'Pending discovery',
            target: '≥ 90%',
            detail:
              metrics.reports.medianFirstResponseMinutes !== null
                ? `Median: ${metrics.reports.medianFirstResponseMinutes} min`
                : 'No replies recorded yet',
          },
          {
            title: 'Automated bookings',
            current: fmtPct(metrics.reports.pctBookingsWithoutManualSteps),
            baseline:
              baseline.pctBookingsWithoutManualSteps !== null
                ? `${baseline.pctBookingsWithoutManualSteps}%`
                : 'Pending discovery',
            target: '≥ 70%',
            detail:
              metrics.reports.pctBookingsWithoutManualSteps !== null
                ? 'Completed without manual step'
                : 'No consultations booked yet',
          },
          {
            title: 'Founder admin baseline',
            current: baseline.founderAdminHoursPerWeek !== null ? `${baseline.founderAdminHoursPerWeek}h` : '—',
            baseline: baseline.validatedWithFounder ? 'Validated with founder' : 'Pending discovery',
            target: '≥ 50% less',
            detail: 'Pilot hours measured after onboarding',
          },
          {
            title: 'KB-grounded answers',
            current: fmtPct(metrics.reports.kbSupportedAnswerPct),
            baseline: baseline.kbAnswerAccuracyPct !== null ? `${baseline.kbAnswerAccuracyPct}%` : '60-enquiry test set',
            target: '≥ 95%',
            detail:
              metrics.reports.kbSupportedAnswerPct !== null
                ? 'Measured on latest benchmark run'
                : 'Run benchmark in Automations',
          },
        ].map((kpi) => (
          <div key={kpi.title} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="text-[13px] font-semibold text-slate-600">{kpi.title}</div>
            <div className="mt-2 text-[34px] font-bold leading-none text-[#081A38] tabular-nums">{kpi.current}</div>
            <div className="mt-3 space-y-1 text-[12.5px] text-slate-600 border-t border-slate-100 pt-2.5">
              <div className="flex justify-between">
                <span>Target</span>
                <span className="font-semibold text-[#15803D]">{kpi.target}</span>
              </div>
              <div className="flex justify-between">
                <span>Baseline</span>
                <span className="font-medium text-slate-800">{kpi.baseline}</span>
              </div>
              <div className="text-slate-500 pt-0.5">{kpi.detail}</div>
            </div>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Baseline validation form */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[17px] font-bold text-[#081A38]">
              BLEN Consult baseline validation
            </h2>
            {baseline.validatedWithFounder && (
              <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#15803D]">
                <CheckCircle2 className="h-4 w-4" />
                Validated
              </span>
            )}
          </div>
          <p className="mt-1 text-[13px] text-slate-500">
            Record manual pre-pilot baselines during the BLEN founder discovery interview to enable accurate before-vs-after reporting.
          </p>
          <form onSubmit={handleSave} className="mt-4 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="bl-replies" className="block text-[12.5px] font-semibold text-slate-700">
                  Replies ≤ 5 min (%)
                </label>
                <input
                  id="bl-replies"
                  type="number"
                  min={0}
                  max={100}
                  disabled={!isFounder}
                  value={manualReplies}
                  onChange={(e) => setManualReplies(e.target.value)}
                  placeholder="Pending"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px] tabular-nums disabled:bg-slate-50"
                />
              </div>
              <div>
                <label htmlFor="bl-bookings" className="block text-[12.5px] font-semibold text-slate-700">
                  Auto bookings (%)
                </label>
                <input
                  id="bl-bookings"
                  type="number"
                  min={0}
                  max={100}
                  disabled={!isFounder}
                  value={manualBookings}
                  onChange={(e) => setManualBookings(e.target.value)}
                  placeholder="Pending"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px] tabular-nums disabled:bg-slate-50"
                />
              </div>
              <div>
                <label htmlFor="bl-hours" className="block text-[12.5px] font-semibold text-slate-700">
                  Founder hrs/wk
                </label>
                <input
                  id="bl-hours"
                  type="number"
                  min={0}
                  max={168}
                  disabled={!isFounder}
                  value={adminHours}
                  onChange={(e) => setAdminHours(e.target.value)}
                  placeholder="Pending"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px] tabular-nums disabled:bg-slate-50"
                />
              </div>
            </div>
            <div>
              <label htmlFor="bl-notes" className="block text-[12.5px] font-semibold text-slate-700">
                Discovery interview notes
              </label>
              <textarea
                id="bl-notes"
                rows={3}
                disabled={!isFounder}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Notes captured from the BLEN Consult founder discovery session..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[13.5px] disabled:bg-slate-50"
              />
            </div>
            <label className="flex items-center gap-2 text-[13px] font-medium text-slate-700">
              <input
                type="checkbox"
                disabled={!isFounder}
                checked={validated}
                onChange={(e) => setValidated(e.target.checked)}
                className="h-4 w-4 accent-[#0B63E5]"
              />
              Confirmed directly with the BLEN Consult founder
            </label>
            {isFounder ? (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50 print:hidden"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Saving...' : 'Save baseline'}
              </button>
            ) : (
              <p className="text-[12.5px] text-slate-500">Only the Founder / Admin can update baseline targets.</p>
            )}
          </form>
        </section>

        {/* Supporting measures */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <h2 className="flex items-center gap-2 text-[17px] font-bold text-[#081A38]">
            <BarChart3 className="h-5 w-5 text-[#1264D6]" />
            Supporting operational indicators
          </h2>
          <dl className="mt-4 divide-y divide-slate-100 text-[14px]">
            {[
              { label: 'Follow-up completion rate', value: fmtPct(metrics.reports.followUpCompletionPct) },
              { label: 'Lead-to-consultation conversion', value: fmtPct(metrics.reports.leadConversionPct) },
              { label: 'Record completeness rate', value: fmtPct(metrics.reports.recordCompletenessPct) },
              { label: 'Workflow success rate', value: fmtPct(metrics.reports.workflowSuccessPct) },
              { label: 'Human escalation rate', value: fmtPct(metrics.reports.humanEscalationPct) },
              { label: 'Opt-out compliance rate', value: fmtPct(metrics.reports.optOutCompliancePct) },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between py-2.5">
                <dt className="text-slate-700">{row.label}</dt>
                <dd className="font-bold text-[#081A38] tabular-nums">{row.value}</dd>
              </div>
            ))}
          </dl>
          {latestEvaluation && (
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-[12.5px] text-slate-700">
              <div className="font-semibold text-[#081A38]">Latest 60-enquiry deterministic benchmark</div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                <span>Classification: <strong>{latestEvaluation.classificationAccuracy}%</strong></span>
                <span>Grounded: <strong>{latestEvaluation.groundedAnswerRate}%</strong></span>
                <span>Wrong-answer: <strong>{latestEvaluation.wrongAnswerRate}%</strong></span>
                <span>Escalation: <strong>{latestEvaluation.escalationAccuracy}%</strong></span>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
