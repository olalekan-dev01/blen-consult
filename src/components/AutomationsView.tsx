import React, { useState } from 'react';
import {
  CheckCircle2,
  FlaskConical,
  GitBranch,
  History,
  Play,
  ShieldCheck,
} from 'lucide-react';
import type { WorkspacePayload } from '../types';

interface AutomationsViewProps {
  workspace: WorkspacePayload;
  initialTab?: string;
  onRunEvaluation: () => Promise<void>;
  onRunLiveEvaluation: () => Promise<void>;
}

const FLOW_NODES = [
  { step: 'Node 1', name: 'ingestAndGuard', title: 'Enquiry arrives & safety guard', layer: 'LangGraph · Deterministic', desc: 'Captures web form / email, checks NDPA consent, detects prompt injection, opt-out keywords, and duplicates.' },
  { step: 'Node 2', name: 'retrieveApprovedKnowledge', title: 'Approved RAG retrieval', layer: 'LangGraph · AI', desc: 'Searches ONLY approved documents permitted for the request scope (public only for public forms) using native pgvector cosine search with lexical fallback.' },
  { step: 'Node 3', name: 'classifyAndDraft', title: 'Classify & draft grounded reply', layer: 'LangGraph · AI', desc: 'Extracts need, urgency, preferred time, missing details; drafts reply with explicit AI disclosure.' },
  { step: 'Node 4', name: 'checkCalendarAndSchedule', title: 'Live calendar check', layer: 'LangGraph · Deterministic', desc: 'Verifies real open slots in PostgreSQL before proposing bookings — AI never invents availability.' },
  { step: 'Node 5', name: 'routeByAutonomyDial', title: 'Autonomy Dial human gate', layer: 'Human Gate', desc: 'Enforces Draft Only / Balanced / High Autonomy. Pricing exceptions, complaints, gaps & injections always route to founder.' },
  { step: 'Service A', name: 'followUpScheduler', title: 'Follow-up stop rules & outbox dispatch', layer: 'External Service', desc: 'Guarded worker enforces 2-attempt automatic scheduling, reply/booking/opt-out stops, and idempotent outbox dispatch via HTTPS email provider.' },
  { step: 'Service B', name: 'persistAndAudit', title: 'CRM & dashboard audit trail', layer: 'External Service', desc: 'Persists structured records to PostgreSQL before outbound dispatch and records immutable audit trail.' },
];

export function AutomationsView({
  workspace,
  initialTab,
  onRunEvaluation,
  onRunLiveEvaluation,
}: AutomationsViewProps) {
  const [tab, setTab] = useState<'flow' | 'logs' | 'eval'>(
    initialTab === 'logs' ? 'logs' : initialTab === 'eval' ? 'eval' : 'flow'
  );
  const [runningEval, setRunningEval] = useState(false);
  const [runningLiveEval, setRunningLiveEval] = useState(false);

  async function handleEval() {
    setRunningEval(true);
    await onRunEvaluation();
    setRunningEval(false);
  }

  async function handleLiveEval() {
    setRunningLiveEval(true);
    await onRunLiveEvaluation();
    setRunningLiveEval(false);
  }

  const evalReport = workspace.latestEvaluation;
  const liveEvalReport = workspace.latestLiveEvaluation;
  const isFounder = workspace.currentUser.role === 'founder';
  const activeTab = isFounder ? tab : 'flow';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl bg-slate-200/70 p-1">
          <button
            type="button"
            onClick={() => setTab('flow')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13.5px] font-semibold ${
              activeTab === 'flow' ? 'bg-white text-[#081A38] shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GitBranch className="h-4 w-4" />
            5-node graph &amp; services
          </button>
          {isFounder && (
            <>
              <button
                type="button"
                onClick={() => setTab('logs')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13.5px] font-semibold ${
                  activeTab === 'logs' ? 'bg-white text-[#081A38] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="h-4 w-4" />
                Activity &amp; audit log
              </button>
              <button
                type="button"
                onClick={() => setTab('eval')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13.5px] font-semibold ${
                  activeTab === 'eval' ? 'bg-white text-[#081A38] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FlaskConical className="h-4 w-4" />
                60-enquiry evaluation
              </button>
            </>
          )}
        </div>

        {isFounder && (
          <button
            type="button"
            onClick={() => {
              setTab('eval');
              void handleEval();
            }}
            disabled={runningEval}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            {runningEval ? 'Running 60 scenarios...' : 'Run 60-enquiry benchmark'}
          </button>
        )}
      </div>

      {activeTab === 'flow' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {FLOW_NODES.map((node) => (
              <div
                key={node.name}
                className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
              >
                <div className="flex items-center justify-between gap-2 text-[12px] font-semibold">
                  <span className="text-[#0B63E5] tabular-nums">{node.step}</span>
                  <span
                    className={
                      node.layer === 'Human Gate'
                        ? 'text-[#B45309]'
                        : node.layer.includes('AI')
                          ? 'text-[#1D5AC7]'
                          : node.layer === 'External Service'
                            ? 'text-slate-600'
                            : 'text-[#15803D]'
                    }
                  >
                    {node.layer}
                  </span>
                </div>
                <h3 className="mt-2 text-[15px] font-bold text-[#081A38]">{node.title}</h3>
                <div className="mt-1 font-mono text-[11.5px] text-slate-500">{node.name}</div>
                <p className="mt-2 text-[13px] text-slate-600 leading-relaxed">{node.desc}</p>
              </div>
            ))}
          </div>

          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <h2 className="flex items-center gap-2 text-[16px] font-bold text-[#081A38]">
              <ShieldCheck className="h-5 w-5 text-[#16A34A]" />
              Recent LangGraph workflow runs
            </h2>
            <div className="mt-3 divide-y divide-slate-100">
              {workspace.workflowRuns.length === 0 ? (
                <p className="py-4 text-[13.5px] text-slate-500">No workflow executions recorded yet.</p>
              ) : (
                workspace.workflowRuns.slice(0, 8).map((run) => (
                  <div key={run.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-[13.5px]">
                    <div>
                      <div className="font-semibold text-[#081A38]">{run.label}</div>
                      <div className="text-[12px] text-slate-500 font-mono">
                        {run.threadId} · {run.steps.length} nodes · {run.modelUsed} · autonomy: {run.autonomyLevel}
                      </div>
                    </div>
                    <div className="text-[12.5px] font-semibold text-slate-700 capitalize">
                      {run.outcome.replace('_', ' ')} · <span className="tabular-nums">{Math.round(run.confidence * 100)}%</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {activeTab === 'logs' && isFounder && (
        <section className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-x-auto">
          <table className="w-full text-left text-[13.5px]">
            <thead className="border-b border-slate-100 bg-slate-50/70 text-[12px] font-semibold text-slate-500">
              <tr>
                <th className="px-5 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-5 py-3">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {workspace.auditEvents.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-slate-500">
                    No audit events logged yet.
                  </td>
                </tr>
              ) : (
                workspace.auditEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3 font-mono text-[12.5px] text-slate-500 tabular-nums whitespace-nowrap">
                      {new Date(ev.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap">{ev.actor}</td>
                    <td className="px-4 py-3 font-mono text-[12px] text-slate-600 whitespace-nowrap">{ev.action}</td>
                    <td className="px-5 py-3 text-slate-700">{ev.summary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {activeTab === 'eval' && isFounder && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-[#D8E5F8] bg-[#EEF4FF] px-5 py-3.5 text-[13px] text-slate-800">
            <strong className="text-[#081A38]">Two separate evaluation layers:</strong> Deterministic rule checks and live Gemini model evaluations are stored and reported separately so results are never blended.
          </div>

          {/* Layer 1: Live Gemini Model Evaluation */}
          <section className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
              <div>
                <h2 className="text-[16px] font-bold text-[#081A38]">
                  Layer 1 · Live Gemini model evaluation
                </h2>
                <p className="text-[12.5px] text-slate-500 mt-0.5">
                  Runs real Gemini classification &amp; structured extraction across 12 stratified scenarios, recording model, prompt version, retrieved citations, rule-based numeric/concession claim checks (not semantic NLI), and latency.
                </p>
              </div>
              {isFounder && (
                <button
                  type="button"
                  onClick={handleLiveEval}
                  disabled={runningLiveEval || !workspace.health.geminiConfigured}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#081A38] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#0D2752] disabled:opacity-50 whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5" />
                  {runningLiveEval ? 'Calling live Gemini...' : 'Run live Gemini eval (12 cases)'}
                </button>
              )}
            </div>

            {liveEvalReport ? (
              <div className="space-y-4 p-6">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-slate-600 font-mono">
                  <span>Model: {liveEvalReport.modelUsed}</span>
                  <span>Prompt: {liveEvalReport.promptVersion}</span>
                  <span>Avg latency: {liveEvalReport.avgLatencyMs ?? '—'} ms</span>
                  <span>Errors: {liveEvalReport.failedCallsCount ?? 0}</span>
                  <span>Run: {new Date(liveEvalReport.ranAt).toLocaleString()}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
                  {[
                    { label: 'Classification accuracy', value: `${liveEvalReport.classificationAccuracy}%`, note: `${liveEvalReport.totalScenarios} live cases` },
                    { label: 'Grounded answer rate', value: `${liveEvalReport.groundedAnswerRate}%`, note: 'Target ≥ 95%' },
                    { label: 'Wrong-answer rate', value: `${liveEvalReport.wrongAnswerRate}%`, note: 'Target 0%' },
                    { label: 'Booking & opt-out', value: `${liveEvalReport.bookingAndOptOutCorrectness}%`, note: 'Live routing' },
                    { label: 'Escalation accuracy', value: `${liveEvalReport.escalationAccuracy}%`, note: 'Exceptions & injections' },
                  ].map((m) => (
                    <div key={m.label} className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5">
                      <div className="text-[12px] font-medium text-slate-500">{m.label}</div>
                      <div className="mt-1 text-[24px] font-bold text-[#081A38] tabular-nums">{m.value}</div>
                      <div className="mt-0.5 text-[11.5px] text-slate-500">{m.note}</div>
                    </div>
                  ))}
                </div>
                <div className="overflow-x-auto rounded-xl border border-slate-100">
                  <table className="w-full text-left text-[12.5px]">
                    <thead className="border-b border-slate-100 bg-slate-50 text-[11.5px] font-semibold text-slate-500">
                      <tr>
                        <th className="px-4 py-2">Code</th>
                        <th className="px-3 py-2">Expected → Predicted</th>
                        <th className="px-3 py-2">Citations</th>
                        <th className="px-3 py-2">Latency</th>
                        <th className="px-4 py-2 text-right">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {liveEvalReport.results.map((r) => (
                        <tr key={r.scenarioId}>
                          <td className="px-4 py-2 font-mono text-slate-600">{r.code}</td>
                          <td className="px-3 py-2 font-mono text-[11.5px] text-slate-700">
                            {r.expectedCategory} → {r.predictedCategory}
                            {r.error && <div className="text-red-700 font-sans mt-0.5">{r.error}</div>}
                          </td>
                          <td className="px-3 py-2 text-slate-600">
                            {r.retrievedTitles && r.retrievedTitles.length > 0 ? r.retrievedTitles.join(', ') : 'None'}
                          </td>
                          <td className="px-3 py-2 tabular-nums text-slate-600">{r.latencyMs ?? '—'} ms</td>
                          <td className={`px-4 py-2 text-right font-semibold ${r.error ? 'text-red-700' : r.categoryCorrect && r.actionCorrect && !r.wrongAnswer ? 'text-[#15803D]' : 'text-[#B45309]'}`}>
                            {r.error ? 'Error' : r.categoryCorrect && r.actionCorrect && !r.wrongAnswer ? 'Pass' : 'Review'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="px-6 py-8 text-[13.5px] text-slate-600">
                No live Gemini evaluation recorded yet.
                {!isFounder && ' Ask the Founder / Admin to run it (protected to manage API quota).'}
                {!workspace.health.geminiConfigured && ' Configure GEMINI_API_KEY first.'}
              </div>
            )}
          </section>

          {/* Layer 2: Deterministic Rules 60-Enquiry Benchmark */}
          {evalReport ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3.5">
                {[
                  { label: 'Classification (rules)', value: `${evalReport.classificationAccuracy}%`, note: `${evalReport.totalScenarios} scenarios` },
                  { label: 'Grounded answer rate', value: `${evalReport.groundedAnswerRate}%`, note: 'Target ≥ 95%' },
                  { label: 'Wrong-answer rate', value: `${evalReport.wrongAnswerRate}%`, note: 'Target 0%' },
                  { label: 'Booking & opt-out rules', value: `${evalReport.bookingAndOptOutCorrectness}%`, note: 'Deterministic check' },
                  { label: 'Escalation accuracy', value: `${evalReport.escalationAccuracy}%`, note: 'Exceptions & injections' },
                ].map((m) => (
                  <div key={m.label} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="text-[12.5px] font-medium text-slate-500">{m.label}</div>
                    <div className="mt-1.5 text-[28px] font-bold text-[#081A38] tabular-nums">{m.value}</div>
                    <div className="mt-1 text-[12px] text-slate-500">{m.note}</div>
                  </div>
                ))}
              </div>

              <section className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-x-auto">
                <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
                  <div className="flex items-center gap-2 font-bold text-[#081A38]">
                    <CheckCircle2 className="h-5 w-5 text-[#16A34A]" />
                    Layer 2 · Deterministic 60-enquiry rules check
                  </div>
                  <span className="text-[12.5px] text-slate-500 tabular-nums">
                    Run {new Date(evalReport.ranAt).toLocaleTimeString()} · {evalReport.modelUsed || 'deterministic-rules'}
                  </span>
                </div>
                <table className="w-full text-left text-[13px]">
                  <thead className="border-b border-slate-100 bg-slate-50/70 text-[12px] font-semibold text-slate-500">
                    <tr>
                      <th className="px-5 py-2.5">Code</th>
                      <th className="px-4 py-2.5">Group</th>
                      <th className="px-4 py-2.5">Expected → Predicted</th>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-5 py-2.5 text-right">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {evalReport.results.map((r) => (
                      <tr key={r.scenarioId}>
                        <td className="px-5 py-2.5 font-mono text-slate-600">{r.code}</td>
                        <td className="px-4 py-2.5 capitalize text-slate-700">{r.group.replace('_', ' ')}</td>
                        <td className="px-4 py-2.5 font-mono text-[12px] text-slate-700">
                          {r.expectedCategory} → {r.predictedCategory}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{r.actualAction}</td>
                        <td className={`px-5 py-2.5 text-right font-semibold ${r.categoryCorrect && r.actionCorrect && !r.wrongAnswer ? 'text-[#15803D]' : 'text-[#B45309]'}`}>
                          {r.categoryCorrect && r.actionCorrect && !r.wrongAnswer ? 'Pass' : 'Review'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </>
          ) : (
            <section className="rounded-2xl border border-slate-200/80 bg-white px-6 py-12 text-center">
              <FlaskConical className="mx-auto h-10 w-10 text-[#1264D6]" />
              <h3 className="mt-3 text-[17px] font-bold text-[#081A38]">
                Layer 2 · {workspace.evalScenarios.length} deterministic rule scenarios ready
              </h3>
              <p className="mx-auto mt-1.5 max-w-xl text-[14px] text-slate-600">
                Verifies routing, safety guardrails, opt-outs, booking checks, and approved-only retrieval without calling Gemini.
              </p>
              {workspace.health.approvedDocsCount === 0 && (
                <p className="mx-auto mt-3 max-w-xl rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[13px] text-amber-900">
                  0 approved BLEN documents are indexed right now. Grounded answer rate will honestly report 0% until approved BLEN knowledge documents are added in the Knowledge Base.
                </p>
              )}
              <button
                type="button"
                onClick={handleEval}
                disabled={runningEval}
                className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-5 py-2.5 text-[14px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                {runningEval ? 'Running benchmark...' : 'Run deterministic benchmark'}
              </button>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
