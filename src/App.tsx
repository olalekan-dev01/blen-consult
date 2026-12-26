import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Menu,
  X,
} from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { AuthGate } from './components/AuthGate';
import { PublicEnquiryPage } from './components/PublicEnquiryPage';
import { OverviewView } from './components/OverviewView';
import { InboxView } from './components/InboxView';
import { ClientsView } from './components/ClientsView';
import { ConsultationsView } from './components/ConsultationsView';
import { FollowUpsView } from './components/FollowUpsView';
import { KnowledgeView } from './components/KnowledgeView';
import { AutomationsView } from './components/AutomationsView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { ReviewModal } from './components/ReviewModal';
import type {
  AppSettings,
  AssistantReply,
  AuthStatusPayload,
  BaselineMetrics,
  ConsultationRecord,
  DocApprovalStatus,
  EnquiryChannel,
  EnquiryRecord,
  NavView,
  PipelineStage,
  UserRole,
  WorkspacePayload,
} from './types';

const VIEW_HEADERS: Record<NavView, { kicker: string; title: string; subtitle: string }> = {
  overview: {
    kicker: 'BUSINESS OPERATIONS',
    title: 'Good morning. Here’s what needs your attention.',
    subtitle: 'Routine work is handled automatically. Review exceptions and decisions.',
  },
  inbox: {
    kicker: 'ENQUIRY TRIAGE',
    title: 'Inbox',
    subtitle: 'Capture website and email enquiries through the 5-node LangGraph workflow.',
  },
  clients: {
    kicker: 'CRM RECORDS',
    title: 'Clients & Pipeline',
    subtitle: 'Organised prospect profiles, interaction history, NDPA consent, and opt-out tracking.',
  },
  consultations: {
    kicker: 'SCHEDULING',
    title: 'Consultations',
    subtitle: 'Live deterministic slot checks with conflict prevention and confirmation reminders.',
  },
  followups: {
    kicker: 'OUTREACH AUTOMATION',
    title: 'Follow-ups',
    subtitle: 'Automated follow-ups capped at 2 unanswered messages with instant opt-out suppression.',
  },
  knowledge: {
    kicker: 'RAG KNOWLEDGE SYSTEM',
    title: 'Knowledge Base',
    subtitle: 'Only approved BLEN documents power assistant replies and grounded citations.',
  },
  automations: {
    kicker: 'ORCHESTRATION & EVALUATION',
    title: 'Automations',
    subtitle: 'Stateful LangGraph execution trace, audit log, and 60-enquiry evaluation benchmark.',
  },
  reports: {
    kicker: 'MEASURED IMPACT',
    title: 'Reports',
    subtitle: 'Track the four priority KPIs against validated BLEN Consult manual baselines.',
  },
  settings: {
    kicker: 'GOVERNANCE & CONTROLS',
    title: 'Settings',
    subtitle: 'Configure the Autonomy Dial, explicit AI disclosure, team access, and NDPA 2023 safeguards.',
  },
};

const VIEW_TO_PATH: Record<NavView, string> = {
  overview: '/dashboard',
  inbox: '/dashboard/inbox',
  clients: '/dashboard/clients',
  consultations: '/dashboard/consultations',
  followups: '/dashboard/follow-ups',
  knowledge: '/dashboard/knowledge-base',
  automations: '/dashboard/automations',
  reports: '/dashboard/reports',
  settings: '/dashboard/settings',
};

function pathToView(rawPath: string): NavView | null {
  const clean = rawPath.replace(/\/+$/, '') || '/';
  if (clean === '/dashboard') return 'overview';
  const entry = (Object.entries(VIEW_TO_PATH) as Array<[NavView, string]>).find(
    ([, target]) => target === clean
  );
  return entry ? entry[0] : null;
}

function isPublicEnquirePath(rawPath: string): boolean {
  const clean = rawPath.replace(/\/+$/, '') || '/';
  return clean === '/enquire';
}

export default function App() {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );
  // Bearer session token is kept strictly in React memory (never localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [needsSetup, setNeedsSetup] = useState<boolean>(false);
  const [setupRequiresToken, setSetupRequiresToken] = useState<boolean>(false);
  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<NavView>(() =>
    typeof window !== 'undefined' ? pathToView(window.location.pathname) ?? 'overview' : 'overview'
  );
  const [viewFilter, setViewFilter] = useState<string | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  const [reviewState, setReviewState] = useState<{
    enquiry: EnquiryRecord;
    mode: 'review' | 'takeover';
  } | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);

  const showToast = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ text, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }, []);

  const authFetch = useCallback(
    async (url: string, init: RequestInit = {}): Promise<Response> => {
      const headers = new Headers(init.headers);
      headers.set('X-Requested-With', 'XMLHttpRequest');
      if (authToken) {
        headers.set('Authorization', `Bearer ${authToken}`);
      }
      const res = await fetch(url, {
        ...init,
        credentials: 'same-origin',
        headers,
      });
      if (res.status === 401) {
        setAuthToken(null);
        setWorkspace(null);
        setNeedsSetup(false);
      }
      return res;
    },
    [authToken]
  );

  const checkAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Unable to reach BLEN Consult server.');
      const status = (await res.json()) as AuthStatusPayload;
      setNeedsSetup(status.needsSetup);
      setSetupRequiresToken(Boolean(status.setupRequiresToken));
      if (status.user) {
        const wsRes = await fetch('/api/workspace', {
          credentials: 'same-origin',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        if (wsRes.ok) {
          const wsPayload = (await wsRes.json()) as WorkspacePayload;
          setWorkspace(wsPayload);
        }
      }
      setError(null);
    } catch (err) {
      setError((err as Error)?.message ?? 'Connection failed.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

  useEffect(() => {
    const onPopState = () => {
      const next = window.location.pathname;
      setPathname(next);
      const matchedView = pathToView(next);
      if (matchedView) {
        setActiveView(matchedView);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigatePath = useCallback((nextPath: string, replace = false) => {
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      if (replace) {
        window.history.replaceState({}, '', nextPath);
      } else {
        window.history.pushState({}, '', nextPath);
      }
    }
    setPathname(nextPath);
  }, []);

  useEffect(() => {
    if (loading || isPublicEnquirePath(pathname)) return;
    if (!workspace) {
      if (pathname === '/' || (!pathToView(pathname) && pathname !== '/login')) {
        navigatePath('/login', true);
      }
      return;
    }
    if (
      workspace.currentUser.role !== 'founder' &&
      (activeView === 'reports' || activeView === 'settings')
    ) {
      setActiveView('overview');
      navigatePath(VIEW_TO_PATH.overview, true);
      return;
    }
    if (pathname === '/' || pathname === '/login' || !pathToView(pathname)) {
      navigatePath(VIEW_TO_PATH[activeView], true);
    }
  }, [activeView, loading, navigatePath, pathname, workspace]);

  function handleAuthSuccess(token: string | null, wsPayload: unknown) {
    const loadedWorkspace = wsPayload as WorkspacePayload;
    setAuthToken(token);
    setWorkspace(loadedWorkspace);
    setNeedsSetup(false);
    let requestedView = pathToView(pathname) ?? 'overview';
    if (
      loadedWorkspace.currentUser.role !== 'founder' &&
      (requestedView === 'reports' || requestedView === 'settings')
    ) {
      requestedView = 'overview';
    }
    setActiveView(requestedView);
    navigatePath(VIEW_TO_PATH[requestedView], true);
    setError(null);
  }

  async function handleSignOut() {
    try {
      const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
      });
    } finally {
      setAuthToken(null);
      setWorkspace(null);
      setReviewState(null);
      setNotificationsOpen(false);
      navigatePath('/login', true);
      void checkAuthStatus();
    }
  }

  function handleNavigate(view: NavView, filter?: string) {
    setActiveView(view);
    setViewFilter(filter);
    setNotificationsOpen(false);
    navigatePath(VIEW_TO_PATH[view]);
  }

  async function handleReviewSubmit(
    action: 'approve_send' | 'take_over' | 'reject' | 'escalate',
    replyText: string
  ) {
    if (!reviewState) return;
    setReviewBusy(true);
    try {
      const res = await authFetch(`/api/enquiries/${encodeURIComponent(reviewState.enquiry.id)}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, replyText }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed.');
      setWorkspace(json.workspace);
      setReviewState(null);
      const msgs: Record<typeof action, string> = {
        approve_send: json.deliveryMessage || 'Reply approved.',
        take_over: 'Taken over by reviewer.',
        reject: 'Draft rejected.',
        escalate: 'Enquiry kept in escalated queue.',
      };
      const isErr =
        action === 'approve_send' &&
        (json.deliveryStatus === 'failed' || json.deliveryStatus === 'uncertain');
      showToast(msgs[action], isErr ? 'err' : 'ok');
    } catch (err) {
      showToast((err as Error)?.message ?? 'Could not complete action.', 'err');
    } finally {
      setReviewBusy(false);
    }
  }

  async function handleSubmitEnquiry(payload: {
    clientName: string;
    clientEmail: string;
    company?: string;
    channel: EnquiryChannel;
    subject: string;
    message: string;
    consentGiven: boolean;
  }): Promise<boolean> {
    try {
      const res = await authFetch('/api/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Submission failed.');
      setWorkspace(json.workspace);
      showToast(`Processed via LangGraph: ${json.enquiry.reasonBadge} → ${json.enquiry.status.replace('_', ' ')}`);
      return true;
    } catch (err) {
      showToast((err as Error)?.message ?? 'Enquiry submission failed.', 'err');
      return false;
    }
  }

  async function handleUpdateClient(
    id: string,
    patch: { optedOut?: boolean; stage?: PipelineStage; notes?: string }
  ) {
    try {
      const res = await authFetch(`/api/clients/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Update failed.');
      setWorkspace(json.workspace);
      showToast(patch.optedOut ? 'Contact marked Do Not Contact.' : 'Client record updated.');
    } catch (err) {
      showToast((err as Error)?.message ?? 'Update failed.', 'err');
    }
  }

  async function handleBookConsultation(payload: {
    clientName: string;
    clientEmail: string;
    title: string;
    date: string;
    time: string;
    durationMinutes: number;
    bookedAutomatically: boolean;
    consentGiven?: boolean;
    notes?: string;
  }): Promise<boolean> {
    try {
      const res = await authFetch('/api/consultations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Booking failed.');
      setWorkspace(json.workspace);
      showToast(`Consultation booked for ${payload.date} at ${payload.time}.`);
      return true;
    } catch (err) {
      showToast((err as Error)?.message ?? 'Booking conflict.', 'err');
      return false;
    }
  }

  async function handleConsultationStatus(id: string, status: ConsultationRecord['status']) {
    try {
      const res = await authFetch(`/api/consultations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Status update failed.');
      setWorkspace(json.workspace);
      showToast(`Consultation marked ${status}.`);
    } catch (err) {
      showToast((err as Error)?.message ?? 'Status update failed.', 'err');
    }
  }

  async function handleRescheduleConsultation(
    id: string,
    payload: { date: string; time: string; durationMinutes: number }
  ): Promise<boolean> {
    try {
      const res = await authFetch(`/api/consultations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Reschedule failed.');
      setWorkspace(json.workspace);
      showToast(`Consultation moved to ${payload.date} at ${payload.time}.`);
      return true;
    } catch (err) {
      showToast((err as Error)?.message ?? 'Reschedule conflict.', 'err');
      return false;
    }
  }

  async function handleFollowUpAction(id: string, action: 'send' | 'mark_replied' | 'opt_out') {
    try {
      const res = await authFetch(`/api/followups/${encodeURIComponent(id)}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed.');
      setWorkspace(json.workspace);
      showToast(
        json.deliveryMessage || json.rule?.reason || 'Follow-up updated.',
        json.deliveryStatus === 'failed' || json.deliveryStatus === 'uncertain' ? 'err' : 'ok'
      );
    } catch (err) {
      showToast((err as Error)?.message ?? 'Follow-up action failed.', 'err');
    }
  }

  async function handleReconcileOutbox(
    id: string,
    payload: {
      resolution: 'confirm_sent' | 'confirm_not_sent_retry' | 'suppress';
      note: string;
      providerId?: string;
    }
  ) {
    try {
      const res = await authFetch(`/api/outbox/${encodeURIComponent(id)}/reconcile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Reconciliation failed.');
      setWorkspace(json.workspace);
      showToast(`Outbox message reconciled (${payload.resolution.replace(/_/g, ' ')}).`);
    } catch (err) {
      showToast((err as Error)?.message ?? 'Outbox reconciliation failed.', 'err');
    }
  }

  async function handleRunFollowUpTick() {
    try {
      const res = await authFetch('/api/followups/tick', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Scheduler failed.');
      setWorkspace(json.workspace);
      const parts = [
        `${json.sent} sent`,
        json.queued ? `${json.queued} queued` : null,
        json.failed ? `${json.failed} failed` : null,
        `${json.stopped} stopped`,
      ].filter(Boolean);
      showToast(
        `Scheduler tick: ${parts.join(', ')}${json.promoted ? ` (${json.promoted} moved to due)` : ''}.`,
        json.failed ? 'err' : 'ok'
      );
    } catch (err) {
      showToast((err as Error)?.message ?? 'Scheduler tick failed.', 'err');
    }
  }

  async function handleAddKnowledgeDoc(payload: {
    title: string;
    source: string;
    category: string;
    owner: string;
    version: string;
    approvalStatus: DocApprovalStatus;
    accessLevel: 'public' | 'internal' | 'founder_only';
    content: string;
  }): Promise<boolean> {
    try {
      const res = await authFetch('/api/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not add document.');
      setWorkspace(json.workspace);
      showToast('Knowledge document saved.');
      return true;
    } catch (err) {
      showToast((err as Error)?.message ?? 'Could not add document.', 'err');
      return false;
    }
  }

  async function handleUpdateKnowledgeStatus(id: string, approvalStatus: DocApprovalStatus) {
    try {
      const res = await authFetch(`/api/knowledge/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approvalStatus }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Update failed.');
      setWorkspace(json.workspace);
      showToast(`Document marked ${approvalStatus}.`);
    } catch (err) {
      showToast((err as Error)?.message ?? 'Update failed.', 'err');
    }
  }

  async function handleEditKnowledgeDoc(
    id: string,
    payload: {
      title: string;
      source: string;
      category: string;
      owner: string;
      version: string;
      approvalStatus: DocApprovalStatus;
      accessLevel: 'public' | 'internal' | 'founder_only';
      content: string;
    }
  ): Promise<boolean> {
    try {
      const res = await authFetch(`/api/knowledge/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not update document.');
      setWorkspace(json.workspace);
      showToast('Knowledge document updated.');
      return true;
    } catch (err) {
      showToast((err as Error)?.message ?? 'Could not update document.', 'err');
      return false;
    }
  }

  async function handleDeleteKnowledgeDoc(id: string) {
    try {
      const res = await authFetch(`/api/knowledge/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not delete document.');
      setWorkspace(json.workspace);
      showToast('Knowledge document deleted.');
    } catch (err) {
      showToast((err as Error)?.message ?? 'Could not delete document.', 'err');
    }
  }

  async function handleBulkImportKnowledgeDocs(
    docs: Array<{
      title: string;
      source: string;
      category: string;
      owner: string;
      version: string;
      approvalStatus: DocApprovalStatus;
      accessLevel: 'public' | 'internal' | 'founder_only';
      content: string;
    }>
  ): Promise<boolean> {
    try {
      const res = await authFetch('/api/knowledge/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ docs }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Bulk import failed.');
      setWorkspace(json.workspace);
      showToast(`Imported ${json.importedCount} knowledge document(s).`);
      return true;
    } catch (err) {
      showToast((err as Error)?.message ?? 'Bulk import failed.', 'err');
      return false;
    }
  }

  async function handleAskAssistant(question: string): Promise<AssistantReply | null> {
    try {
      const res = await authFetch('/api/assistant/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Assistant error.');
      return json as AssistantReply;
    } catch (err) {
      showToast((err as Error)?.message ?? 'Assistant failed.', 'err');
      return null;
    }
  }

  async function handleRunEvaluation() {
    try {
      const res = await authFetch('/api/evaluations/run', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Evaluation failed.');
      setWorkspace(json.workspace);
      showToast(`Deterministic 60-enquiry benchmark complete: ${json.report.groundedAnswerRate}% grounded.`);
    } catch (err) {
      showToast((err as Error)?.message ?? 'Evaluation failed.', 'err');
    }
  }

  async function handleRunLiveEvaluation() {
    try {
      const res = await authFetch('/api/evaluations/run-live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 12 }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Live Gemini evaluation failed.');
      setWorkspace(json.workspace);
      showToast(
        `Live Gemini eval (${json.report.totalScenarios} cases): ${json.report.classificationAccuracy}% classification, avg ${json.report.avgLatencyMs ?? 0}ms.`
      );
    } catch (err) {
      showToast((err as Error)?.message ?? 'Live Gemini evaluation failed.', 'err');
    }
  }

  async function handleSaveSettings(patch: Partial<AppSettings>) {
    try {
      const res = await authFetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not save settings.');
      setWorkspace(json.workspace);
      showToast('Governance settings saved.');
    } catch (err) {
      showToast((err as Error)?.message ?? 'Save failed.', 'err');
    }
  }

  async function handleSaveBaseline(patch: Partial<BaselineMetrics>) {
    try {
      const res = await authFetch('/api/baseline', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not save baseline.');
      setWorkspace(json.workspace);
      showToast('BLEN baseline metrics saved.');
    } catch (err) {
      showToast((err as Error)?.message ?? 'Baseline save failed.', 'err');
    }
  }

  async function handleCreateUser(payload: {
    fullName: string;
    email: string;
    password: string;
    role: UserRole;
  }): Promise<boolean> {
    try {
      const res = await authFetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not create user.');
      setWorkspace(json.workspace);
      showToast(`Added ${payload.role} account for ${payload.fullName}.`);
      return true;
    } catch (err) {
      showToast((err as Error)?.message ?? 'Could not create user.', 'err');
      return false;
    }
  }

  async function handleDeleteUser(id: string) {
    try {
      const res = await authFetch(`/api/users/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not remove user.');
      setWorkspace(json.workspace);
      showToast('Team account removed.');
    } catch (err) {
      showToast((err as Error)?.message ?? 'Could not remove user.', 'err');
    }
  }

  async function handleExportData() {
    try {
      const res = await authFetch('/api/export');
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Export failed.' }));
        throw new Error(err.error || 'Export failed.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'blen-consult-records.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('Records exported as JSON.');
    } catch (err) {
      showToast((err as Error)?.message ?? 'Export failed.', 'err');
    }
  }

  async function handleEnforceRetention() {
    try {
      const res = await authFetch('/api/retention/enforce', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Retention sweep failed.');
      setWorkspace(json.workspace);
      const s = json.sweep;
      const total =
        (s?.enquiriesDeleted ?? 0) +
        (s?.followUpsDeleted ?? 0) +
        (s?.consultationsDeleted ?? 0) +
        (s?.outboundMessagesDeleted ?? 0) +
        (s?.inboundRepliesDeleted ?? 0) +
        (s?.clientsDeleted ?? 0);
      showToast(
        total > 0
          ? `Retention sweep (${s.retentionDays}d): removed ${total} expired operational record(s).`
          : `Retention check complete (${s.retentionDays}d window): no expired records found.`
      );
    } catch (err) {
      showToast((err as Error)?.message ?? 'Retention sweep failed.', 'err');
    }
  }

  async function handlePurgeData() {
    try {
      const res = await authFetch('/api/data/purge', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Purge failed.');
      setWorkspace(json.workspace);
      showToast('Partner & operational records purged per NDPA 2023.');
    } catch (err) {
      showToast((err as Error)?.message ?? 'Purge failed.', 'err');
    }
  }

  if (isPublicEnquirePath(pathname)) {
    return (
      <PublicEnquiryPage
        onGoToPortal={() => navigatePath(workspace ? VIEW_TO_PATH[activeView] : '/login')}
      />
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#081A38] text-slate-200 text-[15px] font-medium">
        Loading BLEN Consult Business Operations...
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F1F5FB] p-6">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-[18px] font-bold text-[#081A38]">Could not connect</h1>
          <p className="mt-2 text-[14px] text-slate-600">{error}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void checkAuthStatus();
            }}
            className="mt-4 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!workspace) {
    return (
      <AuthGate
        needsSetup={needsSetup}
        setupRequiresToken={setupRequiresToken}
        onAuthSuccess={handleAuthSuccess}
        onOpenPublicForm={() => navigatePath('/enquire')}
      />
    );
  }

  const header = VIEW_HEADERS[activeView];
  const pendingAlerts = workspace.enquiries.filter(
    (e) => e.status === 'needs_review' || e.status === 'escalated'
  );
  const formattedDate = new Date(`${workspace.settings.businessDate}T12:00:00Z`).toLocaleDateString(
    'en-GB',
    { day: '2-digit', month: 'short', year: 'numeric' }
  );

  return (
    <div className="min-h-screen flex bg-[#F1F5FB] text-[#081A38]">
      <Sidebar
        activeView={activeView}
        onSelect={(v) => handleNavigate(v)}
        inboxBadgeCount={workspace.metrics.needsDecisionCount}
        currentUser={workspace.currentUser}
        onSignOut={() => void handleSignOut()}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-7 py-4 lg:py-5">
        <header className="mb-4 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden mt-1 rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="text-[11.5px] font-bold tracking-[0.06em] text-slate-500">
                {header.kicker}
              </div>
              <h1 className="mt-0.5 text-[24px] sm:text-[28px] font-bold leading-tight tracking-tight text-[#081A38]">
                {header.title}
              </h1>
              <p className="mt-0.5 text-[14px] sm:text-[14.5px] font-medium text-slate-600">
                {header.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 relative">
            <button
              type="button"
              onClick={() => handleNavigate('consultations')}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[13.5px] font-semibold text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:bg-slate-50 whitespace-nowrap"
            >
              <Calendar className="h-4 w-4 text-slate-500" />
              <span className="tabular-nums">Today, {formattedDate}</span>
              <ChevronDown className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => setNotificationsOpen((prev) => !prev)}
              aria-label={`Notifications (${pendingAlerts.length} pending)`}
              className="relative rounded-xl border border-slate-200 bg-white p-2.5 text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:bg-slate-50"
            >
              <Bell className="h-[19px] w-[19px]" />
              {pendingAlerts.length > 0 && (
                <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-[#E53935] ring-2 ring-white" />
              )}
            </button>

            {notificationsOpen && (
              <div className="absolute right-0 top-12 z-40 w-80 max-w-[90vw] rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <span className="text-[14px] font-bold text-[#081A38]">
                    Pending decisions ({pendingAlerts.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setNotificationsOpen(false)}
                    aria-label="Close notifications"
                    className="rounded p-1 text-slate-400 hover:bg-slate-100"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-2.5 space-y-2 max-h-72 overflow-y-auto">
                  {pendingAlerts.length === 0 ? (
                    <p className="text-[13px] text-slate-500 py-3 text-center">No pending alerts.</p>
                  ) : (
                    pendingAlerts.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setNotificationsOpen(false);
                          setReviewState({ enquiry: item, mode: 'review' });
                        }}
                        className="w-full text-left rounded-xl p-2.5 hover:bg-slate-50 transition-colors"
                      >
                        <div className="text-[13.5px] font-semibold text-[#081A38]">
                          {item.clientName} · {item.reasonBadge}
                        </div>
                        <div className="text-[12px] text-slate-600 line-clamp-1 mt-0.5">{item.message}</div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        {activeView === 'overview' && (
          <OverviewView
            workspace={workspace}
            onNavigate={handleNavigate}
            onReview={(enquiry, mode) => setReviewState({ enquiry, mode })}
            onOpenPublicForm={() => navigatePath('/enquire')}
          />
        )}
        {activeView === 'inbox' && (
          <InboxView
            workspace={workspace}
            initialFilter={viewFilter}
            onReview={(enquiry, mode) => setReviewState({ enquiry, mode })}
            onSubmitEnquiry={handleSubmitEnquiry}
          />
        )}
        {activeView === 'clients' && (
          <ClientsView
            workspace={workspace}
            initialStage={viewFilter}
            onUpdateClient={handleUpdateClient}
          />
        )}
        {activeView === 'consultations' && (
          <ConsultationsView
            workspace={workspace}
            onBook={handleBookConsultation}
            onReschedule={handleRescheduleConsultation}
            onUpdateStatus={handleConsultationStatus}
          />
        )}
        {activeView === 'followups' && (
          <FollowUpsView
            workspace={workspace}
            onAction={handleFollowUpAction}
            onRunTick={handleRunFollowUpTick}
            onReconcileOutbox={handleReconcileOutbox}
          />
        )}
        {activeView === 'knowledge' && (
          <KnowledgeView
            workspace={workspace}
            onAddDoc={handleAddKnowledgeDoc}
            onEditDoc={handleEditKnowledgeDoc}
            onDeleteDoc={handleDeleteKnowledgeDoc}
            onBulkImportDocs={handleBulkImportKnowledgeDocs}
            onUpdateStatus={handleUpdateKnowledgeStatus}
            onAskAssistant={handleAskAssistant}
          />
        )}
        {activeView === 'automations' && (
          <AutomationsView
            workspace={workspace}
            initialTab={viewFilter}
            onRunEvaluation={handleRunEvaluation}
            onRunLiveEvaluation={handleRunLiveEvaluation}
          />
        )}
        {activeView === 'reports' && (
          <ReportsView
            workspace={workspace}
            onSaveBaseline={handleSaveBaseline}
          />
        )}
        {activeView === 'settings' && (
          <SettingsView
            workspace={workspace}
            onSaveSettings={handleSaveSettings}
            onExportData={handleExportData}
            onEnforceRetention={handleEnforceRetention}
            onPurgeData={handlePurgeData}
            onCreateUser={handleCreateUser}
            onDeleteUser={handleDeleteUser}
          />
        )}
      </main>

      <ReviewModal
        enquiry={reviewState?.enquiry ?? null}
        workflowRun={
          reviewState?.enquiry.workflowRunId
            ? workspace.workflowRuns.find((r) => r.id === reviewState.enquiry.workflowRunId)
            : undefined
        }
        initialMode={reviewState?.mode ?? 'review'}
        busy={reviewBusy}
        onClose={() => setReviewState(null)}
        onSubmit={handleReviewSubmit}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl px-4 py-3 text-[13.5px] font-semibold shadow-lg ${
            toast.tone === 'err' ? 'bg-red-700 text-white' : 'bg-[#081A38] text-white'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
