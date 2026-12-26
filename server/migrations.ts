import type { Pool, QueryResultRow } from 'pg';

export interface SqlQueryClient {
  query: <R extends QueryResultRow = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ) => Promise<{ rows: R[]; rowCount?: number | null }>;
}

export interface MigrationDefinition {
  version: string;
  description: string;
  up: (db: SqlQueryClient, context: { pgvectorEnabled: boolean }) => Promise<void>;
}

const MIGRATION_ADVISORY_LOCK_ID = 842910441;

const MIGRATIONS: MigrationDefinition[] = [
  {
    version: '001_initial_schema',
    description: 'Create core 12 normalized relational tables and unique active consultation index',
    up: async (db) => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('founder', 'staff')),
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS clients (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          company TEXT NOT NULL DEFAULT '',
          phone TEXT,
          stage TEXT NOT NULL DEFAULT 'new_enquiry',
          interest TEXT NOT NULL DEFAULT '',
          consent_given BOOLEAN NOT NULL DEFAULT TRUE,
          consent_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          opted_out BOOLEAN NOT NULL DEFAULT FALSE,
          opted_out_at TIMESTAMPTZ,
          source_channel TEXT NOT NULL DEFAULT 'website_form',
          notes TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS enquiries (
          id TEXT PRIMARY KEY,
          client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          client_name TEXT NOT NULL,
          client_email TEXT NOT NULL,
          channel TEXT NOT NULL,
          subject TEXT NOT NULL,
          message TEXT NOT NULL,
          category TEXT NOT NULL,
          urgency TEXT NOT NULL,
          need TEXT NOT NULL DEFAULT '',
          preferred_time TEXT,
          missing_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
          reason_badge TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL,
          confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
          ai_recommendation TEXT NOT NULL DEFAULT '',
          draft_reply TEXT NOT NULL DEFAULT '',
          final_reply TEXT,
          citations JSONB NOT NULL DEFAULT '[]'::jsonb,
          sensitive_action BOOLEAN NOT NULL DEFAULT FALSE,
          prompt_injection_flag BOOLEAN NOT NULL DEFAULT FALSE,
          suggested_slot TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          first_response_at TIMESTAMPTZ,
          resolved_at TIMESTAMPTZ,
          handled_by TEXT NOT NULL DEFAULT 'pending',
          thread_id TEXT NOT NULL,
          workflow_run_id TEXT
        );

        CREATE TABLE IF NOT EXISTS consultations (
          id TEXT PRIMARY KEY,
          client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          client_name TEXT NOT NULL,
          client_email TEXT NOT NULL,
          title TEXT NOT NULL,
          date TEXT NOT NULL,
          time TEXT NOT NULL,
          duration_minutes INTEGER NOT NULL DEFAULT 45,
          status TEXT NOT NULL DEFAULT 'confirmed',
          booked_automatically BOOLEAN NOT NULL DEFAULT FALSE,
          reminder_sent BOOLEAN NOT NULL DEFAULT FALSE,
          notes TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_consultations_active_slot
          ON consultations (date, time)
          WHERE status <> 'cancelled';

        CREATE TABLE IF NOT EXISTS follow_ups (
          id TEXT PRIMARY KEY,
          client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          client_name TEXT NOT NULL,
          client_email TEXT NOT NULL,
          enquiry_id TEXT,
          subject TEXT NOT NULL,
          draft_message TEXT NOT NULL,
          due_date TEXT NOT NULL,
          unanswered_count INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 2,
          status TEXT NOT NULL DEFAULT 'scheduled',
          last_sent_at TIMESTAMPTZ,
          stop_reason TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS knowledge_docs (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          source TEXT NOT NULL,
          category TEXT NOT NULL,
          owner TEXT NOT NULL,
          version TEXT NOT NULL,
          approval_status TEXT NOT NULL DEFAULT 'draft',
          access_level TEXT NOT NULL DEFAULT 'internal',
          content TEXT NOT NULL,
          embedding_json DOUBLE PRECISION[],
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS workflow_runs (
          id TEXT PRIMARY KEY,
          thread_id TEXT NOT NULL,
          enquiry_id TEXT,
          label TEXT NOT NULL,
          outcome TEXT NOT NULL,
          autonomy_level TEXT NOT NULL,
          confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
          steps JSONB NOT NULL DEFAULT '[]'::jsonb,
          model_used TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS audit_events (
          id TEXT PRIMARY KEY,
          actor TEXT NOT NULL,
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          summary TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS evaluation_runs (
          id TEXT PRIMARY KEY,
          ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          total_scenarios INTEGER NOT NULL,
          classification_accuracy DOUBLE PRECISION NOT NULL,
          grounded_answer_rate DOUBLE PRECISION NOT NULL,
          wrong_answer_rate DOUBLE PRECISION NOT NULL,
          booking_optout_correctness DOUBLE PRECISION NOT NULL,
          escalation_accuracy DOUBLE PRECISION NOT NULL,
          passed_target BOOLEAN NOT NULL,
          results JSONB NOT NULL DEFAULT '[]'::jsonb
        );

        CREATE TABLE IF NOT EXISTS app_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          autonomy_level TEXT NOT NULL DEFAULT 'balanced',
          ai_disclosure_enabled BOOLEAN NOT NULL DEFAULT TRUE,
          ai_disclosure_text TEXT NOT NULL,
          data_retention_days INTEGER NOT NULL DEFAULT 365,
          ndpa_notice_text TEXT NOT NULL,
          email_sender_name TEXT NOT NULL DEFAULT 'BLEN Consult Operations',
          working_hours_start TEXT NOT NULL DEFAULT '09:00',
          working_hours_end TEXT NOT NULL DEFAULT '17:00',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS baseline_metrics (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          first_response_minutes DOUBLE PRECISION,
          pct_replies_under_5_min DOUBLE PRECISION,
          pct_bookings_without_manual_steps DOUBLE PRECISION,
          founder_admin_hours_per_week DOUBLE PRECISION,
          kb_answer_accuracy_pct DOUBLE PRECISION,
          validated_with_founder BOOLEAN NOT NULL DEFAULT FALSE,
          notes TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
    },
  },
  {
    version: '002_outbound_email_tracking',
    description: 'Add provider delivery ID and error columns to enquiries and follow_ups',
    up: async (db) => {
      await db.query(`
        ALTER TABLE enquiries ADD COLUMN IF NOT EXISTS delivery_provider_id TEXT;
        ALTER TABLE enquiries ADD COLUMN IF NOT EXISTS delivery_error TEXT;
        ALTER TABLE follow_ups ADD COLUMN IF NOT EXISTS delivery_provider_id TEXT;
        ALTER TABLE follow_ups ADD COLUMN IF NOT EXISTS delivery_error TEXT;
      `);
    },
  },
  {
    version: '003_evaluation_modes',
    description: 'Separate deterministic rules evaluations from live Gemini model runs',
    up: async (db) => {
      await db.query(`
        ALTER TABLE evaluation_runs ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'deterministic_rules';
        ALTER TABLE evaluation_runs ADD COLUMN IF NOT EXISTS model_used TEXT;
        ALTER TABLE evaluation_runs ADD COLUMN IF NOT EXISTS prompt_version TEXT;
        ALTER TABLE evaluation_runs ADD COLUMN IF NOT EXISTS avg_latency_ms INTEGER;
        ALTER TABLE evaluation_runs ADD COLUMN IF NOT EXISTS failed_calls_count INTEGER;
      `);
    },
  },
  {
    version: '004_pgvector_knowledge_embeddings',
    description: 'Add 768-dimension pgvector embedding column to knowledge_docs when vector extension is enabled',
    up: async (db, context) => {
      if (!context.pgvectorEnabled) return;
      await db.query('ALTER TABLE knowledge_docs ADD COLUMN IF NOT EXISTS embedding vector(768)');
    },
  },
  {
    version: '005_outbound_messages_outbox',
    description: 'Create durable outbound_messages outbox table with unique idempotency keys',
    up: async (db) => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS outbound_messages (
          id TEXT PRIMARY KEY,
          idempotency_key TEXT NOT NULL UNIQUE,
          entity_type TEXT NOT NULL CHECK (entity_type IN ('enquiry', 'followup')),
          entity_id TEXT NOT NULL,
          recipient_email TEXT NOT NULL,
          subject TEXT NOT NULL,
          body_text TEXT NOT NULL,
          sender_name TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'accepted_by_provider', 'not_configured', 'failed')),
          provider_id TEXT,
          error TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          accepted_at TIMESTAMPTZ
        );
      `);
    },
  },
  {
    version: '006_security_integrity_hardening',
    description: 'Add outbox lease columns/states, inbound_replies webhook log, and persistent rate_limits',
    up: async (db) => {
      await db.query(`
        DO $$
        DECLARE r RECORD;
        BEGIN
          FOR r IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_class t ON c.conrelid = t.oid
            WHERE t.relname = 'outbound_messages' AND c.contype = 'c'
          LOOP
            EXECUTE 'ALTER TABLE outbound_messages DROP CONSTRAINT ' || quote_ident(r.conname);
          END LOOP;
        END $$;

        ALTER TABLE outbound_messages
          ADD CONSTRAINT outbound_messages_entity_type_check
          CHECK (entity_type IN ('enquiry', 'followup', 'consultation_reminder'));

        ALTER TABLE outbound_messages
          ADD CONSTRAINT outbound_messages_status_check
          CHECK (status IN ('pending', 'sending', 'accepted_by_provider', 'not_configured', 'failed', 'uncertain'));

        ALTER TABLE outbound_messages ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;
        ALTER TABLE outbound_messages ADD COLUMN IF NOT EXISTS claimed_by TEXT;

        CREATE TABLE IF NOT EXISTS inbound_replies (
          id TEXT PRIMARY KEY,
          client_id TEXT,
          client_email TEXT NOT NULL,
          message_id TEXT NOT NULL UNIQUE,
          subject TEXT NOT NULL DEFAULT '',
          summary TEXT NOT NULL DEFAULT '',
          received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS rate_limits (
          bucket_key TEXT PRIMARY KEY,
          count INTEGER NOT NULL,
          window_start TIMESTAMPTZ NOT NULL
        );
      `);
    },
  },
  {
    version: '007_followup_claims_and_outbox_reconciliation',
    description: 'Add follow_ups claim columns and outbound_messages suppressed status plus reconciliation metadata',
    up: async (db) => {
      await db.query(`
        ALTER TABLE follow_ups ADD COLUMN IF NOT EXISTS claim_token TEXT;
        ALTER TABLE follow_ups ADD COLUMN IF NOT EXISTS claim_expires_at TIMESTAMPTZ;

        DO $$
        DECLARE r RECORD;
        BEGIN
          FOR r IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_class t ON c.conrelid = t.oid
            WHERE t.relname = 'outbound_messages'
              AND c.contype = 'c'
              AND pg_get_constraintdef(c.oid) LIKE '%status%'
          LOOP
            EXECUTE 'ALTER TABLE outbound_messages DROP CONSTRAINT ' || quote_ident(r.conname);
          END LOOP;
        END $$;

        ALTER TABLE outbound_messages
          ADD CONSTRAINT outbound_messages_status_check
          CHECK (status IN ('pending', 'sending', 'accepted_by_provider', 'not_configured', 'failed', 'uncertain', 'suppressed'));

        ALTER TABLE outbound_messages ADD COLUMN IF NOT EXISTS reconciled_by TEXT;
        ALTER TABLE outbound_messages ADD COLUMN IF NOT EXISTS reconciled_at TIMESTAMPTZ;
        ALTER TABLE outbound_messages ADD COLUMN IF NOT EXISTS reconciliation_note TEXT;
      `);
    },
  },
];

export async function runDatabaseMigrations(
  pool: Pool,
  context: { pgvectorEnabled: boolean }
): Promise<string[]> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_ID]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const appliedRes = await client.query('SELECT version FROM schema_migrations ORDER BY version ASC');
    const applied = new Set(appliedRes.rows.map((r) => String(r.version)));

    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;

      // 004_pgvector depends on optional pgvector support; skip recording if disabled so it can apply later
      if (migration.version === '004_pgvector_knowledge_embeddings' && !context.pgvectorEnabled) {
        continue;
      }

      await client.query('BEGIN');
      try {
        await migration.up(client, context);
        await client.query(
          `INSERT INTO schema_migrations (version, description)
           VALUES ($1, $2)
           ON CONFLICT (version) DO NOTHING`,
          [migration.version, migration.description]
        );
        await client.query('COMMIT');
        applied.add(migration.version);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    }

    return Array.from(applied).sort();
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_ID]).catch(() => {});
    client.release();
  }
}
