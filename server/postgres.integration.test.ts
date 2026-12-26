import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';

const DATABASE_URL = process.env.DATABASE_URL?.trim() || '';
const ALLOW_DESTRUCTIVE = process.env.ALLOW_DESTRUCTIVE_PG_TESTS === 'true';
const SHOULD_RUN = Boolean(DATABASE_URL && ALLOW_DESTRUCTIVE);

describe('PostgreSQL + pgvector real-database integration', { skip: !SHOULD_RUN }, () => {
  let dbMod: typeof import('./db');
  let pool: pg.Pool;

  before(async () => {
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    dbMod = await import('./db');
    await dbMod.initDatabase();
  });

  after(async () => {
    await pool.end();
  });

  it('applies migrations 001 through 007 cleanly on PostgreSQL', async () => {
    const status = dbMod.getDatabaseStatus();
    assert.equal(status.databaseMode, 'neon_postgres');
    assert.ok(status.appliedMigrations.includes('001_initial_schema'));
    assert.ok(status.appliedMigrations.includes('007_followup_claims_and_outbox_reconciliation'));
  });

  it('enforces pgvector access_level scoping for public, internal, and founder docs', async () => {
    const emb = Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0));
    const now = new Date().toISOString();
    await dbMod.upsertKnowledgeDoc({
      id: 'pg-kb-pub',
      title: 'Public Guide',
      source: 'Test',
      category: 'services',
      owner: 'Founder',
      version: '1.0',
      approvalStatus: 'approved',
      accessLevel: 'public',
      content: 'Public operations advisory overview.',
      updatedAt: now,
      embedding: emb,
    });
    await dbMod.upsertKnowledgeDoc({
      id: 'pg-kb-founder',
      title: 'Founder Margin Doc',
      source: 'Test',
      category: 'internal',
      owner: 'Founder',
      version: '1.0',
      approvalStatus: 'approved',
      accessLevel: 'founder_only',
      content: 'Confidential founder pricing margins.',
      updatedAt: now,
      embedding: emb,
    });

    const pubHits = await dbMod.vectorSearchApprovedDocs(emb, 5, ['public']);
    assert.ok(pubHits.some((h) => h.doc.id === 'pg-kb-pub'));
    assert.ok(!pubHits.some((h) => h.doc.id === 'pg-kb-founder'));

    const founderHits = await dbMod.vectorSearchApprovedDocs(emb, 5, [
      'public',
      'internal',
      'founder_only',
    ]);
    assert.ok(founderHits.some((h) => h.doc.id === 'pg-kb-founder'));
  });

  it('prevents concurrent double-booking and rejects mismatched clientId/email', async () => {
    const results = await Promise.allSettled([
      dbMod.bookConsultationTransactional({
        clientName: 'PG Book A',
        clientEmail: 'pg-a@test.local',
        title: 'Slot Race A',
        date: '2026-12-29',
        time: '10:00',
        durationMinutes: 60,
        bookedAutomatically: false,
        consentGiven: true,
        businessDate: '2026-12-22',
      }),
      dbMod.bookConsultationTransactional({
        clientName: 'PG Book B',
        clientEmail: 'pg-b@test.local',
        title: 'Slot Race B',
        date: '2026-12-29',
        time: '10:30',
        durationMinutes: 60,
        bookedAutomatically: false,
        consentGiven: true,
        businessDate: '2026-12-22',
      }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);

    const winner = (fulfilled[0] as PromiseFulfilledResult<{ client: { id: string } }>).value;
    await assert.rejects(
      () =>
        dbMod.bookConsultationTransactional({
          clientId: winner.client.id,
          clientName: 'Spoofed',
          clientEmail: 'different@test.local',
          title: 'Mismatch Check',
          date: '2026-12-30',
          time: '11:00',
          durationMinutes: 45,
          bookedAutomatically: false,
          consentGiven: true,
          businessDate: '2026-12-22',
        }),
      /does not match/i
    );
  });

  it('coordinates advisory-locked follow-up claims against concurrent reply/opt-out and marks expired outbox leases uncertain', async () => {
    const now = new Date().toISOString();
    await dbMod.upsertClient({
      id: 'pg-cl-race',
      name: 'PG Race',
      email: 'pg-race@test.local',
      company: 'PG Co',
      stage: 'awaiting_followup',
      interest: 'Advisory',
      consentGiven: true,
      consentTimestamp: now,
      optedOut: false,
      sourceChannel: 'email',
      notes: '',
      createdAt: now,
      updatedAt: now,
    });
    await dbMod.insertFollowUp({
      id: 'pg-fu-race',
      clientId: 'pg-cl-race',
      clientName: 'PG Race',
      clientEmail: 'pg-race@test.local',
      subject: 'Follow-up race',
      draftMessage: 'Checking in.',
      dueDate: '2026-12-22',
      unansweredCount: 0,
      maxAttempts: 2,
      status: 'due',
      createdAt: new Date(Date.now() - 3600_000).toISOString(),
    });

    const claim = await dbMod.claimFollowUpForDispatch('pg-fu-race', {
      businessDate: '2026-12-22',
      allowPromoteScheduled: true,
    });
    assert.equal(claim.action, 'claimed');

    await dbMod.recordInboundReply({
      fromEmail: 'pg-race@test.local',
      messageId: 'pg-inbound-1',
      subject: 'Re: Follow-up race',
      summary: 'Replied during send',
      receivedAt: new Date().toISOString(),
    });

    const lateFinalize = await dbMod.finalizeFollowUpDispatch('pg-fu-race', claim.claimToken, {
      status: 'scheduled',
      dueDate: '2026-12-24',
      unansweredCount: 1,
      lastSentAt: new Date().toISOString(),
    });
    assert.equal(lateFinalize.applied, false);
    assert.equal(lateFinalize.followUp?.status, 'stopped_replied');

    const claimedOutbox = await dbMod.claimOutboundDispatch({
      idempotencyKey: 'pg:expired:lease:test',
      entityType: 'enquiry',
      entityId: 'pg-enq-expired',
      recipientEmail: 'pg-race@test.local',
      subject: 'Expired test',
      bodyText: 'Body',
      senderName: 'BLEN',
    });
    assert.equal(claimedOutbox.outcome, 'claimed');

    await pool.query(
      `UPDATE outbound_messages SET lease_expires_at = NOW() - INTERVAL '2 minutes' WHERE idempotency_key = $1`,
      ['pg:expired:lease:test']
    );
    const recovery = await dbMod.recoverExpiredOutboxLeases();
    assert.ok(
      recovery.expiredMarkedUncertain.some((m) => m.idempotencyKey === 'pg:expired:lease:test')
    );

    const reClaim = await dbMod.claimOutboundDispatch({
      idempotencyKey: 'pg:expired:lease:test',
      entityType: 'enquiry',
      entityId: 'pg-enq-expired',
      recipientEmail: 'pg-race@test.local',
      subject: 'Expired test',
      bodyText: 'Body',
      senderName: 'BLEN',
    });
    assert.equal(reClaim.outcome, 'uncertain');
  });

  it('persists distributed rate limits and executes retention sweep on PostgreSQL', async () => {
    const key = `pg-rl-${Date.now()}`;
    assert.equal(await dbMod.checkAndConsumeRateLimit(key, 2, 60_000), false);
    assert.equal(await dbMod.checkAndConsumeRateLimit(key, 2, 60_000), false);
    assert.equal(await dbMod.checkAndConsumeRateLimit(key, 2, 60_000), true);

    const sweep = await dbMod.enforceDataRetention(365, 'PG Integration Test');
    assert.equal(typeof sweep.outboundMessagesDeleted, 'number');
    assert.equal(typeof sweep.inboundRepliesDeleted, 'number');
  });

  it('serializes different idempotency keys for the same enquiry and marks expired leases uncertain on direct claim', async () => {
    const [c1, c2] = await Promise.all([
      dbMod.claimOutboundDispatch({
        idempotencyKey: 'pg:enq-sib:approve:a',
        entityType: 'enquiry',
        entityId: 'pg-enq-sib',
        recipientEmail: 'sib@test.local',
        subject: 'Reply A',
        bodyText: 'Body A',
        senderName: 'BLEN',
      }),
      dbMod.claimOutboundDispatch({
        idempotencyKey: 'pg:enq-sib:approve:b',
        entityType: 'enquiry',
        entityId: 'pg-enq-sib',
        recipientEmail: 'sib@test.local',
        subject: 'Reply B',
        bodyText: 'Body B',
        senderName: 'BLEN',
      }),
    ]);
    const outcomes = [c1.outcome, c2.outcome].sort();
    assert.deepEqual(outcomes, ['claimed', 'in_flight']);

    // Expire the winning lease and call claimOutboundDispatch directly (no separate sweep)
    const winner = c1.outcome === 'claimed' ? c1 : c2;
    await pool.query(
      `UPDATE outbound_messages SET lease_expires_at = NOW() - INTERVAL '2 minutes' WHERE idempotency_key = $1`,
      [winner.record.idempotencyKey]
    );
    const directRetry = await dbMod.claimOutboundDispatch({
      idempotencyKey: 'pg:enq-sib:approve:c',
      entityType: 'enquiry',
      entityId: 'pg-enq-sib',
      recipientEmail: 'sib@test.local',
      subject: 'Reply C',
      bodyText: 'Body C',
      senderName: 'BLEN',
    });
    assert.equal(directRetry.outcome, 'uncertain');
    assert.equal(directRetry.record.status, 'uncertain');
    assert.equal(directRetry.blockedByOtherKey, true);
  });
});
