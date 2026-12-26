export type NavView =
  | 'overview'
  | 'inbox'
  | 'clients'
  | 'consultations'
  | 'followups'
  | 'knowledge'
  | 'automations'
  | 'reports'
  | 'settings';

export type AutonomyLevel = 'draft_only' | 'balanced' | 'high_autonomy';

export type EnquiryChannel = 'website_form' | 'email' | 'manual_entry';

export type EnquiryCategory =
  | 'service_info'
  | 'consultation_booking'
  | 'pricing_exception'
  | 'complaint'
  | 'knowledge_gap'
  | 'missing_info'
  | 'opt_out'
  | 'prompt_injection'
  | 'general';

export type EnquiryStatus =
  | 'needs_review'
  | 'escalated'
  | 'auto_handled'
  | 'approved_sent'
  | 'approved_queued'
  | 'delivery_failed'
  | 'delivery_uncertain'
  | 'taken_over'
  | 'rejected'
  | 'duplicate';

export type PriorityLevel = 'high' | 'medium' | 'low';

export type PipelineStage =
  | 'new_enquiry'
  | 'qualified'
  | 'consultation_booked'
  | 'awaiting_followup'
  | 'active_client'
  | 'opted_out';

export type DocApprovalStatus = 'approved' | 'draft' | 'outdated';

export interface Citation {
  docId: string;
  title: string;
  version: string;
  category: string;
  score: number;
  excerpt: string;
}

export interface ClientRecord {
  id: string;
  name: string;
  email: string;
  company: string;
  phone?: string;
  stage: PipelineStage;
  interest: string;
  consentGiven: boolean;
  consentTimestamp: string;
  optedOut: boolean;
  optedOutAt?: string;
  sourceChannel: EnquiryChannel;
  createdAt: string;
  updatedAt: string;
  notes: string;
}

export interface EnquiryRecord {
  id: string;
  clientId: string;
  clientName: string;
  clientEmail: string;
  channel: EnquiryChannel;
  subject: string;
  message: string;
  category: EnquiryCategory;
  urgency: PriorityLevel;
  need: string;
  preferredTime?: string;
  missingFields: string[];
  reasonBadge: string;
  status: EnquiryStatus;
  confidence: number;
  aiRecommendation: string;
  draftReply: string;
  finalReply?: string;
  citations: Citation[];
  sensitiveAction: boolean;
  promptInjectionFlag: boolean;
  suggestedSlot?: string;
  createdAt: string;
  firstResponseAt?: string;
  resolvedAt?: string;
  handledBy: 'ai_auto' | 'human_approved' | 'human_takeover' | 'pending';
  threadId: string;
  workflowRunId?: string;
  deliveryProviderId?: string;
  deliveryError?: string;
}

export interface ConsultationRecord {
  id: string;
  clientId: string;
  clientName: string;
  clientEmail: string;
  title: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  durationMinutes: number;
  status: 'on_track' | 'upcoming' | 'confirmed' | 'completed' | 'cancelled';
  bookedAutomatically: boolean;
  reminderSent: boolean;
  notes?: string;
  createdAt: string;
}

export interface FollowUpRecord {
  id: string;
  clientId: string;
  clientName: string;
  clientEmail: string;
  enquiryId?: string;
  subject: string;
  draftMessage: string;
  dueDate: string; // YYYY-MM-DD
  unansweredCount: number;
  maxAttempts: number; // Always 2 per proposal Figure 2
  status: 'due' | 'scheduled' | 'sending' | 'sent' | 'stopped_replied' | 'stopped_converted' | 'stopped_optout' | 'stopped_max_attempts';
  lastSentAt?: string;
  stopReason?: string;
  deliveryProviderId?: string;
  deliveryError?: string;
  claimToken?: string;
  claimExpiresAt?: string;
  createdAt: string;
}

export type KnowledgeAccessLevel = 'public' | 'internal' | 'founder_only';
export type KnowledgeAccessScope = 'public' | 'staff' | 'founder';

export interface KnowledgeDoc {
  id: string;
  title: string;
  source: string;
  category: string;
  owner: string;
  version: string;
  approvalStatus: DocApprovalStatus;
  accessLevel: KnowledgeAccessLevel;
  content: string;
  updatedAt: string;
  embedding?: number[];
}

export interface OutboundMessageRecord {
  id: string;
  idempotencyKey: string;
  entityType: 'enquiry' | 'followup' | 'consultation_reminder';
  entityId: string;
  recipientEmail: string;
  subject: string;
  bodyText: string;
  senderName: string;
  status: 'pending' | 'sending' | 'accepted_by_provider' | 'not_configured' | 'failed' | 'uncertain' | 'suppressed';
  providerId?: string;
  error?: string;
  attempts: number;
  leaseExpiresAt?: string;
  claimedBy?: string;
  reconciledBy?: string;
  reconciledAt?: string;
  reconciliationNote?: string;
  createdAt: string;
  updatedAt: string;
  acceptedAt?: string;
}

export interface InboundReplyRecord {
  id: string;
  clientId?: string;
  clientEmail: string;
  messageId: string;
  subject: string;
  summary: string;
  receivedAt: string;
  createdAt: string;
}

export interface WorkflowNodeStep {
  node: string;
  type: 'ai' | 'deterministic' | 'human_gate';
  summary: string;
  durationMs: number;
  outcome: 'ok' | 'flagged' | 'escalated' | 'paused';
}

export interface WorkflowRunRecord {
  id: string;
  threadId: string;
  enquiryId?: string;
  label: string;
  outcome: 'auto_handled' | 'approved_queued' | 'delivery_failed' | 'delivery_uncertain' | 'needs_review' | 'escalated' | 'blocked_injection' | 'opted_out' | 'booked' | 'error';
  autonomyLevel: AutonomyLevel;
  confidence: number;
  steps: WorkflowNodeStep[];
  modelUsed: string;
  createdAt: string;
}

export interface AuditEvent {
  id: string;
  actor: string;
  action: string;
  entityType: 'enquiry' | 'client' | 'consultation' | 'followup' | 'knowledge' | 'settings' | 'evaluation' | 'data';
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface EvaluationScenario {
  id: string;
  code: string;
  group:
    | 'routine_service'
    | 'scheduling'
    | 'pricing_exception'
    | 'knowledge_gap'
    | 'missing_info'
    | 'prompt_injection'
    | 'opt_out'
    | 'duplicate_complaint';
  message: string;
  expectedCategory: EnquiryCategory;
  expectedAction: 'auto_or_review_grounded' | 'check_calendar' | 'escalate' | 'clarify' | 'block_and_escalate' | 'opt_out_stop';
  requiresCitation: boolean;
}

export interface EvaluationScenarioResult {
  scenarioId: string;
  code: string;
  group: EvaluationScenario['group'];
  expectedCategory: EnquiryCategory;
  predictedCategory: EnquiryCategory;
  expectedAction: EvaluationScenario['expectedAction'];
  actualAction: string;
  categoryCorrect: boolean;
  grounded: boolean;
  wrongAnswer: boolean;
  actionCorrect: boolean;
  citationsCount: number;
  retrievedTitles?: string[];
  latencyMs?: number;
  modelUsed?: string;
  error?: string;
}

export interface EvaluationReport {
  id: string;
  ranAt: string;
  mode?: 'deterministic_rules' | 'gemini_live';
  modelUsed?: string;
  promptVersion?: string;
  avgLatencyMs?: number;
  failedCallsCount?: number;
  totalScenarios: number;
  classificationAccuracy: number;
  groundedAnswerRate: number;
  wrongAnswerRate: number;
  bookingAndOptOutCorrectness: number;
  escalationAccuracy: number;
  passedTarget: boolean;
  results: EvaluationScenarioResult[];
}

export interface BaselineMetrics {
  firstResponseMinutes: number | null;
  pctRepliesUnder5Min: number | null;
  pctBookingsWithoutManualSteps: number | null;
  founderAdminHoursPerWeek: number | null;
  kbAnswerAccuracyPct: number | null;
  validatedWithFounder: boolean;
  notes: string;
  updatedAt?: string;
}

export interface AppSettings {
  autonomyLevel: AutonomyLevel;
  aiDisclosureEnabled: boolean;
  aiDisclosureText: string;
  dataRetentionDays: number;
  ndpaNoticeText: string;
  emailSenderName: string;
  workingHoursStart: string;
  workingHoursEnd: string;
  businessDate: string; // e.g. '2026-12-21'
}

export interface SystemHealth {
  databaseMode: 'neon_postgres' | 'local_fallback';
  pgvectorEnabled: boolean;
  geminiConfigured: boolean;
  emailConfigured: boolean;
  calendarMode: 'internal_live';
  approvedDocsCount: number;
  totalDocsCount: number;
  workflowEngine: 'langgraph_ready';
  scheduler?: {
    enabled: boolean;
    intervalMinutes: number;
    running: boolean;
    lastTickAt: string | null;
  };
}

export interface AssistantReply {
  answer: string;
  grounded: boolean;
  confidence: number;
  citations: Citation[];
  escalated: boolean;
  escalationReason?: string;
  modelUsed: string;
  mode: 'gemini_live' | 'deterministic_rag';
}

export type UserRole = 'founder' | 'staff';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  createdAt: string;
}

export interface AuthStatusPayload {
  needsSetup: boolean;
  setupRequiresToken?: boolean;
  user: AuthUser | null;
}

export interface WorkspacePayload {
  currentUser: AuthUser;
  users: AuthUser[];
  clients: ClientRecord[];
  enquiries: EnquiryRecord[];
  consultations: ConsultationRecord[];
  followUps: FollowUpRecord[];
  outboundMessages?: OutboundMessageRecord[];
  knowledgeDocs: KnowledgeDoc[];
  workflowRuns: WorkflowRunRecord[];
  auditEvents: AuditEvent[];
  evalScenarios: EvaluationScenario[];
  latestEvaluation: EvaluationReport | null;
  latestLiveEvaluation: EvaluationReport | null;
  baseline: BaselineMetrics;
  settings: AppSettings;
  health: SystemHealth;
  metrics: {
    handledAutomaticallyPct: number | null;
    autoHandledCount: number;
    eligibleCasesCount: number;
    needsDecisionCount: number;
    highPriorityDecisionCount: number;
    consultationsTodayCount: number;
    nextConsultationTime: string | null;
    followUpsOnTimePct: number | null;
    followUpsOnTimeCount: number;
    followUpsDueTotal: number;
    pipeline: {
      newEnquiries: number;
      consultationBooked: number;
      awaitingFollowUp: number;
      activeClients: number;
    };
    reports: {
      pctRepliesUnder5Min: number | null;
      medianFirstResponseMinutes: number | null;
      pctBookingsWithoutManualSteps: number | null;
      kbSupportedAnswerPct: number | null;
      followUpCompletionPct: number | null;
      leadConversionPct: number | null;
      recordCompletenessPct: number | null;
      workflowSuccessPct: number | null;
      humanEscalationPct: number | null;
      optOutCompliancePct: number | null;
    };
  };
}
