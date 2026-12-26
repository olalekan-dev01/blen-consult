import { claimOutboundDispatch, finalizeOutboundResult } from './db';

const DEFAULT_EMAIL_API_URL = 'https://api.resend.com/emails';

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  senderName: string;
  replyTo?: string;
  idempotencyKey?: string;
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
      status: 'not_configured' | 'in_flight' | 'uncertain' | 'suppressed' | 'already_sent' | 'failed';
      error: string;
      uncertain?: boolean;
      blockedBeforeSend?: boolean;
      blockedByOtherKey?: boolean;
      outboxMessageId?: string;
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
 * Never simulates delivery: returns `not_configured` when credentials are absent,
 * `failed` on HTTP 4xx rejections, and `uncertain` if HTTP 5xx or a network timeout
 * occurs after the HTTP request leaves the server.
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
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    };
    if (input.idempotencyKey) {
      headers['Idempotency-Key'] = input.idempotencyKey;
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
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
      const isUncertain = response.status >= 500;
      return {
        ok: false,
        status: isUncertain ? 'uncertain' : 'failed',
        error: detail.slice(0, 280),
        uncertain: isUncertain,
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
      status: 'uncertain',
      error: ((err as Error)?.message || 'Email provider request failed.').slice(0, 280),
      uncertain: true,
    };
  }
}

/**
 * Atomic lease-guarded outbound email dispatch using transactional row locking
 * and provider Idempotency-Key headers so concurrent workers never send duplicates
 * and network timeouts mark uncertain status pending reconciliation.
 */
export async function dispatchEmailWithOutbox(params: {
  idempotencyKey: string;
  entityType: 'enquiry' | 'followup' | 'consultation_reminder';
  entityId: string;
  to: string;
  subject: string;
  text: string;
  senderName: string;
  replyTo?: string;
  blockIfOtherEntityActive?: boolean;
}): Promise<SendEmailResult & { deduplicated?: boolean }> {
  const claim = await claimOutboundDispatch({
    idempotencyKey: params.idempotencyKey,
    entityType: params.entityType,
    entityId: params.entityId,
    recipientEmail: params.to,
    subject: params.subject,
    bodyText: params.text,
    senderName: params.senderName,
    blockIfOtherEntityActive: params.blockIfOtherEntityActive,
  });

  if (claim.outcome === 'already_accepted') {
    if (claim.blockedByOtherKey) {
      return {
        ok: false,
        status: 'already_sent',
        error: `An outbound reply for this record was already accepted by the email provider (${claim.record.providerId ?? claim.record.id}).`,
        blockedBeforeSend: true,
        blockedByOtherKey: true,
        outboxMessageId: claim.record.id,
      };
    }
    return {
      ok: true,
      status: 'sent',
      providerId: claim.record.providerId || `dedup-${claim.record.id}`,
      sentAt: claim.record.acceptedAt || claim.record.updatedAt,
      deduplicated: true,
    };
  }

  if (claim.outcome === 'in_flight') {
    return {
      ok: false,
      status: 'in_flight',
      error: 'Dispatch is already in progress by another worker; duplicate send blocked.',
      blockedBeforeSend: true,
      blockedByOtherKey: claim.blockedByOtherKey,
      outboxMessageId: claim.record.id,
    };
  }

  if (claim.outcome === 'suppressed') {
    return {
      ok: false,
      status: 'suppressed',
      error: claim.record.error || 'Outbound message was suppressed before dispatch.',
      blockedBeforeSend: true,
      outboxMessageId: claim.record.id,
    };
  }

  if (claim.outcome === 'uncertain') {
    return {
      ok: false,
      status: 'uncertain',
      uncertain: true,
      error:
        claim.record.error ||
        'Previous dispatch ended in an uncertain state after network timeout; verify provider logs before re-sending.',
      blockedBeforeSend: true,
      blockedByOtherKey: claim.blockedByOtherKey,
      outboxMessageId: claim.record.id,
    };
  }

  const result = await sendOutboundEmail({
    to: params.to,
    subject: params.subject,
    text: params.text,
    senderName: params.senderName,
    replyTo: params.replyTo,
    idempotencyKey: params.idempotencyKey,
  });

  if (result.ok) {
    await finalizeOutboundResult(params.idempotencyKey, {
      status: 'accepted_by_provider',
      providerId: result.providerId,
      acceptedAt: result.sentAt,
    });
  } else if (result.status === 'uncertain' || result.uncertain) {
    await finalizeOutboundResult(params.idempotencyKey, {
      status: 'uncertain',
      error: result.error,
    });
  } else {
    await finalizeOutboundResult(params.idempotencyKey, {
      status: result.status === 'not_configured' ? 'not_configured' : 'failed',
      error: result.error,
    });
  }

  return result;
}

