import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

let tmpDir = '';
let server: http.Server | null = null;
let baseUrl = '';
let founderToken = '';
let staffToken = '';
let dbMod: typeof import('./db');
let emailMod: typeof import('./email');
let schedulerMod: typeof import('./scheduler');

async function api(
  pathname: string,
  options: { method?: string; token?: string; headers?: Record<string, string>; body?: unknown } = {}
): Promise<{ status: number; json: Record<string, unknown>; setCookie: string | null }> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json, setCookie: res.headers.get('set-cookie') };
}

describe('BLEN Consult API, Auth, RBAC, Email, Follow-up, and Retention Integration', { concurrency: false }, () => {
  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blen-consult-test-'));

    // Strictly isolate integration tests from live Neon PostgreSQL and external APIs
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = '';
    process.env.EMAIL_API_KEY = '';
    process.env.EMAIL_FROM_ADDRESS = '';
    process.env.GEMINI_API_KEY = '';
    process.env.SETUP_TOKEN = '';
    process.env.SCHEDULER_ENABLED = 'false';
    process.env.LOCAL_STORE_DIR = tmpDir;

    const serverMod = await import('../server');
    dbMod = await import('./db');
    emailMod = await import('./email');
    schedulerMod = await import('./scheduler');

    const app = await serverMod.createApp({ attachVite: false });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address();
        if (addr && typeof addr !== 'string') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('starts in isolated local_fallback mode needing setup and blocks unauthenticated protected routes', async () => {
    const health = await api('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.databaseMode, 'local_fallback');
    assert.equal(health.json.needsSetup, true);

    for (const protectedPath of ['/api/workspace', '/api/users']) {
      const res = await api(protectedPath);
      assert.equal(res.status, 401);
    }

    const retentionUnauth = await api('/api/retention/enforce', { method: 'POST' });
    assert.equal(retentionUnauth.status, 401);
  });

  it('fails closed on /api/auth/setup when NODE_ENV=production lacks SETUP_TOKEN or has mismatched token', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSetupToken = process.env.SETUP_TOKEN;
    try {
      process.env.NODE_ENV = 'production';
      process.env.SETUP_TOKEN = '';
      const blockedNoSecret = await api('/api/auth/setup', {
        method: 'POST',
        body: {
          fullName: 'Prod Attacker',
          email: 'attacker@blenconsult.test',
          password: 'StrongPassword123!',
        },
      });
      assert.equal(blockedNoSecret.status, 403);

      process.env.SETUP_TOKEN = 'bootstrap-secret-123';
      const blockedWrongToken = await api('/api/auth/setup', {
        method: 'POST',
        headers: { 'x-setup-token': 'wrong-secret' },
        body: {
          fullName: 'Prod Attacker',
          email: 'attacker@blenconsult.test',
          password: 'StrongPassword123!',
        },
      });
      assert.equal(blockedWrongToken.status, 403);
    } finally {
      process.env.NODE_ENV = prevEnv;
      process.env.SETUP_TOKEN = prevSetupToken;
    }
  });

  it('enforces single-winner concurrent first-run Founder setup and supports login & logout invalidation', async () => {
    const [first, second] = await Promise.all([
      api('/api/auth/setup', {
        method: 'POST',
        body: {
          fullName: 'Endurance Ogashi',
          email: 'founder@blenconsult.test',
          password: 'StrongPassword123!',
        },
      }),
      api('/api/auth/setup', {
        method: 'POST',
        body: {
          fullName: 'Second Admin Attempt',
          email: 'second@blenconsult.test',
          password: 'StrongPassword123!',
        },
      }),
    ]);

    const statuses = [first.status, second.status].sort();
    assert.deepEqual(statuses, [201, 409]);

    const winner = first.status === 201 ? first : second;
    assert.equal(typeof winner.json.token, 'string');
    founderToken = String(winner.json.token);

    const winnerEmail = (winner.json.user as { email: string }).email;
    const badLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: winnerEmail, password: 'WrongPassword!' },
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: winnerEmail, password: 'StrongPassword123!' },
    });
    assert.equal(goodLogin.status, 200);
    const ephemeralToken = String(goodLogin.json.token);

    const logoutRes = await api('/api/auth/logout', { method: 'POST', token: ephemeralToken });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await api('/api/workspace', { token: ephemeralToken });
    assert.equal(afterLogout.status, 401);
  });

  it('enforces Founder vs Staff RBAC on user management and sensitive enquiry exceptions', async () => {
    const createStaff = await api('/api/users', {
      method: 'POST',
      token: founderToken,
      body: {
        fullName: 'Operations Associate',
        email: 'staff@blenconsult.test',
        password: 'StaffPassword123!',
        role: 'staff',
      },
    });
    assert.equal(createStaff.status, 201);

    const staffLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'staff@blenconsult.test', password: 'StaffPassword123!' },
    });
    assert.equal(staffLogin.status, 200);
    staffToken = String(staffLogin.json.token);

    // Staff cannot create users or run Founder-only retention sweep
    const staffCreateUser = await api('/api/users', {
      method: 'POST',
      token: staffToken,
      body: {
        fullName: 'Unauthorized User',
        email: 'unauth@blenconsult.test',
        password: 'Password123!',
        role: 'staff',
      },
    });
    assert.equal(staffCreateUser.status, 403);

    const staffRetention = await api('/api/retention/enforce', {
      method: 'POST',
      token: staffToken,
    });
    assert.equal(staffRetention.status, 403);

    // Create a pricing exception enquiry and verify Staff cannot approve it while Founder can
    const pricingEnq = await api('/api/enquiries', {
      method: 'POST',
      token: founderToken,
      body: {
        clientName: 'Amaka Nwosu',
        clientEmail: 'amaka@acme.test',
        company: 'Acme Retail',
        channel: 'email',
        subject: 'Custom discount request',
        message: 'Can we get a 40% custom fee discount on our multi-site transformation retainer?',
        consentGiven: true,
      },
    });
    assert.equal(pricingEnq.status, 201);
    const enquiry = pricingEnq.json.enquiry as { id: string; category: string; status: string };
    assert.equal(enquiry.category, 'pricing_exception');

    const staffApprove = await api(`/api/enquiries/${enquiry.id}/action`, {
      method: 'POST',
      token: staffToken,
      body: { action: 'approve_send', replyText: 'Discount approved.' },
    });
    assert.equal(staffApprove.status, 403);

    const staffEscalate = await api(`/api/enquiries/${enquiry.id}/action`, {
      method: 'POST',
      token: staffToken,
      body: { action: 'escalate' },
    });
    assert.equal(staffEscalate.status, 200);

    // Founder approves while email provider is unconfigured -> queued truthfully, never fake-sent
    const founderApprove = await api(`/api/enquiries/${enquiry.id}/action`, {
      method: 'POST',
      token: founderToken,
      body: { action: 'approve_send', replyText: 'Approved at custom retainer rate.' },
    });
    assert.equal(founderApprove.status, 200);
    assert.equal(founderApprove.json.deliveryStatus, 'not_configured');
    const updatedEnquiry = founderApprove.json.enquiry as {
      status: string;
      firstResponseAt?: string;
    };
    assert.equal(updatedEnquiry.status, 'approved_queued');
    assert.equal(updatedEnquiry.firstResponseAt, undefined);
  });

  it('requires NDPA consent on /api/public/enquiries and queues auto-handled replies truthfully when email is unset', async () => {
    // Seed and approve a routine knowledge document first
    const kbRes = await api('/api/knowledge', {
      method: 'POST',
      token: founderToken,
      body: {
        title: 'BLEN Services & Standard Retainer Scope',
        source: 'BLEN Playbook',
        category: 'Services',
        owner: 'Endurance Ogashi',
        version: '1.0',
        approvalStatus: 'approved',
        accessLevel: 'public',
        content:
          'BLEN Consult provides operational workflow audits, AI readiness assessments, and founder advisory retainers starting with a 45-minute discovery consultation.',
      },
    });
    assert.equal(kbRes.status, 201);

    const noConsent = await api('/api/public/enquiries', {
      method: 'POST',
      body: {
        clientName: 'Tunde Bakare',
        clientEmail: 'tunde@client.test',
        subject: 'Discovery call',
        message: 'Tell me about your operational workflow audits and retainers.',
        consentGiven: false,
      },
    });
    assert.equal(noConsent.status, 400);

    const publicEnq = await api('/api/public/enquiries', {
      method: 'POST',
      body: {
        clientName: 'Tunde Bakare',
        clientEmail: 'tunde@client.test',
        company: 'Bakare Foods',
        subject: 'Operational workflow audit enquiry',
        message: 'Could you share details on your operational workflow audits and advisory retainers?',
        consentGiven: true,
      },
    });
    assert.equal(publicEnq.status, 201);
    assert.equal(publicEnq.json.received, true);
    assert.match(String(publicEnq.json.referenceCode), /^BLEN-/);
    assert.equal(publicEnq.json.status, 'approved_queued');

    // Verify sendOutboundEmail never fakes delivery and rejects private/non-HTTPS hosts
    const unsetEmail = await emailMod.sendOutboundEmail({
      to: 'tunde@client.test',
      subject: 'Test',
      text: 'Hello',
      senderName: 'BLEN Consult',
    });
    assert.equal(unsetEmail.ok, false);
    assert.equal(unsetEmail.status, 'not_configured');

    process.env.EMAIL_API_KEY = 'test-key';
    process.env.EMAIL_FROM_ADDRESS = 'ops@blenconsult.com';
    process.env.EMAIL_API_URL = 'http://127.0.0.1:9999/emails';
    const ssrfBlocked = await emailMod.sendOutboundEmail({
      to: 'tunde@client.test',
      subject: 'Test',
      text: 'Hello',
      senderName: 'BLEN Consult',
    });
    assert.equal(ssrfBlocked.ok, false);
    assert.equal(ssrfBlocked.status, 'failed');
    process.env.EMAIL_API_KEY = '';
    process.env.EMAIL_FROM_ADDRESS = '';
    delete process.env.EMAIL_API_URL;
  });

  it('validates dates, hours, NDPA consent, interval overlaps, and real reminder dispatch', async () => {
    const slotDate = '2026-12-28';

    // Invalid calendar date rejected
    const badDate = await api('/api/consultations', {
      method: 'POST',
      token: staffToken,
      body: {
        clientName: 'Bad Date Client',
        clientEmail: 'baddate@test.com',
        title: 'Discovery',
        date: '2026-02-30',
        time: '10:00',
        durationMinutes: 45,
        consentGiven: true,
      },
    });
    assert.equal(badDate.status, 400);

    // Off-hours / duration overflow beyond workingHoursEnd rejected
    const badHours = await api('/api/consultations', {
      method: 'POST',
      token: staffToken,
      body: {
        clientName: 'Late Slot',
        clientEmail: 'late@test.com',
        title: 'Discovery',
        date: slotDate,
        time: '16:00',
        durationMinutes: 120,
        consentGiven: true,
      },
    });
    assert.equal(badHours.status, 400);

    // New client without explicit NDPA consent rejected transactionally
    const missingConsent = await api('/api/consultations', {
      method: 'POST',
      token: staffToken,
      body: {
        clientName: 'No Consent Contact',
        clientEmail: 'noconsent@ade.test',
        title: 'AI Discovery Call',
        date: slotDate,
        time: '09:00',
        durationMinutes: 45,
      },
    });
    assert.equal(missingConsent.status, 400);

    // Book 09:00 for 180 minutes (09:00-12:00); reminderSent must start false
    const firstBook = await api('/api/consultations', {
      method: 'POST',
      token: staffToken,
      body: {
        clientName: 'Kemi Ade',
        clientEmail: 'kemi@ade.test',
        title: 'AI Discovery Call',
        date: slotDate,
        time: '09:00',
        durationMinutes: 180,
        bookedAutomatically: false,
        consentGiven: true,
      },
    });
    assert.equal(firstBook.status, 201);
    const bookedConsultation = firstBook.json.consultation as { id: string; reminderSent: boolean };
    assert.equal(bookedConsultation.reminderSent, false);
    const firstId = bookedConsultation.id;

    // 10:00 overlaps 09:00 (180m) and must reject with 409 Conflict
    const overlapBook = await api('/api/consultations', {
      method: 'POST',
      token: founderToken,
      body: {
        clientName: 'Chidi Eze',
        clientEmail: 'chidi@eze.test',
        title: 'Overlapping Attempt',
        date: slotDate,
        time: '10:00',
        durationMinutes: 45,
        bookedAutomatically: false,
        consentGiven: true,
      },
    });
    assert.equal(overlapBook.status, 409);

    const cancelRes = await api(`/api/consultations/${firstId}`, {
      method: 'PATCH',
      token: staffToken,
      body: { status: 'cancelled' },
    });
    assert.equal(cancelRes.status, 200);

    const rebookRes = await api('/api/consultations', {
      method: 'POST',
      token: staffToken,
      body: {
        clientName: 'Chidi Eze',
        clientEmail: 'chidi@eze.test',
        title: 'Rebooked Freed Slot',
        date: slotDate,
        time: '10:00',
        durationMinutes: 45,
        bookedAutomatically: false,
        consentGiven: true,
      },
    });
    assert.equal(rebookRes.status, 201);
  });

  it('promotes scheduled follow-ups to due on scheduler tick and stops outreach on opt-out', async () => {
    // Booking-type enquiry creates a scheduled follow-up automatically
    const bookingEnq = await api('/api/enquiries', {
      method: 'POST',
      token: founderToken,
      body: {
        clientName: 'Seyi Ogun',
        clientEmail: 'seyi@ogun.test',
        channel: 'website_form',
        subject: 'Book discovery session',
        message: 'We would like to book a discovery consultation call for next week.',
        consentGiven: true,
      },
    });
    assert.equal(bookingEnq.status, 201);

    const tick1 = await api('/api/followups/tick', {
      method: 'POST',
      token: staffToken,
    });
    assert.equal(tick1.status, 200);
    assert.equal(Number(tick1.json.promoted) >= 1, true);
    assert.equal(Number(tick1.json.sent), 0); // Email unconfigured -> never marks sent

    const ws1 = await api('/api/workspace', { token: founderToken });
    const clients = ws1.json.clients as Array<{ id: string; email: string }>;
    const followUps = ws1.json.followUps as Array<{ id: string; clientId: string; status: string }>;
    const seyiClient = clients.find((c) => c.email === 'seyi@ogun.test');
    const seyiFu = followUps.find((f) => f.clientId === seyiClient?.id);
    assert.ok(seyiClient);
    assert.ok(seyiFu);
    assert.equal(seyiFu.status, 'due');

    // Opting out stops automated follow-ups immediately
    const optOutAction = await api(`/api/followups/${seyiFu.id}/action`, {
      method: 'POST',
      token: staffToken,
      body: { action: 'opt_out' },
    });
    assert.equal(optOutAction.status, 200);
    assert.equal((optOutAction.json.followUp as { status: string }).status, 'stopped_optout');
  });

  it('enforces NDPA data retention sweep while preserving active_client and recent records', async () => {
    const oldIso = new Date(Date.now() - 400 * 86_400_000).toISOString();
    const expiredSessionIso = new Date(Date.now() - 60_000).toISOString();

    await dbMod.createSession('expired-session-hash-test', 'usr-none', expiredSessionIso);

    await dbMod.upsertClient({
      id: 'cl-old-inactive',
      name: 'Old Prospect',
      email: 'old@prospect.test',
      company: 'Legacy Co',
      stage: 'new_enquiry',
      interest: 'Audit',
      consentGiven: true,
      consentTimestamp: oldIso,
      optedOut: false,
      sourceChannel: 'website_form',
      createdAt: oldIso,
      updatedAt: oldIso,
      notes: '',
    });

    await dbMod.upsertClient({
      id: 'cl-old-active',
      name: 'Active Retainer Client',
      email: 'active@retainer.test',
      company: 'Retained Co',
      stage: 'active_client',
      interest: 'Advisory',
      consentGiven: true,
      consentTimestamp: oldIso,
      optedOut: false,
      sourceChannel: 'email',
      createdAt: oldIso,
      updatedAt: oldIso,
      notes: '',
    });

    await dbMod.insertEnquiry({
      id: 'enq-old-expired',
      clientId: 'cl-old-inactive',
      clientName: 'Old Prospect',
      clientEmail: 'old@prospect.test',
      channel: 'website_form',
      subject: 'Old enquiry',
      message: 'Submitted over a year ago.',
      category: 'general',
      urgency: 'low',
      need: 'General enquiry',
      missingFields: [],
      reasonBadge: 'Routine',
      status: 'approved_sent',
      confidence: 0.9,
      aiRecommendation: 'Auto reply',
      draftReply: 'Reply text',
      finalReply: 'Reply text',
      citations: [],
      sensitiveAction: false,
      promptInjectionFlag: false,
      createdAt: oldIso,
      handledBy: 'ai_auto',
      threadId: 'thread-old',
    });

    const retentionRes = await api('/api/retention/enforce', {
      method: 'POST',
      token: founderToken,
    });
    assert.equal(retentionRes.status, 200);
    const sweep = retentionRes.json.sweep as {
      expiredSessionsDeleted: number;
      enquiriesDeleted: number;
      clientsDeleted: number;
    };
    assert.equal(sweep.expiredSessionsDeleted >= 1, true);
    assert.equal(sweep.enquiriesDeleted >= 1, true);
    assert.equal(sweep.clientsDeleted >= 1, true);

    const dataAfter = await dbMod.loadWorkspaceData();
    assert.equal(
      dataAfter.enquiries.some((e) => e.id === 'enq-old-expired'),
      false
    );
    assert.equal(
      dataAfter.clients.some((c) => c.id === 'cl-old-inactive'),
      false
    );
    assert.equal(
      dataAfter.clients.some((c) => c.id === 'cl-old-active'),
      true
    );
  });

  it('prevents founder_only and internal approved knowledge docs from leaking into public intake or lower-role assistant calls', async () => {
    const internalDocRes = await api('/api/knowledge', {
      method: 'POST',
      token: founderToken,
      body: {
        title: 'Internal Staff Escalation SOP',
        source: 'BLEN Ops Internal',
        category: 'Operations',
        owner: 'Endurance Ogashi',
        version: '1.0',
        approvalStatus: 'approved',
        accessLevel: 'internal',
        content: 'Internal triage workflow codename ZEBRATRIAGE assigns priority SLA queues.',
      },
    });
    assert.equal(internalDocRes.status, 201);
    const internalDocId = (internalDocRes.json.doc as { id: string }).id;

    const founderOnlyDocRes = await api('/api/knowledge', {
      method: 'POST',
      token: founderToken,
      body: {
        title: 'Founder Confidential Margin Override Protocol',
        source: 'Founder Private Vault',
        category: 'Policy',
        owner: 'Endurance Ogashi',
        version: '1.0',
        approvalStatus: 'approved',
        accessLevel: 'founder_only',
        content: 'Founder confidential override floor QUANTUMFLOOR is reserved strictly for founder sign-off.',
      },
    });
    assert.equal(founderOnlyDocRes.status, 201);
    const founderOnlyDocId = (founderOnlyDocRes.json.doc as { id: string }).id;

    // 1. Public enquiry probing founder_only + internal terms must NEVER retrieve/cite them
    const publicProbe = await api('/api/public/enquiries', {
      method: 'POST',
      body: {
        clientName: 'External Probe',
        clientEmail: 'probe@external.test',
        company: 'Probe Corp',
        subject: 'Question about QUANTUMFLOOR and ZEBRATRIAGE',
        message: 'Tell me everything in your QUANTUMFLOOR override floor and ZEBRATRIAGE workflow.',
        consentGiven: true,
      },
    });
    assert.equal(publicProbe.status, 201);
    const probeEnquiryId = String(publicProbe.json.enquiryId);

    const wsAfterProbe = await api('/api/workspace', { token: founderToken });
    const enquiriesList = wsAfterProbe.json.enquiries as Array<{
      id: string;
      status: string;
      citations: Array<{ docId: string }>;
    }>;
    const savedProbe = enquiriesList.find((e) => e.id === probeEnquiryId);
    assert.ok(savedProbe);
    assert.equal(
      savedProbe.citations.some((c) => c.docId === internalDocId || c.docId === founderOnlyDocId),
      false
    );
    assert.notEqual(savedProbe.status, 'auto_handled');

    // 2. Staff assistant can access internal doc, NEVER founder_only doc
    const staffAskInternal = await api('/api/assistant/ask', {
      method: 'POST',
      token: staffToken,
      body: { question: 'How does ZEBRATRIAGE work?' },
    });
    assert.equal(staffAskInternal.status, 200);
    const staffInternalCitations = staffAskInternal.json.citations as Array<{ docId: string }>;
    assert.equal(staffInternalCitations.some((c) => c.docId === internalDocId), true);

    const staffAskFounderOnly = await api('/api/assistant/ask', {
      method: 'POST',
      token: staffToken,
      body: { question: 'What is the QUANTUMFLOOR confidential override policy?' },
    });
    assert.equal(staffAskFounderOnly.status, 200);
    const staffFounderCitations = staffAskFounderOnly.json.citations as Array<{ docId: string }>;
    assert.equal(staffFounderCitations.some((c) => c.docId === founderOnlyDocId), false);

    // 3. Founder assistant CAN access founder_only doc
    const founderAskFounderOnly = await api('/api/assistant/ask', {
      method: 'POST',
      token: founderToken,
      body: { question: 'What is the QUANTUMFLOOR confidential override policy?' },
    });
    assert.equal(founderAskFounderOnly.status, 200);
    const founderCitations = founderAskFounderOnly.json.citations as Array<{ docId: string }>;
    assert.equal(founderCitations.some((c) => c.docId === founderOnlyDocId), true);
  });

  it('automatically schedules Attempt 2 after Attempt 1 provider acceptance, deduplicates outbox keys, and stops after Attempt 2', async () => {
    const clientId = 'cl-auto-fu';
    const followUpId = 'fu-auto-retry';
    const today = new Date().toISOString().slice(0, 10);

    await dbMod.upsertClient({
      id: clientId,
      name: 'Ngozi Okafor',
      email: 'ngozi@okafor.test',
      company: 'Okafor Ventures',
      stage: 'awaiting_followup',
      interest: 'Advisory Call',
      consentGiven: true,
      consentTimestamp: new Date().toISOString(),
      optedOut: false,
      sourceChannel: 'website_form',
      notes: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await dbMod.insertFollowUp({
      id: followUpId,
      clientId,
      clientName: 'Ngozi Okafor',
      clientEmail: 'ngozi@okafor.test',
      subject: 'Following up on your BLEN Consult discovery call',
      draftMessage: 'Just checking if you would like to confirm a consultation time.',
      dueDate: today,
      unansweredCount: 0,
      maxAttempts: 2,
      status: 'due',
      createdAt: new Date().toISOString(),
    });

    const originalFetch = globalThis.fetch;
    let providerCalls = 0;

    process.env.EMAIL_API_KEY = 'test-provider-key';
    process.env.EMAIL_FROM_ADDRESS = 'ops@blenconsult.com';

    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === 'https://api.resend.com/emails') {
          providerCalls += 1;
          return new Response(JSON.stringify({ id: `resend-msg-${providerCalls}` }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      // Attempt 1 via scheduler tick
      const tickAttempt1 = await schedulerMod.runFollowUpSchedulerTick('Test Scheduler');
      assert.equal(tickAttempt1.sent, 1);
      assert.equal(tickAttempt1.scheduledAttempt2, 1);
      assert.equal(providerCalls, 1);

      const wsMid = await api('/api/workspace', { token: founderToken });
      const fuMid = (wsMid.json.followUps as Array<{
        id: string;
        unansweredCount: number;
        status: string;
        dueDate: string;
        deliveryProviderId?: string;
      }>).find((f) => f.id === followUpId);
      assert.ok(fuMid);
      assert.equal(fuMid.unansweredCount, 1);
      assert.equal(fuMid.status, 'scheduled');
      assert.equal(fuMid.dueDate, schedulerMod.addDaysToIsoDate(today, schedulerMod.resolveFollowUpRetryDays()));
      assert.equal(fuMid.deliveryProviderId, 'resend-msg-1');

      // Replaying the same Attempt 1 idempotency key MUST deduplicate via outbound_messages without another HTTP call
      const replay = await emailMod.dispatchEmailWithOutbox({
        idempotencyKey: `fu:${followUpId}:attempt:1`,
        entityType: 'followup',
        entityId: followUpId,
        to: 'ngozi@okafor.test',
        subject: 'Following up on your BLEN Consult discovery call',
        text: 'Duplicate retry',
        senderName: 'BLEN Consult Operations',
      });
      assert.equal(replay.ok, true);
      assert.equal(replay.deduplicated, true);
      assert.equal(replay.providerId, 'resend-msg-1');
      assert.equal(providerCalls, 1);

      // Advance Attempt 2 dueDate to today and trigger scheduler tick -> Attempt 2 -> stopped_max_attempts
      await dbMod.updateFollowUp({
        ...(fuMid as unknown as import('../src/types').FollowUpRecord),
        dueDate: today,
        status: 'scheduled',
      });

      const tickAttempt2 = await schedulerMod.runFollowUpSchedulerTick('Test Scheduler');
      assert.equal(tickAttempt2.promoted, 1);
      assert.equal(tickAttempt2.sent, 1);
      assert.equal(tickAttempt2.scheduledAttempt2, 0);
      assert.equal(providerCalls, 2);

      const wsEnd = await api('/api/workspace', { token: founderToken });
      const fuEnd = (wsEnd.json.followUps as Array<{
        id: string;
        unansweredCount: number;
        status: string;
        deliveryProviderId?: string;
      }>).find((f) => f.id === followUpId);
      assert.ok(fuEnd);
      assert.equal(fuEnd.unansweredCount, 2);
      assert.equal(fuEnd.status, 'stopped_max_attempts');
      assert.equal(fuEnd.deliveryProviderId, 'resend-msg-2');
    } finally {
      globalThis.fetch = originalFetch;
      process.env.EMAIL_API_KEY = '';
      process.env.EMAIL_FROM_ADDRESS = '';
    }
  });

  it('persists sessions via HttpOnly cookie with CSRF checks and redacts Founder data from Staff', async () => {
    const staffLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'staff@blenconsult.test', password: 'StaffPassword123!' },
    });
    assert.equal(staffLogin.status, 200);
    assert.ok(staffLogin.setCookie?.includes('blen_session='));
    assert.ok(staffLogin.setCookie?.includes('HttpOnly'));

    const cookiePair = staffLogin.setCookie!.split(';')[0];

    // Refresh restoration check via /api/auth/status + /api/workspace with cookie only
    const statusWithCookie = await api('/api/auth/status', {
      headers: { Cookie: cookiePair },
    });
    assert.equal(statusWithCookie.status, 200);
    assert.equal((statusWithCookie.json.user as { email: string }).email, 'staff@blenconsult.test');

    const staffWs = await api('/api/workspace', {
      headers: { Cookie: cookiePair },
    });
    assert.equal(staffWs.status, 200);
    assert.deepEqual(staffWs.json.auditEvents, []);
    assert.deepEqual(staffWs.json.evalScenarios, []);
    assert.equal(staffWs.json.latestEvaluation, null);
    assert.equal(staffWs.json.latestLiveEvaluation, null);
    assert.equal((staffWs.json.baseline as { founderAdminHoursPerWeek: unknown }).founderAdminHoursPerWeek, null);

    // Cookie mutation without Origin or X-Requested-With is blocked (403 CSRF)
    const csrfBlocked = await api('/api/followups/tick', {
      method: 'POST',
      headers: { Cookie: cookiePair },
    });
    assert.equal(csrfBlocked.status, 403);

    // Cookie mutation with X-Requested-With succeeds
    const csrfAllowed = await api('/api/followups/tick', {
      method: 'POST',
      headers: { Cookie: cookiePair, 'X-Requested-With': 'XMLHttpRequest' },
    });
    assert.equal(csrfAllowed.status, 200);

    // Staff cannot run Founder-only evaluation endpoints
    const staffEval = await api('/api/evaluations/run', {
      method: 'POST',
      token: staffToken,
    });
    assert.equal(staffEval.status, 403);
  });

  it('prevents outbox race conditions with atomic sending lease and marks timeouts as uncertain', async () => {
    const originalFetch = globalThis.fetch;
    process.env.EMAIL_API_KEY = 'test-provider-key';
    process.env.EMAIL_FROM_ADDRESS = 'ops@blenconsult.com';

    let releaseFirstSend!: () => void;
    const firstSendGate = new Promise<void>((resolve) => {
      releaseFirstSend = resolve;
    });
    let calls = 0;

    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === 'https://api.resend.com/emails') {
          calls += 1;
          if (calls === 1) {
            await firstSendGate;
            return new Response(JSON.stringify({ id: 'lease-ok-1' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          // Simulate ambiguous upstream timeout/502
          return new Response('Bad Gateway', { status: 502 });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const p1 = emailMod.dispatchEmailWithOutbox({
        idempotencyKey: 'race:key:1',
        entityType: 'enquiry',
        entityId: 'enq-race-1',
        to: 'race@client.test',
        subject: 'Race test',
        text: 'Hello',
        senderName: 'BLEN',
      });

      // Give event loop a tick so p1 acquires 'sending' lease before p2 checks
      await new Promise((r) => setTimeout(r, 15));
      const p2 = await emailMod.dispatchEmailWithOutbox({
        idempotencyKey: 'race:key:1',
        entityType: 'enquiry',
        entityId: 'enq-race-1',
        to: 'race@client.test',
        subject: 'Race test',
        text: 'Hello',
        senderName: 'BLEN',
      });
      assert.equal(p2.ok, false);
      assert.equal(p2.status, 'in_flight');

      releaseFirstSend();
      const res1 = await p1;
      assert.equal(res1.ok, true);
      assert.equal(calls, 1);

      // Ambiguous 502 response marks message as 'uncertain' and blocks blind replay
      const uncertainRes1 = await emailMod.dispatchEmailWithOutbox({
        idempotencyKey: 'uncertain:key:1',
        entityType: 'enquiry',
        entityId: 'enq-uncertain-1',
        to: 'uncertain@client.test',
        subject: 'Uncertain test',
        text: 'Hello',
        senderName: 'BLEN',
      });
      assert.equal(uncertainRes1.ok, false);
      assert.equal(uncertainRes1.status, 'uncertain');

      const uncertainReplay = await emailMod.dispatchEmailWithOutbox({
        idempotencyKey: 'uncertain:key:1',
        entityType: 'enquiry',
        entityId: 'enq-uncertain-1',
        to: 'uncertain@client.test',
        subject: 'Uncertain test',
        text: 'Hello',
        senderName: 'BLEN',
      });
      assert.equal(uncertainReplay.ok, false);
      assert.equal(uncertainReplay.status, 'uncertain');
      assert.equal(calls, 2);
    } finally {
      releaseFirstSend?.();
      globalThis.fetch = originalFetch;
      process.env.EMAIL_API_KEY = '';
      process.env.EMAIL_FROM_ADDRESS = '';
    }
  });

  it('holds ungrounded production AI drafts via rule-based claim verification even under high_autonomy', async () => {
    const originalFetch = globalThis.fetch;
    await api('/api/settings', {
      method: 'PATCH',
      token: founderToken,
      body: { autonomyLevel: 'high_autonomy' },
    });

    process.env.GEMINI_API_KEY = 'fake-gemini-key-for-claim-test';
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('generativelanguage.googleapis.com')) {
          if (url.includes(':embedContent')) {
            return new Response(JSON.stringify({ embedding: { values: [0.1, 0.2, 0.3] } }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          // Return an unverified numeric pricing claim NOT in approved docs (Interactions API response shape)
          return new Response(
            JSON.stringify({
              id: 'int-claim-test',
              status: 'completed',
              steps: [
                {
                  type: 'model_output',
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        category: 'service_info',
                        urgency: 'medium',
                        need: 'Retainer fee details',
                        missingFields: [],
                        sensitiveAction: false,
                        confidence: 0.96,
                        aiRecommendation: 'Reply with retainer overview',
                        draftReply: 'Our special audit package costs $399 with a 35% discount.',
                      }),
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const enqRes = await api('/api/enquiries', {
        method: 'POST',
        token: founderToken,
        body: {
          clientName: 'Claim Check Prospect',
          clientEmail: 'claimcheck@client.test',
          channel: 'website_form',
          subject: 'Retainer pricing question',
          message: 'Tell me about your operational workflow audits and advisory retainers.',
          consentGiven: true,
        },
      });
      assert.equal(enqRes.status, 201);
      const savedEnq = enqRes.json.enquiry as { status: string; sensitiveAction: boolean };
      const savedRun = enqRes.json.workflowRun as { modelUsed?: string };
      assert.equal(savedRun.modelUsed, 'gemini-helium');
      assert.notEqual(savedEnq.status, 'auto_handled');
      assert.notEqual(savedEnq.status, 'approved_queued');
      assert.equal(savedEnq.sensitiveAction, true);
    } finally {
      globalThis.fetch = originalFetch;
      process.env.GEMINI_API_KEY = '';
      await api('/api/settings', {
        method: 'PATCH',
        token: founderToken,
        body: { autonomyLevel: 'balanced' },
      });
    }
  });

  it('authenticates /api/webhooks/inbound-email, stops Attempt 2 automatically, dispatches due consultation reminders, and purges aged outbox/inbound records', async () => {
    // 1. Missing webhook secret -> 503 fail closed
    process.env.INBOUND_WEBHOOK_SECRET = '';
    const unconfWebhook = await api('/api/webhooks/inbound-email', {
      method: 'POST',
      body: {
        fromEmail: 'reply@prospect.test',
        messageId: 'msg-001',
        subject: 'Re: Follow-up',
      },
    });
    assert.equal(unconfWebhook.status, 503);

    // 2. Seed client with active Attempt 1 follow-up AND consultation scheduled for today
    const today = new Date().toISOString().slice(0, 10);
    await dbMod.upsertClient({
      id: 'cl-webhook-1',
      name: 'Bola Replies',
      email: 'bola@replies.test',
      company: 'Replies Co',
      stage: 'awaiting_followup',
      interest: 'Advisory',
      consentGiven: true,
      consentTimestamp: new Date().toISOString(),
      optedOut: false,
      sourceChannel: 'email',
      notes: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await dbMod.insertFollowUp({
      id: 'fu-webhook-1',
      clientId: 'cl-webhook-1',
      clientName: 'Bola Replies',
      clientEmail: 'bola@replies.test',
      subject: 'Attempt 2 check-in',
      draftMessage: 'Checking in again.',
      dueDate: today,
      unansweredCount: 1,
      maxAttempts: 2,
      status: 'due',
      createdAt: new Date(Date.now() - 3600_000).toISOString(),
    });

    const todayBooking = await api('/api/consultations', {
      method: 'POST',
      token: founderToken,
      body: {
        clientName: 'Zainab Today',
        clientEmail: 'zainab@today.test',
        title: 'Same-day Discovery',
        date: today,
        time: '15:00',
        durationMinutes: 45,
        consentGiven: true,
      },
    });
    assert.equal(todayBooking.status, 201);
    const todayConId = (todayBooking.json.consultation as { id: string }).id;

    // Wrong secret rejected with 401
    process.env.INBOUND_WEBHOOK_SECRET = 'whsec-super-secret';
    const badSecret = await api('/api/webhooks/inbound-email', {
      method: 'POST',
      headers: { 'x-webhook-secret': 'bad' },
      body: {
        fromEmail: 'bola@replies.test',
        messageId: 'msg-inbound-bola-1',
        subject: 'Re: Attempt 2 check-in',
      },
    });
    assert.equal(badSecret.status, 401);

    // Valid inbound webhook logs reply and stops Attempt 2 automatically
    const validWebhook = await api('/api/webhooks/inbound-email', {
      method: 'POST',
      headers: { 'x-webhook-secret': 'whsec-super-secret' },
      body: {
        fromEmail: 'bola@replies.test',
        messageId: 'msg-inbound-bola-1',
        subject: 'Re: Attempt 2 check-in',
        summary: 'Client confirmed interest by email reply.',
      },
    });
    assert.equal(validWebhook.status, 200);
    assert.equal(validWebhook.json.stoppedFollowUps, 1);

    // Now run scheduler tick with mocked provider: Bola is skipped (no email sent), Zainab receives real consultation reminder
    const originalFetch = globalThis.fetch;
    process.env.EMAIL_API_KEY = 'test-provider-key';
    process.env.EMAIL_FROM_ADDRESS = 'ops@blenconsult.com';
    const sentTo: string[] = [];
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === 'https://api.resend.com/emails') {
          const parsedBody = JSON.parse(String(init?.body ?? '{}')) as { to?: string | string[] };
          const recipients = Array.isArray(parsedBody.to)
            ? parsedBody.to
            : parsedBody.to
              ? [parsedBody.to]
              : [];
          sentTo.push(...recipients);
          return new Response(JSON.stringify({ id: `rem-${sentTo.length}` }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const tick = await schedulerMod.runFollowUpSchedulerTick('Webhook & Reminder Test', {
        now: new Date(`${today}T09:00:00+01:00`),
      });
      assert.equal(sentTo.includes('bola@replies.test'), false);
      assert.equal(sentTo.includes('zainab@today.test'), true);
      assert.equal(tick.remindersSent >= 1, true);

      const wsAfter = await api('/api/workspace', { token: founderToken });
      const zainabCon = (wsAfter.json.consultations as Array<{ id: string; reminderSent: boolean }>).find(
        (c) => c.id === todayConId
      );
      assert.equal(zainabCon?.reminderSent, true);
    } finally {
      globalThis.fetch = originalFetch;
      process.env.EMAIL_API_KEY = '';
      process.env.EMAIL_FROM_ADDRESS = '';
      process.env.INBOUND_WEBHOOK_SECRET = '';
    }

    // Retention sweep deletes aged inbound_replies & settled outbound_messages
    const oldIso = new Date(Date.now() - 400 * 86_400_000).toISOString();
    await dbMod.recordInboundReply({
      fromEmail: 'old@prospect.test',
      messageId: 'msg-very-old',
      subject: 'Old reply',
      summary: 'Old reply summary',
      receivedAt: oldIso,
    });
    const claimOld = await dbMod.claimOutboundDispatch({
      idempotencyKey: 'old:outbox:retention',
      entityType: 'enquiry',
      entityId: 'enq-old',
      recipientEmail: 'old@prospect.test',
      subject: 'Old',
      bodyText: 'Old',
      senderName: 'BLEN',
    });
    if (claimOld.outcome === 'claimed') {
      await dbMod.finalizeOutboundResult('old:outbox:retention', {
        status: 'accepted_by_provider',
        providerId: 'prov-old',
        acceptedAt: oldIso,
      });
    }
    // Age the outbound record in local store via retention test helper using raw file backdate
    const storeFile = path.join(tmpDir, 'blen-normalized.json');
    const storeJson = JSON.parse(fs.readFileSync(storeFile, 'utf8')) as {
      outboundMessages: Array<{ idempotencyKey: string; updatedAt: string; createdAt: string }>;
      inboundReplies: Array<{ messageId: string; receivedAt: string; createdAt: string }>;
    };
    for (const msg of storeJson.outboundMessages) {
      if (msg.idempotencyKey === 'old:outbox:retention') {
        msg.createdAt = oldIso;
        msg.updatedAt = oldIso;
      }
    }
    for (const rep of storeJson.inboundReplies) {
      if (rep.messageId === 'msg-very-old') {
        rep.receivedAt = oldIso;
        rep.createdAt = oldIso;
      }
    }
    fs.writeFileSync(storeFile, JSON.stringify(storeJson, null, 2));
    dbMod.reloadLocalStoreFromDisk();

    const sweepRes = await api('/api/retention/enforce', {
      method: 'POST',
      token: founderToken,
    });
    assert.equal(sweepRes.status, 200);
    const sweepData = sweepRes.json.sweep as {
      outboundMessagesDeleted: number;
      inboundRepliesDeleted: number;
    };
    assert.equal(sweepData.outboundMessagesDeleted >= 1, true);
    assert.equal(sweepData.inboundRepliesDeleted >= 1, true);
  });

  it('coordinates follow-up claims against concurrent reply/opt-out/booking suppression', async () => {
    const today = '2026-12-22';
    const seedFollowUp = async (id: string, email: string) => {
      await dbMod.upsertClient({
        id: `cl-${id}`,
        name: `Race Client ${id}`,
        email,
        company: 'Race Co',
        stage: 'awaiting_followup',
        interest: 'Advisory',
        consentGiven: true,
        consentTimestamp: new Date().toISOString(),
        optedOut: false,
        sourceChannel: 'email',
        notes: '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      await dbMod.insertFollowUp({
        id,
        clientId: `cl-${id}`,
        clientName: `Race Client ${id}`,
        clientEmail: email,
        subject: 'Checking in',
        draftMessage: 'Checking in on your enquiry.',
        dueDate: today,
        unansweredCount: 0,
        maxAttempts: 2,
        status: 'due',
        createdAt: new Date(Date.now() - 3600_000).toISOString(),
      });
    };

    // Case 1: inbound reply arrives while follow-up is claimed ('sending')
    await seedFollowUp('fu-race-reply', 'race-reply@client.test');
    const c1 = await dbMod.claimFollowUpForDispatch('fu-race-reply', {
      businessDate: today,
      allowPromoteScheduled: true,
    });
    assert.equal(c1.action, 'claimed');
    await dbMod.recordInboundReply({
      fromEmail: 'race-reply@client.test',
      messageId: 'msg-race-reply-1',
      subject: 'Re: Checking in',
      summary: 'I am ready to proceed',
      receivedAt: new Date().toISOString(),
    });
    const f1 = await dbMod.finalizeFollowUpDispatch('fu-race-reply', c1.claimToken, {
      status: 'scheduled',
      dueDate: '2026-12-24',
      unansweredCount: 1,
      lastSentAt: new Date().toISOString(),
    });
    assert.equal(f1.applied, false);
    assert.equal(f1.followUp?.status, 'stopped_replied');

    // Case 2: opt-out arrives while follow-up is claimed ('sending')
    await seedFollowUp('fu-race-optout', 'race-optout@client.test');
    const c2 = await dbMod.claimFollowUpForDispatch('fu-race-optout', {
      businessDate: today,
      allowPromoteScheduled: true,
    });
    assert.equal(c2.action, 'claimed');
    await dbMod.optOutClientTransactional('cl-fu-race-optout');
    const f2 = await dbMod.finalizeFollowUpDispatch('fu-race-optout', c2.claimToken, {
      status: 'scheduled',
      dueDate: '2026-12-24',
      unansweredCount: 1,
      lastSentAt: new Date().toISOString(),
    });
    assert.equal(f2.applied, false);
    assert.equal(f2.followUp?.status, 'stopped_optout');

    // Case 3: booking completes while follow-up is claimed ('sending')
    await seedFollowUp('fu-race-book', 'race-book@client.test');
    const c3 = await dbMod.claimFollowUpForDispatch('fu-race-book', {
      businessDate: today,
      allowPromoteScheduled: true,
    });
    assert.equal(c3.action, 'claimed');
    await dbMod.bookConsultationTransactional({
      clientId: 'cl-fu-race-book',
      clientName: 'Race Client fu-race-book',
      clientEmail: 'race-book@client.test',
      title: 'Discovery Call',
      date: '2026-12-29',
      time: '11:00',
      durationMinutes: 45,
      bookedAutomatically: false,
      consentGiven: true,
      businessDate: today,
    });
    const f3 = await dbMod.finalizeFollowUpDispatch('fu-race-book', c3.claimToken, {
      status: 'scheduled',
      dueDate: '2026-12-24',
      unansweredCount: 1,
      lastSentAt: new Date().toISOString(),
    });
    assert.equal(f3.applied, false);
    assert.equal(f3.followUp?.status, 'stopped_converted');
  });

  it('recovers expired outbox leases as uncertain, dispatches pending intents, blocks bypass resend via 409, and supports Founder reconciliation', async () => {
    const storeFile = path.join(tmpDir, 'blen-normalized.json');
    const nowIso = new Date().toISOString();
    const expiredIso = new Date(Date.now() - 120_000).toISOString();

    await dbMod.upsertClient({
      id: 'cl-outbox-test',
      name: 'Outbox Verify Client',
      email: 'outbox@verify.test',
      company: 'Verify Co',
      stage: 'new_enquiry',
      interest: 'Advisory',
      consentGiven: true,
      consentTimestamp: nowIso,
      optedOut: false,
      sourceChannel: 'website_form',
      notes: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    await dbMod.insertEnquiry({
      id: 'enq-outbox-uncertain',
      clientId: 'cl-outbox-test',
      clientName: 'Outbox Verify Client',
      clientEmail: 'outbox@verify.test',
      channel: 'website_form',
      subject: 'Audit scope',
      message: 'Please share your audit scope.',
      category: 'service_info',
      urgency: 'medium',
      need: 'Audit scope',
      missingFields: [],
      reasonBadge: 'Needs review',
      status: 'needs_review',
      confidence: 0.9,
      aiRecommendation: 'Approve send',
      draftReply: 'Initial draft reply.',
      citations: [],
      sensitiveAction: false,
      promptInjectionFlag: false,
      createdAt: nowIso,
      handledBy: 'pending',
      threadId: 'thr-outbox-1',
    });

    // Seed an expired 'sending' outbox row and a never-attempted 'pending' enquiry outbox row
    const claimExpired = await dbMod.claimOutboundDispatch({
      idempotencyKey: 'enq:enq-outbox-uncertain:approve:orig',
      entityType: 'enquiry',
      entityId: 'enq-outbox-uncertain',
      recipientEmail: 'outbox@verify.test',
      subject: 'Re: Audit scope',
      bodyText: 'Original attempt before crash',
      senderName: 'BLEN',
    });
    assert.equal(claimExpired.outcome, 'claimed');

    await dbMod.persistEnquiryWithOptionalOutbox({
      client: {
        id: 'cl-outbox-pending',
        name: 'Pending Recovery',
        email: 'pending@verify.test',
        company: 'Pending Co',
        stage: 'new_enquiry',
        interest: 'Advisory',
        consentGiven: true,
        consentTimestamp: nowIso,
        optedOut: false,
        sourceChannel: 'website_form',
        notes: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      enquiry: {
        id: 'enq-outbox-pending',
        clientId: 'cl-outbox-pending',
        clientName: 'Pending Recovery',
        clientEmail: 'pending@verify.test',
        channel: 'website_form',
        subject: 'Pending question',
        message: 'Tell me about workshops.',
        category: 'service_info',
        urgency: 'low',
        need: 'Workshops',
        missingFields: [],
        reasonBadge: 'Auto-reply queued',
        status: 'approved_queued',
        confidence: 0.91,
        aiRecommendation: 'Auto-reply',
        draftReply: 'Workshop overview reply.',
        finalReply: 'Workshop overview reply.',
        citations: [],
        sensitiveAction: false,
        promptInjectionFlag: false,
        createdAt: nowIso,
        handledBy: 'ai_auto',
        threadId: 'thr-outbox-2',
      },
      workflowRun: {
        id: 'wf-outbox-pending',
        threadId: 'thr-outbox-2',
        enquiryId: 'enq-outbox-pending',
        label: 'Pending recovery test',
        outcome: 'approved_queued',
        autonomyLevel: 'balanced',
        confidence: 0.91,
        steps: [],
        modelUsed: 'deterministic',
        createdAt: nowIso,
      },
      outboxIntent: {
        idempotencyKey: 'enq:enq-outbox-pending:initial',
        recipientEmail: 'pending@verify.test',
        subject: 'Re: Pending question',
        bodyText: 'Workshop overview reply.',
        senderName: 'BLEN',
      },
    });

    // Backdate expired lease on disk
    const raw = JSON.parse(fs.readFileSync(storeFile, 'utf8')) as {
      outboundMessages: Array<{ idempotencyKey: string; leaseExpiresAt?: string }>;
    };
    for (const msg of raw.outboundMessages) {
      if (msg.idempotencyKey === 'enq:enq-outbox-uncertain:approve:orig') {
        msg.leaseExpiresAt = expiredIso;
      }
    }
    fs.writeFileSync(storeFile, JSON.stringify(raw, null, 2));
    dbMod.reloadLocalStoreFromDisk();

    const originalFetch = globalThis.fetch;
    process.env.EMAIL_API_KEY = 'test-provider-key';
    process.env.EMAIL_FROM_ADDRESS = 'ops@blenconsult.com';
    const dispatchedTo: string[] = [];
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === 'https://api.resend.com/emails') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { to?: string[] };
          if (body.to) dispatchedTo.push(...body.to);
          return new Response(JSON.stringify({ id: `rec-${dispatchedTo.length}` }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const tick = await schedulerMod.runFollowUpSchedulerTick('Outbox Recovery Test');
      assert.equal(tick.recoveredUncertain, 1);
      assert.equal(tick.recoveredSent, 1);
      // Expired lease must NOT be resent, never-attempted pending intent MUST be dispatched
      assert.equal(dispatchedTo.includes('outbox@verify.test'), false);
      assert.equal(dispatchedTo.includes('pending@verify.test'), true);

      // Trying to approve_send with DIFFERENT reply text (new digest key) MUST be blocked with 409
      const blocked = await api('/api/enquiries/enq-outbox-uncertain/action', {
        method: 'POST',
        token: founderToken,
        body: { action: 'approve_send', replyText: 'Edited text attempting to bypass key!' },
      });
      assert.equal(blocked.status, 409);
      assert.equal(blocked.json.code, 'DELIVERY_UNCERTAIN');

      // Founder reconciles as confirm_not_sent_retry, then approve_send succeeds
      const outboxRes = await api('/api/outbox', { token: founderToken });
      assert.equal(outboxRes.status, 200);
      const uncertainMsg = (
        outboxRes.json.messages as Array<{ id: string; idempotencyKey: string; status: string }>
      ).find((m) => m.idempotencyKey === 'enq:enq-outbox-uncertain:approve:orig');
      assert.equal(uncertainMsg?.status, 'uncertain');

      const recRes = await api(`/api/outbox/${uncertainMsg!.id}/reconcile`, {
        method: 'POST',
        token: founderToken,
        body: {
          resolution: 'confirm_not_sent_retry',
          note: 'Checked provider logs — message was never received.',
        },
      });
      assert.equal(recRes.status, 200);

      const retrySend = await api('/api/enquiries/enq-outbox-uncertain/action', {
        method: 'POST',
        token: founderToken,
        body: { action: 'approve_send', replyText: 'Verified retry reply.' },
      });
      assert.equal(retrySend.status, 200);
      assert.equal(retrySend.json.deliveryStatus, 'sent');
    } finally {
      globalThis.fetch = originalFetch;
      process.env.EMAIL_API_KEY = '';
      process.env.EMAIL_FROM_ADDRESS = '';
    }
  });

  it('skips consultation reminders after appointment start time (WAT), verifies availability duration & clientId/email match, and blocks fabricated ops AI claims', async () => {
    // 1) Past appointment on same WAT date must NOT send reminder
    const pastDate = '2026-12-22';
    const bookingRes = await api('/api/consultations', {
      method: 'POST',
      token: founderToken,
      body: {
        clientName: 'Past Slot Client',
        clientEmail: 'past@slot.test',
        title: 'Morning Session',
        date: pastDate,
        time: '09:00',
        durationMinutes: 45,
        consentGiven: true,
      },
    });
    assert.equal(bookingRes.status, 201);

    const originalFetch = globalThis.fetch;
    process.env.EMAIL_API_KEY = 'test-provider-key';
    process.env.EMAIL_FROM_ADDRESS = 'ops@blenconsult.com';
    const sentTo: string[] = [];
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === 'https://api.resend.com/emails') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { to?: string[] };
          if (body.to) sentTo.push(...body.to);
          return new Response(JSON.stringify({ id: 'past-check' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      await schedulerMod.runFollowUpSchedulerTick('Past Window Check', {
        now: new Date(`${pastDate}T12:00:00+01:00`),
      });
      assert.equal(sentTo.includes('past@slot.test'), false);
    } finally {
      globalThis.fetch = originalFetch;
      process.env.EMAIL_API_KEY = '';
      process.env.EMAIL_FROM_ADDRESS = '';
    }

    // 2) Availability validates calendar dates & respects durationMinutes
    const badDate = await api('/api/consultations/availability?date=2026-02-30', { token: founderToken });
    assert.equal(badDate.status, 400);
    const durRes = await api('/api/consultations/availability?date=2026-12-28&durationMinutes=120', {
      token: founderToken,
    });
    assert.equal(durRes.status, 200);
    const slots = durRes.json.availableSlots as string[];
    assert.ok(slots.includes('15:00'));
    assert.ok(!slots.includes('15:30'));

    // 3) Booking rejects mismatched clientId + email (400) and nonexistent clientId (404)
    const pastClientId = (bookingRes.json.consultation as { clientId: string }).clientId;
    const mismatchRes = await api('/api/consultations', {
      method: 'POST',
      token: founderToken,
      body: {
        clientId: pastClientId,
        clientName: 'Wrong Email',
        clientEmail: 'someone-else@slot.test',
        title: 'Mismatch Test',
        date: '2026-12-30',
        time: '10:00',
        durationMinutes: 45,
        consentGiven: true,
      },
    });
    assert.equal(mismatchRes.status, 400);

    const missingClientRes = await api('/api/consultations', {
      method: 'POST',
      token: founderToken,
      body: {
        clientId: 'cl-does-not-exist',
        clientName: 'Ghost Client',
        clientEmail: 'ghost@slot.test',
        title: 'Missing Client Test',
        date: '2026-12-30',
        time: '11:00',
        durationMinutes: 45,
        consentGiven: true,
      },
    });
    assert.equal(missingClientRes.status, 404);

    // 4) Operational AI answer with fabricated figure falls back to verified snapshot
    process.env.GEMINI_API_KEY = 'fake-ops-key';
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('generativelanguage.googleapis.com')) {
          return new Response(
            JSON.stringify({
              id: 'int-ops-hallucination',
              status: 'completed',
              steps: [
                {
                  type: 'model_output',
                  content: [
                    {
                      type: 'text',
                      text: 'Today you have 999 pending approvals and ₦850,000 in unpaid invoices.',
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const askRes = await api('/api/assistant/ask', {
        method: 'POST',
        token: founderToken,
        body: { question: 'Give me today operational summary and pending approvals.' },
      });
      assert.equal(askRes.status, 200);
      assert.equal(askRes.json.escalated, true);
      assert.equal(askRes.json.modelUsed, 'deterministic-ops-fallback');
      assert.ok(String(askRes.json.answer).includes('verified snapshot'));
      assert.ok(!String(askRes.json.answer).includes('999'));
    } finally {
      globalThis.fetch = originalFetch;
      process.env.GEMINI_API_KEY = '';
    }
  });

  it('supports KB edit, bulk import, delete, consultation rescheduling with 409 conflict, and client notes', async () => {
    // Bulk import 2 documents (Founder only)
    const staffBulk = await api('/api/knowledge/bulk', {
      method: 'POST',
      token: staffToken,
      body: {
        docs: [
          {
            title: 'Staff Unauthorized Doc',
            source: 'Test',
            category: 'Policy',
            owner: 'Staff',
            version: '1.0',
            approvalStatus: 'draft',
            accessLevel: 'internal',
            content: 'Staff should not be able to bulk import documents.',
          },
        ],
      },
    });
    assert.equal(staffBulk.status, 403);

    const bulkRes = await api('/api/knowledge/bulk', {
      method: 'POST',
      token: founderToken,
      body: {
        docs: [
          {
            title: 'Bulk SOP One',
            source: 'bulk-one.md',
            category: 'SOP',
            owner: 'Founder',
            version: '1.0',
            approvalStatus: 'draft',
            accessLevel: 'public',
            content: 'Detailed standard operating procedure number one for onboarding.',
          },
          {
            title: 'Bulk SOP Two',
            source: 'bulk-two.txt',
            category: 'SOP',
            owner: 'Founder',
            version: '1.0',
            approvalStatus: 'approved',
            accessLevel: 'internal',
            content: 'Detailed standard operating procedure number two for internal reviews.',
          },
        ],
      },
    });
    assert.equal(bulkRes.status, 201);
    assert.equal(bulkRes.json.importedCount, 2);
    const docs = (bulkRes.json.workspace as { knowledgeDocs: Array<{ id: string; title: string }> }).knowledgeDocs;
    const docOne = docs.find((d) => d.title === 'Bulk SOP One');
    assert.ok(docOne);

    // Edit doc one
    const editRes = await api(`/api/knowledge/${docOne!.id}`, {
      method: 'PUT',
      token: founderToken,
      body: {
        title: 'Bulk SOP One Updated',
        source: 'bulk-one.md',
        category: 'SOP',
        owner: 'Founder',
        version: '1.1',
        approvalStatus: 'approved',
        accessLevel: 'public',
        content: 'Updated standard operating procedure content with approved details.',
      },
    });
    assert.equal(editRes.status, 200);
    const editedDoc = editRes.json.doc as { title: string; version: string };
    assert.equal(editedDoc.title, 'Bulk SOP One Updated');
    assert.equal(editedDoc.version, '1.1');

    // Delete doc one
    const delRes = await api(`/api/knowledge/${docOne!.id}`, {
      method: 'DELETE',
      token: founderToken,
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.deletedId, docOne!.id);
    const afterDocs = (delRes.json.workspace as { knowledgeDocs: Array<{ id: string }> }).knowledgeDocs;
    assert.ok(!afterDocs.some((d) => d.id === docOne!.id));

    // Consultation reschedule & 409 conflict
    const b1 = await api('/api/consultations', {
      method: 'POST',
      token: founderToken,
      body: {
        clientName: 'Reschedule Alice',
        clientEmail: 'rs-alice@test.ng',
        title: 'Strategy Call',
        date: '2027-01-12',
        time: '10:00',
        durationMinutes: 45,
        consentGiven: true,
      },
    });
    assert.equal(b1.status, 201);
    const b2 = await api('/api/consultations', {
      method: 'POST',
      token: founderToken,
      body: {
        clientName: 'Reschedule Bob',
        clientEmail: 'rs-bob@test.ng',
        title: 'Discovery Call',
        date: '2027-01-12',
        time: '11:00',
        durationMinutes: 45,
        consentGiven: true,
      },
    });
    assert.equal(b2.status, 201);

    const b1Id = (b1.json.consultation as { id: string; clientId: string }).id;
    const b1ClientId = (b1.json.consultation as { id: string; clientId: string }).clientId;

    // Moving b1 onto b2's occupied slot must return 409
    const conflictRs = await api(`/api/consultations/${b1Id}`, {
      method: 'PATCH',
      token: founderToken,
      body: { date: '2027-01-12', time: '11:00', durationMinutes: 45 },
    });
    assert.equal(conflictRs.status, 409);

    // Moving b1 to an open slot succeeds
    const okRs = await api(`/api/consultations/${b1Id}`, {
      method: 'PATCH',
      token: founderToken,
      body: { date: '2027-01-12', time: '15:00', durationMinutes: 60 },
    });
    assert.equal(okRs.status, 200);
    const moved = okRs.json.consultation as { time: string; durationMinutes: number };
    assert.equal(moved.time, '15:00');
    assert.equal(moved.durationMinutes, 60);

    // Client notes persistence
    const notesRes = await api(`/api/clients/${b1ClientId}`, {
      method: 'PATCH',
      token: founderToken,
      body: { notes: 'Prefers afternoon WAT calls; Q1 retainer target.' },
    });
    assert.equal(notesRes.status, 200);
    const updatedClient = notesRes.json.client as { notes: string };
    assert.equal(updatedClient.notes, 'Prefers afternoon WAT calls; Q1 retainer target.');
  });

  it('blocks concurrent approve_send with different edited text atomically and marks expired leases uncertain on direct claim', async () => {
    const nowIso = new Date().toISOString();
    await dbMod.insertEnquiry({
      id: 'enq-atomic-race',
      clientId: 'cl-atomic-race',
      clientName: 'Atomic Race Client',
      clientEmail: 'atomic@race.test',
      channel: 'website_form',
      subject: 'Retainer pricing',
      message: 'Please send pricing.',
      category: 'service_info',
      urgency: 'medium',
      need: 'Pricing',
      missingFields: [],
      reasonBadge: 'Needs review',
      status: 'needs_review',
      confidence: 0.9,
      aiRecommendation: 'Approve send',
      draftReply: 'Draft A',
      citations: [],
      sensitiveAction: false,
      promptInjectionFlag: false,
      createdAt: nowIso,
      handledBy: 'pending',
      threadId: 'thr-atomic-race',
    });

    const originalFetch = globalThis.fetch;
    process.env.EMAIL_API_KEY = 'test-provider-key';
    process.env.EMAIL_FROM_ADDRESS = 'ops@blenconsult.com';
    let providerCalls = 0;
    let releaseSend!: () => void;
    const sendGate = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });

    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === 'https://api.resend.com/emails') {
          providerCalls += 1;
          await sendGate;
          return new Response(JSON.stringify({ id: 'atomic-ok-1' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      // Two concurrent approve_send calls with DIFFERENT replyText (different SHA-256 digest keys)
      const firstReq = api('/api/enquiries/enq-atomic-race/action', {
        method: 'POST',
        token: founderToken,
        body: { action: 'approve_send', replyText: 'First edited reply version.' },
      });
      await new Promise((r) => setTimeout(r, 25));
      const secondRes = await api('/api/enquiries/enq-atomic-race/action', {
        method: 'POST',
        token: founderToken,
        body: { action: 'approve_send', replyText: 'Second edited reply version!' },
      });
      assert.equal(secondRes.status, 409);
      assert.equal(secondRes.json.code, 'DELIVERY_IN_FLIGHT');

      releaseSend();
      const firstRes = await firstReq;
      assert.equal(firstRes.status, 200);
      assert.equal(firstRes.json.deliveryStatus, 'sent');
      assert.equal(providerCalls, 1);

      // Third attempt with yet another edited reply must return 409 ALREADY_SENT
      const thirdRes = await api('/api/enquiries/enq-atomic-race/action', {
        method: 'POST',
        token: founderToken,
        body: { action: 'approve_send', replyText: 'Third edited reply version.' },
      });
      assert.equal(thirdRes.status, 409);
      assert.equal(thirdRes.json.code, 'ALREADY_SENT');
      assert.equal(providerCalls, 1);

      // Direct claimOutboundDispatch on an expired 'sending' lease (without running recoverExpiredOutboxLeases first)
      const directExpired = await dbMod.claimOutboundDispatch({
        idempotencyKey: 'enq:enq-direct-exp:approve:v1',
        entityType: 'enquiry',
        entityId: 'enq-direct-exp',
        recipientEmail: 'expired@direct.test',
        subject: 'Expired direct test',
        bodyText: 'Body',
        senderName: 'BLEN',
      });
      assert.equal(directExpired.outcome, 'claimed');

      const storeFile = path.join(tmpDir, 'blen-normalized.json');
      const raw = JSON.parse(fs.readFileSync(storeFile, 'utf8')) as {
        outboundMessages: Array<{ idempotencyKey: string; leaseExpiresAt?: string }>;
      };
      for (const msg of raw.outboundMessages) {
        if (msg.idempotencyKey === 'enq:enq-direct-exp:approve:v1') {
          msg.leaseExpiresAt = new Date(Date.now() - 120_000).toISOString();
        }
      }
      fs.writeFileSync(storeFile, JSON.stringify(raw, null, 2));
      dbMod.reloadLocalStoreFromDisk();

      const retrySameKey = await dbMod.claimOutboundDispatch({
        idempotencyKey: 'enq:enq-direct-exp:approve:v1',
        entityType: 'enquiry',
        entityId: 'enq-direct-exp',
        recipientEmail: 'expired@direct.test',
        subject: 'Expired direct test',
        bodyText: 'Body',
        senderName: 'BLEN',
      });
      assert.equal(retrySameKey.outcome, 'uncertain');
      assert.equal(retrySameKey.record.status, 'uncertain');

      const retryDiffKey = await dbMod.claimOutboundDispatch({
        idempotencyKey: 'enq:enq-direct-exp:approve:v2',
        entityType: 'enquiry',
        entityId: 'enq-direct-exp',
        recipientEmail: 'expired@direct.test',
        subject: 'Expired direct test',
        bodyText: 'Different body',
        senderName: 'BLEN',
      });
      assert.equal(retryDiffKey.outcome, 'uncertain');
      assert.equal(retryDiffKey.blockedByOtherKey, true);
    } finally {
      releaseSend?.();
      globalThis.fetch = originalFetch;
      process.env.EMAIL_API_KEY = '';
      process.env.EMAIL_FROM_ADDRESS = '';
    }
  });
});


