import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Info,
  Lightbulb,
  ShieldCheck,
  Users,
  Zap,
} from 'lucide-react';
import type { EnquiryRecord, NavView, WorkspacePayload } from '../types';

interface OverviewViewProps {
  workspace: WorkspacePayload;
  onNavigate: (view: NavView, filter?: string) => void;
  onReview: (enquiry: EnquiryRecord, mode: 'review' | 'takeover') => void;
  onOpenPublicForm?: () => void;
}

function formatRelativeLabel(iso: string): string {
  const created = new Date(iso).getTime();
  if (Number.isNaN(created)) return '—';
  const diffMin = Math.max(0, Math.round((Date.now() - created) / 60000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin} min ago`;
  if (diffMin < 1440) return `${Math.round(diffMin / 60)} hr ago`;
  return `${Math.round(diffMin / 1440)} d ago`;
}

function formatChannelLabel(channel: EnquiryRecord['channel']): { label: string; tone: string } {
  if (channel === 'website_form') {
    return { label: 'Website enquiry', tone: 'bg-[#E5EFFE] text-[#1755B8]' };
  }
  if (channel === 'email') {
    return { label: 'Email', tone: 'bg-[#F1E8FF] text-[#6B21A8]' };
  }
  return { label: 'Manual entry', tone: 'bg-[#E4F7EC] text-[#166534]' };
}

function formatReasonTone(category: EnquiryRecord['category']): { tone: string; icon: React.ReactNode } {
  if (category === 'complaint' || category === 'prompt_injection') {
    return {
      tone: 'bg-[#FEEBEB] text-[#B91C1C]',
      icon: <AlertTriangle className="h-3.5 w-3.5 shrink-0" />,
    };
  }
  if (category === 'pricing_exception') {
    return {
      tone: 'bg-[#FFF3DC] text-[#9A5B00]',
      icon: <AlertTriangle className="h-3.5 w-3.5 shrink-0" />,
    };
  }
  return {
    tone: 'bg-[#E7F0FF] text-[#1D5AC7]',
    icon: <Info className="h-3.5 w-3.5 shrink-0" />,
  };
}

function formatAuditTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function OverviewView({
  workspace,
  onNavigate,
  onReview,
  onOpenPublicForm,
}: OverviewViewProps) {
  const { metrics, enquiries, consultations, auditEvents, health, settings } = workspace;
  const [checklistDismissed, setChecklistDismissed] = React.useState(false);

  const onboardingSteps = [
    {
      id: 'kb',
      label: 'Add & approve knowledge docs',
      done: health.approvedDocsCount > 0,
      actionLabel: 'Open Knowledge Base',
      onClick: () => onNavigate('knowledge'),
    },
    {
      id: 'enq',
      label: 'Submit a live enquiry',
      done: enquiries.length > 0,
      actionLabel: 'Open /enquire',
      onClick: () => (onOpenPublicForm ? onOpenPublicForm() : onNavigate('inbox')),
    },
    {
      id: 'booking',
      label: 'Book a consultation slot',
      done: consultations.length > 0,
      actionLabel: 'Open Consultations',
      onClick: () => onNavigate('consultations'),
    },
    {
      id: 'bench',
      label: 'Run the 60-enquiry benchmark',
      done: Boolean(workspace.latestEvaluation || workspace.latestLiveEvaluation),
      actionLabel: 'Open Automations',
      onClick: () => onNavigate('automations', 'eval'),
    },
  ];
  const completedSteps = onboardingSteps.filter((s) => s.done).length;
  const showOnboarding = !checklistDismissed && completedSteps < onboardingSteps.length;

  const pendingItems = enquiries
    .filter((e) => e.status === 'needs_review' || e.status === 'escalated')
    .slice(0, 5);

  const todayConsultations = consultations
    .filter((c) => c.date === settings.businessDate && c.status !== 'cancelled')
    .sort((a, b) => a.time.localeCompare(b.time))
    .slice(0, 4);

  const recentActivity = auditEvents.slice(0, 4);

  return (
    <div className="space-y-4">
      {showOnboarding && (
        <section
          aria-label="Guided workspace setup"
          className="rounded-2xl border border-[#C9DCFA] bg-[#F5F9FF] px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[15.5px] font-bold text-[#081A38]">
                Getting started checklist ({completedSteps}/{onboardingSteps.length} complete)
              </h2>
              <p className="text-[12.5px] text-slate-600">
                Complete these real workspace actions to activate grounded RAG answers, live KPIs, and evaluation reporting.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setChecklistDismissed(true)}
              className="text-[12.5px] font-semibold text-slate-500 hover:text-slate-800"
            >
              Dismiss
            </button>
          </div>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
            {onboardingSteps.map((step) => (
              <button
                key={step.id}
                type="button"
                onClick={step.onClick}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                  step.done
                    ? 'border-[#C7E6D2] bg-[#EFFAF3] text-[#14532D]'
                    : 'border-slate-200 bg-white text-slate-800 hover:border-[#0B63E5]'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[13px] font-semibold truncate">
                    <CheckCircle2
                      className={`h-4 w-4 shrink-0 ${step.done ? 'text-[#16A34A]' : 'text-slate-300'}`}
                    />
                    <span className="truncate">{step.label}</span>
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-slate-500">
                    {step.done ? 'Completed' : step.actionLabel}
                  </div>
                </div>
                {!step.done && <ArrowRight className="h-3.5 w-3.5 text-[#0B63E5] shrink-0" />}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 4 KPI Summary Cards matching uploaded mockup (Zero-Mock: real DB values only) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5" aria-label="Operations summary metrics">
        {/* Handled automatically */}
        <div className="rounded-2xl border border-[#DCEEE3] bg-[#EFFAF3] px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#0D213F]">
            <CheckCircle2 className="h-[18px] w-[18px] text-[#16A34A] shrink-0" />
            <span>Handled automatically</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-[34px] leading-none font-bold tracking-tight text-[#081A38] tabular-nums">
              {metrics.handledAutomaticallyPct !== null ? `${metrics.handledAutomaticallyPct}%` : '—'}
            </span>
          </div>
          <div className="mt-2 text-[12.5px] font-medium text-slate-600 tabular-nums">
            {metrics.eligibleCasesCount > 0
              ? `${metrics.autoHandledCount} of ${metrics.eligibleCasesCount} eligible cases`
              : 'No enquiries recorded yet'}
          </div>
        </div>

        {/* Needs your decision */}
        <button
          type="button"
          onClick={() => onNavigate('inbox', 'needs_review')}
          className="text-left rounded-2xl border border-[#F3DFBE] bg-[#FFF5E4] px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-[#E8C894] transition-colors"
        >
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#0D213F]">
            <AlertCircle className="h-[18px] w-[18px] text-[#D97706] shrink-0" />
            <span>Needs your decision</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-[34px] leading-none font-bold tracking-tight text-[#081A38] tabular-nums">
              {metrics.needsDecisionCount}
            </span>
          </div>
          <div className="mt-2 text-[12.5px] font-semibold text-[#B45309] tabular-nums">
            {metrics.highPriorityDecisionCount > 0
              ? `${metrics.highPriorityDecisionCount} high priority`
              : 'No pending escalations'}
          </div>
        </button>

        {/* Consultations today */}
        <button
          type="button"
          onClick={() => onNavigate('consultations')}
          className="text-left rounded-2xl border border-[#D8E5F8] bg-[#EEF4FF] px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-[#B9D0F5] transition-colors"
        >
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#0D213F]">
            <Calendar className="h-[18px] w-[18px] text-[#1D6CE0] shrink-0" />
            <span>Consultations today</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-[34px] leading-none font-bold tracking-tight text-[#081A38] tabular-nums">
              {metrics.consultationsTodayCount}
            </span>
          </div>
          <div className="mt-2 text-[12.5px] font-medium text-slate-600 tabular-nums">
            {metrics.nextConsultationTime ? `Next: ${metrics.nextConsultationTime}` : 'No sessions scheduled today'}
          </div>
        </button>

        {/* Follow-ups on time */}
        <button
          type="button"
          onClick={() => onNavigate('followups')}
          className="text-left rounded-2xl border border-[#DCEEE3] bg-[#EFFAF3] px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-[#BDE0CB] transition-colors"
        >
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#0D213F]">
            <CheckCircle2 className="h-[18px] w-[18px] text-[#16A34A] shrink-0" />
            <span>Follow-ups on time</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-[34px] leading-none font-bold tracking-tight text-[#081A38] tabular-nums">
              {metrics.followUpsOnTimePct !== null ? `${metrics.followUpsOnTimePct}%` : '—'}
            </span>
          </div>
          <div className="mt-2 text-[12.5px] font-medium text-slate-600 tabular-nums">
            {metrics.followUpsDueTotal > 0
              ? `${metrics.followUpsOnTimeCount} of ${metrics.followUpsDueTotal} due`
              : 'No follow-ups scheduled yet'}
          </div>
        </button>
      </section>

      {/* Main 2-column grid */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.72fr)_minmax(310px,1fr)] gap-4 items-stretch">
        {/* Left Focal Card: Founder attention */}
        <section className="flex flex-col rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-[#0D213F]" />
              <h2 className="text-[18px] font-bold tracking-tight text-[#081A38]">
                Founder attention
              </h2>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FFEEDB] px-3 py-1 text-[12.5px] font-semibold text-[#9A4300] tabular-nums">
              <AlertCircle className="h-3.5 w-3.5 text-[#D94826]" />
              {metrics.needsDecisionCount} {metrics.needsDecisionCount === 1 ? 'item' : 'items'}
            </span>
          </div>

          {pendingItems.length === 0 ? (
            <div className="flex-1 px-6 py-12 text-center flex flex-col items-center justify-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-[#16A34A]" />
              <h3 className="mt-3 text-[16px] font-semibold text-slate-900">
                {enquiries.length === 0 ? 'No enquiries recorded yet' : 'All caught up'}
              </h3>
              <p className="mt-1 text-[14px] text-slate-500 max-w-md">
                {enquiries.length === 0
                  ? 'Submit a real enquiry in the Inbox or connect your public web form to see live LangGraph triage, escalations, and approvals.'
                  : 'No enquiries currently require founder approval. Routine enquiries are handled according to your Autonomy Dial.'}
              </p>
              <button
                type="button"
                onClick={() => onNavigate('inbox')}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF]"
              >
                Open Inbox
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="flex-1 divide-y divide-slate-100 flex flex-col justify-between">
              {pendingItems.map((item) => {
                const channelMeta = formatChannelLabel(item.channel);
                const reasonMeta = formatReasonTone(item.category);
                return (
                  <article
                    key={item.id}
                    className="grid grid-cols-1 md:grid-cols-[118px_minmax(0,1fr)_156px] gap-3.5 px-5 py-3.5 items-center"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[12px] font-medium text-slate-500 tabular-nums">
                        <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span>{formatRelativeLabel(item.createdAt)}</span>
                      </div>
                      <span
                        className={`inline-block rounded-lg px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap ${channelMeta.tone}`}
                      >
                        {channelMeta.label}
                      </span>
                    </div>

                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-bold text-[#081A38]">
                          {item.clientName}
                        </h3>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${reasonMeta.tone}`}
                        >
                          {reasonMeta.icon}
                          {item.reasonBadge}
                        </span>
                      </div>
                      <p className="text-[13.5px] text-slate-700 leading-snug line-clamp-2">
                        {item.message}
                      </p>
                      <div className="flex items-start gap-2 rounded-xl bg-[#EAF2FF] px-3 py-2 text-[12.5px] leading-snug text-slate-800">
                        <Lightbulb className="h-3.5 w-3.5 text-[#1264D6] shrink-0 mt-0.5" />
                        <span>
                          <strong className="font-semibold text-[#0B4DA2]">AI recommendation: </strong>
                          {item.aiRecommendation}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-row md:flex-col gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onReview(item, 'review')}
                        className="flex-1 md:w-full rounded-lg bg-[#0B63E5] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#0952BF] transition-colors whitespace-nowrap"
                      >
                        Review &amp; approve
                      </button>
                      <button
                        type="button"
                        onClick={() => onReview(item, 'takeover')}
                        className="flex-1 md:w-full rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-[13px] font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
                      >
                        Take over
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Right stacked rail */}
        <div className="flex flex-col justify-between gap-3.5">
          {/* Today's consultations */}
          <section className="rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="h-[18px] w-[18px] text-[#0D213F]" />
                <h2 className="text-[16px] font-bold text-[#081A38]">
                  Today&apos;s consultations
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('consultations')}
                className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#0B63E5] hover:text-[#084CB3] whitespace-nowrap"
              >
                View calendar
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-2.5 space-y-2">
              {todayConsultations.length === 0 ? (
                <p className="text-[13px] text-slate-500 py-1.5">No consultations booked for today.</p>
              ) : (
                todayConsultations.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 text-[13px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="rounded-md bg-[#EBF2FF] px-2 py-0.5 font-mono text-[12px] font-semibold text-[#1755B8] tabular-nums shrink-0">
                        {c.time}
                      </span>
                      <span className="truncate text-slate-800">
                        <strong className="font-semibold text-[#081A38]">{c.clientName}</strong>
                        <span className="mx-1.5 text-slate-400">·</span>
                        <span className="text-slate-600">{c.title}</span>
                      </span>
                    </div>
                    <span
                      className={`shrink-0 text-[12px] font-semibold whitespace-nowrap ${
                        c.status === 'on_track' ? 'text-[#15803D]' : 'text-[#1D6CE0]'
                      }`}
                    >
                      {c.status === 'on_track' ? 'On track' : 'Upcoming'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Client pipeline */}
          <section className="rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="flex items-center gap-2">
              <Users className="h-[18px] w-[18px] text-[#0D213F]" />
              <h2 className="text-[16px] font-bold text-[#081A38]">
                Client pipeline
              </h2>
            </div>
            <div className="mt-2 divide-y divide-slate-100">
              {[
                { label: 'New enquiries', count: metrics.pipeline.newEnquiries, filter: 'new_enquiry' },
                { label: 'Consultation booked', count: metrics.pipeline.consultationBooked, filter: 'consultation_booked' },
                { label: 'Awaiting follow-up', count: metrics.pipeline.awaitingFollowUp, filter: 'awaiting_followup' },
                { label: 'Active clients', count: metrics.pipeline.activeClients, filter: 'active_client' },
              ].map((row) => (
                <button
                  key={row.filter}
                  type="button"
                  onClick={() => onNavigate('clients', row.filter)}
                  className="flex w-full items-center justify-between py-2 text-[13.5px] hover:bg-slate-50/80 -mx-2 px-2 rounded-lg transition-colors"
                >
                  <span className="font-medium text-slate-800">{row.label}</span>
                  <span className="flex items-center gap-1.5 font-bold text-[#081A38] tabular-nums">
                    {row.count}
                    <ChevronRight className="h-4 w-4 text-slate-400" />
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* Automation activity */}
          <section className="rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className="h-[18px] w-[18px] text-[#0D213F]" />
                <h2 className="text-[16px] font-bold text-[#081A38]">
                  Automation activity
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('automations', 'logs')}
                className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#0B63E5] hover:text-[#084CB3] whitespace-nowrap"
              >
                View activity log
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {recentActivity.length === 0 ? (
              <p className="mt-2.5 text-[13px] text-slate-500 py-1">No automation events logged yet.</p>
            ) : (
              <ul className="mt-2.5 space-y-2">
                {recentActivity.map((ev) => (
                  <li key={ev.id} className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="h-4 w-4 text-[#16A34A] shrink-0" />
                      <span className="truncate text-slate-700">{ev.summary}</span>
                    </span>
                    <span className="shrink-0 text-[12px] font-medium text-slate-500 tabular-nums">
                      {formatAuditTime(ev.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* Bottom Automation Health bar matching mockup */}
      <section className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[13px] min-w-0">
          <span className="inline-flex items-center gap-2 font-bold text-[#081A38] whitespace-nowrap">
            <ShieldCheck className="h-[18px] w-[18px] text-[#16A34A] shrink-0" />
            Automation health
          </span>
          <span className="text-slate-200 hidden sm:inline" aria-hidden="true">|</span>
          <span className="font-medium text-slate-700 whitespace-nowrap">
            Email: {health.emailConfigured ? 'configured' : 'not configured'}
          </span>
          <span className="text-slate-200 hidden md:inline" aria-hidden="true">|</span>
          <span className="font-medium text-slate-700 whitespace-nowrap">
            Calendar: internal live
          </span>
          <span className="text-slate-200 hidden md:inline" aria-hidden="true">|</span>
          <span className="font-medium text-slate-700 tabular-nums whitespace-nowrap">
            KB: {health.approvedDocsCount} approved indexed
          </span>
          <span className="text-slate-200 hidden lg:inline" aria-hidden="true">|</span>
          <span className="font-medium text-slate-700 whitespace-nowrap">
            DB: {health.databaseMode === 'neon_postgres' ? 'Neon PostgreSQL' : 'Local empty store'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('automations')}
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#0B63E5] hover:text-[#084CB3] whitespace-nowrap shrink-0"
        >
          Manage automations
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </section>

      <p className="flex items-center gap-1.5 text-[12.5px] text-slate-500 px-1">
        <Info className="h-3.5 w-3.5 text-slate-400 shrink-0" />
        <span>
          {health.databaseMode === 'neon_postgres'
            ? `Live Neon PostgreSQL (${health.pgvectorEnabled ? 'pgvector enabled' : 'relational mode'}) · AI-drafted actions follow your Autonomy Dial.`
            : 'No mock data loaded · Set DATABASE_URL in Secrets to connect Neon PostgreSQL.'}
        </span>
      </p>
    </div>
  );
}
