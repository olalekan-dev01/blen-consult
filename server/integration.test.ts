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
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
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

  it('prevents double-booked consultations with 409 Conflict and allows cancelled slot reuse', async () => {
    const slotDate = '2026-12-28';
    const firstBook = await api('/api/consultations', {
      method: 'POST',
      token: staffToken,
      body: {
        clientName: 'Kemi Ade',
        clientEmail: 'kemi@ade.test',
        title: 'AI Discovery Call',
        date: slotDate,
        time: '10:00',
        durationMinutes: 45,
        bookedAutomatically: false,
      },
    });
    assert.equal(firstBook.status, 201);
    const firstId = (firstBook.json.consultation as { id: string }).id;

    const doubleBook = await api('/api/consultations', {
      method: 'POST',
      token: founderToken,
      body: {
        clientName: 'Chidi Eze',
        clientEmail: 'chidi@eze.test',
        title: 'Second Attempt Same Slot',
        date: slotDate,
        time: '10:00',
        durationMinutes: 45,
        bookedAutomatically: false,
      },
    });
    assert.equal(doubleBook.status, 409);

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
});
