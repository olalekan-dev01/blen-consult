import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  extractBearerToken,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from './server/auth';
import {
  addAuditEvent,
  bookConsultationTransactional,
  checkAndConsumeRateLimit,
  claimFollowUpForDispatch,
  countUsers,
  createInitialFounder,
  createSession,
  createUser,
  deleteKnowledgeDoc,
  deleteSession,
  deleteUserById,
  enforceDataRetention,
  finalizeFollowUpDispatch,
  findUserByEmail,
  getDatabaseStatus,
  getUserBySessionHash,
  initDatabase,
  insertEvaluationRun,
  listOutboundMessages,
  listUsers,
  loadWorkspaceData,
  markConsultationReminderSent,
  markFollowUpRepliedTransactional,
  optOutClientTransactional,
  persistEnquiryWithOptionalOutbox,
  purgePartnerData,
  reconcileOutboundMessage,
  recordInboundReply,
  rescheduleConsultationTransactional,
  saveBaseline,
  saveSettings,
  stopOpenFollowUpsForClient,
  updateConsultationStatus,
  updateEnquiry,
  updateFollowUp,
  updateWorkflowRunOutcome,
  upsertClient,
  upsertKnowledgeDoc,
  vectorSearchApprovedDocs,
} from './server/db';
import { dispatchEmailWithOutbox, isEmailProviderConfigured } from './server/email';
import { EVALUATION_SCENARIOS } from './server/eval-scenarios';
import { runLiveGeminiEvaluation, runSixtyEnquiryEvaluation } from './server/evaluator';
import {
  answerAssistantWithGemini,
  generateTextEmbedding,
  isGeminiConfigured,
} from './server/gemini';
import { runEnquiryWorkflow } from './server/graph';
import {
  addDaysToIsoDate,
  getSchedulerStatus,
  resolveFollowUpRetryDays,
  runFollowUpSchedulerTick,
  startBackgroundScheduler,
} from './server/scheduler';
import {
  computeDashboardMetrics,
  evaluateFollowUpRule,
  getAvailableSlotsForDate,
  getBusinessDateInWAT,
  isPermittedBusinessSlot,
  isValidCalendarDate,
  resolveAllowedAccessLevels,
  retrieveApprovedDocs,
  verifyDraftClaimsAgainstCitations,
  verifyOperationalClaimsAgainstSnapshot,
} from './src/lib/domain';
import type {
  AssistantReply,
  AuthUser,
  Citation,
  KnowledgeAccessScope,
  UserRole,
  WorkspacePayload,
} from './src/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionTokenHash?: string;
    }
  }
}

const setupSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(128),
});

const createStaffSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
  role: z.enum(['founder', 'staff']).default('staff'),
});

const enquirySchema = z.object({
  clientName: z.string().trim().min(2).max(120),
  clientEmail: z.string().trim().email().max(160),
  company: z.string().trim().max(120).optional(),
  channel: z.enum(['website_form', 'email', 'manual_entry']).default('website_form'),
  subject: z.string().trim().min(2).max(200),
  message: z.string().trim().min(2).max(3000),
  consentGiven: z.boolean().refine((v) => v === true, {
    message: 'NDPA 2023 consent notice confirmation is required.',
  }),
});

const reviewActionSchema = z.object({
  action: z.enum(['approve_send', 'take_over', 'reject', 'escalate']),
  replyText: z.string().trim().max(4000).optional(),
});

const consultationCreateSchema = z.object({
  clientId: z.string().trim().min(1).optional(),
  clientName: z.string().trim().min(2).max(120),
  clientEmail: z.string().trim().email().max(160),
  title: z.string().trim().min(2).max(140),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{2}:\d{2}$/),
  durationMinutes: z.number().int().min(15).max(180).default(45),
  bookedAutomatically: z.boolean().default(false),
  consentGiven: z.boolean().optional(),
  notes: z.string().trim().max(500).optional(),
});

const knowledgeDocSchema = z.object({
  title: z.string().trim().min(3).max(160),
  source: z.string().trim().min(2).max(120),
  category: z.string().trim().min(2).max(60),
  owner: z.string().trim().min(2).max(80),
  version: z.string().trim().min(1).max(30),
  approvalStatus: z.enum(['approved', 'draft', 'outdated']).default('draft'),
  accessLevel: z.enum(['public', 'internal', 'founder_only']).default('internal'),
  content: z.string().trim().min(15).max(8000),
});

const settingsPatchSchema = z.object({
  autonomyLevel: z.enum(['draft_only', 'balanced', 'high_autonomy']).optional(),
  aiDisclosureEnabled: z.boolean().optional(),
  aiDisclosureText: z.string().trim().max(400).optional(),
  dataRetentionDays: z.number().int().min(30).max(3650).optional(),
  ndpaNoticeText: z.string().trim().max(800).optional(),
  emailSenderName: z.string().trim().max(120).optional(),
  workingHoursStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  workingHoursEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
});

const baselinePatchSchema = z.object({
  firstResponseMinutes: z.number().min(0).max(10080).nullable().optional(),
  pctRepliesUnder5Min: z.number().min(0).max(100).nullable().optional(),
  pctBookingsWithoutManualSteps: z.number().min(0).max(100).nullable().optional(),
  founderAdminHoursPerWeek: z.number().min(0).max(168).nullable().optional(),
  kbAnswerAccuracyPct: z.number().min(0).max(100).nullable().optional(),
  validatedWithFounder: z.boolean().optional(),
  notes: z.string().trim().max(1000).optional(),
});

const assistantQuerySchema = z.object({
  question: z.string().trim().min(2).max(1000),
});

const SESSION_COOKIE_NAME = 'blen_session';

function parseCookieValue(req: Request, name: string): string | null {
  const rawCookie = req.headers.cookie;
  if (!rawCookie) return null;
  for (const part of rawCookie.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        return part.slice(eqIdx + 1).trim();
      }
    }
  }
  return null;
}

function isRequestHttps(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return req.secure || xfProto === 'https';
}

function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const isHttps = isRequestHttps(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'Max-Age=604800',
    isHttps ? 'Secure' : '',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    isHttps ? 'Partitioned' : '',
  ].filter(Boolean);
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = isRequestHttps(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    isHttps ? 'Secure' : '',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    isHttps ? 'Partitioned' : '',
  ].filter(Boolean);
  res.setHeader('Set-Cookie', parts.join('; '));
}

function resolveRequestSessionToken(req: Request): {
  token: string | null;
  source: 'bearer' | 'cookie' | null;
} {
  const bearer = extractBearerToken(req.headers.authorization);
  if (bearer) return { token: bearer, source: 'bearer' };
  const cookie = parseCookieValue(req, SESSION_COOKIE_NAME);
  if (cookie) return { token: cookie, source: 'cookie' };
  return { token: null, source: null };
}

function passesCookieCsrfCheck(req: Request): boolean {
  const xRequested = String(req.headers['x-requested-with'] || '').trim().toLowerCase();
  const origin = String(req.headers.origin || '').trim();
  const requestHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (requestHost && originHost === requestHost) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  return xRequested === 'xmlhttprequest';
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a).digest();
  const digestB = createHash('sha256').update(b).digest();
  return timingSafeEqual(digestA, digestB);
}

async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const { token, source } = resolveRequestSessionToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (
      source === 'cookie' &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
      !passesCookieCsrfCheck(req)
    ) {
      return res.status(403).json({
        error: 'Cross-site request blocked: valid Origin or X-Requested-With header required.',
      });
    }
    const tokenHash = hashSessionToken(token);
    const user = await getUserBySessionHash(tokenHash);
    if (!user) {
      return res.status(401).json({ error: 'Session expired or invalid.' });
    }
    req.user = user;
    req.sessionTokenHash = tokenHash;
    next();
  } catch (err) {
    console.error('Auth verification error:', (err as Error)?.message);
    return res.status(500).json({ error: 'Authentication check failed.' });
  }
}

function requireRole(role: UserRole) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (req.user.role !== role) {
      return res.status(403).json({ error: 'Founder / Admin permission is required for this action.' });
    }
    next();
  };
}

async function buildWorkspacePayload(currentUser: AuthUser): Promise<WorkspacePayload> {
  const data = await loadWorkspaceData();
  const dbStatus = getDatabaseStatus();
  const isFounder = currentUser.role === 'founder';
  const visibleDocs = isFounder
    ? data.knowledgeDocs
    : data.knowledgeDocs.filter((d) => d.accessLevel !== 'founder_only');
  const approvedDocsCount = data.knowledgeDocs.filter((d) => d.approvalStatus === 'approved').length;
  const users = isFounder ? await listUsers() : [currentUser];

  const metrics = computeDashboardMetrics({
    clients: data.clients,
    enquiries: data.enquiries,
    consultations: data.consultations,
    followUps: data.followUps,
    workflowRuns: data.workflowRuns,
    businessDate: data.settings.businessDate,
    latestKbAccuracyPct: data.latestEvaluation?.groundedAnswerRate ?? null,
    founderAdminBaselineHours: isFounder ? data.baseline.founderAdminHoursPerWeek : null,
  });

  const redactedBaseline = isFounder
    ? data.baseline
    : {
        firstResponseMinutes: null,
        pctRepliesUnder5Min: null,
        pctBookingsWithoutManualSteps: null,
        founderAdminHoursPerWeek: null,
        kbAnswerAccuracyPct: null,
        validatedWithFounder: false,
        updatedAt: data.baseline.updatedAt,
        notes: 'Restricted to Founder / Admin role.',
      };

  return {
    currentUser,
    users,
    clients: data.clients,
    enquiries: data.enquiries,
    consultations: data.consultations,
    followUps: data.followUps,
    knowledgeDocs: visibleDocs.map(({ embedding: _emb, ...rest }) => rest),
    workflowRuns: data.workflowRuns,
    auditEvents: isFounder ? data.auditEvents : [],
    outboundMessages: isFounder ? await listOutboundMessages(50) : [],
    evalScenarios: isFounder ? EVALUATION_SCENARIOS : [],
    latestEvaluation: isFounder ? data.latestEvaluation : null,
    latestLiveEvaluation: isFounder ? data.latestLiveEvaluation : null,
    baseline: redactedBaseline,
    settings: data.settings,
    health: {
      databaseMode: dbStatus.databaseMode,
      pgvectorEnabled: dbStatus.pgvectorEnabled,
      geminiConfigured: isGeminiConfigured(),
      emailConfigured: isEmailProviderConfigured(),
      calendarMode: 'internal_live',
      approvedDocsCount,
      totalDocsCount: data.knowledgeDocs.length,
      workflowEngine: 'langgraph_ready',
      scheduler: getSchedulerStatus(),
    },
    metrics,
  };
}

async function handleEnquirySubmission(
  input: z.infer<typeof enquirySchema>,
  actorLabel: string,
  accessScope: KnowledgeAccessScope = 'public'
) {
  const data = await loadWorkspaceData();
  const allowedAccessLevels = resolveAllowedAccessLevels(accessScope);
  const scopedKnowledgeDocs = data.knowledgeDocs.filter(
    (d) => d.approvalStatus === 'approved' && allowedAccessLevels.includes(d.accessLevel)
  );

  const result = await runEnquiryWorkflow({
    ...input,
    existingClients: data.clients,
    existingEnquiries: data.enquiries,
    existingConsultations: data.consultations,
    knowledgeDocs: scopedKnowledgeDocs,
    allowedAccessLevels,
    settings: data.settings,
    vectorSearch: (queryEmbedding, topK, levels) =>
      vectorSearchApprovedDocs(queryEmbedding, topK, levels ?? allowedAccessLevels),
  });

  const eligibleAutoReply =
    result.enquiry.status === 'auto_handled' &&
    !result.isDuplicate &&
    !result.optedOutClientId;

  // Persist client, enquiry, workflow run, optional follow-up, and pending outbox intent in ONE DB transaction
  if (eligibleAutoReply) {
    result.enquiry.status = 'approved_queued';
    result.enquiry.finalReply = result.enquiry.draftReply;
    result.workflowRun.outcome = 'approved_queued';
  }

  const bookingFollowUp =
    !result.optedOutClientId && result.enquiry.category === 'consultation_booking' && eligibleAutoReply
      ? {
          id: `fu-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          clientId: result.client.id,
          clientName: result.client.name,
          clientEmail: result.client.email,
          enquiryId: result.enquiry.id,
          subject: `Follow-up on consultation slots for ${result.client.name}`,
          draftMessage: `Hi ${result.client.name}, checking in on the open consultation slots we shared. Let us know which time suits you best.`,
          dueDate: data.settings.businessDate,
          unansweredCount: 0,
          maxAttempts: 2,
          status: 'scheduled' as const,
          createdAt: new Date().toISOString(),
        }
      : undefined;

  const initialIdempotencyKey = `enq:${result.enquiry.id}:initial`;
  await persistEnquiryWithOptionalOutbox({
    client: result.client,
    enquiry: result.enquiry,
    workflowRun: result.workflowRun,
    followUp: bookingFollowUp,
    optOutClientId: result.optedOutClientId || undefined,
    outboxIntent: eligibleAutoReply
      ? {
          idempotencyKey: initialIdempotencyKey,
          recipientEmail: result.enquiry.clientEmail,
          subject: `Re: ${result.enquiry.subject}`,
          bodyText: result.enquiry.draftReply,
          senderName: data.settings.emailSenderName,
        }
      : undefined,
  });

  if (eligibleAutoReply) {
    const emailResult = await dispatchEmailWithOutbox({
      idempotencyKey: initialIdempotencyKey,
      entityType: 'enquiry',
      entityId: result.enquiry.id,
      to: result.enquiry.clientEmail,
      subject: `Re: ${result.enquiry.subject}`,
      text: result.enquiry.draftReply,
      senderName: data.settings.emailSenderName,
    });
    if (emailResult.ok) {
      result.enquiry.status = 'auto_handled';
      result.enquiry.firstResponseAt = emailResult.sentAt;
      result.enquiry.resolvedAt = emailResult.sentAt;
      result.enquiry.deliveryProviderId = emailResult.providerId;
      result.enquiry.deliveryError = undefined;
      result.workflowRun.outcome = 'auto_handled';
    } else if (emailResult.status === 'not_configured') {
      result.enquiry.status = 'approved_queued';
      result.enquiry.deliveryError = emailResult.error;
      result.workflowRun.outcome = 'approved_queued';
    } else if (emailResult.status === 'uncertain' || emailResult.status === 'in_flight') {
      result.enquiry.status = 'delivery_uncertain';
      result.enquiry.deliveryError = emailResult.error;
      result.workflowRun.outcome = 'delivery_uncertain';
    } else {
      result.enquiry.status = 'delivery_failed';
      result.enquiry.deliveryError = emailResult.error;
      result.workflowRun.outcome = 'delivery_failed';
    }
    await updateEnquiry(result.enquiry);
    await updateWorkflowRunOutcome(result.workflowRun.id, result.workflowRun.outcome, {
      node: 'outboundDispatch',
      type: 'deterministic',
      summary: emailResult.ok
        ? `Auto-reply accepted by provider (${emailResult.providerId ?? 'ok'})`
        : emailResult.status === 'not_configured'
          ? 'Auto-reply approved & queued (outbound email provider not configured)'
          : emailResult.status === 'uncertain' || emailResult.status === 'in_flight'
            ? `Auto-reply delivery uncertain — verify provider logs before resending: ${emailResult.error}`
            : `Auto-reply dispatch failed: ${emailResult.error}`,
      durationMs: 4,
      outcome: emailResult.ok ? 'ok' : 'flagged',
    });
  }

  await addAuditEvent({
    actor: actorLabel,
    action: result.workflowRun.outcome,
    entityType: 'enquiry',
    entityId: result.enquiry.id,
    summary: `${result.enquiry.reasonBadge}: ${result.enquiry.clientName}`,
  });

  return result;
}

export async function createApp(options: { attachVite?: boolean } = {}) {
  await initDatabase();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Baseline security headers (avoid X-Frame-Options because preview runs in an iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Public health endpoint (no sensitive records exposed)
  app.get('/api/health', async (_req, res) => {
    const dbStatus = getDatabaseStatus();
    const userCount = await countUsers();
    res.json({
      ok: true,
      databaseMode: dbStatus.databaseMode,
      pgvectorEnabled: dbStatus.pgvectorEnabled,
      appliedMigrations: dbStatus.appliedMigrations,
      geminiConfigured: isGeminiConfigured(),
      workflowEngine: 'langgraph_ready',
      needsSetup: userCount === 0,
    });
  });

  // Auth status check (checks setup state and restores either Bearer or HttpOnly cookie session)
  app.get('/api/auth/status', async (req, res) => {
    try {
      const userCount = await countUsers();
      let user: AuthUser | null = null;
      const { token } = resolveRequestSessionToken(req);
      if (token) {
        user = await getUserBySessionHash(hashSessionToken(token));
      }
      const setupRequiresToken =
        process.env.NODE_ENV === 'production' || Boolean(process.env.SETUP_TOKEN?.trim());
      res.json({
        needsSetup: userCount === 0,
        user,
        setupRequiresToken,
      });
    } catch (err) {
      console.error('Auth status error:', (err as Error)?.message);
      res.status(500).json({ error: 'Unable to check authentication status.' });
    }
  });

  // First-run Founder claim/setup (atomically locked once 1+ user exists; fails closed in production without SETUP_TOKEN)
  app.post('/api/auth/setup', async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (await checkAndConsumeRateLimit(`auth_setup:${clientIp}`, 5, 15 * 60 * 1000)) {
      return res.status(429).json({
        error: 'Too many setup attempts. Please wait a few minutes and try again.',
      });
    }

    const isProduction = process.env.NODE_ENV === 'production';
    const requiredSetupToken = process.env.SETUP_TOKEN?.trim() || '';
    if (isProduction && !requiredSetupToken) {
      return res.status(403).json({
        error:
          'First-run Founder setup requires SETUP_TOKEN to be configured when NODE_ENV=production.',
      });
    }
    if (requiredSetupToken) {
      const provided = String(req.headers['x-setup-token'] || '');
      if (!provided || !timingSafeCompareStrings(provided, requiredSetupToken)) {
        return res.status(403).json({
          error: 'Valid setup bootstrap token required.',
        });
      }
    }

    const parsed = setupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid setup details.' });
    }

    try {
      const passwordHash = hashPassword(parsed.data.password);
      const user = await createInitialFounder({
        fullName: parsed.data.fullName,
        email: parsed.data.email,
        passwordHash,
      });

      if (!user) {
        return res.status(409).json({
          error: 'Founder account is already configured. Please sign in instead.',
        });
      }

      const session = generateSessionToken();
      await createSession(session.tokenHash, user.id, session.expiresAt);
      setSessionCookie(req, res, session.rawToken);

      await addAuditEvent({
        actor: user.fullName,
        action: 'founder_account_created',
        entityType: 'settings',
        entityId: user.id,
        summary: `Initial Founder / Admin account configured (${user.email})`,
      });

      return res.status(201).json({
        token: session.rawToken,
        user,
        workspace: await buildWorkspacePayload(user),
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error)?.message ?? 'Setup failed.' });
    }
  });

  // Password sign-in
  app.post('/api/auth/login', async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (await checkAndConsumeRateLimit(`auth_login:${clientIp}`, 10, 15 * 60 * 1000)) {
      return res.status(429).json({
        error: 'Too many sign-in attempts. Please wait a few minutes and try again.',
      });
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please enter a valid email and password.' });
    }

    try {
      const userRecord = await findUserByEmail(parsed.data.email);
      if (!userRecord || !verifyPassword(parsed.data.password, userRecord.passwordHash)) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const session = generateSessionToken();
      await createSession(session.tokenHash, userRecord.id, session.expiresAt);
      setSessionCookie(req, res, session.rawToken);

      const user: AuthUser = {
        id: userRecord.id,
        email: userRecord.email,
        fullName: userRecord.fullName,
        role: userRecord.role,
        createdAt: userRecord.createdAt,
      };

      return res.json({
        token: session.rawToken,
        user,
        workspace: await buildWorkspacePayload(user),
      });
    } catch (err) {
      console.error('Login error:', (err as Error)?.message);
      return res.status(500).json({ error: 'Sign-in failed.' });
    }
  });

  // Public metadata for the client-facing /enquire form (non-sensitive settings only)
  app.get('/api/public/info', async (_req, res) => {
    try {
      const data = await loadWorkspaceData();
      return res.json({
        senderName: data.settings.emailSenderName,
        workingHoursStart: data.settings.workingHoursStart,
        workingHoursEnd: data.settings.workingHoursEnd,
        ndpaNoticeText: data.settings.ndpaNoticeText,
        aiDisclosureEnabled: data.settings.aiDisclosureEnabled,
        aiDisclosureText: data.settings.aiDisclosureText,
      });
    } catch (err) {
      console.error('Public info error:', (err as Error)?.message);
      return res.status(500).json({ error: 'Unable to load form details.' });
    }
  });

  // Public web-form enquiry intake (DB-backed rate limit, NDPA consent required, executes LangGraph workflow)
  app.post('/api/public/enquiries', async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (await checkAndConsumeRateLimit(`public_enq:${clientIp}`, 20, 15 * 60 * 1000)) {
      return res.status(429).json({
        error: 'Too many submissions from this connection. Please wait a few minutes and try again.',
      });
    }

    const parsed = enquirySchema.safeParse({ ...req.body, channel: 'website_form' });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid enquiry input.' });
    }

    try {
      const result = await handleEnquirySubmission(parsed.data, 'Public Web Form', 'public');
      const referenceCode = `BLEN-${result.enquiry.id.slice(-6).toUpperCase()}`;
      return res.status(201).json({
        received: true,
        enquiryId: result.enquiry.id,
        referenceCode,
        status: result.enquiry.status,
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error)?.message ?? 'Unable to record enquiry.' });
    }
  });

  // Authenticated inbound email reply webhook (stops follow-up Attempt 2 automatically)
  app.post('/api/webhooks/inbound-email', async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (await checkAndConsumeRateLimit(`inbound_webhook:${clientIp}`, 60, 60 * 1000)) {
      return res.status(429).json({ error: 'Rate limit exceeded.' });
    }

    const configuredSecret = process.env.INBOUND_WEBHOOK_SECRET?.trim() || '';
    if (!configuredSecret) {
      return res.status(503).json({
        error: 'Inbound email webhook secret is not configured on this server.',
      });
    }

    const providedSecret = String(req.headers['x-webhook-secret'] || '');
    if (!providedSecret || !timingSafeCompareStrings(providedSecret, configuredSecret)) {
      return res.status(401).json({ error: 'Invalid webhook signature or secret.' });
    }

    const webhookSchema = z.object({
      fromEmail: z.string().trim().email().max(160),
      messageId: z.string().trim().min(1).max(200),
      subject: z.string().trim().max(200).default('(No subject)'),
      summary: z.string().trim().max(1000).default('Inbound email reply received'),
      receivedAt: z.string().datetime().optional(),
    });
    const parsed = webhookSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid inbound payload.' });
    }

    try {
      const recorded = await recordInboundReply({
        fromEmail: parsed.data.fromEmail,
        messageId: parsed.data.messageId,
        subject: parsed.data.subject,
        summary: parsed.data.summary,
        receivedAt: parsed.data.receivedAt,
      });

      await addAuditEvent({
        actor: 'Inbound Email Webhook',
        action: 'inbound_reply_recorded',
        entityType: recorded.reply.clientId ? 'client' : 'followup',
        entityId: recorded.reply.clientId ?? recorded.reply.id,
        summary: `Inbound reply logged from ${recorded.reply.clientEmail}; stopped ${recorded.stoppedFollowUps} active follow-up(s)`,
      });

      return res.status(200).json({
        ok: true,
        reply: recorded.reply,
        stoppedFollowUps: recorded.stoppedFollowUps,
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error)?.message ?? 'Unable to record inbound reply.' });
    }
  });

  // ==========================================================================
  // Protected Routes (Require valid Bearer or HttpOnly cookie session token)
  // ==========================================================================

  app.post('/api/auth/logout', requireAuth, async (req, res) => {
    if (req.sessionTokenHash) {
      await deleteSession(req.sessionTokenHash);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/workspace', requireAuth, async (req, res) => {
    try {
      const payload = await buildWorkspacePayload(req.user!);
      res.json(payload);
    } catch (err) {
      console.error('Workspace load error:', (err as Error)?.message);
      res.status(500).json({ error: 'Failed to load workspace data.' });
    }
  });

  // Founder-only Team & Access (RBAC user management)
  app.get('/api/users', requireAuth, requireRole('founder'), async (_req, res) => {
    res.json({ users: await listUsers() });
  });

  app.post('/api/users', requireAuth, requireRole('founder'), async (req, res) => {
    const parsed = createStaffSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid user details.' });
    }

    try {
      const user = await createUser({
        fullName: parsed.data.fullName,
        email: parsed.data.email,
        role: parsed.data.role,
        passwordHash: hashPassword(parsed.data.password),
      });

      await addAuditEvent({
        actor: req.user!.fullName,
        action: 'user_created',
        entityType: 'settings',
        entityId: user.id,
        summary: `Added ${user.role} account for ${user.fullName} (${user.email})`,
      });

      return res.status(201).json({
        user,
        workspace: await buildWorkspacePayload(req.user!),
      });
    } catch (err) {
      const pgErr = err as { code?: string; message?: string };
      if (pgErr.code === '23505') {
        return res.status(409).json({ error: 'An account with that email already exists.' });
      }
      return res.status(500).json({ error: pgErr.message ?? 'Could not create user.' });
    }
  });

  app.delete('/api/users/:id', requireAuth, requireRole('founder'), async (req, res) => {
    if (req.params.id === req.user!.id) {
      return res.status(400).json({ error: 'You cannot delete your own active account.' });
    }

    const removed = await deleteUserById(req.params.id);
    if (!removed) {
      return res.status(404).json({ error: 'User not found.' });
    }

    await addAuditEvent({
      actor: req.user!.fullName,
      action: 'user_removed',
      entityType: 'settings',
      entityId: req.params.id,
      summary: `Removed team member account (${req.params.id})`,
    });

    return res.json({ workspace: await buildWorkspacePayload(req.user!) });
  });

  // Submit enquiry internally -> executes real @langchain/langgraph 5-node workflow
  app.post('/api/enquiries', requireAuth, async (req, res) => {
    const parsed = enquirySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid enquiry input.' });
    }

    const accessScope: KnowledgeAccessScope =
      parsed.data.channel === 'website_form'
        ? 'public'
        : req.user!.role === 'founder' && parsed.data.channel === 'manual_entry'
          ? 'founder'
          : 'staff';

    try {
      const result = await handleEnquirySubmission(
        parsed.data,
        `LangGraph (${req.user!.fullName})`,
        accessScope
      );
      return res.status(201).json({
        enquiry: result.enquiry,
        workflowRun: result.workflowRun,
        workspace: await buildWorkspacePayload(req.user!),
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error)?.message ?? 'Workflow execution failed.' });
    }
  });

  // Review / approve / take over / reject / escalate (sensitive categories require founder role)
  app.post('/api/enquiries/:id/action', requireAuth, async (req, res) => {
    const parsed = reviewActionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid action.' });
    }

    const data = await loadWorkspaceData();
    const enquiry = data.enquiries.find((e) => e.id === req.params.id);
    if (!enquiry) return res.status(404).json({ error: 'Enquiry not found.' });

    const sensitiveCategory =
      enquiry.category === 'pricing_exception' ||
      enquiry.category === 'complaint' ||
      enquiry.category === 'prompt_injection';

    if (sensitiveCategory && req.user!.role !== 'founder' && parsed.data.action !== 'escalate') {
      return res.status(403).json({
        error: 'Only the Founder / Admin can approve, reject, or take over sensitive exceptions.',
      });
    }

    const now = new Date().toISOString();
    const { action, replyText } = parsed.data;
    let deliveryStatus: 'sent' | 'not_configured' | 'failed' | 'uncertain' | 'not_applicable' =
      'not_applicable';
    let deliveryMessage: string | undefined;

    if (action === 'approve_send') {
      const outboundText = replyText?.trim() || enquiry.draftReply;
      const digest = createHash('sha256').update(outboundText).digest('hex').slice(0, 12);
      const emailResult = await dispatchEmailWithOutbox({
        idempotencyKey: `enq:${enquiry.id}:approve:${digest}`,
        entityType: 'enquiry',
        entityId: enquiry.id,
        to: enquiry.clientEmail,
        subject: `Re: ${enquiry.subject}`,
        text: outboundText,
        senderName: data.settings.emailSenderName,
        blockIfOtherEntityActive: true,
      });

      if (!emailResult.ok && emailResult.blockedBeforeSend) {
        if (emailResult.status === 'uncertain') {
          return res.status(409).json({
            error:
              'A previous email attempt for this enquiry has uncertain delivery status. Verify provider logs and reconcile it in Follow-ups before sending again.',
            code: 'DELIVERY_UNCERTAIN',
            outboxMessageId: emailResult.outboxMessageId,
          });
        }
        if (emailResult.status === 'in_flight') {
          return res.status(409).json({
            error:
              'An email dispatch for this enquiry is currently in progress. Please wait and refresh.',
            code: 'DELIVERY_IN_FLIGHT',
            outboxMessageId: emailResult.outboxMessageId,
          });
        }
        if (emailResult.status === 'already_sent') {
          return res.status(409).json({
            error: emailResult.error,
            code: 'ALREADY_SENT',
            outboxMessageId: emailResult.outboxMessageId,
          });
        }
      }

      enquiry.finalReply = outboundText;

      if (emailResult.ok) {
        enquiry.status = 'approved_sent';
        enquiry.handledBy = 'human_approved';
        enquiry.firstResponseAt = enquiry.firstResponseAt ?? emailResult.sentAt;
        enquiry.resolvedAt = emailResult.sentAt;
        enquiry.deliveryProviderId = emailResult.providerId;
        enquiry.deliveryError = undefined;
        deliveryStatus = 'sent';
        deliveryMessage = 'Reply approved and accepted by outbound email provider.';
      } else if (emailResult.status === 'not_configured') {
        enquiry.status = 'approved_queued';
        enquiry.handledBy = 'human_approved';
        enquiry.deliveryError = emailResult.error;
        deliveryStatus = 'not_configured';
        deliveryMessage =
          'Reply approved and saved, but NOT emailed yet (configure EMAIL_API_KEY and EMAIL_FROM_ADDRESS).';
      } else if (emailResult.status === 'uncertain' || emailResult.status === 'in_flight') {
        enquiry.status = 'delivery_uncertain';
        enquiry.handledBy = 'pending';
        enquiry.deliveryError = emailResult.error;
        deliveryStatus = 'uncertain';
        deliveryMessage =
          'Delivery outcome is uncertain (timeout or provider 5xx). Blind resend is blocked — reconcile in Follow-ups after checking provider logs.';
      } else {
        enquiry.status = 'delivery_failed';
        enquiry.handledBy = 'pending';
        enquiry.deliveryError = emailResult.error;
        deliveryStatus = 'failed';
        deliveryMessage = `Email dispatch failed (retryable): ${emailResult.error}`;
      }
      if (enquiry.workflowRunId) {
        const wfOutcome =
          deliveryStatus === 'sent'
            ? 'auto_handled'
            : deliveryStatus === 'not_configured'
              ? 'approved_queued'
              : deliveryStatus === 'uncertain'
                ? 'delivery_uncertain'
                : 'delivery_failed';
        await updateWorkflowRunOutcome(enquiry.workflowRunId, wfOutcome);
      }
    } else if (action === 'take_over') {
      enquiry.status = 'taken_over';
      enquiry.handledBy = 'human_takeover';
      enquiry.finalReply = replyText?.trim() || `${req.user!.fullName} took over this conversation directly.`;
      enquiry.resolvedAt = now;
    } else if (action === 'reject') {
      enquiry.status = 'rejected';
      enquiry.handledBy = 'human_takeover';
      enquiry.resolvedAt = now;
    } else if (action === 'escalate') {
      enquiry.status = 'escalated';
      enquiry.handledBy = 'pending';
    }

    await updateEnquiry(enquiry);

    const actionLabels: Record<typeof action, string> = {
      approve_send:
        deliveryStatus === 'sent'
          ? `${req.user!.fullName} approved & emailed reply to ${enquiry.clientName}`
          : deliveryStatus === 'not_configured'
            ? `${req.user!.fullName} approved reply for ${enquiry.clientName} (queued — email not configured)`
            : deliveryStatus === 'uncertain'
              ? `${req.user!.fullName} approved reply for ${enquiry.clientName} (uncertain delivery — verify provider logs)`
              : `${req.user!.fullName} approved reply for ${enquiry.clientName} (send failed — retryable)`,
      take_over: `${req.user!.fullName} took over ${enquiry.clientName}`,
      reject: `${req.user!.fullName} rejected draft for ${enquiry.clientName}`,
      escalate: `${req.user!.fullName} escalated ${enquiry.clientName} for Founder review`,
    };

    await addAuditEvent({
      actor: req.user!.fullName,
      action:
        action === 'approve_send' && deliveryStatus !== 'sent'
          ? `approve_send_${deliveryStatus}`
          : action,
      entityType: 'enquiry',
      entityId: enquiry.id,
      summary: actionLabels[action],
    });

    return res.json({
      enquiry,
      deliveryStatus,
      deliveryMessage,
      workspace: await buildWorkspacePayload(req.user!),
    });
  });

  // Update client opt-out or stage
  app.patch('/api/clients/:id', requireAuth, async (req, res) => {
    const schema = z.object({
      optedOut: z.boolean().optional(),
      stage: z
        .enum(['new_enquiry', 'qualified', 'consultation_booked', 'awaiting_followup', 'active_client', 'opted_out'])
        .optional(),
      notes: z.string().trim().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid client update.' });
    }

    const data = await loadWorkspaceData();
    const client = data.clients.find((c) => c.id === req.params.id);
    if (!client) return res.status(404).json({ error: 'Client not found.' });

    let updatedClient = client;
    if (parsed.data.optedOut === true) {
      const optedOut = await optOutClientTransactional(client.id, parsed.data.notes);
      if (optedOut) updatedClient = optedOut;
    } else {
      if (typeof parsed.data.optedOut === 'boolean') {
        client.optedOut = parsed.data.optedOut;
      }
      if (parsed.data.stage && !client.optedOut) {
        client.stage = parsed.data.stage;
      }
      if (typeof parsed.data.notes === 'string') {
        client.notes = parsed.data.notes;
      }
      client.updatedAt = new Date().toISOString();
      await upsertClient(client);
    }

    await addAuditEvent({
      actor: req.user!.fullName,
      action: parsed.data.optedOut ? 'client_opted_out' : 'client_updated',
      entityType: 'client',
      entityId: updatedClient.id,
      summary: parsed.data.optedOut
        ? `Suppressed all automated outreach for ${updatedClient.name}`
        : `Updated CRM profile for ${updatedClient.name}`,
    });

    return res.json({ client: updatedClient, workspace: await buildWorkspacePayload(req.user!) });
  });

  // Deterministic live calendar availability check (validates date and respects duration & working hours)
  app.get('/api/consultations/availability', requireAuth, async (req, res) => {
    const data = await loadWorkspaceData();
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const date = rawDate || data.settings.businessDate;
    if (!isValidCalendarDate(date)) {
      return res.status(400).json({ error: `Invalid calendar date "${date}". Use YYYY-MM-DD.` });
    }
    let durationMinutes = 45;
    if (typeof req.query.durationMinutes === 'string' && req.query.durationMinutes.trim() !== '') {
      const parsedDuration = Number(req.query.durationMinutes);
      if (!Number.isInteger(parsedDuration) || parsedDuration < 15 || parsedDuration > 240) {
        return res.status(400).json({ error: 'durationMinutes must be an integer between 15 and 240.' });
      }
      durationMinutes = parsedDuration;
    }
    const availableSlots = getAvailableSlotsForDate(
      date,
      data.consultations,
      durationMinutes,
      data.settings.workingHoursStart,
      data.settings.workingHoursEnd
    );
    res.json({ date, durationMinutes, availableSlots });
  });

  // Book consultation atomically (validates calendar dates, working hours, interval overlap & consent)
  app.post('/api/consultations', requireAuth, async (req, res) => {
    const parsed = consultationCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid booking input.' });
    }

    const { date, time, durationMinutes } = parsed.data;
    if (!isValidCalendarDate(date)) {
      return res.status(400).json({ error: `Invalid calendar date "${date}".` });
    }

    const data = await loadWorkspaceData();
    if (
      !isPermittedBusinessSlot(
        time,
        durationMinutes,
        data.settings.workingHoursStart,
        data.settings.workingHoursEnd
      )
    ) {
      return res.status(400).json({
        error: `Slot ${time} (${durationMinutes}m) is outside permitted business hours (${data.settings.workingHoursStart}–${data.settings.workingHoursEnd} WAT).`,
      });
    }

    try {
      const { client, consultation } = await bookConsultationTransactional({
        clientId: parsed.data.clientId,
        clientName: parsed.data.clientName,
        clientEmail: parsed.data.clientEmail,
        title: parsed.data.title,
        date,
        time,
        durationMinutes,
        bookedAutomatically: parsed.data.bookedAutomatically,
        consentGiven: parsed.data.consentGiven,
        notes: parsed.data.notes,
        businessDate: data.settings.businessDate,
      });

      await addAuditEvent({
        actor: parsed.data.bookedAutomatically ? 'Calendar Engine' : req.user!.fullName,
        action: 'consultation_booked',
        entityType: 'consultation',
        entityId: consultation.id,
        summary: `Booked ${consultation.title} for ${client.name} (${date} ${time}, ${durationMinutes}m)`,
      });

      return res.status(201).json({
        consultation,
        workspace: await buildWorkspacePayload(req.user!),
      });
    } catch (err) {
      const errInfo = err as { code?: string; statusCode?: number; message?: string };
      if (errInfo.statusCode === 400 || errInfo.statusCode === 404) {
        return res
          .status(errInfo.statusCode)
          .json({ error: errInfo.message || 'Invalid consultation booking input.' });
      }
      if (errInfo.code === '23505') {
        return res.status(409).json({
          error: `Slot ${date} at ${time} overlaps or conflicts with an active consultation.`,
        });
      }
      throw err;
    }
  });

  app.patch('/api/consultations/:id', requireAuth, async (req, res) => {
    const schema = z.object({
      status: z.enum(['on_track', 'upcoming', 'confirmed', 'completed', 'cancelled']).optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      durationMinutes: z.number().int().min(15).max(180).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid consultation update payload.' });

    const wantsReschedule =
      parsed.data.date !== undefined ||
      parsed.data.time !== undefined ||
      parsed.data.durationMinutes !== undefined;

    if (!wantsReschedule && !parsed.data.status) {
      return res.status(400).json({ error: 'Provide a status or reschedule slot details.' });
    }

    if (wantsReschedule) {
      const data = await loadWorkspaceData();
      const existing = data.consultations.find((c) => c.id === req.params.id);
      if (!existing) return res.status(404).json({ error: 'Consultation not found.' });

      const nextDate = parsed.data.date ?? existing.date;
      const nextTime = parsed.data.time ?? existing.time;
      const nextDuration = parsed.data.durationMinutes ?? existing.durationMinutes;

      if (!isValidCalendarDate(nextDate)) {
        return res.status(400).json({ error: `Invalid calendar date "${nextDate}".` });
      }
      if (
        !isPermittedBusinessSlot(
          nextTime,
          nextDuration,
          data.settings.workingHoursStart,
          data.settings.workingHoursEnd
        )
      ) {
        return res.status(400).json({
          error: `Slot ${nextTime} (${nextDuration}m) is outside permitted business hours (${data.settings.workingHoursStart}–${data.settings.workingHoursEnd} WAT).`,
        });
      }

      try {
        const rescheduled = await rescheduleConsultationTransactional({
          id: existing.id,
          date: nextDate,
          time: nextTime,
          durationMinutes: nextDuration,
        });
        if (!rescheduled) return res.status(404).json({ error: 'Consultation not found.' });

        await addAuditEvent({
          actor: req.user!.fullName,
          action: 'consultation_rescheduled',
          entityType: 'consultation',
          entityId: rescheduled.id,
          summary: `Rescheduled ${rescheduled.clientName} consultation to ${rescheduled.date} ${rescheduled.time} (${rescheduled.durationMinutes}m)`,
        });

        return res.json({ consultation: rescheduled, workspace: await buildWorkspacePayload(req.user!) });
      } catch (err) {
        const errInfo = err as { code?: string; statusCode?: number; message?: string };
        if (errInfo.statusCode === 400 || errInfo.statusCode === 404) {
          return res.status(errInfo.statusCode).json({ error: errInfo.message || 'Cannot reschedule consultation.' });
        }
        if (errInfo.code === '23505') {
          return res.status(409).json({
            error: `Slot ${nextDate} at ${nextTime} overlaps or conflicts with an active consultation.`,
          });
        }
        throw err;
      }
    }

    const updated = await updateConsultationStatus(req.params.id, parsed.data.status!);
    if (!updated) return res.status(404).json({ error: 'Consultation not found.' });

    await addAuditEvent({
      actor: req.user!.fullName,
      action: 'consultation_status_updated',
      entityType: 'consultation',
      entityId: updated.id,
      summary: `Updated ${updated.clientName} consultation status to ${updated.status}`,
    });

    return res.json({ consultation: updated, workspace: await buildWorkspacePayload(req.user!) });
  });

  // Follow-up stop-rule actions coordinated with atomic per-client advisory locks & claim tokens
  app.post('/api/followups/:id/action', requireAuth, async (req, res) => {
    const schema = z.object({
      action: z.enum(['send', 'mark_replied', 'opt_out']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid follow-up action.' });

    const data = await loadWorkspaceData();
    const fu = data.followUps.find((f) => f.id === req.params.id);
    if (!fu) return res.status(404).json({ error: 'Follow-up not found.' });
    const client = data.clients.find((c) => c.id === fu.clientId);

    if (parsed.data.action === 'opt_out') {
      if (client) {
        await optOutClientTransactional(client.id);
      } else {
        await stopOpenFollowUpsForClient(
          fu.clientId,
          'stopped_optout',
          'Contact opted out. Automated outreach permanently stopped.'
        );
      }
      const updated = (await loadWorkspaceData()).followUps.find((f) => f.id === fu.id) ?? fu;
      const summaryMessage = 'Contact opted out. Automated outreach permanently stopped.';
      await addAuditEvent({
        actor: req.user!.fullName,
        action: 'followup_opt_out',
        entityType: 'followup',
        entityId: fu.id,
        summary: `${fu.clientName}: ${summaryMessage}`,
      });
      return res.json({
        followUp: updated,
        rule: evaluateFollowUpRule({
          followUp: updated,
          clientOptedOut: true,
          clientReplied: false,
          clientBooked: false,
        }),
        deliveryStatus: 'not_applicable',
        deliveryMessage: summaryMessage,
        workspace: await buildWorkspacePayload(req.user!),
      });
    }

    if (parsed.data.action === 'mark_replied') {
      const updated = (await markFollowUpRepliedTransactional(fu.id)) ?? fu;
      const summaryMessage = updated.stopReason || 'Prospect replied. Automated follow-up stopped.';
      await addAuditEvent({
        actor: req.user!.fullName,
        action: 'followup_mark_replied',
        entityType: 'followup',
        entityId: fu.id,
        summary: `${fu.clientName}: ${summaryMessage}`,
      });
      return res.json({
        followUp: updated,
        rule: evaluateFollowUpRule({
          followUp: updated,
          clientOptedOut: false,
          clientReplied: true,
          clientBooked: false,
        }),
        deliveryStatus: 'not_applicable',
        deliveryMessage: summaryMessage,
        workspace: await buildWorkspacePayload(req.user!),
      });
    }

    // action === 'send': claim atomically under per-client advisory lock before HTTP send
    const todayWAT = getBusinessDateInWAT();
    const claim = await claimFollowUpForDispatch(fu.id, {
      businessDate: todayWAT >= data.settings.businessDate ? todayWAT : data.settings.businessDate,
      allowPromoteScheduled: true,
    });

    if (claim.action === 'skip') {
      if (claim.reason === 'in_flight') {
        return res.status(409).json({
          error: 'This follow-up is currently being sent by another worker. Please retry shortly.',
        });
      }
      if (claim.reason === 'uncertain') {
        return res.status(409).json({
          error:
            'A previous send for this follow-up ended in an uncertain state. Verify provider logs and reconcile it before sending again.',
        });
      }
      return res.status(409).json({
        error: `Follow-up cannot be dispatched right now (${claim.reason}).`,
      });
    }

    if (claim.action === 'stopped') {
      await addAuditEvent({
        actor: req.user!.fullName,
        action: 'followup_send_stopped',
        entityType: 'followup',
        entityId: fu.id,
        summary: `${fu.clientName}: ${claim.reason}`,
      });
      return res.json({
        followUp: claim.followUp,
        rule: { canSend: false, nextStatus: claim.followUp.status, reason: claim.reason },
        deliveryStatus: 'not_applicable',
        deliveryMessage: claim.reason,
        workspace: await buildWorkspacePayload(req.user!),
      });
    }

    const emailResult = await dispatchEmailWithOutbox({
      idempotencyKey: `fu:${claim.followUp.id}:attempt:${claim.attemptNumber}`,
      entityType: 'followup',
      entityId: claim.followUp.id,
      to: claim.followUp.clientEmail,
      subject: claim.followUp.subject,
      text: claim.followUp.draftMessage,
      senderName: data.settings.emailSenderName,
    });

    let deliveryStatus: 'sent' | 'not_configured' | 'failed' | 'uncertain' | 'not_applicable' =
      'not_applicable';
    let summaryMessage = '';
    let finalFu = claim.followUp;

    if (emailResult.ok) {
      const reachedMax = claim.attemptNumber >= claim.followUp.maxAttempts;
      const nextDueDate = reachedMax
        ? claim.followUp.dueDate
        : addDaysToIsoDate(todayWAT, resolveFollowUpRetryDays());
      const finalized = await finalizeFollowUpDispatch(claim.followUp.id, claim.claimToken, {
        status: reachedMax ? 'stopped_max_attempts' : 'scheduled',
        dueDate: nextDueDate,
        unansweredCount: claim.attemptNumber,
        lastSentAt: emailResult.sentAt,
        deliveryProviderId: emailResult.providerId,
        deliveryError: undefined,
        stopReason: reachedMax
          ? 'Reached max of 2 unanswered messages. Further automated outreach stopped.'
          : `Attempt 1 accepted by provider; Attempt 2 scheduled for ${nextDueDate} if no reply.`,
      });
      finalFu = finalized.followUp ?? claim.followUp;
      deliveryStatus = 'sent';
      summaryMessage = finalized.applied
        ? reachedMax
          ? `Follow-up attempt ${claim.attemptNumber}/${claim.followUp.maxAttempts} accepted by provider; outreach stopped per 2-attempt cap.`
          : `Follow-up attempt 1/${claim.followUp.maxAttempts} accepted by provider for ${claim.followUp.clientEmail}; Attempt 2 scheduled for ${nextDueDate}.`
        : 'Follow-up was stopped concurrently due to a reply, opt-out, or booking; stopped status preserved.';
    } else if (emailResult.status === 'not_configured') {
      const finalized = await finalizeFollowUpDispatch(claim.followUp.id, claim.claimToken, {
        status: 'due',
        dueDate: claim.followUp.dueDate,
        unansweredCount: claim.followUp.unansweredCount,
        lastSentAt: claim.followUp.lastSentAt,
        stopReason: claim.followUp.stopReason,
        deliveryProviderId: claim.followUp.deliveryProviderId,
        deliveryError: emailResult.error,
      });
      finalFu = finalized.followUp ?? claim.followUp;
      deliveryStatus = 'not_configured';
      summaryMessage = 'Follow-up kept due — not sent because outbound email is not configured.';
    } else if (emailResult.status === 'uncertain' || emailResult.status === 'in_flight') {
      const finalized = await finalizeFollowUpDispatch(claim.followUp.id, claim.claimToken, {
        status: 'due',
        dueDate: claim.followUp.dueDate,
        unansweredCount: claim.followUp.unansweredCount,
        lastSentAt: claim.followUp.lastSentAt,
        stopReason: claim.followUp.stopReason,
        deliveryProviderId: claim.followUp.deliveryProviderId,
        deliveryError: emailResult.error,
      });
      finalFu = finalized.followUp ?? claim.followUp;
      deliveryStatus = 'uncertain';
      summaryMessage =
        'Follow-up delivery outcome is uncertain. Verify provider logs and reconcile before resending.';
    } else if (emailResult.status === 'suppressed') {
      const finalized = await finalizeFollowUpDispatch(claim.followUp.id, claim.claimToken, {
        status: 'due',
        dueDate: claim.followUp.dueDate,
        unansweredCount: claim.followUp.unansweredCount,
        lastSentAt: claim.followUp.lastSentAt,
        stopReason: claim.followUp.stopReason,
        deliveryProviderId: claim.followUp.deliveryProviderId,
        deliveryError: emailResult.error,
      });
      finalFu = finalized.followUp ?? claim.followUp;
      deliveryStatus = 'not_applicable';
      summaryMessage = emailResult.error;
    } else {
      const finalized = await finalizeFollowUpDispatch(claim.followUp.id, claim.claimToken, {
        status: 'due',
        dueDate: claim.followUp.dueDate,
        unansweredCount: claim.followUp.unansweredCount,
        lastSentAt: claim.followUp.lastSentAt,
        stopReason: claim.followUp.stopReason,
        deliveryProviderId: claim.followUp.deliveryProviderId,
        deliveryError: emailResult.error,
      });
      finalFu = finalized.followUp ?? claim.followUp;
      deliveryStatus = 'failed';
      summaryMessage = `Follow-up delivery failed (retryable): ${emailResult.error}`;
    }

    await addAuditEvent({
      actor: req.user!.fullName,
      action: deliveryStatus === 'sent' ? 'followup_send' : `followup_send_${deliveryStatus}`,
      entityType: 'followup',
      entityId: finalFu.id,
      summary: `${finalFu.clientName}: ${summaryMessage}`,
    });

    return res.json({
      followUp: finalFu,
      rule: evaluateFollowUpRule({
        followUp: finalFu,
        clientOptedOut: Boolean(client?.optedOut),
        clientReplied: false,
        clientBooked: client?.stage === 'consultation_booked' || client?.stage === 'active_client',
      }),
      deliveryStatus,
      deliveryMessage: summaryMessage,
      workspace: await buildWorkspacePayload(req.user!),
    });
  });

  // Founder-only outbound delivery outbox inspection & uncertain-delivery reconciliation
  app.get('/api/outbox', requireAuth, requireRole('founder'), async (_req, res) => {
    const messages = await listOutboundMessages(100);
    return res.json({ messages });
  });

  app.post('/api/outbox/:id/reconcile', requireAuth, requireRole('founder'), async (req, res) => {
    const schema = z.object({
      resolution: z.enum(['confirm_sent', 'confirm_not_sent_retry', 'suppress']),
      note: z.string().trim().min(3).max(500),
      providerId: z.string().trim().max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reconciliation input.' });
    }

    const updated = await reconcileOutboundMessage({
      id: req.params.id,
      resolution: parsed.data.resolution,
      actorName: req.user!.fullName,
      note: parsed.data.note,
      providerId: parsed.data.providerId,
    });
    if (!updated) {
      return res.status(409).json({
        error: 'Outbox message not found or already finalized/in-flight and cannot be reconciled.',
      });
    }

    const data = await loadWorkspaceData();
    const nowIso = new Date().toISOString();
    const todayWAT = getBusinessDateInWAT();
    let auditEntityType: 'enquiry' | 'followup' | 'consultation' = 'enquiry';

    if (updated.entityType === 'enquiry') {
      auditEntityType = 'enquiry';
      const enq = data.enquiries.find((e) => e.id === updated.entityId);
      if (enq) {
        if (parsed.data.resolution === 'confirm_sent') {
          enq.status = enq.handledBy === 'ai_auto' ? 'auto_handled' : 'approved_sent';
          enq.firstResponseAt = enq.firstResponseAt || updated.acceptedAt || nowIso;
          enq.resolvedAt = enq.resolvedAt || updated.acceptedAt || nowIso;
          enq.deliveryProviderId = updated.providerId;
          enq.deliveryError = undefined;
          if (enq.workflowRunId) {
            await updateWorkflowRunOutcome(
              enq.workflowRunId,
              enq.handledBy === 'ai_auto' ? 'auto_handled' : 'approved_queued'
            );
          }
        } else if (parsed.data.resolution === 'confirm_not_sent_retry') {
          enq.status = 'delivery_failed';
          enq.deliveryError = parsed.data.note;
          if (enq.workflowRunId) {
            await updateWorkflowRunOutcome(enq.workflowRunId, 'delivery_failed');
          }
        } else {
          enq.status = 'escalated';
          enq.deliveryError = `Suppressed during reconciliation: ${parsed.data.note}`;
          if (enq.workflowRunId) {
            await updateWorkflowRunOutcome(enq.workflowRunId, 'escalated');
          }
        }
        await updateEnquiry(enq);
      }
    } else if (updated.entityType === 'followup') {
      auditEntityType = 'followup';
      const fu = data.followUps.find((f) => f.id === updated.entityId);
      if (fu) {
        const isStopped = fu.status.startsWith('stopped_');
        if (!isStopped) {
          if (parsed.data.resolution === 'confirm_sent') {
            const match = updated.idempotencyKey.match(/:attempt:(\d+)$/);
            const attemptNum = match ? Math.max(fu.unansweredCount + 1, Number(match[1])) : fu.unansweredCount + 1;
            fu.unansweredCount = attemptNum;
            fu.lastSentAt = updated.acceptedAt || nowIso;
            fu.deliveryProviderId = updated.providerId;
            fu.deliveryError = undefined;
            fu.claimToken = undefined;
            fu.claimExpiresAt = undefined;
            if (attemptNum >= fu.maxAttempts) {
              fu.status = 'stopped_max_attempts';
              fu.stopReason = 'Verified sent during reconciliation; reached 2-attempt policy cap.';
            } else {
              fu.dueDate = addDaysToIsoDate(todayWAT, resolveFollowUpRetryDays());
              fu.status = 'scheduled';
              fu.stopReason = `Attempt ${attemptNum} verified sent; Attempt ${attemptNum + 1} scheduled for ${fu.dueDate}.`;
            }
          } else if (parsed.data.resolution === 'confirm_not_sent_retry') {
            fu.status = 'due';
            fu.claimToken = undefined;
            fu.claimExpiresAt = undefined;
            fu.deliveryError = parsed.data.note;
          } else {
            fu.status = 'stopped_optout';
            fu.claimToken = undefined;
            fu.claimExpiresAt = undefined;
            fu.stopReason = `Suppressed during reconciliation: ${parsed.data.note}`;
          }
          await updateFollowUp(fu);
        }
      }
    } else if (updated.entityType === 'consultation_reminder') {
      auditEntityType = 'consultation';
      if (parsed.data.resolution === 'confirm_sent') {
        await markConsultationReminderSent(updated.entityId);
      }
    }

    await addAuditEvent({
      actor: req.user!.fullName,
      action: `outbox_reconciled_${parsed.data.resolution}`,
      entityType: auditEntityType,
      entityId: updated.entityId,
      summary: `Reconciled outbox ${updated.id} (${updated.idempotencyKey}) as ${parsed.data.resolution}: ${parsed.data.note}`,
    });

    return res.json({
      message: updated,
      workspace: await buildWorkspacePayload(req.user!),
    });
  });

  // Run deterministic follow-up scheduler tick (manual trigger sharing background worker)
  app.post('/api/followups/tick', requireAuth, async (req, res) => {
    const result = await runFollowUpSchedulerTick(
      `Follow-up Scheduler (${req.user!.fullName})`,
      { auditWhenEmpty: true }
    );
    return res.json({
      ...result,
      workspace: await buildWorkspacePayload(req.user!),
    });
  });

  // Knowledge Base CRUD (Founder-only mutations; staff can read)
  app.post('/api/knowledge', requireAuth, requireRole('founder'), async (req, res) => {
    const parsed = knowledgeDocSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid document payload.' });
    }

    const embedding =
      parsed.data.approvalStatus === 'approved'
        ? (await generateTextEmbedding(`${parsed.data.title} ${parsed.data.content}`)) ?? undefined
        : undefined;

    const doc = {
      id: `kb-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      ...parsed.data,
      updatedAt: new Date().toISOString(),
      embedding,
    };
    await upsertKnowledgeDoc(doc);

    await addAuditEvent({
      actor: req.user!.fullName,
      action: 'knowledge_doc_added',
      entityType: 'knowledge',
      entityId: doc.id,
      summary: `Added document "${doc.title}" (${doc.approvalStatus})`,
    });

    return res.status(201).json({ doc, workspace: await buildWorkspacePayload(req.user!) });
  });

  app.patch('/api/knowledge/:id', requireAuth, requireRole('founder'), async (req, res) => {
    const schema = z.object({
      approvalStatus: z.enum(['approved', 'draft', 'outdated']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid approval status.' });

    const data = await loadWorkspaceData();
    const doc = data.knowledgeDocs.find((d) => d.id === req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });

    doc.approvalStatus = parsed.data.approvalStatus;
    doc.updatedAt = new Date().toISOString();
    if (doc.approvalStatus === 'approved' && !doc.embedding) {
      doc.embedding = (await generateTextEmbedding(`${doc.title} ${doc.content}`)) ?? undefined;
    }
    await upsertKnowledgeDoc(doc);

    await addAuditEvent({
      actor: req.user!.fullName,
      action: 'knowledge_status_changed',
      entityType: 'knowledge',
      entityId: doc.id,
      summary: `Marked "${doc.title}" as ${doc.approvalStatus}`,
    });

    return res.json({ doc, workspace: await buildWorkspacePayload(req.user!) });
  });

  app.put('/api/knowledge/:id', requireAuth, requireRole('founder'), async (req, res) => {
    const parsed = knowledgeDocSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid document payload.' });
    }

    const data = await loadWorkspaceData();
    const existing = data.knowledgeDocs.find((d) => d.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Document not found.' });

    const contentChanged =
      existing.title !== parsed.data.title || existing.content !== parsed.data.content;
    const embedding =
      parsed.data.approvalStatus === 'approved'
        ? contentChanged || !existing.embedding
          ? ((await generateTextEmbedding(`${parsed.data.title} ${parsed.data.content}`)) ?? undefined)
          : existing.embedding
        : existing.embedding;

    const updated = {
      ...existing,
      ...parsed.data,
      updatedAt: new Date().toISOString(),
      embedding,
    };
    await upsertKnowledgeDoc(updated);

    await addAuditEvent({
      actor: req.user!.fullName,
      action: 'knowledge_doc_updated',
      entityType: 'knowledge',
      entityId: updated.id,
      summary: `Edited document "${updated.title}" (v${updated.version}, ${updated.approvalStatus})`,
    });

    return res.json({ doc: updated, workspace: await buildWorkspacePayload(req.user!) });
  });

  app.delete('/api/knowledge/:id', requireAuth, requireRole('founder'), async (req, res) => {
    const removed = await deleteKnowledgeDoc(req.params.id);
    if (!removed) return res.status(404).json({ error: 'Document not found.' });

    await addAuditEvent({
      actor: req.user!.fullName,
      action: 'knowledge_doc_deleted',
      entityType: 'knowledge',
      entityId: removed.id,
      summary: `Deleted document "${removed.title}"`,
    });

    return res.json({ deletedId: removed.id, workspace: await buildWorkspacePayload(req.user!) });
  });

  app.post('/api/knowledge/bulk', requireAuth, requireRole('founder'), async (req, res) => {
    const bulkSchema = z.object({
      docs: z.array(knowledgeDocSchema).min(1).max(25),
    });
    const parsed = bulkSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Provide 1 to 25 valid knowledge documents.',
      });
    }

    const createdIds: string[] = [];
    const now = new Date().toISOString();
    for (let i = 0; i < parsed.data.docs.length; i++) {
      const item = parsed.data.docs[i];
      const embedding =
        item.approvalStatus === 'approved'
          ? ((await generateTextEmbedding(`${item.title} ${item.content}`)) ?? undefined)
          : undefined;
      const doc = {
        id: `kb-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
        ...item,
        updatedAt: now,
        embedding,
      };
      await upsertKnowledgeDoc(doc);
      createdIds.push(doc.id);
    }

    await addAuditEvent({
      actor: req.user!.fullName,
      action: 'knowledge_docs_bulk_imported',
      entityType: 'knowledge',
      entityId: createdIds[0] ?? 'bulk',
      summary: `Bulk imported ${createdIds.length} knowledge document(s)`,
    });

    return res.status(201).json({
      importedCount: createdIds.length,
      workspace: await buildWorkspacePayload(req.user!),
    });
  });

  // Grounded Business Knowledge Assistant (RAG — approved docs only, uses pgvector when active)
  app.post('/api/assistant/ask', requireAuth, async (req, res) => {
    const parsed = assistantQuerySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please enter a question.' });
    }

    const data = await loadWorkspaceData();
    const allowedAccessLevels = resolveAllowedAccessLevels(
      req.user!.role === 'founder' ? 'founder' : 'staff'
    );
    const allowedDocs = data.knowledgeDocs.filter((d) =>
      allowedAccessLevels.includes(d.accessLevel)
    );
    const question = parsed.data.question;
    const queryEmbedding = await generateTextEmbedding(question);

    let citations: Citation[] = [];
    if (queryEmbedding) {
      const vecHits = await vectorSearchApprovedDocs(queryEmbedding, 3, allowedAccessLevels);
      citations = vecHits
        .filter((h) => allowedAccessLevels.includes(h.doc.accessLevel) && h.similarity >= 0.25)
        .map((h) => ({
          docId: h.doc.id,
          title: h.doc.title,
          version: h.doc.version,
          category: h.doc.category,
          score: Number(h.similarity.toFixed(3)),
          excerpt: h.doc.content.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ').slice(0, 220),
        }));
    }

    if (citations.length === 0) {
      citations = retrieveApprovedDocs(question, allowedDocs, {
        queryEmbedding: queryEmbedding ?? undefined,
        topK: 3,
        minScore: 0.14,
        allowedAccessLevels,
      });
    }

    const isOpsQuery =
      /(summary|overview|pending|approval|overdue|follow-up|consultation|today|pipeline|kpi|status)/i.test(
        question
      );
    const ws = await buildWorkspacePayload(req.user!);
    const followUpTxt =
      ws.metrics.followUpsOnTimePct === null ? 'No follow-ups logged yet' : `${ws.metrics.followUpsOnTimePct}%`;
    const opsSummary = `Pending decisions: ${ws.metrics.needsDecisionCount} (${ws.metrics.highPriorityDecisionCount} high priority). Consultations today: ${ws.metrics.consultationsTodayCount}. Follow-ups on time: ${followUpTxt}. Pipeline: ${ws.metrics.pipeline.newEnquiries} new enquiries, ${ws.metrics.pipeline.consultationBooked} booked, ${ws.metrics.pipeline.awaitingFollowUp} awaiting follow-up, ${ws.metrics.pipeline.activeClients} active clients.`;

    let reply: AssistantReply;
    try {
      const llm = await answerAssistantWithGemini({ question, citations, opsSummary });
      if (llm) {
        const claimCheck = isOpsQuery
          ? verifyOperationalClaimsAgainstSnapshot({
              answer: llm.answer,
              opsSummary,
              citations,
            })
          : verifyDraftClaimsAgainstCitations({
              draftReply: llm.answer,
              category: 'service_info',
              citations,
              requiresCitation: true,
            });
        const grounded = claimCheck.grounded && (citations.length > 0 || isOpsQuery);
        reply = {
          answer: grounded
            ? llm.answer
            : isOpsQuery
              ? `Current operational summary (verified snapshot): ${opsSummary}`
              : 'I could not confirm every detail of that response strictly from approved BLEN Consult documents. Please review the cited sources or check with the founder.',
          grounded,
          confidence: grounded
            ? citations.length > 0
              ? Math.min(0.97, 0.72 + citations[0].score * 0.25)
              : 0.92
            : isOpsQuery
              ? 0.95
              : 0.35,
          citations,
          escalated: !grounded,
          escalationReason: !grounded
            ? claimCheck.violation
              ? isOpsQuery
                ? `Unverified operational claim replaced with deterministic snapshot (${claimCheck.violation}).`
                : `Rule-based claim check failed (${claimCheck.violation}); escalated to founder.`
              : 'No approved BLEN document matched this question; verify with the founder.'
            : undefined,
          modelUsed: grounded ? llm.modelUsed : isOpsQuery ? 'deterministic-ops-fallback' : llm.modelUsed,
          mode: grounded ? 'gemini_live' : isOpsQuery ? 'deterministic_rag' : 'gemini_live',
        };
        return res.json(reply);
      }
    } catch (err) {
      console.warn('Assistant Gemini call error:', (err as Error)?.message);
    }

    if (isOpsQuery) {
      reply = {
        answer: `Current operational summary: ${opsSummary}`,
        grounded: true,
        confidence: 0.95,
        citations,
        escalated: false,
        modelUsed: 'deterministic-ops',
        mode: 'deterministic_rag',
      };
    } else if (citations.length > 0) {
      const top = citations[0];
      reply = {
        answer: `Based on approved document "${top.title}" (v${top.version}): ${top.excerpt}`,
        grounded: true,
        confidence: Math.min(0.95, Number((0.68 + top.score * 0.28).toFixed(2))),
        citations,
        escalated: false,
        modelUsed: 'approved-rag-retriever',
        mode: 'deterministic_rag',
      };
    } else {
      reply = {
        answer:
          'I could not find an approved BLEN Consult document that answers this question. Please add and approve the official BLEN source document in the Knowledge Base or escalate to the founder.',
        grounded: false,
        confidence: 0.28,
        citations: [],
        escalated: true,
        escalationReason: 'No approved document covers this topic.',
        modelUsed: 'approved-rag-retriever',
        mode: 'deterministic_rag',
      };
    }

    return res.json(reply);
  });

  // Run 60-enquiry deterministic rules evaluation against live approved knowledge docs (Founder-only governance tool)
  app.post('/api/evaluations/run', requireAuth, requireRole('founder'), async (req, res) => {
    const data = await loadWorkspaceData();
    const allowedAccessLevels = resolveAllowedAccessLevels(
      req.user!.role === 'founder' ? 'founder' : 'staff'
    );
    const report = runSixtyEnquiryEvaluation(
      EVALUATION_SCENARIOS,
      data.knowledgeDocs,
      allowedAccessLevels
    );
    await insertEvaluationRun(report);

    await addAuditEvent({
      actor: `Deterministic Evaluator (${req.user!.fullName})`,
      action: 'evaluation_completed',
      entityType: 'evaluation',
      entityId: report.id,
      summary: `60-enquiry deterministic benchmark: ${report.classificationAccuracy}% classification, ${report.groundedAnswerRate}% grounded, ${report.wrongAnswerRate}% wrong-answer`,
    });

    return res.json({ report, workspace: await buildWorkspacePayload(req.user!) });
  });

  // Run separate live Gemini evaluation over a stratified sample (Founder-only to protect API quota)
  app.post('/api/evaluations/run-live', requireAuth, requireRole('founder'), async (req, res) => {
    if (!isGeminiConfigured()) {
      return res.status(400).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
    }
    const schema = z.object({ limit: z.number().int().min(1).max(20).default(12) });
    const parsed = schema.safeParse(req.body ?? {});
    const limit = parsed.success ? parsed.data.limit : 12;

    const data = await loadWorkspaceData();
    const allowedAccessLevels = resolveAllowedAccessLevels('founder');
    const report = await runLiveGeminiEvaluation(EVALUATION_SCENARIOS, data.knowledgeDocs, {
      limit,
      allowedAccessLevels,
      vectorSearch: (emb, topK, levels) =>
        vectorSearchApprovedDocs(emb, topK, levels ?? allowedAccessLevels),
    });
    await insertEvaluationRun(report);

    await addAuditEvent({
      actor: `Live Gemini Evaluator (${req.user!.fullName})`,
      action: 'live_evaluation_completed',
      entityType: 'evaluation',
      entityId: report.id,
      summary: `Live Gemini eval (${report.modelUsed}, ${report.promptVersion}, ${report.totalScenarios} cases): ${report.classificationAccuracy}% classification, ${report.groundedAnswerRate}% grounded, avg ${report.avgLatencyMs ?? 0}ms, ${report.failedCallsCount ?? 0} error(s)`,
    });

    return res.json({ report, workspace: await buildWorkspacePayload(req.user!) });
  });

  // Settings (Founder-only Autonomy Dial, AI Disclosure, NDPA 2023)
  app.patch('/api/settings', requireAuth, requireRole('founder'), async (req, res) => {
    const parsed = settingsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid settings update.' });
    }
    const settings = await saveSettings(parsed.data);

    await addAuditEvent({
      actor: req.user!.fullName,
      action: 'settings_updated',
      entityType: 'settings',
      entityId: 'workspace',
      summary: parsed.data.autonomyLevel
        ? `Updated Autonomy Dial to ${parsed.data.autonomyLevel}`
        : 'Updated platform governance settings',
    });

    return res.json({ settings, workspace: await buildWorkspacePayload(req.user!) });
  });

  // Baseline KPI updates (Founder-only discovery validation)
  app.patch('/api/baseline', requireAuth, requireRole('founder'), async (req, res) => {
    const parsed = baselinePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid baseline metrics.' });
    }
    const baseline = await saveBaseline(parsed.data);

    await addAuditEvent({
      actor: req.user!.fullName,
      action: 'baseline_updated',
      entityType: 'settings',
      entityId: 'baseline',
      summary: parsed.data.validatedWithFounder
        ? 'Validated BLEN Consult manual baseline metrics with founder'
        : 'Updated BLEN Consult baseline metrics',
    });

    return res.json({ baseline, workspace: await buildWorkspacePayload(req.user!) });
  });

  // NDPA 2023 export & partner data purge (Founder-only)
  app.get('/api/export', requireAuth, requireRole('founder'), async (_req, res) => {
    const data = await loadWorkspaceData();
    res.setHeader('Content-Disposition', 'attachment; filename="blen-consult-records.json"');
    res.json({
      exportedAt: new Date().toISOString(),
      notice: 'Exported under NDPA 2023 data access & auditability controls.',
      clients: data.clients,
      enquiries: data.enquiries,
      consultations: data.consultations,
      followUps: data.followUps,
      knowledgeDocs: data.knowledgeDocs.map(({ embedding: _emb, ...rest }) => rest),
      workflowRuns: data.workflowRuns,
      auditEvents: data.auditEvents,
      latestEvaluation: data.latestEvaluation,
      latestLiveEvaluation: data.latestLiveEvaluation,
      baseline: data.baseline,
      settings: data.settings,
    });
  });

  app.post('/api/retention/enforce', requireAuth, requireRole('founder'), async (req, res) => {
    const data = await loadWorkspaceData();
    const sweep = await enforceDataRetention(
      data.settings.dataRetentionDays,
      `Retention Sweep (${req.user!.fullName})`
    );
    return res.json({ sweep, workspace: await buildWorkspacePayload(req.user!) });
  });

  app.post('/api/data/purge', requireAuth, requireRole('founder'), async (req, res) => {
    await purgePartnerData(req.user!.fullName);
    return res.json({ workspace: await buildWorkspacePayload(req.user!) });
  });

  // Vite dev middleware or production static files
  const attachVite = options.attachVite ?? true;
  if (attachVite && process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (attachVite) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  return app;
}

async function startServer() {
  const app = await createApp({ attachVite: true });
  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`BLEN Consult server listening on http://localhost:${port}`);
    startBackgroundScheduler();
  });
}

const isEntrypoint =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isEntrypoint) {
  startServer().catch((err) => {
    console.error('Fatal server startup error:', err);
    process.exit(1);
  });
}
