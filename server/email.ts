import { finalizeOutboundResult, preparePendingOutbound } from './db';

const DEFAULT_EMAIL_API_URL = 'https://api.resend.com/emails';

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  senderName: string;
  replyTo?: string;
}

export type SendEmailResult =
  | {
      ok: true;
      status: 'sent';
      providerId: string;
      sentAt: string;
    }
  | {
      ok: false;
      status: 'not_configured';
      error: string;
    }
  | {
      ok: false;
      status: 'failed';
      error: string;
    };

function resolveEmailEndpoint(): string | null {
  const raw = process.env.EMAIL_API_URL?.trim() || DEFAULT_EMAIL_API_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[10])\./.test(host)
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isEmailProviderConfigured(): boolean {
  return Boolean(
    process.env.EMAIL_API_KEY?.trim() &&
      process.env.EMAIL_FROM_ADDRESS?.trim() &&
      resolveEmailEndpoint()
  );
}

/**
 * Sends a transactional email through an HTTPS email provider API (Resend-compatible).
 * Never simulates delivery: returns `not_configured` when credentials are absent
 * and `failed` if the provider rejects or the network request errors.
 * Note: HTTP 2xx confirms provider acceptance for delivery, not recipient inbox placement.
 */
export async function sendOutboundEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const apiKey = process.env.EMAIL_API_KEY?.trim();
  const fromAddress = process.env.EMAIL_FROM_ADDRESS?.trim();
  if (!apiKey || !fromAddress) {
    return {
      ok: false,
      status: 'not_configured',
      error: 'Outbound email is not configured (set EMAIL_API_KEY and EMAIL_FROM_ADDRESS).',
    };
  }

  const endpoint = resolveEmailEndpoint();
  if (!endpoint) {
    return {
      ok: false,
      status: 'failed',
      error: 'EMAIL_API_URL must be a valid public HTTPS endpoint.',
    };
  }

  const safeSender = input.senderName.replace(/[\r\n<>"]/g, '').trim() || 'BLEN Consult Operations';
  const fromHeader = `${safeSender} <${fromAddress}>`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromHeader,
        to: [input.to.trim()],
        subject: input.subject.trim(),
        text: input.text,
        ...(input.replyTo ? { reply_to: input.replyTo } : {}),
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      let detail = `Provider responded HTTP ${response.status}`;
      try {
        const errJson = (await response.json()) as { message?: string; error?: string };
        if (errJson.message) detail = `${detail}: ${errJson.message}`;
        else if (errJson.error) detail = `${detail}: ${errJson.error}`;
      } catch {
        // Keep HTTP status detail
      }
      return {
        ok: false,
        status: 'failed',
        error: detail.slice(0, 280),
      };
    }

    let providerId = `msg-${Date.now()}`;
    try {
      const okJson = (await response.json()) as { id?: string };
      if (okJson.id) providerId = String(okJson.id);
    } catch {
      // Keep generated fallback correlation ID if provider body is empty
    }

    return {
      ok: true,
      status: 'sent',
      providerId,
      sentAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      ok: false,
      status: 'failed',
      error: ((err as Error)?.message || 'Email provider request failed.').slice(0, 280),
    };
  }
}

/**
 * Durable DB-first outbound email dispatch guarded by an idempotency key.
 * Persists pending outbox row BEFORE calling the network provider so crashes or
 * duplicate retries never send the same message twice.
 */
export async function dispatchEmailWithOutbox(params: {
  idempotencyKey: string;
  entityType: 'enquiry' | 'followup';
  entityId: string;
  to: string;
  subject: string;
  text: string;
  senderName: string;
  replyTo?: string;
}): Promise<SendEmailResult & { deduplicated?: boolean }> {
  const outbox = await preparePendingOutbound({
    idempotencyKey: params.idempotencyKey,
    entityType: params.entityType,
    entityId: params.entityId,
    recipientEmail: params.to,
    subject: params.subject,
    bodyText: params.text,
    senderName: params.senderName,
  });

  if (outbox.status === 'accepted_by_provider' && outbox.providerId && outbox.acceptedAt) {
    return {
      ok: true,
      status: 'sent',
      providerId: outbox.providerId,
      sentAt: outbox.acceptedAt,
      deduplicated: true,
    };
  }

  const result = await sendOutboundEmail({
    to: params.to,
    subject: params.subject,
    text: params.text,
    senderName: params.senderName,
    replyTo: params.replyTo,
  });

  if (result.ok) {
    await finalizeOutboundResult(params.idempotencyKey, {
      status: 'accepted_by_provider',
      providerId: result.providerId,
      acceptedAt: result.sentAt,
    });
  } else {
    await finalizeOutboundResult(params.idempotencyKey, {
      status: result.status,
      error: result.error,
    });
  }

  return result;
}

