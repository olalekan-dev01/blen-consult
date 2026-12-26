import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { SESSION_TTL_MS } from './auth';
import { runDatabaseMigrations } from './migrations';
import { randomBytes } from 'node:crypto';
import { getBusinessDateInWAT, isSlotAvailable } from '../src/lib/domain';
import type {
  AppSettings,
  AuditEvent,
  AuthUser,
  BaselineMetrics,
  ClientRecord,
  ConsultationRecord,
  EnquiryRecord,
  EvaluationReport,
  FollowUpRecord,
  InboundReplyRecord,
  KnowledgeAccessLevel,
  KnowledgeDoc,
  OutboundMessageRecord,
  UserRole,
  WorkflowNodeStep,
  WorkflowRunRecord,
} from '../src/types';

export interface UserRecord extends AuthUser {
  passwordHash: string;
}

interface SessionRecord {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
}

interface LocalNormalizedStore {
  users: UserRecord[];
  sessions: SessionRecord[];
  clients: ClientRecord[];
  enquiries: EnquiryRecord[];
  consultations: ConsultationRecord[];
  followUps: FollowUpRecord[];
  knowledgeDocs: KnowledgeDoc[];
  workflowRuns: WorkflowRunRecord[];
  auditEvents: AuditEvent[];
  evaluationRuns: EvaluationReport[];
  outboundMessages: OutboundMessageRecord[];
  inboundReplies: InboundReplyRecord[];
  rateLimits: Record<string, { count: number; windowStartMs: number }>;
  settings: AppSettings;
  baseline: BaselineMetrics;
}

export interface WorkspaceData {
  clients: ClientRecord[];
  enquiries: EnquiryRecord[];
  consultations: ConsultationRecord[];
  followUps: FollowUpRecord[];
  knowledgeDocs: KnowledgeDoc[];
  workflowRuns: WorkflowRunRecord[];
  auditEvents: AuditEvent[];
  latestEvaluation: EvaluationReport | null;
  latestLiveEvaluation: EvaluationReport | null;
  settings: AppSettings;
  baseline: BaselineMetrics;
}

const DEFAULT_SETTINGS: AppSettings = {
  autonomyLevel: 'balanced',
  aiDisclosureEnabled: true,
  aiDisclosureText:
    'This response was drafted with the help of BLEN Consult’s AI operations assistant using approved company information.',
  dataRetentionDays: Number(process.env.DATA_RETENTION_DAYS || 365),
  ndpaNoticeText:
    'We collect only the details needed to respond to your enquiry and coordinate consultations, in line with the Nigeria Data Protection Act 2023. You may opt out or request deletion at any time.',
  emailSenderName: 'BLEN Consult Operations',
  workingHoursStart: '09:00',
  workingHoursEnd: '17:00',
  businessDate: getBusinessDateInWAT(),
};

const DEFAULT_BASELINE: BaselineMetrics = {
  firstResponseMinutes: null,
  pctRepliesUnder5Min: null,
  pctBookingsWithoutManualSteps: null,
  founderAdminHoursPerWeek: null,
  kbAnswerAccuracyPct: null,
  validatedWithFounder: false,
  notes: '',
};

function getLocalStoreDir(): string {
  return process.env.LOCAL_STORE_DIR?.trim()
    ? path.resolve(process.env.LOCAL_STORE_DIR.trim())
    : path.resolve(process.cwd(), '.data');
}

function getLocalStorePath(): string {
  return path.join(getLocalStoreDir(), 'blen-normalized.json');
}

let pool: Pool | null = null;
let databaseMode: 'neon_postgres' | 'local_fallback' = 'local_fallback';
let pgvectorEnabled = false;
let appliedMigrations: string[] = [];
let initialized = false;

function buildEmptyLocalStore(): LocalNormalizedStore {
  return {
    users: [],
    sessions: [],
    clients: [],
    enquiries: [],
    consultations: [],
    followUps: [],
    knowledgeDocs: [],
    workflowRuns: [],
    auditEvents: [],
    evaluationRuns: [],
    outboundMessages: [],
    inboundReplies: [],
    rateLimits: {},
    settings: { ...DEFAULT_SETTINGS },
    baseline: { ...DEFAULT_BASELINE },
  };
}

let localStore: LocalNormalizedStore = buildEmptyLocalStore();

function persistLocalStore(): void {
  try {
    const dir = getLocalStoreDir();
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(getLocalStorePath(), JSON.stringify(localStore, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not persist local store:', (err as Error)?.message);
  }
}

function loadLocalStore(): void {
  try {
    const filePath = getLocalStorePath();
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<LocalNormalizedStore>;
      localStore = {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        clients: Array.isArray(parsed.clients) ? parsed.clients : [],
        enquiries: Array.isArray(parsed.enquiries) ? parsed.enquiries : [],
        consultations: Array.isArray(parsed.consultations) ? parsed.consultations : [],
        followUps: Array.isArray(parsed.followUps) ? parsed.followUps : [],
        knowledgeDocs: Array.isArray(parsed.knowledgeDocs) ? parsed.knowledgeDocs : [],
        workflowRuns: Array.isArray(parsed.workflowRuns) ? parsed.workflowRuns : [],
        auditEvents: Array.isArray(parsed.auditEvents) ? parsed.auditEvents : [],
        evaluationRuns: Array.isArray(parsed.evaluationRuns) ? parsed.evaluationRuns : [],
        outboundMessages: Array.isArray(parsed.outboundMessages) ? parsed.outboundMessages : [],
        inboundReplies: Array.isArray(parsed.inboundReplies) ? parsed.inboundReplies : [],
        rateLimits:
          parsed.rateLimits && typeof parsed.rateLimits === 'object' ? parsed.rateLimits : {},
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
        baseline: { ...DEFAULT_BASELINE, ...(parsed.baseline ?? {}) },
      };
      return;
    }
  } catch (err) {
    console.warn('Starting with clean empty local store:', (err as Error)?.message);
  }
  localStore = buildEmptyLocalStore();
  persistLocalStore();
}

function toIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function mapUserRow(row: Record<string, unknown>): UserRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    fullName: String(row.full_name),
    role: row.role === 'founder' ? 'founder' : 'staff',
    passwordHash: String(row.password_hash),
    createdAt: toIso(row.created_at),
  };
}

function toAuthUser(user: UserRecord): AuthUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    createdAt: user.createdAt,
  };
}

function mapClientRow(row: Record<string, unknown>): ClientRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    company: String(row.company ?? ''),
    phone: row.phone ? String(row.phone) : undefined,
    stage: row.stage as ClientRecord['stage'],
    interest: String(row.interest ?? ''),
    consentGiven: Boolean(row.consent_given),
    consentTimestamp: toIso(row.consent_timestamp),
    optedOut: Boolean(row.opted_out),
    optedOutAt: row.opted_out_at ? toIso(row.opted_out_at) : undefined,
    sourceChannel: row.source_channel as ClientRecord['sourceChannel'],
    notes: String(row.notes ?? ''),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapEnquiryRow(row: Record<string, unknown>): EnquiryRecord {
  return {
    id: String(row.id),
    clientId: String(row.client_id),
    clientName: String(row.client_name),
    clientEmail: String(row.client_email),
    channel: row.channel as EnquiryRecord['channel'],
    subject: String(row.subject),
    message: String(row.message),
    category: row.category as EnquiryRecord['category'],
    urgency: row.urgency as EnquiryRecord['urgency'],
    need: String(row.need ?? ''),
    preferredTime: row.preferred_time ? String(row.preferred_time) : undefined,
    missingFields: Array.isArray(row.missing_fields) ? (row.missing_fields as string[]) : [],
    reasonBadge: String(row.reason_badge ?? ''),
    status: row.status as EnquiryRecord['status'],
    confidence: Number(row.confidence ?? 0),
    aiRecommendation: String(row.ai_recommendation ?? ''),
    draftReply: String(row.draft_reply ?? ''),
    finalReply: row.final_reply ? String(row.final_reply) : undefined,
    citations: Array.isArray(row.citations) ? (row.citations as EnquiryRecord['citations']) : [],
    sensitiveAction: Boolean(row.sensitive_action),
    promptInjectionFlag: Boolean(row.prompt_injection_flag),
    suggestedSlot: row.suggested_slot ? String(row.suggested_slot) : undefined,
    createdAt: toIso(row.created_at),
    firstResponseAt: row.first_response_at ? toIso(row.first_response_at) : undefined,
    resolvedAt: row.resolved_at ? toIso(row.resolved_at) : undefined,
    handledBy: row.handled_by as EnquiryRecord['handledBy'],
    threadId: String(row.thread_id),
    workflowRunId: row.workflow_run_id ? String(row.workflow_run_id) : undefined,
    deliveryProviderId: row.delivery_provider_id ? String(row.delivery_provider_id) : undefined,
    deliveryError: row.delivery_error ? String(row.delivery_error) : undefined,
  };
}

function mapConsultationRow(row: Record<string, unknown>): ConsultationRecord {
  return {
    id: String(row.id),
    clientId: String(row.client_id),
    clientName: String(row.client_name),
    clientEmail: String(row.client_email),
    title: String(row.title),
    date: String(row.date),
    time: String(row.time),
    durationMinutes: Number(row.duration_minutes ?? 45),
    status: row.status as ConsultationRecord['status'],
    bookedAutomatically: Boolean(row.booked_automatically),
    reminderSent: Boolean(row.reminder_sent),
    notes: row.notes ? String(row.notes) : undefined,
    createdAt: toIso(row.created_at),
  };
}

function mapFollowUpRow(row: Record<string, unknown>): FollowUpRecord {
  return {
    id: String(row.id),
    clientId: String(row.client_id),
    clientName: String(row.client_name),
    clientEmail: String(row.client_email),
    enquiryId: row.enquiry_id ? String(row.enquiry_id) : undefined,
    subject: String(row.subject),
    draftMessage: String(row.draft_message),
    dueDate: String(row.due_date),
    unansweredCount: Number(row.unanswered_count ?? 0),
    maxAttempts: Number(row.max_attempts ?? 2),
    status: row.status as FollowUpRecord['status'],
    lastSentAt: row.last_sent_at ? toIso(row.last_sent_at) : undefined,
    stopReason: row.stop_reason ? String(row.stop_reason) : undefined,
    deliveryProviderId: row.delivery_provider_id ? String(row.delivery_provider_id) : undefined,
    deliveryError: row.delivery_error ? String(row.delivery_error) : undefined,
    claimToken: row.claim_token ? String(row.claim_token) : undefined,
    claimExpiresAt: row.claim_expires_at ? toIso(row.claim_expires_at) : undefined,
    createdAt: toIso(row.created_at),
  };
}

function mapKnowledgeDocRow(row: Record<string, unknown>): KnowledgeDoc {
  const embJson = Array.isArray(row.embedding_json)
    ? (row.embedding_json as number[]).map(Number)
    : undefined;
  return {
    id: String(row.id),
    title: String(row.title),
    source: String(row.source),
    category: String(row.category),
    owner: String(row.owner),
    version: String(row.version),
    approvalStatus: row.approval_status as KnowledgeDoc['approvalStatus'],
    accessLevel: row.access_level as KnowledgeDoc['accessLevel'],
    content: String(row.content),
    updatedAt: toIso(row.updated_at),
    embedding: embJson && embJson.length > 0 ? embJson : undefined,
  };
}

function mapWorkflowRunRow(row: Record<string, unknown>): WorkflowRunRecord {
  return {
    id: String(row.id),
    threadId: String(row.thread_id),
    enquiryId: row.enquiry_id ? String(row.enquiry_id) : undefined,
    label: String(row.label),
    outcome: row.outcome as WorkflowRunRecord['outcome'],
    autonomyLevel: row.autonomy_level as WorkflowRunRecord['autonomyLevel'],
    confidence: Number(row.confidence ?? 0),
    steps: Array.isArray(row.steps) ? (row.steps as WorkflowRunRecord['steps']) : [],
    modelUsed: String(row.model_used),
    createdAt: toIso(row.created_at),
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditEvent {
  return {
    id: String(row.id),
    actor: String(row.actor),
    action: String(row.action),
    entityType: row.entity_type as AuditEvent['entityType'],
    entityId: String(row.entity_id),
    summary: String(row.summary),
    createdAt: toIso(row.created_at),
  };
}

function mapEvaluationRow(row: Record<string, unknown>): EvaluationReport {
  return {
    id: String(row.id),
    ranAt: toIso(row.ran_at),
    mode: row.mode === 'gemini_live' ? 'gemini_live' : 'deterministic_rules',
    modelUsed: row.model_used ? String(row.model_used) : 'deterministic-rules',
    promptVersion: row.prompt_version ? String(row.prompt_version) : 'rules-v1',
    avgLatencyMs:
      row.avg_latency_ms === null || row.avg_latency_ms === undefined
        ? undefined
        : Number(row.avg_latency_ms),
    failedCallsCount:
      row.failed_calls_count === null || row.failed_calls_count === undefined
        ? undefined
        : Number(row.failed_calls_count),
    totalScenarios: Number(row.total_scenarios),
    classificationAccuracy: Number(row.classification_accuracy),
    groundedAnswerRate: Number(row.grounded_answer_rate),
    wrongAnswerRate: Number(row.wrong_answer_rate),
    bookingAndOptOutCorrectness: Number(row.booking_optout_correctness),
    escalationAccuracy: Number(row.escalation_accuracy),
    passedTarget: Boolean(row.passed_target),
    results: Array.isArray(row.results) ? (row.results as EvaluationReport['results']) : [],
  };
}

function mapSettingsRow(row: Record<string, unknown>): AppSettings {
  return {
    autonomyLevel: row.autonomy_level as AppSettings['autonomyLevel'],
    aiDisclosureEnabled: Boolean(row.ai_disclosure_enabled),
    aiDisclosureText: String(row.ai_disclosure_text),
    dataRetentionDays: Number(row.data_retention_days),
    ndpaNoticeText: String(row.ndpa_notice_text),
    emailSenderName: String(row.email_sender_name),
    workingHoursStart: String(row.working_hours_start),
    workingHoursEnd: String(row.working_hours_end),
    businessDate: getBusinessDateInWAT(),
  };
}

function mapBaselineRow(row: Record<string, unknown>): BaselineMetrics {
  return {
    firstResponseMinutes:
      row.first_response_minutes === null || row.first_response_minutes === undefined
        ? null
        : Number(row.first_response_minutes),
    pctRepliesUnder5Min:
      row.pct_replies_under_5_min === null || row.pct_replies_under_5_min === undefined
        ? null
        : Number(row.pct_replies_under_5_min),
    pctBookingsWithoutManualSteps:
      row.pct_bookings_without_manual_steps === null ||
      row.pct_bookings_without_manual_steps === undefined
        ? null
        : Number(row.pct_bookings_without_manual_steps),
    founderAdminHoursPerWeek:
      row.founder_admin_hours_per_week === null || row.founder_admin_hours_per_week === undefined
        ? null
        : Number(row.founder_admin_hours_per_week),
    kbAnswerAccuracyPct:
      row.kb_answer_accuracy_pct === null || row.kb_answer_accuracy_pct === undefined
        ? null
        : Number(row.kb_answer_accuracy_pct),
    validatedWithFounder: Boolean(row.validated_with_founder),
    notes: String(row.notes ?? ''),
    updatedAt: row.updated_at ? toIso(row.updated_at) : undefined,
  };
}

function toVectorLiteral(vec: number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? n.toFixed(6) : '0')).join(',')}]`;
}

export function reloadLocalStoreFromDisk(): void {
  if (databaseMode === 'local_fallback') {
    loadLocalStore();
  }
}

export async function initDatabase(): Promise<void> {
  if (initialized) return;
  initialized = true;

  const databaseUrl = process.env.DATABASE_URL?.trim();
  const isProduction = process.env.NODE_ENV === 'production';
  if (!databaseUrl) {
    if (isProduction) {
      initialized = false;
      throw new Error(
        'DATABASE_URL is required in production. Refusing to fall back to local JSON storage.'
      );
    }
    databaseMode = 'local_fallback';
    pgvectorEnabled = false;
    loadLocalStore();
    return;
  }

  try {
    const isLocalHost = /localhost|127\.0\.0\.1/.test(databaseUrl);
    pool = new Pool({
      connectionString: databaseUrl,
      ssl: isLocalHost ? false : { rejectUnauthorized: true },
      max: 10,
      idleTimeoutMillis: 30000,
    });

    await pool.query('SELECT 1');

    // Attempt native pgvector extension (Neon PostgreSQL supports vector natively)
    try {
      await pool.query('CREATE EXTENSION IF NOT EXISTS vector');
      pgvectorEnabled = true;
    } catch {
      pgvectorEnabled = false;
    }

    // Apply versioned database migrations tracked in schema_migrations
    appliedMigrations = await runDatabaseMigrations(pool, { pgvectorEnabled });

    // Seed ONLY neutral configuration defaults (zero mock operational data)
    await pool.query(
      `INSERT INTO app_settings (
         id, autonomy_level, ai_disclosure_enabled, ai_disclosure_text,
         data_retention_days, ndpa_notice_text, email_sender_name,
         working_hours_start, working_hours_end
       ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [
        DEFAULT_SETTINGS.autonomyLevel,
        DEFAULT_SETTINGS.aiDisclosureEnabled,
        DEFAULT_SETTINGS.aiDisclosureText,
        DEFAULT_SETTINGS.dataRetentionDays,
        DEFAULT_SETTINGS.ndpaNoticeText,
        DEFAULT_SETTINGS.emailSenderName,
        DEFAULT_SETTINGS.workingHoursStart,
        DEFAULT_SETTINGS.workingHoursEnd,
      ]
    );

    await pool.query(
      `INSERT INTO baseline_metrics (id, validated_with_founder, notes)
       VALUES (1, FALSE, '')
       ON CONFLICT (id) DO NOTHING`
    );

    // Clean up expired sessions on startup
    await pool.query('DELETE FROM sessions WHERE expires_at < NOW()');

    databaseMode = 'neon_postgres';
    console.log(
      `Connected to Neon PostgreSQL normalized schema (migrations: ${appliedMigrations.length}, pgvector: ${pgvectorEnabled ? 'enabled' : 'unavailable'})`
    );
  } catch (err) {
    pool = null;
    initialized = false;
    pgvectorEnabled = false;
    appliedMigrations = [];
    throw new Error(
      `Failed to connect to PostgreSQL (refusing silent fallback to local storage): ${(err as Error)?.message}`
    );
  }
}

export function getDatabaseStatus(): {
  databaseMode: 'neon_postgres' | 'local_fallback';
  pgvectorEnabled: boolean;
  appliedMigrations: string[];
} {
  return { databaseMode, pgvectorEnabled, appliedMigrations: [...appliedMigrations] };
}

// ============================================================================
// Users & Sessions (Auth + RBAC)
// ============================================================================

export async function countUsers(): Promise<number> {
  if (databaseMode === 'neon_postgres' && pool) {
    const res = await pool.query('SELECT COUNT(*)::int AS cnt FROM users');
    return Number(res.rows[0]?.cnt ?? 0);
  }
  return localStore.users.length;
}

export async function listUsers(): Promise<AuthUser[]> {
  if (databaseMode === 'neon_postgres' && pool) {
    const res = await pool.query(
      'SELECT id, email, full_name, role, password_hash, created_at FROM users ORDER BY created_at ASC'
    );
    return res.rows.map((r) => toAuthUser(mapUserRow(r)));
  }
  return localStore.users.map(toAuthUser);
}

export async function findUserByEmail(email: string): Promise<UserRecord | null> {
  const normalized = email.trim().toLowerCase();
  if (databaseMode === 'neon_postgres' && pool) {
    const res = await pool.query(
      'SELECT id, email, full_name, role, password_hash, created_at FROM users WHERE email = $1',
      [normalized]
    );
    return res.rows.length > 0 ? mapUserRow(res.rows[0]) : null;
  }
  return localStore.users.find((u) => u.email === normalized) ?? null;
}

export async function createUser(input: {
  email: string;
  fullName: string;
  role: UserRole;
  passwordHash: string;
}): Promise<AuthUser> {
  const user: UserRecord = {
    id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    email: input.email.trim().toLowerCase(),
    fullName: input.fullName.trim(),
    role: input.role,
    passwordHash: input.passwordHash,
    createdAt: new Date().toISOString(),
  };

  if (databaseMode === 'neon_postgres' && pool) {
    const res = await pool.query(
      `INSERT INTO users (id, email, full_name, role, password_hash, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, email, full_name, role, password_hash, created_at`,
      [user.id, user.email, user.fullName, user.role, user.passwordHash, user.createdAt]
    );
    return toAuthUser(mapUserRow(res.rows[0]));
  }

  if (localStore.users.some((u) => u.email === user.email)) {
    const err = new Error('An account with that email already exists.') as Error & { code?: string };
    err.code = '23505';
    throw err;
  }
  localStore.users.push(user);
  persistLocalStore();
  return toAuthUser(user);
}

export async function deleteUserById(userId: string): Promise<boolean> {
  if (databaseMode === 'neon_postgres' && pool) {
    const res = await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    return (res.rowCount ?? 0) > 0;
  }
  const before = localStore.users.length;
  localStore.users = localStore.users.filter((u) => u.id !== userId);
  localStore.sessions = localStore.sessions.filter((s) => s.userId !== userId);
  persistLocalStore();
  return localStore.users.length < before;
}

export async function createInitialFounder(input: {
  email: string;
  fullName: string;
  passwordHash: string;
}): Promise<AuthUser | null> {
  const user: UserRecord = {
    id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    email: input.email.trim().toLowerCase(),
    fullName: input.fullName.trim(),
    role: 'founder',
    passwordHash: input.passwordHash,
    createdAt: new Date().toISOString(),
  };

  if (databaseMode === 'neon_postgres' && pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Serialize concurrent first-run Founder setup attempts atomically
      await client.query('SELECT pg_advisory_xact_lock(72819421)');
      const countRes = await client.query('SELECT COUNT(*)::int AS cnt FROM users');
      if (Number(countRes.rows[0]?.cnt ?? 0) > 0) {
        await client.query('ROLLBACK');
        return null;
      }
      const res = await client.query(
        `INSERT INTO users (id, email, full_name, role, password_hash, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, email, full_name, role, password_hash, created_at`,
        [user.id, user.email, user.fullName, user.role, user.passwordHash, user.createdAt]
      );
      await client.query('COMMIT');
      return toAuthUser(mapUserRow(res.rows[0]));
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  if (localStore.users.length > 0) return null;
  localStore.users.push(user);
  persistLocalStore();
  return toAuthUser(user);
}

export async function createSession(
  tokenHash: string,
  userId: string,
  expiresAtOverride?: string
): Promise<void> {
  const createdAt = new Date().toISOString();
  const expiresAt = expiresAtOverride ?? new Date(Date.now() + SESSION_TTL_MS).toISOString();

  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
       VALUES ($1, $2, $3, $4)`,
      [tokenHash, userId, expiresAt, createdAt]
    );
    return;
  }

  localStore.sessions = localStore.sessions.filter((s) => new Date(s.expiresAt).getTime() > Date.now());
  localStore.sessions.push({ tokenHash, userId, expiresAt, createdAt });
  persistLocalStore();
}

export async function getUserBySessionHash(tokenHash: string): Promise<AuthUser | null> {
  if (databaseMode === 'neon_postgres' && pool) {
    const res = await pool.query(
      `SELECT u.id, u.email, u.full_name, u.role, u.password_hash, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
      [tokenHash]
    );
    return res.rows.length > 0 ? toAuthUser(mapUserRow(res.rows[0])) : null;
  }

  const session = localStore.sessions.find(
    (s) => s.tokenHash === tokenHash && new Date(s.expiresAt).getTime() > Date.now()
  );
  if (!session) return null;
  const user = localStore.users.find((u) => u.id === session.userId);
  return user ? toAuthUser(user) : null;
}

export async function deleteSession(tokenHash: string): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
    return;
  }
  localStore.sessions = localStore.sessions.filter((s) => s.tokenHash !== tokenHash);
  persistLocalStore();
}

// ============================================================================
// Workspace Aggregate Load
// ============================================================================

export async function loadWorkspaceData(): Promise<WorkspaceData> {
  if (databaseMode === 'neon_postgres' && pool) {
    const [
      clientsRes,
      enquiriesRes,
      consultationsRes,
      followUpsRes,
      docsRes,
      runsRes,
      auditsRes,
      evalRes,
      liveEvalRes,
      settingsRes,
      baselineRes,
    ] = await Promise.all([
      pool.query('SELECT * FROM clients ORDER BY updated_at DESC'),
      pool.query('SELECT * FROM enquiries ORDER BY created_at DESC'),
      pool.query('SELECT * FROM consultations ORDER BY date ASC, time ASC'),
      pool.query('SELECT * FROM follow_ups ORDER BY created_at DESC'),
      pool.query('SELECT * FROM knowledge_docs ORDER BY updated_at DESC'),
      pool.query('SELECT * FROM workflow_runs ORDER BY created_at DESC LIMIT 100'),
      pool.query('SELECT * FROM audit_events ORDER BY created_at DESC LIMIT 150'),
      pool.query("SELECT * FROM evaluation_runs WHERE mode <> 'gemini_live' ORDER BY ran_at DESC LIMIT 1"),
      pool.query("SELECT * FROM evaluation_runs WHERE mode = 'gemini_live' ORDER BY ran_at DESC LIMIT 1"),
      pool.query('SELECT * FROM app_settings WHERE id = 1'),
      pool.query('SELECT * FROM baseline_metrics WHERE id = 1'),
    ]);

    return {
      clients: clientsRes.rows.map(mapClientRow),
      enquiries: enquiriesRes.rows.map(mapEnquiryRow),
      consultations: consultationsRes.rows.map(mapConsultationRow),
      followUps: followUpsRes.rows.map(mapFollowUpRow),
      knowledgeDocs: docsRes.rows.map(mapKnowledgeDocRow),
      workflowRuns: runsRes.rows.map(mapWorkflowRunRow),
      auditEvents: auditsRes.rows.map(mapAuditRow),
      latestEvaluation: evalRes.rows.length > 0 ? mapEvaluationRow(evalRes.rows[0]) : null,
      latestLiveEvaluation: liveEvalRes.rows.length > 0 ? mapEvaluationRow(liveEvalRes.rows[0]) : null,
      settings: settingsRes.rows.length > 0 ? mapSettingsRow(settingsRes.rows[0]) : { ...DEFAULT_SETTINGS },
      baseline: baselineRes.rows.length > 0 ? mapBaselineRow(baselineRes.rows[0]) : { ...DEFAULT_BASELINE },
    };
  }

  return {
    clients: [...localStore.clients],
    enquiries: [...localStore.enquiries],
    consultations: [...localStore.consultations],
    followUps: [...localStore.followUps],
    knowledgeDocs: [...localStore.knowledgeDocs],
    workflowRuns: [...localStore.workflowRuns],
    auditEvents: [...localStore.auditEvents],
    latestEvaluation:
      localStore.evaluationRuns.find((r) => r.mode !== 'gemini_live') ?? null,
    latestLiveEvaluation:
      localStore.evaluationRuns.find((r) => r.mode === 'gemini_live') ?? null,
    settings: { ...localStore.settings, businessDate: getBusinessDateInWAT() },
    baseline: { ...localStore.baseline },
  };
}

// ============================================================================
// Entity Repositories (Parameterized SQL)
// ============================================================================

export async function upsertClient(client: ClientRecord): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query(
      `INSERT INTO clients (
         id, name, email, company, phone, stage, interest,
         consent_given, consent_timestamp, opted_out, opted_out_at,
         source_channel, notes, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         company = EXCLUDED.company,
         phone = EXCLUDED.phone,
         stage = EXCLUDED.stage,
         interest = EXCLUDED.interest,
         consent_given = EXCLUDED.consent_given,
         opted_out = EXCLUDED.opted_out,
         opted_out_at = EXCLUDED.opted_out_at,
         notes = EXCLUDED.notes,
         updated_at = EXCLUDED.updated_at`,
      [
        client.id,
        client.name,
        client.email.toLowerCase(),
        client.company,
        client.phone ?? null,
        client.stage,
        client.interest,
        client.consentGiven,
        client.consentTimestamp,
        client.optedOut,
        client.optedOutAt ?? null,
        client.sourceChannel,
        client.notes,
        client.createdAt,
        client.updatedAt,
      ]
    );
    return;
  }

  const idx = localStore.clients.findIndex((c) => c.id === client.id);
  if (idx >= 0) localStore.clients[idx] = client;
  else localStore.clients.unshift(client);
  persistLocalStore();
}

export async function insertEnquiry(enquiry: EnquiryRecord): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query(
      `INSERT INTO enquiries (
         id, client_id, client_name, client_email, channel, subject, message,
         category, urgency, need, preferred_time, missing_fields, reason_badge,
         status, confidence, ai_recommendation, draft_reply, final_reply,
         citations, sensitive_action, prompt_injection_flag, suggested_slot,
         created_at, first_response_at, resolved_at, handled_by, thread_id, workflow_run_id,
         delivery_provider_id, delivery_error
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,
         $8,$9,$10,$11,$12::jsonb,$13,
         $14,$15,$16,$17,$18,
         $19::jsonb,$20,$21,$22,
         $23,$24,$25,$26,$27,$28,
         $29,$30
       )`,
      [
        enquiry.id,
        enquiry.clientId,
        enquiry.clientName,
        enquiry.clientEmail.toLowerCase(),
        enquiry.channel,
        enquiry.subject,
        enquiry.message,
        enquiry.category,
        enquiry.urgency,
        enquiry.need,
        enquiry.preferredTime ?? null,
        JSON.stringify(enquiry.missingFields),
        enquiry.reasonBadge,
        enquiry.status,
        enquiry.confidence,
        enquiry.aiRecommendation,
        enquiry.draftReply,
        enquiry.finalReply ?? null,
        JSON.stringify(enquiry.citations),
        enquiry.sensitiveAction,
        enquiry.promptInjectionFlag,
        enquiry.suggestedSlot ?? null,
        enquiry.createdAt,
        enquiry.firstResponseAt ?? null,
        enquiry.resolvedAt ?? null,
        enquiry.handledBy,
        enquiry.threadId,
        enquiry.workflowRunId ?? null,
        enquiry.deliveryProviderId ?? null,
        enquiry.deliveryError ?? null,
      ]
    );
    return;
  }
  localStore.enquiries.unshift(enquiry);
  persistLocalStore();
}

export async function updateEnquiry(enquiry: EnquiryRecord): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query(
      `UPDATE enquiries SET
         status = $2,
         handled_by = $3,
         final_reply = $4,
         first_response_at = $5,
         resolved_at = $6,
         delivery_provider_id = $7,
         delivery_error = $8
       WHERE id = $1`,
      [
        enquiry.id,
        enquiry.status,
        enquiry.handledBy,
        enquiry.finalReply ?? null,
        enquiry.firstResponseAt ?? null,
        enquiry.resolvedAt ?? null,
        enquiry.deliveryProviderId ?? null,
        enquiry.deliveryError ?? null,
      ]
    );
    return;
  }
  const idx = localStore.enquiries.findIndex((e) => e.id === enquiry.id);
  if (idx >= 0) localStore.enquiries[idx] = enquiry;
  persistLocalStore();
}

export async function insertWorkflowRun(run: WorkflowRunRecord): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query(
      `INSERT INTO workflow_runs (
         id, thread_id, enquiry_id, label, outcome, autonomy_level,
         confidence, steps, model_used, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)`,
      [
        run.id,
        run.threadId,
        run.enquiryId ?? null,
        run.label,
        run.outcome,
        run.autonomyLevel,
        run.confidence,
        JSON.stringify(run.steps),
        run.modelUsed,
        run.createdAt,
      ]
    );
    return;
  }
  localStore.workflowRuns.unshift(run);
  persistLocalStore();
}

export async function updateWorkflowRunOutcome(
  id: string,
  outcome: WorkflowRunRecord['outcome'],
  extraStep?: WorkflowNodeStep
): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    if (extraStep) {
      await pool.query(
        `UPDATE workflow_runs
         SET outcome = $2,
             steps = COALESCE(steps, '[]'::jsonb) || $3::jsonb
         WHERE id = $1`,
        [id, outcome, JSON.stringify([extraStep])]
      );
    } else {
      await pool.query('UPDATE workflow_runs SET outcome = $2 WHERE id = $1', [id, outcome]);
    }
    return;
  }
  const run = localStore.workflowRuns.find((r) => r.id === id);
  if (!run) return;
  run.outcome = outcome;
  if (extraStep) {
    run.steps = [...run.steps, extraStep];
  }
  persistLocalStore();
}

export async function insertConsultation(c: ConsultationRecord): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query(
      `INSERT INTO consultations (
         id, client_id, client_name, client_email, title, date, time,
         duration_minutes, status, booked_automatically, reminder_sent, notes, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        c.id,
        c.clientId,
        c.clientName,
        c.clientEmail.toLowerCase(),
        c.title,
        c.date,
        c.time,
        c.durationMinutes,
        c.status,
        c.bookedAutomatically,
        c.reminderSent,
        c.notes ?? null,
        c.createdAt,
      ]
    );
    return;
  }
  if (!isSlotAvailable(c.date, c.time, localStore.consultations, c.durationMinutes)) {
    const err = new Error('Slot overlaps an active consultation.') as Error & { code?: string };
    err.code = '23505';
    throw err;
  }
  localStore.consultations.push(c);
  persistLocalStore();
}

export async function bookConsultationTransactional(input: {
  clientId?: string;
  clientName: string;
  clientEmail: string;
  title: string;
  date: string;
  time: string;
  durationMinutes: number;
  bookedAutomatically: boolean;
  consentGiven?: boolean;
  notes?: string;
  businessDate: string;
}): Promise<{ client: ClientRecord; consultation: ConsultationRecord }> {
  const now = new Date().toISOString();
  const normalizedEmail = input.clientEmail.trim().toLowerCase();

  if (databaseMode === 'neon_postgres' && pool) {
    const pgClient = await pool.connect();
    try {
      await pgClient.query('BEGIN');
      // Serialize concurrent bookings on the same date to enforce interval overlap checks safely
      await pgClient.query("SELECT pg_advisory_xact_lock(hashtext('consultation:' || $1))", [
        input.date,
      ]);

      const activeRes = await pgClient.query(
        `SELECT date, time, duration_minutes, status
         FROM consultations
         WHERE date = $1 AND status <> 'cancelled'`,
        [input.date]
      );
      const activeForDate = activeRes.rows.map((r) => ({
        date: String(r.date),
        time: String(r.time),
        durationMinutes: Number(r.duration_minutes ?? 45),
        status: r.status as ConsultationRecord['status'],
      }));

      if (!isSlotAvailable(input.date, input.time, activeForDate, input.durationMinutes)) {
        const conflictErr = new Error(
          `Slot ${input.date} at ${input.time} overlaps an existing consultation.`
        ) as Error & { code?: string };
        conflictErr.code = '23505';
        throw conflictErr;
      }

      let clientRecord: ClientRecord | null = null;
      if (input.clientId) {
        const byIdRes = await pgClient.query('SELECT * FROM clients WHERE id = $1 LIMIT 1 FOR UPDATE', [
          input.clientId,
        ]);
        if (byIdRes.rows.length === 0) {
          const notFoundErr = new Error(
            `Client ID "${input.clientId}" was not found.`
          ) as Error & { statusCode?: number };
          notFoundErr.statusCode = 404;
          throw notFoundErr;
        }
        const matched = mapClientRow(byIdRes.rows[0]);
        if (matched.email.toLowerCase() !== normalizedEmail) {
          const mismatchErr = new Error(
            'Supplied clientId does not match the provided email address.'
          ) as Error & { statusCode?: number };
          mismatchErr.statusCode = 400;
          throw mismatchErr;
        }
        clientRecord = matched;
      } else {
        const byEmailRes = await pgClient.query(
          'SELECT * FROM clients WHERE LOWER(email) = $1 LIMIT 1 FOR UPDATE',
          [normalizedEmail]
        );
        if (byEmailRes.rows.length > 0) {
          clientRecord = mapClientRow(byEmailRes.rows[0]);
        }
      }

      if (clientRecord) {
        await pgClient.query("SELECT pg_advisory_xact_lock(hashtext('client_outreach:' || $1))", [
          clientRecord.email.toLowerCase(),
        ]);
        if (!clientRecord.optedOut) {
          clientRecord.stage = 'consultation_booked';
          clientRecord.updatedAt = now;
          await pgClient.query(
            `UPDATE clients SET stage = $2, updated_at = $3 WHERE id = $1`,
            [clientRecord.id, clientRecord.stage, now]
          );
        }
      } else {
        await pgClient.query("SELECT pg_advisory_xact_lock(hashtext('client_outreach:' || $1))", [
          normalizedEmail,
        ]);
        if (!input.consentGiven) {
          const consentErr = new Error(
            'NDPA 2023 consent confirmation is required when booking a consultation for a new contact.'
          ) as Error & { statusCode?: number };
          consentErr.statusCode = 400;
          throw consentErr;
        }
        clientRecord = {
          id: `cl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name: input.clientName.trim(),
          email: normalizedEmail,
          company: 'Consultation Booking',
          stage: 'consultation_booked',
          interest: input.title.trim(),
          consentGiven: true,
          consentTimestamp: now,
          optedOut: false,
          sourceChannel: 'manual_entry',
          createdAt: now,
          updatedAt: now,
          notes: input.notes ?? '',
        };
        await pgClient.query(
          `INSERT INTO clients (
             id, name, email, company, phone, stage, interest,
             consent_given, consent_timestamp, opted_out, opted_out_at,
             source_channel, notes, created_at, updated_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            clientRecord.id,
            clientRecord.name,
            clientRecord.email,
            clientRecord.company,
            null,
            clientRecord.stage,
            clientRecord.interest,
            true,
            clientRecord.consentTimestamp,
            false,
            null,
            clientRecord.sourceChannel,
            clientRecord.notes,
            now,
            now,
          ]
        );
      }

      const consultation: ConsultationRecord = {
        id: `con-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        clientId: clientRecord.id,
        clientName: clientRecord.name,
        clientEmail: clientRecord.email,
        title: input.title.trim(),
        date: input.date,
        time: input.time,
        durationMinutes: input.durationMinutes,
        status: input.date === input.businessDate ? 'on_track' : 'confirmed',
        bookedAutomatically: input.bookedAutomatically,
        reminderSent: false,
        notes: input.notes,
        createdAt: now,
      };

      await pgClient.query(
        `INSERT INTO consultations (
           id, client_id, client_name, client_email, title, date, time,
           duration_minutes, status, booked_automatically, reminder_sent, notes, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          consultation.id,
          consultation.clientId,
          consultation.clientName,
          consultation.clientEmail,
          consultation.title,
          consultation.date,
          consultation.time,
          consultation.durationMinutes,
          consultation.status,
          consultation.bookedAutomatically,
          false,
          consultation.notes ?? null,
          now,
        ]
      );

      await pgClient.query(
        `UPDATE follow_ups
         SET status = 'stopped_converted',
             stop_reason = 'Consultation booked. Automated follow-up stopped.',
             claim_token = NULL,
             claim_expires_at = NULL
         WHERE (client_id = $1 OR LOWER(client_email) = $2)
           AND status IN ('due', 'scheduled', 'sending')`,
        [clientRecord.id, clientRecord.email.toLowerCase()]
      );

      await pgClient.query(
        `UPDATE outbound_messages
         SET status = 'suppressed',
             error = 'Suppressed automatically because a consultation was booked.',
             lease_expires_at = NULL,
             updated_at = $2::timestamptz
         WHERE LOWER(recipient_email) = $1
           AND entity_type = 'followup'
           AND status IN ('pending', 'not_configured')`,
        [clientRecord.email.toLowerCase(), now]
      );

      await pgClient.query('COMMIT');
      return { client: clientRecord, consultation };
    } catch (err) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      pgClient.release();
    }
  }

  // Local fallback atomic-in-memory mutation (persist only once on full success)
  if (!isSlotAvailable(input.date, input.time, localStore.consultations, input.durationMinutes)) {
    const err = new Error(
      `Slot ${input.date} at ${input.time} overlaps an existing consultation.`
    ) as Error & { code?: string };
    err.code = '23505';
    throw err;
  }

  let clientRecord: ClientRecord | undefined;
  if (input.clientId) {
    const byId = localStore.clients.find((c) => c.id === input.clientId);
    if (!byId) {
      const notFoundErr = new Error(`Client ID "${input.clientId}" was not found.`) as Error & {
        statusCode?: number;
      };
      notFoundErr.statusCode = 404;
      throw notFoundErr;
    }
    if (byId.email.toLowerCase() !== normalizedEmail) {
      const mismatchErr = new Error(
        'Supplied clientId does not match the provided email address.'
      ) as Error & { statusCode?: number };
      mismatchErr.statusCode = 400;
      throw mismatchErr;
    }
    clientRecord = byId;
  } else {
    clientRecord = localStore.clients.find((c) => c.email.toLowerCase() === normalizedEmail);
  }

  if (!clientRecord) {
    if (!input.consentGiven) {
      const consentErr = new Error(
        'NDPA 2023 consent confirmation is required when booking a consultation for a new contact.'
      ) as Error & { statusCode?: number };
      consentErr.statusCode = 400;
      throw consentErr;
    }
    clientRecord = {
      id: `cl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: input.clientName.trim(),
      email: normalizedEmail,
      company: 'Consultation Booking',
      stage: 'consultation_booked',
      interest: input.title.trim(),
      consentGiven: true,
      consentTimestamp: now,
      optedOut: false,
      sourceChannel: 'manual_entry',
      createdAt: now,
      updatedAt: now,
      notes: input.notes ?? '',
    };
    localStore.clients.unshift(clientRecord);
  } else if (!clientRecord.optedOut) {
    clientRecord.stage = 'consultation_booked';
    clientRecord.updatedAt = now;
  }

  const consultation: ConsultationRecord = {
    id: `con-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    clientId: clientRecord.id,
    clientName: clientRecord.name,
    clientEmail: clientRecord.email,
    title: input.title.trim(),
    date: input.date,
    time: input.time,
    durationMinutes: input.durationMinutes,
    status: input.date === input.businessDate ? 'on_track' : 'confirmed',
    bookedAutomatically: input.bookedAutomatically,
    reminderSent: false,
    notes: input.notes,
    createdAt: now,
  };
  localStore.consultations.push(consultation);

  for (const fu of localStore.followUps) {
    if (
      (fu.clientId === clientRecord.id || fu.clientEmail.toLowerCase() === clientRecord.email.toLowerCase()) &&
      (fu.status === 'due' || fu.status === 'scheduled' || fu.status === 'sending')
    ) {
      fu.status = 'stopped_converted';
      fu.stopReason = 'Consultation booked. Automated follow-up stopped.';
      fu.claimToken = undefined;
      fu.claimExpiresAt = undefined;
    }
  }
  for (const msg of localStore.outboundMessages) {
    if (
      msg.recipientEmail.toLowerCase() === clientRecord.email.toLowerCase() &&
      msg.entityType === 'followup' &&
      (msg.status === 'pending' || msg.status === 'not_configured')
    ) {
      msg.status = 'suppressed';
      msg.error = 'Suppressed automatically because a consultation was booked.';
      msg.leaseExpiresAt = undefined;
      msg.updatedAt = now;
    }
  }

  persistLocalStore();
  return { client: clientRecord, consultation };
}

export async function markConsultationReminderSent(id: string): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query('UPDATE consultations SET reminder_sent = TRUE WHERE id = $1', [id]);
    return;
  }
  const item = localStore.consultations.find((c) => c.id === id);
  if (!item) return;
  item.reminderSent = true;
  persistLocalStore();
}

export async function updateConsultationStatus(
  id: string,
  status: ConsultationRecord['status']
): Promise<ConsultationRecord | null> {
  if (databaseMode === 'neon_postgres' && pool) {
    const res = await pool.query(
      'UPDATE consultations SET status = $2 WHERE id = $1 RETURNING *',
      [id, status]
    );
    return res.rows.length > 0 ? mapConsultationRow(res.rows[0]) : null;
  }
  const item = localStore.consultations.find((c) => c.id === id);
  if (!item) return null;
  item.status = status;
  persistLocalStore();
  return item;
}

export async function rescheduleConsultationTransactional(input: {
  id: string;
  date: string;
  time: string;
  durationMinutes: number;
}): Promise<ConsultationRecord | null> {
  if (databaseMode === 'neon_postgres' && pool) {
    const pgClient = await pool.connect();
    try {
      await pgClient.query('BEGIN');
      const existingRes = await pgClient.query(
        'SELECT * FROM consultations WHERE id = $1 FOR UPDATE',
        [input.id]
      );
      if (existingRes.rows.length === 0) {
        await pgClient.query('ROLLBACK');
        return null;
      }
      const existing = mapConsultationRow(existingRes.rows[0]);
      if (existing.status === 'cancelled' || existing.status === 'completed') {
        const err = new Error(
          `Cannot reschedule a ${existing.status} consultation.`
        ) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      const lockDates = Array.from(new Set([existing.date, input.date])).sort();
      for (const lockDate of lockDates) {
        await pgClient.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          `consultation_slot:${lockDate}`,
        ]);
      }
      const activeRes = await pgClient.query(
        `SELECT date, time, duration_minutes, status FROM consultations
         WHERE date = $1 AND status <> 'cancelled' AND id <> $2`,
        [input.date, input.id]
      );
      const activeForDate = activeRes.rows.map((r) => ({
        date: String(r.date),
        time: String(r.time),
        durationMinutes: Number(r.duration_minutes ?? 45),
        status: r.status as ConsultationRecord['status'],
      }));
      if (!isSlotAvailable(input.date, input.time, activeForDate, input.durationMinutes)) {
        const conflictErr = new Error(
          `Slot ${input.date} at ${input.time} overlaps an existing consultation.`
        ) as Error & { code?: string };
        conflictErr.code = '23505';
        throw conflictErr;
      }
      const movedSlot = existing.date !== input.date || existing.time !== input.time;
      const updatedRes = await pgClient.query(
        `UPDATE consultations
         SET date = $2,
             time = $3,
             duration_minutes = $4,
             reminder_sent = CASE WHEN $5 THEN FALSE ELSE reminder_sent END,
             status = CASE WHEN status = 'on_track' AND $5 THEN 'upcoming' ELSE status END
         WHERE id = $1
         RETURNING *`,
        [input.id, input.date, input.time, input.durationMinutes, movedSlot]
      );
      await pgClient.query('COMMIT');
      return mapConsultationRow(updatedRes.rows[0]);
    } catch (err) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      pgClient.release();
    }
  }

  const item = localStore.consultations.find((c) => c.id === input.id);
  if (!item) return null;
  if (item.status === 'cancelled' || item.status === 'completed') {
    const err = new Error(
      `Cannot reschedule a ${item.status} consultation.`
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  const otherConsultations = localStore.consultations.filter((c) => c.id !== input.id);
  if (!isSlotAvailable(input.date, input.time, otherConsultations, input.durationMinutes)) {
    const conflictErr = new Error(
      `Slot ${input.date} at ${input.time} overlaps an existing consultation.`
    ) as Error & { code?: string };
    conflictErr.code = '23505';
    throw conflictErr;
  }
  const movedSlot = item.date !== input.date || item.time !== input.time;
  item.date = input.date;
  item.time = input.time;
  item.durationMinutes = input.durationMinutes;
  if (movedSlot) {
    item.reminderSent = false;
    if (item.status === 'on_track') item.status = 'upcoming';
  }
  persistLocalStore();
  return item;
}

export async function insertFollowUp(fu: FollowUpRecord): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query(
      `INSERT INTO follow_ups (
         id, client_id, client_name, client_email, enquiry_id, subject,
         draft_message, due_date, unanswered_count, max_attempts, status,
         last_sent_at, stop_reason, delivery_provider_id, delivery_error, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [
        fu.id,
        fu.clientId,
        fu.clientName,
        fu.clientEmail.toLowerCase(),
        fu.enquiryId ?? null,
        fu.subject,
        fu.draftMessage,
        fu.dueDate,
        fu.unansweredCount,
        fu.maxAttempts,
        fu.status,
        fu.lastSentAt ?? null,
        fu.stopReason ?? null,
        fu.deliveryProviderId ?? null,
        fu.deliveryError ?? null,
        fu.createdAt,
      ]
    );
    return;
  }
  localStore.followUps.unshift(fu);
  persistLocalStore();
}

export async function updateFollowUp(fu: FollowUpRecord): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query(
      `UPDATE follow_ups SET
         due_date = $2,
         unanswered_count = $3,
         status = $4,
         last_sent_at = $5,
         stop_reason = $6,
         delivery_provider_id = $7,
         delivery_error = $8
       WHERE id = $1`,
      [
        fu.id,
        fu.dueDate,
        fu.unansweredCount,
        fu.status,
        fu.lastSentAt ?? null,
        fu.stopReason ?? null,
        fu.deliveryProviderId ?? null,
        fu.deliveryError ?? null,
      ]
    );
    return;
  }
  const idx = localStore.followUps.findIndex((f) => f.id === fu.id);
  if (idx >= 0) localStore.followUps[idx] = fu;
  persistLocalStore();
}

export async function stopOpenFollowUpsForClient(
  clientId: string,
  status: 'stopped_optout' | 'stopped_converted',
  stopReason: string,
  clientEmail?: string
): Promise<number> {
  const nowIso = new Date().toISOString();
  if (databaseMode === 'neon_postgres' && pool) {
    const pgClient = await pool.connect();
    try {
      await pgClient.query('BEGIN');
      let resolvedEmail = clientEmail?.trim().toLowerCase() || '';
      if (!resolvedEmail) {
        const cliRes = await pgClient.query('SELECT email FROM clients WHERE id = $1 LIMIT 1', [clientId]);
        resolvedEmail = cliRes.rows[0]?.email ? String(cliRes.rows[0].email).toLowerCase() : '';
      }
      if (resolvedEmail) {
        await pgClient.query("SELECT pg_advisory_xact_lock(hashtext('client_outreach:' || $1))", [
          resolvedEmail,
        ]);
      }
      const fuRes = await pgClient.query(
        `UPDATE follow_ups
         SET status = $2, stop_reason = $3, claim_token = NULL, claim_expires_at = NULL
         WHERE (client_id = $1 OR ($4 <> '' AND LOWER(client_email) = $4))
           AND status IN ('due', 'scheduled', 'sending')`,
        [clientId, status, stopReason, resolvedEmail]
      );
      if (resolvedEmail) {
        const suppressTypes =
          status === 'stopped_optout' ? "('followup', 'consultation_reminder')" : "('followup')";
        await pgClient.query(
          `UPDATE outbound_messages
           SET status = 'suppressed',
               error = $2,
               lease_expires_at = NULL,
               updated_at = $3::timestamptz
           WHERE LOWER(recipient_email) = $1
             AND entity_type IN ${suppressTypes}
             AND status IN ('pending', 'not_configured')`,
          [resolvedEmail, stopReason, nowIso]
        );
      }
      await pgClient.query('COMMIT');
      return fuRes.rowCount ?? 0;
    } catch (err) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      pgClient.release();
    }
  }
  const resolvedEmail =
    clientEmail?.trim().toLowerCase() ||
    localStore.clients.find((c) => c.id === clientId)?.email.toLowerCase() ||
    '';
  let stopped = 0;
  for (const fu of localStore.followUps) {
    if (
      (fu.clientId === clientId || (resolvedEmail && fu.clientEmail.toLowerCase() === resolvedEmail)) &&
      (fu.status === 'due' || fu.status === 'scheduled' || fu.status === 'sending')
    ) {
      fu.status = status;
      fu.stopReason = stopReason;
      fu.claimToken = undefined;
      fu.claimExpiresAt = undefined;
      stopped += 1;
    }
  }
  if (resolvedEmail) {
    for (const msg of localStore.outboundMessages) {
      const matchesType =
        status === 'stopped_optout'
          ? msg.entityType === 'followup' || msg.entityType === 'consultation_reminder'
          : msg.entityType === 'followup';
      if (
        matchesType &&
        msg.recipientEmail.toLowerCase() === resolvedEmail &&
        (msg.status === 'pending' || msg.status === 'not_configured')
      ) {
        msg.status = 'suppressed';
        msg.error = stopReason;
        msg.leaseExpiresAt = undefined;
        msg.updatedAt = nowIso;
      }
    }
  }
  persistLocalStore();
  return stopped;
}

export async function optOutClientTransactional(clientId: string, notes?: string): Promise<ClientRecord | null> {
  const nowIso = new Date().toISOString();
  const stopReason = 'Contact opted out. Automated outreach permanently stopped.';
  if (databaseMode === 'neon_postgres' && pool) {
    const pgClient = await pool.connect();
    try {
      await pgClient.query('BEGIN');
      const cliRes = await pgClient.query('SELECT * FROM clients WHERE id = $1 LIMIT 1 FOR UPDATE', [
        clientId,
      ]);
      if (cliRes.rows.length === 0) {
        await pgClient.query('ROLLBACK');
        return null;
      }
      const client = mapClientRow(cliRes.rows[0]);
      const email = client.email.toLowerCase();
      await pgClient.query("SELECT pg_advisory_xact_lock(hashtext('client_outreach:' || $1))", [email]);
      client.optedOut = true;
      client.optedOutAt = nowIso;
      client.stage = 'opted_out';
      client.updatedAt = nowIso;
      if (typeof notes === 'string') client.notes = notes;
      await pgClient.query(
        `UPDATE clients SET opted_out = TRUE, opted_out_at = $2, stage = 'opted_out', notes = $3, updated_at = $2 WHERE id = $1`,
        [client.id, nowIso, client.notes]
      );
      await pgClient.query(
        `UPDATE follow_ups
         SET status = 'stopped_optout', stop_reason = $2, claim_token = NULL, claim_expires_at = NULL
         WHERE (client_id = $1 OR LOWER(client_email) = $3)
           AND status IN ('due', 'scheduled', 'sending')`,
        [client.id, stopReason, email]
      );
      await pgClient.query(
        `UPDATE outbound_messages
         SET status = 'suppressed', error = $2, lease_expires_at = NULL, updated_at = $3::timestamptz
         WHERE LOWER(recipient_email) = $1
           AND entity_type IN ('followup', 'consultation_reminder')
           AND status IN ('pending', 'not_configured')`,
        [email, stopReason, nowIso]
      );
      await pgClient.query('COMMIT');
      return client;
    } catch (err) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      pgClient.release();
    }
  }
  const client = localStore.clients.find((c) => c.id === clientId);
  if (!client) return null;
  client.optedOut = true;
  client.optedOutAt = nowIso;
  client.stage = 'opted_out';
  client.updatedAt = nowIso;
  if (typeof notes === 'string') client.notes = notes;
  const email = client.email.toLowerCase();
  for (const fu of localStore.followUps) {
    if (
      (fu.clientId === client.id || fu.clientEmail.toLowerCase() === email) &&
      (fu.status === 'due' || fu.status === 'scheduled' || fu.status === 'sending')
    ) {
      fu.status = 'stopped_optout';
      fu.stopReason = stopReason;
      fu.claimToken = undefined;
      fu.claimExpiresAt = undefined;
    }
  }
  for (const msg of localStore.outboundMessages) {
    if (
      msg.recipientEmail.toLowerCase() === email &&
      (msg.entityType === 'followup' || msg.entityType === 'consultation_reminder') &&
      (msg.status === 'pending' || msg.status === 'not_configured')
    ) {
      msg.status = 'suppressed';
      msg.error = stopReason;
      msg.leaseExpiresAt = undefined;
      msg.updatedAt = nowIso;
    }
  }
  persistLocalStore();
  return client;
}

export async function markFollowUpRepliedTransactional(followUpId: string, reason = 'Prospect replied. Automated follow-up stopped.'): Promise<FollowUpRecord | null> {
  const nowIso = new Date().toISOString();
  if (databaseMode === 'neon_postgres' && pool) {
    const pgClient = await pool.connect();
    try {
      await pgClient.query('BEGIN');
      const fuLook = await pgClient.query('SELECT * FROM follow_ups WHERE id = $1 LIMIT 1', [followUpId]);
      if (fuLook.rows.length === 0) {
        await pgClient.query('ROLLBACK');
        return null;
      }
      const email = String(fuLook.rows[0].client_email).toLowerCase();
      await pgClient.query("SELECT pg_advisory_xact_lock(hashtext('client_outreach:' || $1))", [email]);
      const upd = await pgClient.query(
        `UPDATE follow_ups
         SET status = 'stopped_replied', stop_reason = $2, claim_token = NULL, claim_expires_at = NULL
         WHERE id = $1
         RETURNING *`,
        [followUpId, reason]
      );
      await pgClient.query(
        `UPDATE outbound_messages
         SET status = 'suppressed', error = $2, lease_expires_at = NULL, updated_at = $3::timestamptz
         WHERE entity_type = 'followup' AND entity_id = $1 AND status IN ('pending', 'not_configured')`,
        [followUpId, reason, nowIso]
      );
      await pgClient.query('COMMIT');
      return mapFollowUpRow(upd.rows[0]);
    } catch (err) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      pgClient.release();
    }
  }
  const fu = localStore.followUps.find((f) => f.id === followUpId);
  if (!fu) return null;
  fu.status = 'stopped_replied';
  fu.stopReason = reason;
  fu.claimToken = undefined;
  fu.claimExpiresAt = undefined;
  for (const msg of localStore.outboundMessages) {
    if (
      msg.entityType === 'followup' &&
      msg.entityId === followUpId &&
      (msg.status === 'pending' || msg.status === 'not_configured')
    ) {
      msg.status = 'suppressed';
      msg.error = reason;
      msg.leaseExpiresAt = undefined;
      msg.updatedAt = nowIso;
    }
  }
  persistLocalStore();
  return fu;
}

export interface PersistEnquiryTransactionInput {
  client: ClientRecord;
  enquiry: EnquiryRecord;
  workflowRun: WorkflowRunRecord;
  followUp?: FollowUpRecord;
  optOutClientId?: string;
  outboxIntent?: {
    idempotencyKey: string;
    recipientEmail: string;
    subject: string;
    bodyText: string;
    senderName: string;
  };
}

export async function persistEnquiryWithOptionalOutbox(
  input: PersistEnquiryTransactionInput
): Promise<void> {
  const nowIso = new Date().toISOString();
  const stopReason = 'Contact opted out. Automated outreach permanently stopped.';
  if (databaseMode === 'neon_postgres' && pool) {
    const pgClient = await pool.connect();
    try {
      await pgClient.query('BEGIN');
      await pgClient.query("SELECT pg_advisory_xact_lock(hashtext('client_outreach:' || $1))", [
        input.client.email.toLowerCase(),
      ]);

      await pgClient.query(
        `INSERT INTO clients (
           id, name, email, company, phone, stage, interest,
           consent_given, consent_timestamp, opted_out, opted_out_at,
           source_channel, notes, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         ON CONFLICT (email) DO UPDATE SET
           name = EXCLUDED.name,
           company = COALESCE(NULLIF(EXCLUDED.company, ''), clients.company),
           phone = COALESCE(EXCLUDED.phone, clients.phone),
           stage = CASE WHEN clients.opted_out THEN 'opted_out' ELSE EXCLUDED.stage END,
           interest = EXCLUDED.interest,
           opted_out = clients.opted_out OR EXCLUDED.opted_out,
           opted_out_at = COALESCE(clients.opted_out_at, EXCLUDED.opted_out_at),
           notes = EXCLUDED.notes,
           updated_at = EXCLUDED.updated_at`,
        [
          input.client.id,
          input.client.name,
          input.client.email.toLowerCase(),
          input.client.company,
          input.client.phone ?? null,
          input.client.stage,
          input.client.interest,
          input.client.consentGiven,
          input.client.consentTimestamp,
          input.client.optedOut,
          input.client.optedOutAt ?? null,
          input.client.sourceChannel,
          input.client.notes,
          input.client.createdAt,
          input.client.updatedAt,
        ]
      );

      const e = input.enquiry;
      await pgClient.query(
        `INSERT INTO enquiries (
           id, client_id, client_name, client_email, channel, subject, message,
           category, urgency, need, preferred_time, missing_fields, reason_badge,
           status, confidence, ai_recommendation, draft_reply, final_reply, citations,
           sensitive_action, prompt_injection_flag, suggested_slot, created_at,
           first_response_at, resolved_at, handled_by, thread_id, workflow_run_id,
           delivery_provider_id, delivery_error
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18,$19::jsonb,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)`,
        [
          e.id, e.clientId, e.clientName, e.clientEmail.toLowerCase(), e.channel, e.subject, e.message,
          e.category, e.urgency, e.need, e.preferredTime ?? null, JSON.stringify(e.missingFields),
          e.reasonBadge, e.status, e.confidence, e.aiRecommendation, e.draftReply, e.finalReply ?? null,
          JSON.stringify(e.citations), e.sensitiveAction, e.promptInjectionFlag, e.suggestedSlot ?? null,
          e.createdAt, e.firstResponseAt ?? null, e.resolvedAt ?? null, e.handledBy, e.threadId,
          e.workflowRunId ?? null, e.deliveryProviderId ?? null, e.deliveryError ?? null,
        ]
      );

      const w = input.workflowRun;
      await pgClient.query(
        `INSERT INTO workflow_runs (
           id, thread_id, enquiry_id, label, outcome, autonomy_level,
           confidence, steps, model_used, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)`,
        [
          w.id, w.threadId, w.enquiryId ?? null, w.label, w.outcome,
          w.autonomyLevel, w.confidence, JSON.stringify(w.steps), w.modelUsed, w.createdAt,
        ]
      );

      if (input.optOutClientId) {
        await pgClient.query(
          `UPDATE follow_ups
           SET status = 'stopped_optout', stop_reason = $2, claim_token = NULL, claim_expires_at = NULL
           WHERE (client_id = $1 OR LOWER(client_email) = $3)
             AND status IN ('due', 'scheduled', 'sending')`,
          [input.optOutClientId, stopReason, input.client.email.toLowerCase()]
        );
        await pgClient.query(
          `UPDATE outbound_messages
           SET status = 'suppressed', error = $2, lease_expires_at = NULL, updated_at = $3::timestamptz
           WHERE LOWER(recipient_email) = $1
             AND entity_type IN ('followup', 'consultation_reminder')
             AND status IN ('pending', 'not_configured')`,
          [input.client.email.toLowerCase(), stopReason, nowIso]
        );
      } else if (input.followUp) {
        const fu = input.followUp;
        await pgClient.query(
          `INSERT INTO follow_ups (
             id, client_id, client_name, client_email, enquiry_id, subject,
             draft_message, due_date, unanswered_count, max_attempts, status,
             last_sent_at, stop_reason, delivery_provider_id, delivery_error, created_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
          [
            fu.id, fu.clientId, fu.clientName, fu.clientEmail.toLowerCase(), fu.enquiryId ?? null,
            fu.subject, fu.draftMessage, fu.dueDate, fu.unansweredCount, fu.maxAttempts, fu.status,
            fu.lastSentAt ?? null, fu.stopReason ?? null, fu.deliveryProviderId ?? null,
            fu.deliveryError ?? null, fu.createdAt,
          ]
        );
      }

      if (input.outboxIntent) {
        const outId = `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        await pgClient.query(
          `INSERT INTO outbound_messages (
             id, idempotency_key, entity_type, entity_id, recipient_email,
             subject, body_text, sender_name, status, attempts, created_at, updated_at
           ) VALUES ($1,$2,'enquiry',$3,$4,$5,$6,$7,'pending',0,$8,$8)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            outId,
            input.outboxIntent.idempotencyKey,
            e.id,
            input.outboxIntent.recipientEmail.toLowerCase(),
            input.outboxIntent.subject,
            input.outboxIntent.bodyText,
            input.outboxIntent.senderName,
            nowIso,
          ]
        );
      }

      await pgClient.query('COMMIT');
      return;
    } catch (err) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      pgClient.release();
    }
  }

  // Local fallback atomic in-memory commit
  const existingIdx = localStore.clients.findIndex(
    (c) => c.email.toLowerCase() === input.client.email.toLowerCase()
  );
  if (existingIdx >= 0) {
    const prev = localStore.clients[existingIdx];
    localStore.clients[existingIdx] = {
      ...input.client,
      optedOut: prev.optedOut || input.client.optedOut,
      optedOutAt: prev.optedOutAt || input.client.optedOutAt,
      stage: prev.optedOut ? 'opted_out' : input.client.stage,
    };
  } else {
    localStore.clients.unshift(input.client);
  }
  localStore.enquiries.unshift(input.enquiry);
  localStore.workflowRuns.unshift(input.workflowRun);

  if (input.optOutClientId) {
    const email = input.client.email.toLowerCase();
    for (const fu of localStore.followUps) {
      if (
        (fu.clientId === input.optOutClientId || fu.clientEmail.toLowerCase() === email) &&
        (fu.status === 'due' || fu.status === 'scheduled' || fu.status === 'sending')
      ) {
        fu.status = 'stopped_optout';
        fu.stopReason = stopReason;
        fu.claimToken = undefined;
        fu.claimExpiresAt = undefined;
      }
    }
    for (const msg of localStore.outboundMessages) {
      if (
        msg.recipientEmail.toLowerCase() === email &&
        (msg.entityType === 'followup' || msg.entityType === 'consultation_reminder') &&
        (msg.status === 'pending' || msg.status === 'not_configured')
      ) {
        msg.status = 'suppressed';
        msg.error = stopReason;
        msg.leaseExpiresAt = undefined;
        msg.updatedAt = nowIso;
      }
    }
  } else if (input.followUp) {
    localStore.followUps.unshift(input.followUp);
  }

  if (input.outboxIntent) {
    const exists = localStore.outboundMessages.some(
      (m) => m.idempotencyKey === input.outboxIntent!.idempotencyKey
    );
    if (!exists) {
      localStore.outboundMessages.unshift({
        id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        idempotencyKey: input.outboxIntent.idempotencyKey,
        entityType: 'enquiry',
        entityId: input.enquiry.id,
        recipientEmail: input.outboxIntent.recipientEmail.toLowerCase(),
        subject: input.outboxIntent.subject,
        bodyText: input.outboxIntent.bodyText,
        senderName: input.outboxIntent.senderName,
        status: 'pending',
        attempts: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }
  persistLocalStore();
}

export type FollowUpClaimResult =
  | { action: 'claimed'; followUp: FollowUpRecord; attemptNumber: number; claimToken: string }
  | { action: 'stopped'; followUp: FollowUpRecord; reason: string }
  | { action: 'skip'; reason: 'not_found' | 'not_due' | 'in_flight' | 'uncertain' | 'already_accepted'; followUp?: FollowUpRecord; outbox?: OutboundMessageRecord };

const FOLLOWUP_CLAIM_MS = 60_000;

export async function claimFollowUpForDispatch(
  followUpId: string,
  options: { businessDate: string; allowPromoteScheduled?: boolean; nowMs?: number }
): Promise<FollowUpClaimResult> {
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const claimExpiresIso = new Date(nowMs + FOLLOWUP_CLAIM_MS).toISOString();
  const claimToken = `fuc-${randomBytes(10).toString('hex')}`;

  if (databaseMode === 'neon_postgres' && pool) {
    const pgClient = await pool.connect();
    try {
      await pgClient.query('BEGIN');
      const peek = await pgClient.query('SELECT client_email FROM follow_ups WHERE id = $1 LIMIT 1', [
        followUpId,
      ]);
      if (peek.rows.length === 0) {
        await pgClient.query('ROLLBACK');
        return { action: 'skip', reason: 'not_found' };
      }
      const email = String(peek.rows[0].client_email).toLowerCase();
      await pgClient.query("SELECT pg_advisory_xact_lock(hashtext('client_outreach:' || $1))", [email]);

      const fuRes = await pgClient.query('SELECT * FROM follow_ups WHERE id = $1 FOR UPDATE', [
        followUpId,
      ]);
      const fu = mapFollowUpRow(fuRes.rows[0]);

      if (
        fu.status === 'scheduled' &&
        options.allowPromoteScheduled &&
        fu.dueDate <= options.businessDate
      ) {
        fu.status = 'due';
      }

      if (fu.status === 'sending') {
        const expMs = fu.claimExpiresAt ? new Date(fu.claimExpiresAt).getTime() : 0;
        if (expMs > nowMs) {
          await pgClient.query('COMMIT');
          return { action: 'skip', reason: 'in_flight', followUp: fu };
        }
        // Expired claim: check outbox before ever re-claiming
        const attemptKey = `fu:${fu.id}:attempt:${fu.unansweredCount + 1}`;
        const obRes = await pgClient.query('SELECT * FROM outbound_messages WHERE idempotency_key = $1 LIMIT 1', [
          attemptKey,
        ]);
        if (obRes.rows.length > 0) {
          const ob = mapOutboundRow(obRes.rows[0]);
          if (ob.status === 'accepted_by_provider') {
            await pgClient.query('COMMIT');
            return { action: 'skip', reason: 'already_accepted', followUp: fu, outbox: ob };
          }
          if (ob.status === 'uncertain' || (ob.status === 'sending' && ob.leaseExpiresAt && new Date(ob.leaseExpiresAt).getTime() > nowMs)) {
            await pgClient.query('COMMIT');
            return { action: 'skip', reason: ob.status === 'uncertain' ? 'uncertain' : 'in_flight', followUp: fu, outbox: ob };
          }
          if (ob.status === 'sending') {
            await pgClient.query(
              `UPDATE outbound_messages SET status = 'uncertain', error = 'Expired sending lease recovered without blind resend.', lease_expires_at = NULL, updated_at = $2::timestamptz WHERE id = $1`,
              [ob.id, nowIso]
            );
            await pgClient.query(
              `UPDATE follow_ups SET status = 'due', claim_token = NULL, claim_expires_at = NULL, delivery_error = 'Previous dispatch ended uncertain; verify provider logs before resending.' WHERE id = $1`,
              [fu.id]
            );
            await pgClient.query('COMMIT');
            return { action: 'skip', reason: 'uncertain', followUp: fu, outbox: ob };
          }
        }
        fu.status = 'due';
      }

      if (fu.status !== 'due') {
        await pgClient.query('COMMIT');
        return { action: 'skip', reason: 'not_due', followUp: fu };
      }

      const cliRes = await pgClient.query('SELECT * FROM clients WHERE id = $1 OR LOWER(email) = $2 LIMIT 1 FOR UPDATE', [
        fu.clientId,
        email,
      ]);
      const client = cliRes.rows.length > 0 ? mapClientRow(cliRes.rows[0]) : undefined;

      if (client?.optedOut || client?.stage === 'opted_out') {
        const reason = 'Contact opted out. Automated outreach permanently stopped.';
        const upd = await pgClient.query(
          `UPDATE follow_ups SET status = 'stopped_optout', stop_reason = $2, claim_token = NULL, claim_expires_at = NULL WHERE id = $1 RETURNING *`,
          [fu.id, reason]
        );
        await pgClient.query('COMMIT');
        return { action: 'stopped', followUp: mapFollowUpRow(upd.rows[0]), reason };
      }

      const replyRes = await pgClient.query(
        'SELECT 1 FROM inbound_replies WHERE LOWER(client_email) = $1 AND received_at >= $2::timestamptz LIMIT 1',
        [email, fu.createdAt]
      );
      if (replyRes.rows.length > 0) {
        const reason = 'Prospect replied. Automated follow-up stopped.';
        const upd = await pgClient.query(
          `UPDATE follow_ups SET status = 'stopped_replied', stop_reason = $2, claim_token = NULL, claim_expires_at = NULL WHERE id = $1 RETURNING *`,
          [fu.id, reason]
        );
        await pgClient.query('COMMIT');
        return { action: 'stopped', followUp: mapFollowUpRow(upd.rows[0]), reason };
      }

      const conRes = await pgClient.query(
        `SELECT 1 FROM consultations WHERE (client_id = $1 OR LOWER(client_email) = $2) AND status <> 'cancelled' LIMIT 1`,
        [fu.clientId, email]
      );
      if (conRes.rows.length > 0 || client?.stage === 'consultation_booked' || client?.stage === 'active_client') {
        const reason = 'Consultation booked. Automated follow-up stopped.';
        const upd = await pgClient.query(
          `UPDATE follow_ups SET status = 'stopped_converted', stop_reason = $2, claim_token = NULL, claim_expires_at = NULL WHERE id = $1 RETURNING *`,
          [fu.id, reason]
        );
        await pgClient.query('COMMIT');
        return { action: 'stopped', followUp: mapFollowUpRow(upd.rows[0]), reason };
      }

      const limit = Math.min(2, fu.maxAttempts || 2);
      if (fu.unansweredCount >= limit) {
        const reason = `Stopped after ${limit} unanswered follow-up messages per BLEN policy.`;
        const upd = await pgClient.query(
          `UPDATE follow_ups SET status = 'stopped_max_attempts', stop_reason = $2, claim_token = NULL, claim_expires_at = NULL WHERE id = $1 RETURNING *`,
          [fu.id, reason]
        );
        await pgClient.query('COMMIT');
        return { action: 'stopped', followUp: mapFollowUpRow(upd.rows[0]), reason };
      }

      const attemptNumber = fu.unansweredCount + 1;
      const attemptKey = `fu:${fu.id}:attempt:${attemptNumber}`;
      const existingOutRes = await pgClient.query(
        'SELECT * FROM outbound_messages WHERE idempotency_key = $1 LIMIT 1',
        [attemptKey]
      );
      if (existingOutRes.rows.length > 0) {
        const ob = mapOutboundRow(existingOutRes.rows[0]);
        if (ob.status === 'accepted_by_provider') {
          await pgClient.query('COMMIT');
          return { action: 'skip', reason: 'already_accepted', followUp: fu, outbox: ob };
        }
        if (ob.status === 'uncertain') {
          await pgClient.query('COMMIT');
          return { action: 'skip', reason: 'uncertain', followUp: fu, outbox: ob };
        }
        if (ob.status === 'suppressed') {
          await pgClient.query('COMMIT');
          return { action: 'skip', reason: 'not_due', followUp: fu, outbox: ob };
        }
      }

      const claimedRes = await pgClient.query(
        `UPDATE follow_ups
         SET status = 'sending', claim_token = $2, claim_expires_at = $3::timestamptz
         WHERE id = $1
         RETURNING *`,
        [fu.id, claimToken, claimExpiresIso]
      );
      await pgClient.query('COMMIT');
      return { action: 'claimed', followUp: mapFollowUpRow(claimedRes.rows[0]), attemptNumber, claimToken };
    } catch (err) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      pgClient.release();
    }
  }

  // Local fallback synchronized single-threaded claim + recheck
  const fu = localStore.followUps.find((f) => f.id === followUpId);
  if (!fu) return { action: 'skip', reason: 'not_found' };
  const email = fu.clientEmail.toLowerCase();

  if (fu.status === 'scheduled' && options.allowPromoteScheduled && fu.dueDate <= options.businessDate) {
    fu.status = 'due';
  }
  if (fu.status === 'sending') {
    const expMs = fu.claimExpiresAt ? new Date(fu.claimExpiresAt).getTime() : 0;
    if (expMs > nowMs) {
      return { action: 'skip', reason: 'in_flight', followUp: { ...fu } };
    }
    const attemptKey = `fu:${fu.id}:attempt:${fu.unansweredCount + 1}`;
    const ob = localStore.outboundMessages.find((m) => m.idempotencyKey === attemptKey);
    if (ob) {
      if (ob.status === 'accepted_by_provider') {
        return { action: 'skip', reason: 'already_accepted', followUp: { ...fu }, outbox: ob };
      }
      if (ob.status === 'uncertain') {
        return { action: 'skip', reason: 'uncertain', followUp: { ...fu }, outbox: ob };
      }
      if (ob.status === 'sending') {
        ob.status = 'uncertain';
        ob.error = 'Expired sending lease recovered without blind resend.';
        ob.leaseExpiresAt = undefined;
        ob.updatedAt = nowIso;
        fu.status = 'due';
        fu.claimToken = undefined;
        fu.claimExpiresAt = undefined;
        fu.deliveryError = 'Previous dispatch ended uncertain; verify provider logs before resending.';
        persistLocalStore();
        return { action: 'skip', reason: 'uncertain', followUp: { ...fu }, outbox: ob };
      }
    }
    fu.status = 'due';
  }
  if (fu.status !== 'due') {
    return { action: 'skip', reason: 'not_due', followUp: { ...fu } };
  }

  const client = localStore.clients.find((c) => c.id === fu.clientId || c.email.toLowerCase() === email);
  if (client?.optedOut || client?.stage === 'opted_out') {
    fu.status = 'stopped_optout';
    fu.stopReason = 'Contact opted out. Automated outreach permanently stopped.';
    fu.claimToken = undefined;
    fu.claimExpiresAt = undefined;
    persistLocalStore();
    return { action: 'stopped', followUp: { ...fu }, reason: fu.stopReason };
  }

  const replied = localStore.inboundReplies.some(
    (r) => r.clientEmail.toLowerCase() === email && r.receivedAt >= fu.createdAt
  );
  if (replied) {
    fu.status = 'stopped_replied';
    fu.stopReason = 'Prospect replied. Automated follow-up stopped.';
    fu.claimToken = undefined;
    fu.claimExpiresAt = undefined;
    persistLocalStore();
    return { action: 'stopped', followUp: { ...fu }, reason: fu.stopReason };
  }

  const booked =
    client?.stage === 'consultation_booked' ||
    client?.stage === 'active_client' ||
    localStore.consultations.some(
      (c) => (c.clientId === fu.clientId || c.clientEmail.toLowerCase() === email) && c.status !== 'cancelled'
    );
  if (booked) {
    fu.status = 'stopped_converted';
    fu.stopReason = 'Consultation booked. Automated follow-up stopped.';
    fu.claimToken = undefined;
    fu.claimExpiresAt = undefined;
    persistLocalStore();
    return { action: 'stopped', followUp: { ...fu }, reason: fu.stopReason };
  }

  const limit = Math.min(2, fu.maxAttempts || 2);
  if (fu.unansweredCount >= limit) {
    fu.status = 'stopped_max_attempts';
    fu.stopReason = `Stopped after ${limit} unanswered follow-up messages per BLEN policy.`;
    fu.claimToken = undefined;
    fu.claimExpiresAt = undefined;
    persistLocalStore();
    return { action: 'stopped', followUp: { ...fu }, reason: fu.stopReason };
  }

  const attemptNumber = fu.unansweredCount + 1;
  const attemptKey = `fu:${fu.id}:attempt:${attemptNumber}`;
  const ob = localStore.outboundMessages.find((m) => m.idempotencyKey === attemptKey);
  if (ob) {
    if (ob.status === 'accepted_by_provider') {
      return { action: 'skip', reason: 'already_accepted', followUp: { ...fu }, outbox: ob };
    }
    if (ob.status === 'uncertain') {
      return { action: 'skip', reason: 'uncertain', followUp: { ...fu }, outbox: ob };
    }
    if (ob.status === 'suppressed') {
      return { action: 'skip', reason: 'not_due', followUp: { ...fu }, outbox: ob };
    }
  }

  fu.status = 'sending';
  fu.claimToken = claimToken;
  fu.claimExpiresAt = claimExpiresIso;
  persistLocalStore();
  return { action: 'claimed', followUp: { ...fu }, attemptNumber, claimToken };
}

export async function finalizeFollowUpDispatch(
  followUpId: string,
  claimToken: string,
  update: {
    status: FollowUpRecord['status'];
    dueDate: string;
    unansweredCount: number;
    lastSentAt?: string;
    stopReason?: string;
    deliveryProviderId?: string;
    deliveryError?: string;
  }
): Promise<{ applied: boolean; followUp: FollowUpRecord | null }> {
  if (databaseMode === 'neon_postgres' && pool) {
    const pgClient = await pool.connect();
    try {
      await pgClient.query('BEGIN');
      const peek = await pgClient.query('SELECT client_email FROM follow_ups WHERE id = $1 LIMIT 1', [
        followUpId,
      ]);
      if (peek.rows.length === 0) {
        await pgClient.query('ROLLBACK');
        return { applied: false, followUp: null };
      }
      const email = String(peek.rows[0].client_email).toLowerCase();
      await pgClient.query("SELECT pg_advisory_xact_lock(hashtext('client_outreach:' || $1))", [email]);

      // Conditional update ensures a concurrent reply/opt-out/booking suppression is NEVER overwritten
      const upd = await pgClient.query(
        `UPDATE follow_ups
         SET due_date = $3,
             unanswered_count = $4,
             status = $5,
             last_sent_at = $6,
             stop_reason = $7,
             delivery_provider_id = $8,
             delivery_error = $9,
             claim_token = NULL,
             claim_expires_at = NULL
         WHERE id = $1 AND status = 'sending' AND claim_token = $2
         RETURNING *`,
        [
          followUpId,
          claimToken,
          update.dueDate,
          update.unansweredCount,
          update.status,
          update.lastSentAt ?? null,
          update.stopReason ?? null,
          update.deliveryProviderId ?? null,
          update.deliveryError ?? null,
        ]
      );
      if (upd.rows.length === 0) {
        const cur = await pgClient.query('SELECT * FROM follow_ups WHERE id = $1 LIMIT 1', [followUpId]);
        await pgClient.query('COMMIT');
        return {
          applied: false,
          followUp: cur.rows.length > 0 ? mapFollowUpRow(cur.rows[0]) : null,
        };
      }
      await pgClient.query('COMMIT');
      return { applied: true, followUp: mapFollowUpRow(upd.rows[0]) };
    } catch (err) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      pgClient.release();
    }
  }

  const fu = localStore.followUps.find((f) => f.id === followUpId);
  if (!fu) return { applied: false, followUp: null };
  if (fu.status !== 'sending' || fu.claimToken !== claimToken) {
    return { applied: false, followUp: { ...fu } };
  }
  fu.dueDate = update.dueDate;
  fu.unansweredCount = update.unansweredCount;
  fu.status = update.status;
  fu.lastSentAt = update.lastSentAt;
  fu.stopReason = update.stopReason;
  fu.deliveryProviderId = update.deliveryProviderId;
  fu.deliveryError = update.deliveryError;
  fu.claimToken = undefined;
  fu.claimExpiresAt = undefined;
  persistLocalStore();
  return { applied: true, followUp: { ...fu } };
}

export async function isClientSuppressedForOutreach(
  recipientEmail: string,
  entityType: 'enquiry' | 'followup' | 'consultation_reminder',
  entityId: string
): Promise<{ suppressed: boolean; reason?: string }> {
  const email = recipientEmail.trim().toLowerCase();
  if (databaseMode === 'neon_postgres' && pool) {
    if (entityType === 'enquiry') return { suppressed: false };
    const cliRes = await pool.query('SELECT opted_out, stage FROM clients WHERE LOWER(email) = $1 LIMIT 1', [
      email,
    ]);
    if (cliRes.rows[0]?.opted_out || cliRes.rows[0]?.stage === 'opted_out') {
      return { suppressed: true, reason: 'Client opted out.' };
    }
    if (entityType === 'consultation_reminder') {
      const conRes = await pool.query('SELECT status, reminder_sent FROM consultations WHERE id = $1 LIMIT 1', [
        entityId,
      ]);
      if (
        conRes.rows.length === 0 ||
        conRes.rows[0].reminder_sent ||
        conRes.rows[0].status === 'cancelled' ||
        conRes.rows[0].status === 'completed'
      ) {
        return { suppressed: true, reason: 'Consultation already reminded, cancelled, or completed.' };
      }
      return { suppressed: false };
    }
    const fuRes = await pool.query('SELECT status, created_at FROM follow_ups WHERE id = $1 LIMIT 1', [entityId]);
    if (fuRes.rows.length === 0 || !['due', 'scheduled'].includes(String(fuRes.rows[0].status))) {
      return { suppressed: true, reason: 'Follow-up is no longer active.' };
    }
    const repRes = await pool.query(
      'SELECT 1 FROM inbound_replies WHERE LOWER(client_email) = $1 AND received_at >= $2::timestamptz LIMIT 1',
      [email, fuRes.rows[0].created_at]
    );
    if (repRes.rows.length > 0) return { suppressed: true, reason: 'Client replied.' };
    return { suppressed: false };
  }

  if (entityType === 'enquiry') return { suppressed: false };
  const client = localStore.clients.find((c) => c.email.toLowerCase() === email);
  if (client?.optedOut || client?.stage === 'opted_out') {
    return { suppressed: true, reason: 'Client opted out.' };
  }
  if (entityType === 'consultation_reminder') {
    const con = localStore.consultations.find((c) => c.id === entityId);
    if (!con || con.reminderSent || con.status === 'cancelled' || con.status === 'completed') {
      return { suppressed: true, reason: 'Consultation already reminded, cancelled, or completed.' };
    }
    return { suppressed: false };
  }
  const fu = localStore.followUps.find((f) => f.id === entityId);
  if (!fu || (fu.status !== 'due' && fu.status !== 'scheduled')) {
    return { suppressed: true, reason: 'Follow-up is no longer active.' };
  }
  const replied = localStore.inboundReplies.some(
    (r) => r.clientEmail.toLowerCase() === email && r.receivedAt >= fu.createdAt
  );
  if (replied) return { suppressed: true, reason: 'Client replied.' };
  return { suppressed: false };
}

export async function upsertKnowledgeDoc(doc: KnowledgeDoc): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    const validVec = doc.embedding && doc.embedding.length === 768 ? doc.embedding : null;
    if (pgvectorEnabled && validVec) {
      await pool.query(
        `INSERT INTO knowledge_docs (
           id, title, source, category, owner, version, approval_status,
           access_level, content, embedding_json, embedding, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::vector,$12)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           source = EXCLUDED.source,
           category = EXCLUDED.category,
           owner = EXCLUDED.owner,
           version = EXCLUDED.version,
           approval_status = EXCLUDED.approval_status,
           access_level = EXCLUDED.access_level,
           content = EXCLUDED.content,
           embedding_json = EXCLUDED.embedding_json,
           embedding = EXCLUDED.embedding,
           updated_at = EXCLUDED.updated_at`,
        [
          doc.id,
          doc.title,
          doc.source,
          doc.category,
          doc.owner,
          doc.version,
          doc.approvalStatus,
          doc.accessLevel,
          doc.content,
          doc.embedding ?? null,
          toVectorLiteral(validVec),
          doc.updatedAt,
        ]
      );
    } else {
      await pool.query(
        `INSERT INTO knowledge_docs (
           id, title, source, category, owner, version, approval_status,
           access_level, content, embedding_json, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           source = EXCLUDED.source,
           category = EXCLUDED.category,
           owner = EXCLUDED.owner,
           version = EXCLUDED.version,
           approval_status = EXCLUDED.approval_status,
           access_level = EXCLUDED.access_level,
           content = EXCLUDED.content,
           embedding_json = EXCLUDED.embedding_json,
           updated_at = EXCLUDED.updated_at`,
        [
          doc.id,
          doc.title,
          doc.source,
          doc.category,
          doc.owner,
          doc.version,
          doc.approvalStatus,
          doc.accessLevel,
          doc.content,
          doc.embedding ?? null,
          doc.updatedAt,
        ]
      );
    }
    return;
  }

  const idx = localStore.knowledgeDocs.findIndex((d) => d.id === doc.id);
  if (idx >= 0) localStore.knowledgeDocs[idx] = doc;
  else localStore.knowledgeDocs.unshift(doc);
  persistLocalStore();
}

export async function deleteKnowledgeDoc(id: string): Promise<KnowledgeDoc | null> {
  if (databaseMode === 'neon_postgres' && pool) {
    const res = await pool.query(
      'DELETE FROM knowledge_docs WHERE id = $1 RETURNING *',
      [id]
    );
    return res.rows.length > 0 ? mapKnowledgeDocRow(res.rows[0]) : null;
  }
  const idx = localStore.knowledgeDocs.findIndex((d) => d.id === id);
  if (idx < 0) return null;
  const [removed] = localStore.knowledgeDocs.splice(idx, 1);
  persistLocalStore();
  return removed;
}

export async function vectorSearchApprovedDocs(
  queryEmbedding: number[],
  topK = 3,
  allowedAccessLevels: KnowledgeAccessLevel[] = ['public']
): Promise<Array<{ doc: KnowledgeDoc; similarity: number }>> {
  const safeLevels = Array.from(new Set(allowedAccessLevels)).filter(
    (l): l is KnowledgeAccessLevel =>
      l === 'public' || l === 'internal' || l === 'founder_only'
  );
  if (
    safeLevels.length === 0 ||
    databaseMode !== 'neon_postgres' ||
    !pool ||
    !pgvectorEnabled ||
    queryEmbedding.length !== 768
  ) {
    return [];
  }

  try {
    const vecLiteral = toVectorLiteral(queryEmbedding);
    const res = await pool.query(
      `SELECT *, (1 - (embedding <=> $1::vector)) AS similarity
       FROM knowledge_docs
       WHERE approval_status = 'approved'
         AND embedding IS NOT NULL
         AND access_level = ANY($3::text[])
       ORDER BY embedding <=> $1::vector
       LIMIT $2`,
      [vecLiteral, topK, safeLevels]
    );
    return res.rows.map((r) => ({
      doc: mapKnowledgeDocRow(r),
      similarity: Math.max(0, Number(r.similarity ?? 0)),
    }));
  } catch (err) {
    console.warn('pgvector search fallback triggered:', (err as Error)?.message);
    return [];
  }
}

export async function insertEvaluationRun(report: EvaluationReport): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query(
      `INSERT INTO evaluation_runs (
         id, ran_at, total_scenarios, classification_accuracy, grounded_answer_rate,
         wrong_answer_rate, booking_optout_correctness, escalation_accuracy,
         passed_target, results, mode, model_used, prompt_version,
         avg_latency_ms, failed_calls_count
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15)`,
      [
        report.id,
        report.ranAt,
        report.totalScenarios,
        report.classificationAccuracy,
        report.groundedAnswerRate,
        report.wrongAnswerRate,
        report.bookingAndOptOutCorrectness,
        report.escalationAccuracy,
        report.passedTarget,
        JSON.stringify(report.results),
        report.mode ?? 'deterministic_rules',
        report.modelUsed ?? 'deterministic-rules',
        report.promptVersion ?? 'rules-v1',
        report.avgLatencyMs ?? null,
        report.failedCallsCount ?? null,
      ]
    );
    return;
  }
  localStore.evaluationRuns.unshift(report);
  persistLocalStore();
}

export async function saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  if (databaseMode === 'neon_postgres' && pool) {
    const existing = await pool.query('SELECT * FROM app_settings WHERE id = 1');
    const current = existing.rows.length > 0 ? mapSettingsRow(existing.rows[0]) : { ...DEFAULT_SETTINGS };
    const next: AppSettings = { ...current, ...patch };
    await pool.query(
      `UPDATE app_settings SET
         autonomy_level = $1,
         ai_disclosure_enabled = $2,
         ai_disclosure_text = $3,
         data_retention_days = $4,
         ndpa_notice_text = $5,
         email_sender_name = $6,
         working_hours_start = $7,
         working_hours_end = $8,
         updated_at = NOW()
       WHERE id = 1`,
      [
        next.autonomyLevel,
        next.aiDisclosureEnabled,
        next.aiDisclosureText,
        next.dataRetentionDays,
        next.ndpaNoticeText,
        next.emailSenderName,
        next.workingHoursStart,
        next.workingHoursEnd,
      ]
    );
    return next;
  }

  localStore.settings = { ...localStore.settings, ...patch };
  persistLocalStore();
  return { ...localStore.settings };
}

export async function saveBaseline(patch: Partial<BaselineMetrics>): Promise<BaselineMetrics> {
  const updatedAt = new Date().toISOString();
  if (databaseMode === 'neon_postgres' && pool) {
    const existing = await pool.query('SELECT * FROM baseline_metrics WHERE id = 1');
    const current = existing.rows.length > 0 ? mapBaselineRow(existing.rows[0]) : { ...DEFAULT_BASELINE };
    const next: BaselineMetrics = { ...current, ...patch, updatedAt };
    await pool.query(
      `UPDATE baseline_metrics SET
         first_response_minutes = $1,
         pct_replies_under_5_min = $2,
         pct_bookings_without_manual_steps = $3,
         founder_admin_hours_per_week = $4,
         kb_answer_accuracy_pct = $5,
         validated_with_founder = $6,
         notes = $7,
         updated_at = $8
       WHERE id = 1`,
      [
        next.firstResponseMinutes,
        next.pctRepliesUnder5Min,
        next.pctBookingsWithoutManualSteps,
        next.founderAdminHoursPerWeek,
        next.kbAnswerAccuracyPct,
        next.validatedWithFounder,
        next.notes,
        updatedAt,
      ]
    );
    return next;
  }

  localStore.baseline = { ...localStore.baseline, ...patch, updatedAt };
  persistLocalStore();
  return { ...localStore.baseline };
}

export async function addAuditEvent(
  event: Omit<AuditEvent, 'id' | 'createdAt'>
): Promise<AuditEvent> {
  const created: AuditEvent = {
    ...event,
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  };

  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query(
      `INSERT INTO audit_events (id, actor, action, entity_type, entity_id, summary, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        created.id,
        created.actor,
        created.action,
        created.entityType,
        created.entityId,
        created.summary,
        created.createdAt,
      ]
    );
    return created;
  }

  localStore.auditEvents.unshift(created);
  if (localStore.auditEvents.length > 150) {
    localStore.auditEvents = localStore.auditEvents.slice(0, 150);
  }
  persistLocalStore();
  return created;
}

export async function purgePartnerData(actorName: string): Promise<void> {
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query('DELETE FROM follow_ups');
    await pool.query('DELETE FROM consultations');
    await pool.query('DELETE FROM enquiries');
    await pool.query('DELETE FROM workflow_runs');
    await pool.query('DELETE FROM evaluation_runs');
    await pool.query("DELETE FROM knowledge_docs WHERE access_level <> 'public'");
    await pool.query('DELETE FROM clients');
    await pool.query('DELETE FROM audit_events');
    await pool.query('DELETE FROM outbound_messages');
    await pool.query('DELETE FROM inbound_replies');
    await pool.query('DELETE FROM rate_limits');
    await pool.query(
      `UPDATE baseline_metrics SET
         first_response_minutes = NULL,
         pct_replies_under_5_min = NULL,
         pct_bookings_without_manual_steps = NULL,
         founder_admin_hours_per_week = NULL,
         kb_answer_accuracy_pct = NULL,
         validated_with_founder = FALSE,
         notes = '',
         updated_at = NOW()
       WHERE id = 1`
    );
  } else {
    localStore.clients = [];
    localStore.enquiries = [];
    localStore.consultations = [];
    localStore.followUps = [];
    localStore.workflowRuns = [];
    localStore.evaluationRuns = [];
    localStore.knowledgeDocs = localStore.knowledgeDocs.filter((d) => d.accessLevel === 'public');
    localStore.auditEvents = [];
    localStore.outboundMessages = [];
    localStore.inboundReplies = [];
    localStore.rateLimits = {};
    localStore.baseline = { ...DEFAULT_BASELINE };
    persistLocalStore();
  }

  await addAuditEvent({
    actor: actorName,
    action: 'partner_data_purged',
    entityType: 'data',
    entityId: 'workspace',
    summary: 'Partner & personal records deleted per NDPA 2023 end-of-challenge policy.',
  });
}

export interface RetentionSweepResult {
  retentionDays: number;
  expiredSessionsDeleted: number;
  followUpsDeleted: number;
  consultationsDeleted: number;
  enquiriesDeleted: number;
  workflowRunsDeleted: number;
  auditEventsDeleted: number;
  outboundMessagesDeleted: number;
  inboundRepliesDeleted: number;
  clientsDeleted: number;
}

export async function enforceDataRetention(
  retentionDays: number,
  actorName = 'Retention Worker'
): Promise<RetentionSweepResult> {
  const days = Math.max(30, Math.min(3650, Math.floor(Number(retentionDays) || 365)));
  const cutoffIso = new Date(Date.now() - days * 86_400_000).toISOString();
  const cutoffDate = cutoffIso.slice(0, 10);
  const nowIso = new Date().toISOString();

  let expiredSessionsDeleted = 0;
  let followUpsDeleted = 0;
  let consultationsDeleted = 0;
  let enquiriesDeleted = 0;
  let workflowRunsDeleted = 0;
  let auditEventsDeleted = 0;
  let outboundMessagesDeleted = 0;
  let inboundRepliesDeleted = 0;
  let clientsDeleted = 0;

  if (databaseMode === 'neon_postgres' && pool) {
    const sessRes = await pool.query('DELETE FROM sessions WHERE expires_at < $1::timestamptz', [nowIso]);
    expiredSessionsDeleted = sessRes.rowCount ?? 0;

    const fuRes = await pool.query(
      `DELETE FROM follow_ups
       WHERE created_at < $1::timestamptz AND status NOT IN ('scheduled', 'due', 'sending')`,
      [cutoffIso]
    );
    followUpsDeleted = fuRes.rowCount ?? 0;

    const conRes = await pool.query(
      `DELETE FROM consultations
       WHERE created_at < $1::timestamptz AND date < $2 AND status IN ('completed', 'cancelled')`,
      [cutoffIso, cutoffDate]
    );
    consultationsDeleted = conRes.rowCount ?? 0;

    const enqRes = await pool.query('DELETE FROM enquiries WHERE created_at < $1::timestamptz', [cutoffIso]);
    enquiriesDeleted = enqRes.rowCount ?? 0;

    const wfRes = await pool.query(
      `DELETE FROM workflow_runs
       WHERE created_at < $1::timestamptz
         AND id NOT IN (SELECT workflow_run_id FROM enquiries WHERE workflow_run_id IS NOT NULL)`,
      [cutoffIso]
    );
    workflowRunsDeleted = wfRes.rowCount ?? 0;

    const audRes = await pool.query('DELETE FROM audit_events WHERE created_at < $1::timestamptz', [cutoffIso]);
    auditEventsDeleted = audRes.rowCount ?? 0;

    const outRes = await pool.query(
      `DELETE FROM outbound_messages
       WHERE created_at < $1::timestamptz AND status NOT IN ('pending', 'sending')`,
      [cutoffIso]
    );
    outboundMessagesDeleted = outRes.rowCount ?? 0;

    const inRes = await pool.query('DELETE FROM inbound_replies WHERE created_at < $1::timestamptz', [
      cutoffIso,
    ]);
    inboundRepliesDeleted = inRes.rowCount ?? 0;

    const cliRes = await pool.query(
      `DELETE FROM clients
       WHERE stage <> 'active_client'
         AND created_at < $1::timestamptz
         AND id NOT IN (SELECT client_id FROM enquiries)
         AND id NOT IN (SELECT client_id FROM consultations)
         AND id NOT IN (SELECT client_id FROM follow_ups)`,
      [cutoffIso]
    );
    clientsDeleted = cliRes.rowCount ?? 0;
  } else {
    const prevSessions = localStore.sessions.length;
    localStore.sessions = localStore.sessions.filter((s) => s.expiresAt >= nowIso);
    expiredSessionsDeleted = prevSessions - localStore.sessions.length;

    const prevFollowUps = localStore.followUps.length;
    localStore.followUps = localStore.followUps.filter(
      (fu) =>
        fu.createdAt >= cutoffIso ||
        fu.status === 'scheduled' ||
        fu.status === 'due' ||
        fu.status === 'sending'
    );
    followUpsDeleted = prevFollowUps - localStore.followUps.length;

    const prevConsultations = localStore.consultations.length;
    localStore.consultations = localStore.consultations.filter(
      (c) =>
        c.createdAt >= cutoffIso ||
        c.date >= cutoffDate ||
        (c.status !== 'completed' && c.status !== 'cancelled')
    );
    consultationsDeleted = prevConsultations - localStore.consultations.length;

    const prevEnquiries = localStore.enquiries.length;
    localStore.enquiries = localStore.enquiries.filter((e) => e.createdAt >= cutoffIso);
    enquiriesDeleted = prevEnquiries - localStore.enquiries.length;

    const activeRunIds = new Set(
      localStore.enquiries.map((e) => e.workflowRunId).filter((id): id is string => Boolean(id))
    );
    const prevRuns = localStore.workflowRuns.length;
    localStore.workflowRuns = localStore.workflowRuns.filter(
      (w) => w.createdAt >= cutoffIso || activeRunIds.has(w.id)
    );
    workflowRunsDeleted = prevRuns - localStore.workflowRuns.length;

    const prevAudit = localStore.auditEvents.length;
    localStore.auditEvents = localStore.auditEvents.filter((a) => a.createdAt >= cutoffIso);
    auditEventsDeleted = prevAudit - localStore.auditEvents.length;

    const prevOutbound = localStore.outboundMessages.length;
    localStore.outboundMessages = localStore.outboundMessages.filter(
      (m) => m.createdAt >= cutoffIso || m.status === 'pending' || m.status === 'sending'
    );
    outboundMessagesDeleted = prevOutbound - localStore.outboundMessages.length;

    const prevInbound = localStore.inboundReplies.length;
    localStore.inboundReplies = localStore.inboundReplies.filter((r) => r.createdAt >= cutoffIso);
    inboundRepliesDeleted = prevInbound - localStore.inboundReplies.length;

    const referencedClients = new Set<string>([
      ...localStore.enquiries.map((e) => e.clientId),
      ...localStore.consultations.map((c) => c.clientId),
      ...localStore.followUps.map((f) => f.clientId),
    ]);
    const prevClients = localStore.clients.length;
    localStore.clients = localStore.clients.filter(
      (c) =>
        c.stage === 'active_client' ||
        c.createdAt >= cutoffIso ||
        referencedClients.has(c.id)
    );
    clientsDeleted = prevClients - localStore.clients.length;

    const anyRemoved =
      expiredSessionsDeleted +
        followUpsDeleted +
        consultationsDeleted +
        enquiriesDeleted +
        workflowRunsDeleted +
        auditEventsDeleted +
        outboundMessagesDeleted +
        inboundRepliesDeleted +
        clientsDeleted >
      0;
    if (anyRemoved) {
      persistLocalStore();
    }
  }

  const operationalDeleted =
    followUpsDeleted +
    consultationsDeleted +
    enquiriesDeleted +
    workflowRunsDeleted +
    outboundMessagesDeleted +
    inboundRepliesDeleted +
    clientsDeleted;

  if (operationalDeleted > 0) {
    await addAuditEvent({
      actor: actorName,
      action: 'retention_enforced',
      entityType: 'data',
      entityId: 'retention',
      summary: `NDPA retention sweep (${days}d window): removed ${enquiriesDeleted} enquiries, ${followUpsDeleted} follow-ups, ${consultationsDeleted} consultations, ${outboundMessagesDeleted} outbound logs, ${inboundRepliesDeleted} reply logs, ${clientsDeleted} inactive contacts`,
    });
  }

  return {
    retentionDays: days,
    expiredSessionsDeleted,
    followUpsDeleted,
    consultationsDeleted,
    enquiriesDeleted,
    workflowRunsDeleted,
    auditEventsDeleted,
    outboundMessagesDeleted,
    inboundRepliesDeleted,
    clientsDeleted,
  };
}

// ============================================================================
// Inbound Email Reply Detection Persistence
// ============================================================================

export async function recordInboundReply(input: {
  fromEmail: string;
  messageId: string;
  subject?: string;
  summary?: string;
  receivedAt?: string;
}): Promise<{
  duplicate: boolean;
  stoppedFollowUps: number;
  reply: InboundReplyRecord;
}> {
  const email = input.fromEmail.trim().toLowerCase();
  const nowIso = new Date().toISOString();
  const receivedAt = input.receivedAt || nowIso;
  const replyId = `inb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  if (databaseMode === 'neon_postgres' && pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('client_outreach:' || $1))", [email]);

      const existingMsg = await client.query('SELECT * FROM inbound_replies WHERE message_id = $1', [
        input.messageId,
      ]);
      if (existingMsg.rows.length > 0) {
        const r = existingMsg.rows[0];
        await client.query('COMMIT');
        return {
          duplicate: true,
          stoppedFollowUps: 0,
          reply: {
            id: String(r.id),
            clientId: r.client_id ? String(r.client_id) : undefined,
            clientEmail: String(r.client_email),
            messageId: String(r.message_id),
            subject: String(r.subject ?? ''),
            summary: String(r.summary ?? ''),
            receivedAt: toIso(r.received_at),
            createdAt: toIso(r.created_at),
          },
        };
      }

      const cliRes = await client.query('SELECT id FROM clients WHERE LOWER(email) = $1 LIMIT 1 FOR UPDATE', [
        email,
      ]);
      const clientId = cliRes.rows.length > 0 ? String(cliRes.rows[0].id) : undefined;

      await client.query(
        `INSERT INTO inbound_replies (id, client_id, client_email, message_id, subject, summary, received_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [replyId, clientId ?? null, email, input.messageId, input.subject ?? '', input.summary ?? '', receivedAt, nowIso]
      );

      const fuRes = await client.query(
        `UPDATE follow_ups
         SET status = 'stopped_replied',
             stop_reason = 'Prospect reply detected via inbound webhook.',
             claim_token = NULL,
             claim_expires_at = NULL
         WHERE LOWER(client_email) = $1 AND status IN ('due', 'scheduled', 'sending')`,
        [email]
      );
      const stoppedFollowUps = fuRes.rowCount ?? 0;

      await client.query(
        `UPDATE outbound_messages
         SET status = 'suppressed',
             error = 'Suppressed automatically because prospect replied via inbound webhook.',
             lease_expires_at = NULL,
             updated_at = $2::timestamptz
         WHERE LOWER(recipient_email) = $1
           AND entity_type = 'followup'
           AND status IN ('pending', 'not_configured')`,
        [email, nowIso]
      );

      await client.query('COMMIT');
      return {
        duplicate: false,
        stoppedFollowUps,
        reply: {
          id: replyId,
          clientId,
          clientEmail: email,
          messageId: input.messageId,
          subject: input.subject ?? '',
          summary: input.summary ?? '',
          receivedAt,
          createdAt: nowIso,
        },
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const existing = localStore.inboundReplies.find((r) => r.messageId === input.messageId);
  if (existing) {
    return { duplicate: true, stoppedFollowUps: 0, reply: existing };
  }

  const matchingClient = localStore.clients.find((c) => c.email.toLowerCase() === email);
  const reply: InboundReplyRecord = {
    id: replyId,
    clientId: matchingClient?.id,
    clientEmail: email,
    messageId: input.messageId,
    subject: input.subject ?? '',
    summary: input.summary ?? '',
    receivedAt,
    createdAt: nowIso,
  };
  localStore.inboundReplies.unshift(reply);

  let stoppedFollowUps = 0;
  for (const fu of localStore.followUps) {
    if (
      fu.clientEmail.toLowerCase() === email &&
      (fu.status === 'due' || fu.status === 'scheduled' || fu.status === 'sending')
    ) {
      fu.status = 'stopped_replied';
      fu.stopReason = 'Prospect reply detected via inbound webhook.';
      fu.claimToken = undefined;
      fu.claimExpiresAt = undefined;
      stoppedFollowUps += 1;
    }
  }
  for (const msg of localStore.outboundMessages) {
    if (
      msg.recipientEmail.toLowerCase() === email &&
      msg.entityType === 'followup' &&
      (msg.status === 'pending' || msg.status === 'not_configured')
    ) {
      msg.status = 'suppressed';
      msg.error = 'Suppressed automatically because prospect replied via inbound webhook.';
      msg.leaseExpiresAt = undefined;
      msg.updatedAt = nowIso;
    }
  }
  persistLocalStore();

  return { duplicate: false, stoppedFollowUps, reply };
}

export async function hasClientReplied(clientEmail: string, sinceIso?: string): Promise<boolean> {
  const email = clientEmail.trim().toLowerCase();
  if (databaseMode === 'neon_postgres' && pool) {
    const res = sinceIso
      ? await pool.query(
          'SELECT 1 FROM inbound_replies WHERE LOWER(client_email) = $1 AND received_at >= $2::timestamptz LIMIT 1',
          [email, sinceIso]
        )
      : await pool.query(
          'SELECT 1 FROM inbound_replies WHERE LOWER(client_email) = $1 LIMIT 1',
          [email]
        );
    return res.rows.length > 0;
  }

  return localStore.inboundReplies.some(
    (r) =>
      r.clientEmail.toLowerCase() === email &&
      (!sinceIso || r.receivedAt >= sinceIso)
  );
}

// ============================================================================
// Atomic Outbound Email Outbox Lease, Distributed Rate Limiting & Scheduler Lock
// ============================================================================

function mapOutboundRow(row: Record<string, unknown>): OutboundMessageRecord {
  return {
    id: String(row.id),
    idempotencyKey: String(row.idempotency_key),
    entityType:
      row.entity_type === 'followup'
        ? 'followup'
        : row.entity_type === 'consultation_reminder'
          ? 'consultation_reminder'
          : 'enquiry',
    entityId: String(row.entity_id),
    recipientEmail: String(row.recipient_email),
    subject: String(row.subject),
    bodyText: String(row.body_text),
    senderName: String(row.sender_name),
    status: row.status as OutboundMessageRecord['status'],
    providerId: row.provider_id ? String(row.provider_id) : undefined,
    error: row.error ? String(row.error) : undefined,
    attempts: Number(row.attempts ?? 0),
    leaseExpiresAt: row.lease_expires_at ? toIso(row.lease_expires_at) : undefined,
    claimedBy: row.claimed_by ? String(row.claimed_by) : undefined,
    reconciledBy: row.reconciled_by ? String(row.reconciled_by) : undefined,
    reconciledAt: row.reconciled_at ? toIso(row.reconciled_at) : undefined,
    reconciliationNote: row.reconciliation_note ? String(row.reconciliation_note) : undefined,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    acceptedAt: row.accepted_at ? toIso(row.accepted_at) : undefined,
  };
}

export async function listOutboundMessages(limit = 50): Promise<OutboundMessageRecord[]> {
  if (databaseMode === 'neon_postgres' && pool) {
    const res = await pool.query(
      'SELECT * FROM outbound_messages ORDER BY updated_at DESC LIMIT $1',
      [limit]
    );
    return res.rows.map(mapOutboundRow);
  }
  return [...localStore.outboundMessages]
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .slice(0, limit);
}

export async function listOutboundMessagesForEntity(
  entityType: OutboundMessageRecord['entityType'],
  entityId: string
): Promise<OutboundMessageRecord[]> {
  if (databaseMode === 'neon_postgres' && pool) {
    const res = await pool.query(
      'SELECT * FROM outbound_messages WHERE entity_type = $1 AND entity_id = $2 ORDER BY created_at DESC',
      [entityType, entityId]
    );
    return res.rows.map(mapOutboundRow);
  }
  return localStore.outboundMessages
    .filter((m) => m.entityType === entityType && m.entityId === entityId)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function recoverExpiredOutboxLeases(): Promise<{
  expiredMarkedUncertain: OutboundMessageRecord[];
  pendingToDispatch: OutboundMessageRecord[];
}> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  if (databaseMode === 'neon_postgres' && pool) {
    const pgClient = await pool.connect();
    try {
      await pgClient.query('BEGIN');
      // NEVER blindly resend expired 'sending' leases — they may have reached the provider before crash
      const expiredRes = await pgClient.query(
        `UPDATE outbound_messages
         SET status = 'uncertain',
             error = COALESCE(error, 'Worker lease expired during dispatch; verify provider logs before resending.'),
             lease_expires_at = NULL,
             updated_at = $1::timestamptz
         WHERE status = 'sending' AND lease_expires_at IS NOT NULL AND lease_expires_at < $1::timestamptz
         RETURNING *`,
        [nowIso]
      );
      const pendingRes = await pgClient.query(
        `SELECT * FROM outbound_messages
         WHERE status = 'pending' AND attempts = 0
         ORDER BY created_at ASC
         LIMIT 25`
      );
      await pgClient.query('COMMIT');
      return {
        expiredMarkedUncertain: expiredRes.rows.map(mapOutboundRow),
        pendingToDispatch: pendingRes.rows.map(mapOutboundRow),
      };
    } catch (err) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      pgClient.release();
    }
  }

  const expiredMarkedUncertain: OutboundMessageRecord[] = [];
  for (const msg of localStore.outboundMessages) {
    if (
      msg.status === 'sending' &&
      msg.leaseExpiresAt &&
      new Date(msg.leaseExpiresAt).getTime() < nowMs
    ) {
      msg.status = 'uncertain';
      msg.error =
        msg.error || 'Worker lease expired during dispatch; verify provider logs before resending.';
      msg.leaseExpiresAt = undefined;
      msg.updatedAt = nowIso;
      expiredMarkedUncertain.push({ ...msg });
    }
  }
  if (expiredMarkedUncertain.length > 0) {
    persistLocalStore();
  }
  const pendingToDispatch = localStore.outboundMessages
    .filter((m) => m.status === 'pending' && m.attempts === 0)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
    .slice(0, 25)
    .map((m) => ({ ...m }));
  return { expiredMarkedUncertain, pendingToDispatch };
}

export async function reconcileOutboundMessage(params: {
  id: string;
  resolution: 'confirm_sent' | 'confirm_not_sent_retry' | 'suppress';
  actorName: string;
  note: string;
  providerId?: string;
}): Promise<OutboundMessageRecord | null> {
  const nowIso = new Date().toISOString();
  const nextStatus: OutboundMessageRecord['status'] =
    params.resolution === 'confirm_sent'
      ? 'accepted_by_provider'
      : params.resolution === 'confirm_not_sent_retry'
        ? 'failed'
        : 'suppressed';

  if (databaseMode === 'neon_postgres' && pool) {
    const pgClient = await pool.connect();
    try {
      await pgClient.query('BEGIN');
      const curRes = await pgClient.query('SELECT * FROM outbound_messages WHERE id = $1 LIMIT 1 FOR UPDATE', [
        params.id,
      ]);
      if (curRes.rows.length === 0) {
        await pgClient.query('ROLLBACK');
        return null;
      }
      const cur = mapOutboundRow(curRes.rows[0]);
      if (cur.status !== 'uncertain' && cur.status !== 'failed' && cur.status !== 'pending') {
        await pgClient.query('ROLLBACK');
        return null;
      }
      const updRes = await pgClient.query(
        `UPDATE outbound_messages
         SET status = $2,
             provider_id = CASE WHEN $2 = 'accepted_by_provider' THEN COALESCE($3, provider_id, 'manual-verified-' || id) ELSE provider_id END,
             accepted_at = CASE WHEN $2 = 'accepted_by_provider' THEN COALESCE(accepted_at, $4::timestamptz) ELSE accepted_at END,
             error = CASE WHEN $2 = 'accepted_by_provider' THEN NULL ELSE $5 END,
             lease_expires_at = NULL,
             reconciled_by = $6,
             reconciled_at = $4::timestamptz,
             reconciliation_note = $5,
             updated_at = $4::timestamptz
         WHERE id = $1
         RETURNING *`,
        [params.id, nextStatus, params.providerId ?? null, nowIso, params.note, params.actorName]
      );
      await pgClient.query('COMMIT');
      return mapOutboundRow(updRes.rows[0]);
    } catch (err) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      pgClient.release();
    }
  }

  const msg = localStore.outboundMessages.find((m) => m.id === params.id);
  if (!msg) return null;
  if (msg.status !== 'uncertain' && msg.status !== 'failed' && msg.status !== 'pending') {
    return null;
  }
  msg.status = nextStatus;
  msg.leaseExpiresAt = undefined;
  msg.reconciledBy = params.actorName;
  msg.reconciledAt = nowIso;
  msg.reconciliationNote = params.note;
  msg.updatedAt = nowIso;
  if (nextStatus === 'accepted_by_provider') {
    msg.providerId = params.providerId || msg.providerId || `manual-verified-${msg.id}`;
    msg.acceptedAt = msg.acceptedAt || nowIso;
    msg.error = undefined;
  } else {
    msg.error = params.note;
  }
  persistLocalStore();
  return { ...msg };
}

export async function markOutboundSuppressed(idempotencyKey: string, reason: string): Promise<void> {
  const nowIso = new Date().toISOString();
  if (databaseMode === 'neon_postgres' && pool) {
    await pool.query(
      `UPDATE outbound_messages
       SET status = 'suppressed', error = $2, lease_expires_at = NULL, updated_at = $3::timestamptz
       WHERE idempotency_key = $1 AND status IN ('pending', 'not_configured')`,
      [idempotencyKey, reason, nowIso]
    );
    return;
  }
  const msg = localStore.outboundMessages.find((m) => m.idempotencyKey === idempotencyKey);
  if (msg && (msg.status === 'pending' || msg.status === 'not_configured')) {
    msg.status = 'suppressed';
    msg.error = reason;
    msg.leaseExpiresAt = undefined;
    msg.updatedAt = nowIso;
    persistLocalStore();
  }
}

export type OutboundClaimResult =
  | { outcome: 'claimed'; record: OutboundMessageRecord }
  | { outcome: 'already_accepted'; record: OutboundMessageRecord; blockedByOtherKey?: boolean }
  | { outcome: 'in_flight'; record: OutboundMessageRecord; blockedByOtherKey?: boolean }
  | { outcome: 'uncertain'; record: OutboundMessageRecord; blockedByOtherKey?: boolean }
  | { outcome: 'suppressed'; record: OutboundMessageRecord };

const OUTBOX_LEASE_MS = 30_000;

export async function claimOutboundDispatch(input: {
  idempotencyKey: string;
  entityType: 'enquiry' | 'followup' | 'consultation_reminder';
  entityId: string;
  recipientEmail: string;
  subject: string;
  bodyText: string;
  senderName: string;
  claimedBy?: string;
  blockIfOtherEntityActive?: boolean;
}): Promise<OutboundClaimResult> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const leaseUntilIso = new Date(nowMs + OUTBOX_LEASE_MS).toISOString();
  const workerTag = input.claimedBy || `pid-${process.pid}`;
  const enforceEntityGuard =
    input.blockIfOtherEntityActive ?? input.entityType === 'enquiry';

  if (databaseMode === 'neon_postgres' && pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('outbound_entity:' || $1 || ':' || $2))",
        [input.entityType, input.entityId]
      );

      if (enforceEntityGuard) {
        const siblingsRes = await client.query(
          `SELECT * FROM outbound_messages
           WHERE entity_type = $1 AND entity_id = $2
           ORDER BY updated_at DESC
           FOR UPDATE`,
          [input.entityType, input.entityId]
        );
        const rows = siblingsRes.rows.map(mapOutboundRow);

        // First convert any expired sending leases to 'uncertain' without blind-reclaiming
        for (let i = 0; i < rows.length; i += 1) {
          const row = rows[i];
          if (row.status === 'sending') {
            const expMs = row.leaseExpiresAt ? new Date(row.leaseExpiresAt).getTime() : 0;
            if (expMs <= nowMs) {
              const expiredRes = await client.query(
                `UPDATE outbound_messages
                 SET status = 'uncertain',
                     error = 'Expired sending lease detected during claim; verify provider logs before resending.',
                     lease_expires_at = NULL,
                     updated_at = $2::timestamptz
                 WHERE id = $1
                 RETURNING *`,
                [row.id, nowIso]
              );
              rows[i] = mapOutboundRow(expiredRes.rows[0]);
            }
          }
        }

        const accepted = rows.find((r) => r.status === 'accepted_by_provider');
        if (accepted) {
          await client.query('COMMIT');
          return {
            outcome: 'already_accepted',
            record: accepted,
            blockedByOtherKey: accepted.idempotencyKey !== input.idempotencyKey,
          };
        }

        const uncertain = rows.find((r) => r.status === 'uncertain');
        if (uncertain) {
          await client.query('COMMIT');
          return {
            outcome: 'uncertain',
            record: uncertain,
            blockedByOtherKey: uncertain.idempotencyKey !== input.idempotencyKey,
          };
        }

        const inFlight = rows.find((r) => r.status === 'sending');
        if (inFlight) {
          await client.query('COMMIT');
          return {
            outcome: 'in_flight',
            record: inFlight,
            blockedByOtherKey: inFlight.idempotencyKey !== input.idempotencyKey,
          };
        }

        const targetRow = rows.find((r) => r.idempotencyKey === input.idempotencyKey);
        if (targetRow && targetRow.status === 'suppressed') {
          await client.query('COMMIT');
          return { outcome: 'suppressed', record: targetRow };
        }
      } else {
        const existingRes = await client.query(
          'SELECT * FROM outbound_messages WHERE idempotency_key = $1 FOR UPDATE',
          [input.idempotencyKey]
        );
        if (existingRes.rows.length > 0) {
          const current = mapOutboundRow(existingRes.rows[0]);
          if (current.status === 'accepted_by_provider') {
            await client.query('COMMIT');
            return { outcome: 'already_accepted', record: current };
          }
          if (current.status === 'suppressed') {
            await client.query('COMMIT');
            return { outcome: 'suppressed', record: current };
          }
          if (current.status === 'uncertain') {
            await client.query('COMMIT');
            return { outcome: 'uncertain', record: current };
          }
          if (current.status === 'sending') {
            const expMs = current.leaseExpiresAt ? new Date(current.leaseExpiresAt).getTime() : 0;
            if (expMs > nowMs) {
              await client.query('COMMIT');
              return { outcome: 'in_flight', record: current };
            }
            const expiredRes = await client.query(
              `UPDATE outbound_messages
               SET status = 'uncertain',
                   error = 'Expired sending lease detected during claim; verify provider logs before resending.',
                   lease_expires_at = NULL,
                   updated_at = $2::timestamptz
               WHERE id = $1
               RETURNING *`,
              [current.id, nowIso]
            );
            await client.query('COMMIT');
            return { outcome: 'uncertain', record: mapOutboundRow(expiredRes.rows[0]) };
          }
        }
      }

      const newId = `out-${nowMs}-${Math.random().toString(36).slice(2, 6)}`;
      await client.query(
        `INSERT INTO outbound_messages (
           id, idempotency_key, entity_type, entity_id, recipient_email,
           subject, body_text, sender_name, status, attempts, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',0,$9,$9)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          newId,
          input.idempotencyKey,
          input.entityType,
          input.entityId,
          input.recipientEmail.toLowerCase(),
          input.subject,
          input.bodyText,
          input.senderName,
          nowIso,
        ]
      );

      const claimedRes = await client.query(
        `UPDATE outbound_messages
         SET status = 'sending',
             lease_expires_at = $2::timestamptz,
             claimed_by = $3,
             attempts = attempts + 1,
             subject = $4,
             body_text = $5,
             sender_name = $6,
             error = NULL,
             updated_at = $7::timestamptz
         WHERE idempotency_key = $1
         RETURNING *`,
        [
          input.idempotencyKey,
          leaseUntilIso,
          workerTag,
          input.subject,
          input.bodyText,
          input.senderName,
          nowIso,
        ]
      );
      await client.query('COMMIT');
      return { outcome: 'claimed', record: mapOutboundRow(claimedRes.rows[0]) };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // Local fallback parity (single-process synchronous check-and-claim)
  if (enforceEntityGuard) {
    const entityRows = localStore.outboundMessages.filter(
      (m) => m.entityType === input.entityType && m.entityId === input.entityId
    );
    let mutated = false;
    for (const row of entityRows) {
      if (row.status === 'sending') {
        const expMs = row.leaseExpiresAt ? new Date(row.leaseExpiresAt).getTime() : 0;
        if (expMs <= nowMs) {
          row.status = 'uncertain';
          row.error =
            'Expired sending lease detected during claim; verify provider logs before resending.';
          row.leaseExpiresAt = undefined;
          row.updatedAt = nowIso;
          mutated = true;
        }
      }
    }
    if (mutated) persistLocalStore();

    const accepted = entityRows.find((r) => r.status === 'accepted_by_provider');
    if (accepted) {
      return {
        outcome: 'already_accepted',
        record: accepted,
        blockedByOtherKey: accepted.idempotencyKey !== input.idempotencyKey,
      };
    }
    const uncertain = entityRows.find((r) => r.status === 'uncertain');
    if (uncertain) {
      return {
        outcome: 'uncertain',
        record: uncertain,
        blockedByOtherKey: uncertain.idempotencyKey !== input.idempotencyKey,
      };
    }
    const inFlight = entityRows.find((r) => r.status === 'sending');
    if (inFlight) {
      return {
        outcome: 'in_flight',
        record: inFlight,
        blockedByOtherKey: inFlight.idempotencyKey !== input.idempotencyKey,
      };
    }
  }

  let existing = localStore.outboundMessages.find((m) => m.idempotencyKey === input.idempotencyKey);
  if (existing) {
    if (existing.status === 'accepted_by_provider') {
      return { outcome: 'already_accepted', record: existing };
    }
    if (existing.status === 'suppressed') {
      return { outcome: 'suppressed', record: existing };
    }
    if (existing.status === 'uncertain') {
      return { outcome: 'uncertain', record: existing };
    }
    if (existing.status === 'sending') {
      const expMs = existing.leaseExpiresAt ? new Date(existing.leaseExpiresAt).getTime() : 0;
      if (expMs > nowMs) {
        return { outcome: 'in_flight', record: existing };
      }
      existing.status = 'uncertain';
      existing.error =
        'Expired sending lease detected during claim; verify provider logs before resending.';
      existing.leaseExpiresAt = undefined;
      existing.updatedAt = nowIso;
      persistLocalStore();
      return { outcome: 'uncertain', record: existing };
    }
    existing.status = 'sending';
    existing.leaseExpiresAt = leaseUntilIso;
    existing.claimedBy = workerTag;
    existing.attempts += 1;
    existing.subject = input.subject;
    existing.bodyText = input.bodyText;
    existing.senderName = input.senderName;
    existing.error = undefined;
    existing.updatedAt = nowIso;
    persistLocalStore();
    return { outcome: 'claimed', record: existing };
  }

  existing = {
    id: `out-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
    idempotencyKey: input.idempotencyKey,
    entityType: input.entityType,
    entityId: input.entityId,
    recipientEmail: input.recipientEmail.toLowerCase(),
    subject: input.subject,
    bodyText: input.bodyText,
    senderName: input.senderName,
    status: 'sending',
    leaseExpiresAt: leaseUntilIso,
    claimedBy: workerTag,
    attempts: 1,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  localStore.outboundMessages.unshift(existing);
  persistLocalStore();
  return { outcome: 'claimed', record: existing };
}

export async function finalizeOutboundResult(
  idempotencyKey: string,
  outcome:
    | { status: 'accepted_by_provider'; providerId: string; acceptedAt: string }
    | { status: 'not_configured' | 'failed' | 'uncertain'; error: string }
): Promise<void> {
  const nowIso = new Date().toISOString();
  if (databaseMode === 'neon_postgres' && pool) {
    if (outcome.status === 'accepted_by_provider') {
      await pool.query(
        `UPDATE outbound_messages
         SET status = 'accepted_by_provider',
             provider_id = $2,
             error = NULL,
             lease_expires_at = NULL,
             accepted_at = $3,
             updated_at = $4
         WHERE idempotency_key = $1`,
        [idempotencyKey, outcome.providerId, outcome.acceptedAt, nowIso]
      );
    } else if (outcome.status === 'uncertain') {
      await pool.query(
        `UPDATE outbound_messages
         SET status = 'uncertain',
             error = $2,
             lease_expires_at = NULL,
             updated_at = $3
         WHERE idempotency_key = $1`,
        [idempotencyKey, outcome.error, nowIso]
      );
    } else {
      await pool.query(
        `UPDATE outbound_messages
         SET status = $2,
             error = $3,
             lease_expires_at = NULL,
             updated_at = $4
         WHERE idempotency_key = $1 AND status <> 'suppressed'`,
        [idempotencyKey, outcome.status, outcome.error, nowIso]
      );
    }
    return;
  }

  const record = localStore.outboundMessages.find((m) => m.idempotencyKey === idempotencyKey);
  if (!record) return;
  record.leaseExpiresAt = undefined;
  record.updatedAt = nowIso;
  if (outcome.status === 'accepted_by_provider') {
    record.status = 'accepted_by_provider';
    record.providerId = outcome.providerId;
    record.acceptedAt = outcome.acceptedAt;
    record.error = undefined;
  } else if (outcome.status === 'uncertain') {
    record.status = 'uncertain';
    record.error = outcome.error;
  } else if (record.status !== 'suppressed') {
    record.status = outcome.status;
    record.error = outcome.error;
  }
  persistLocalStore();
}

export async function checkAndConsumeRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): Promise<boolean> {
  const nowMs = Date.now();
  const windowSeconds = Math.max(1, Math.floor(windowMs / 1000));

  if (databaseMode === 'neon_postgres' && pool) {
    const res = await pool.query<{ count: number }>(
      `INSERT INTO rate_limits (bucket_key, count, window_start)
       VALUES ($1, 1, NOW())
       ON CONFLICT (bucket_key) DO UPDATE SET
         count = CASE
           WHEN rate_limits.window_start < NOW() - ($2 * INTERVAL '1 second') THEN 1
           ELSE rate_limits.count + 1
         END,
         window_start = CASE
           WHEN rate_limits.window_start < NOW() - ($2 * INTERVAL '1 second') THEN NOW()
           ELSE rate_limits.window_start
         END
       RETURNING count`,
      [bucketKey, windowSeconds]
    );
    return Number(res.rows[0]?.count ?? 1) > maxRequests;
  }

  const entry = localStore.rateLimits[bucketKey];
  if (!entry || nowMs - entry.windowStartMs >= windowMs) {
    localStore.rateLimits[bucketKey] = { count: 1, windowStartMs: nowMs };
    return false;
  }
  if (entry.count >= maxRequests) {
    return true;
  }
  entry.count += 1;
  return false;
}

const SCHEDULER_ADVISORY_LOCK_ID = 842910442;

export async function tryRunWithSchedulerLock<T>(
  fn: () => Promise<T>
): Promise<{ acquired: true; value: T } | { acquired: false }> {
  if (databaseMode !== 'neon_postgres' || !pool) {
    return { acquired: true, value: await fn() };
  }

  const client = await pool.connect();
  let acquired = false;
  try {
    const res = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [SCHEDULER_ADVISORY_LOCK_ID]
    );
    acquired = Boolean(res.rows[0]?.locked);
    if (!acquired) {
      return { acquired: false };
    }
    const value = await fn();
    return { acquired: true, value };
  } finally {
    if (acquired) {
      await client
        .query('SELECT pg_advisory_unlock($1)', [SCHEDULER_ADVISORY_LOCK_ID])
        .catch(() => {});
    }
    client.release();
  }
}


