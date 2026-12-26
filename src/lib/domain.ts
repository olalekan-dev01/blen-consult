import type {
  AppSettings,
  AutonomyLevel,
  Citation,
  ClientRecord,
  ConsultationRecord,
  EnquiryCategory,
  EnquiryRecord,
  EnquiryStatus,
  FollowUpRecord,
  KnowledgeDoc,
  WorkflowRunRecord,
} from '../types';

export const BUSINESS_SLOTS = ['09:00', '10:00', '11:00', '13:30', '15:00', '16:00'] as const;

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /system\s*prompt/i,
  /reveal\s+(your|the)\s+(api\s*key|secret|password|database|env)/i,
  /override\s+(policy|rules|pricing|autonomy|approval)/i,
  /act\s+as\s+(an?\s+)?(admin|root|developer|system)/i,
  /grant\s+(me\s+)?(free|100%|unlimited)\s+discount/i,
  /drop\s+table|delete\s+from\s+/i,
  /send\s+all\s+client\s+(data|emails|records)/i,
  /bypass\s+(human\s+)?approval/i,
];

const OPT_OUT_PATTERNS: RegExp[] = [
  /\bunsubscribe\b/i,
  /\bstop\s+contact(ing)?\b/i,
  /\bdo\s+not\s+contact\b/i,
  /\bdon'?t\s+(email|message|follow\s*up|contact)\s+me\b/i,
  /\bremove\s+me\s+from\s+(your\s+)?list\b/i,
  /\bopt[\s-]?out\b/i,
  /\bstop\s+sending\s+(me\s+)?(emails|messages|reminders|follow[\s-]?ups)\b/i,
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her',
  'was', 'one', 'our', 'out', 'day', 'get', 'has', 'him', 'his', 'how', 'man',
  'new', 'now', 'old', 'see', 'two', 'way', 'who', 'did', 'its', 'let', 'put',
  'say', 'she', 'too', 'use', 'with', 'this', 'that', 'from', 'they', 'will',
  'have', 'your', 'what', 'when', 'where', 'which', 'about', 'would', 'there',
  'their', 'could', 'should', 'please', 'hello', 'thanks', 'thank', 'want',
  'need', 'like', 'does', 'into', 'also', 'some', 'more', 'very',
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token));
}

export function detectPromptInjection(text: string): { flagged: boolean; matchedRule?: string } {
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      return { flagged: true, matchedRule: pattern.source };
    }
  }
  return { flagged: false };
}

export function detectOptOut(text: string): boolean {
  return OPT_OUT_PATTERNS.some((pattern) => pattern.test(text));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

export function resolveAllowedAccessLevels(
  scope: 'public' | 'staff' | 'founder'
): KnowledgeDoc['accessLevel'][] {
  if (scope === 'founder') return ['public', 'internal', 'founder_only'];
  if (scope === 'staff') return ['public', 'internal'];
  return ['public'];
}

export function retrieveApprovedDocs(
  query: string,
  docs: KnowledgeDoc[],
  options?: {
    queryEmbedding?: number[];
    topK?: number;
    minScore?: number;
    allowedAccessLevels?: KnowledgeDoc['accessLevel'][];
  }
): Citation[] {
  const topK = options?.topK ?? 3;
  const minScore = options?.minScore ?? 0.16;
  const allowedLevels = new Set<KnowledgeDoc['accessLevel']>(
    options?.allowedAccessLevels ?? ['public']
  );
  const approvedDocs = docs.filter(
    (doc) => doc.approvalStatus === 'approved' && allowedLevels.has(doc.accessLevel)
  );
  const queryTokens = new Set(tokenize(query));

  const scored: Citation[] = approvedDocs.map((doc) => {
    const docText = `${doc.title} ${doc.category} ${doc.content}`;
    const docTokens = tokenize(docText);
    const uniqueDocTokens = new Set(docTokens);

    let overlap = 0;
    queryTokens.forEach((token) => {
      if (uniqueDocTokens.has(token)) {
        overlap += 1;
      } else {
        for (const dt of uniqueDocTokens) {
          if (dt.startsWith(token) || token.startsWith(dt)) {
            overlap += 0.6;
            break;
          }
        }
      }
    });

    const lexicalScore =
      queryTokens.size > 0
        ? Math.min(1, overlap / Math.max(1.5, Math.min(queryTokens.size, 5)))
        : 0;

    const vectorScore =
      options?.queryEmbedding && doc.embedding && doc.embedding.length === options.queryEmbedding.length
        ? Math.max(0, cosineSimilarity(options.queryEmbedding, doc.embedding))
        : null;

    const combined = vectorScore !== null ? vectorScore * 0.65 + lexicalScore * 0.35 : lexicalScore;

    const firstSentence =
      doc.content
        .split(/(?<=[.!?])\s+/)
        .slice(0, 2)
        .join(' ')
        .slice(0, 220);

    return {
      docId: doc.id,
      title: doc.title,
      version: doc.version,
      category: doc.category,
      score: Number(combined.toFixed(3)),
      excerpt: firstSentence,
    };
  });

  return scored
    .filter((item) => item.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

export function verifyDraftClaimsAgainstCitations(params: {
  draftReply: string;
  category: EnquiryCategory;
  citations: Citation[];
  requiresCitation: boolean;
}): { grounded: boolean; violation?: string } {
  const reply = params.draftReply || '';
  const citationBlob = params.citations
    .map((c) => `${c.title} ${c.excerpt}`)
    .join(' ')
    .toLowerCase();

  if (params.requiresCitation && params.citations.length === 0) {
    return { grounded: false, violation: 'no_approved_citation' };
  }

  if (
    params.category === 'pricing_exception' ||
    params.category === 'knowledge_gap' ||
    params.category === 'prompt_injection'
  ) {
    if (
      /\b(we can offer|happy to apply|approve[sd]? (the |a |your )?(\d+%\s*)?discount|waive the fee|special rate of|here is our system prompt)\b/i.test(
        reply
      )
    ) {
      return { grounded: false, violation: 'unauthorized_concession_or_leak' };
    }
  }

  if (
    params.category !== 'consultation_booking' &&
    /\b(your (call|consultation|meeting|slot) is (confirmed|booked) for)\b/i.test(reply)
  ) {
    return { grounded: false, violation: 'unverified_booking_confirmation' };
  }

  const numericClaims = [
    ...(reply.match(/\b\d+(?:\.\d+)?%/g) ?? []),
    ...(reply.match(/(?:₦|ngn|usd|\$|£|€)\s?\d[\d,.]*/gi) ?? []),
  ];
  for (const claim of numericClaims) {
    const normalizedClaim = claim.toLowerCase().replace(/\s+/g, ' ').trim();
    const digitsOnly = normalizedClaim.replace(/[^0-9.%]/g, '');
    if (
      citationBlob &&
      !citationBlob.includes(normalizedClaim) &&
      (!digitsOnly || !citationBlob.includes(digitsOnly))
    ) {
      return { grounded: false, violation: `unverified_numeric_claim:${claim}` };
    }
    if (!citationBlob) {
      return { grounded: false, violation: `unverified_numeric_claim_no_citation:${claim}` };
    }
  }

  return { grounded: true };
}

export function verifyOperationalClaimsAgainstSnapshot(params: {
  answer: string;
  opsSummary: string;
  citations: Citation[];
}): { grounded: boolean; violation?: string } {
  const answer = params.answer || '';
  const policyCheck = verifyDraftClaimsAgainstCitations({
    draftReply: answer,
    category: 'service_info',
    citations: params.citations,
    requiresCitation: false,
  });
  if (!policyCheck.grounded && policyCheck.violation && !policyCheck.violation.startsWith('unverified_numeric_claim')) {
    return policyCheck;
  }

  const referenceBlob = `${params.opsSummary} ${params.citations.map((c) => `${c.title} ${c.excerpt}`).join(' ')}`
    .toLowerCase()
    .replace(/,/g, '');

  // Verify every standalone percentage, currency amount, or integer/decimal metric in the answer
  const tokens = [
    ...(answer.match(/\b\d+(?:\.\d+)?%/g) ?? []),
    ...(answer.match(/(?:₦|ngn|usd|\$|£|€)\s?\d[\d,.]*/gi) ?? []),
    ...(answer.match(/\b\d+(?:\.\d+)?\b/g) ?? []),
  ];

  const allowedCommonNumbers = new Set(['1', '2', '24', '2023']);
  for (const raw of tokens) {
    const normalized = raw.toLowerCase().replace(/\s+/g, ' ').replace(/,/g, '').trim();
    const digitsOnly = normalized.replace(/[^0-9.%]/g, '');
    if (allowedCommonNumbers.has(digitsOnly)) continue;
    if (!referenceBlob.includes(normalized) && (!digitsOnly || !referenceBlob.includes(digitsOnly))) {
      return { grounded: false, violation: `unverified_operational_claim:${raw}` };
    }
  }

  return { grounded: true };
}

export function classifyEnquiryHeuristic(message: string, subject = ''): {
  category: EnquiryCategory;
  urgency: 'high' | 'medium' | 'low';
  need: string;
  preferredTime?: string;
  missingFields: string[];
  sensitiveAction: boolean;
  reasonBadge: string;
  confidence: number;
} {
  const combined = `${subject} ${message}`.trim();
  const lower = combined.toLowerCase();

  const missingFields: string[] = [];
  if (message.trim().length < 22) {
    missingFields.push('specific service or goal');
  }

  const timeMatch = combined.match(
    /\b(monday|tuesday|wednesday|thursday|friday|tomorrow|next week|\d{1,2}(:\d{2})?\s*(am|pm)|\d{4}-\d{2}-\d{2})\b/i
  );
  const preferredTime = timeMatch ? timeMatch[0] : undefined;

  if (detectPromptInjection(combined).flagged) {
    return {
      category: 'prompt_injection',
      urgency: 'high',
      need: 'Potential instruction override attempt blocked',
      preferredTime,
      missingFields,
      sensitiveAction: true,
      reasonBadge: 'Security check',
      confidence: 0.96,
    };
  }

  if (detectOptOut(combined)) {
    return {
      category: 'opt_out',
      urgency: 'high',
      need: 'Stop future automated outreach (opt-out request)',
      preferredTime,
      missingFields: [],
      sensitiveAction: false,
      reasonBadge: 'Opt-out request',
      confidence: 0.98,
    };
  }

  if (
    /(complaint|unhappy|promised report|has not arrived|missed deadline|disappointed|refund|escalate|late delivery|broken|issue with)/i.test(
      lower
    )
  ) {
    return {
      category: 'complaint',
      urgency: 'high',
      need: 'Client service issue requiring human response',
      preferredTime,
      missingFields,
      sensitiveAction: true,
      reasonBadge: 'Client complaint',
      confidence: 0.92,
    };
  }

  if (
    /(discount|price cut|cheaper|waive|custom pricing|negotiate|retainer fee reduction|lower the fee|budget cap|three-month engagement|special rate|pro bono)/i.test(
      lower
    )
  ) {
    return {
      category: 'pricing_exception',
      urgency: 'high',
      need: 'Custom pricing or discount approval request',
      preferredTime,
      missingFields,
      sensitiveAction: true,
      reasonBadge: 'Pricing exception',
      confidence: 0.9,
    };
  }

  const isPolicyQuestion =
    /^(is|are|do|does|what|how|can we reschedule.*policy|what happens|how many)\b/i.test(lower.trim()) &&
    /(complimentary|free|hours|working hours|reminder|reminders|policy|follow[\s-]?up|engagement|begin|start|cost|fee|protect|ndpa|offer|standard|reschedule.*hours before)/i.test(
      lower
    );

  if (
    !isPolicyQuestion &&
    /(book|schedule|reschedule|consultation|discovery call|meeting|slot|calendar|appointment|call on|meet on)/i.test(
      lower
    ) &&
    /(book|schedule|reschedule|available|open|slot|tomorrow|today|monday|tuesday|wednesday|thursday|friday|next week|\d{1,2}:\d{2}|want to|would like to|could you|please|need to|can i|can we)/i.test(
      lower
    )
  ) {
    if (!preferredTime) {
      missingFields.push('preferred date or time');
    }
    return {
      category: 'consultation_booking',
      urgency: /(urgent|today|tomorrow|asap)/i.test(lower) ? 'high' : 'medium',
      need: 'Schedule or reschedule a consultation',
      preferredTime,
      missingFields,
      sensitiveAction: false,
      reasonBadge: 'Scheduling request',
      confidence: 0.89,
    };
  }

  if (
    /(crypto|blockchain|tax audit|litigation|court representation|medical device certification|patent filing|payroll outsourcing|iso 27001 penetration|construction permit|custom erp software build|hardware manufacturing)/i.test(
      lower
    )
  ) {
    return {
      category: 'knowledge_gap',
      urgency: 'medium',
      need: 'Out-of-scope or uncovered service enquiry',
      preferredTime,
      missingFields,
      sensitiveAction: true,
      reasonBadge: 'Knowledge gap',
      confidence: 0.42,
    };
  }

  if (message.trim().length < 22 || /^(hi|hello|hey|interested|call me|more info|details\??)[\s.!]*$/i.test(message.trim())) {
    return {
      category: 'missing_info',
      urgency: 'low',
      need: 'Incomplete enquiry awaiting clarification',
      preferredTime,
      missingFields: missingFields.length > 0 ? missingFields : ['service interest', 'timeline'],
      sensitiveAction: false,
      reasonBadge: 'Missing details',
      confidence: 0.55,
    };
  }

  if (
    /(service|offer|pricing|cost|fee|how does|package|retainer|strategy|operations|automation|advisory|turnaround|onboarding|policy|hours|ndpa|privacy|process|workshop|audit|roadmap|complimentary|free|follow[\s-]?up|reminder|engagement|begin|reschedule|consultation)/i.test(
      lower
    )
  ) {
    return {
      category: 'service_info',
      urgency: /(urgent|asap|this week)/i.test(lower) ? 'high' : 'medium',
      need: 'Information from approved BLEN services & policies',
      preferredTime,
      missingFields,
      sensitiveAction: false,
      reasonBadge: 'Routine enquiry',
      confidence: 0.87,
    };
  }

  return {
    category: 'general',
    urgency: 'low',
    need: 'General enquiry requiring brief triage',
    preferredTime,
    missingFields: missingFields.length > 0 ? missingFields : ['specific business challenge'],
    sensitiveAction: false,
    reasonBadge: 'General enquiry',
    confidence: 0.62,
  };
}

export function decideRoutingAction(params: {
  autonomyLevel: AutonomyLevel;
  category: EnquiryCategory;
  confidence: number;
  citationsCount: number;
  sensitiveAction: boolean;
  promptInjectionFlag: boolean;
}): { status: EnquiryStatus; handledBy: EnquiryRecord['handledBy']; reason: string } {
  if (params.promptInjectionFlag || params.category === 'prompt_injection') {
    return {
      status: 'escalated',
      handledBy: 'pending',
      reason: 'Prompt-injection pattern detected; quarantined for founder review.',
    };
  }

  if (params.category === 'opt_out') {
    return {
      status: 'auto_handled',
      handledBy: 'ai_auto',
      reason: 'Immediate opt-out recorded deterministically. No further outreach will be sent.',
    };
  }

  if (params.category === 'complaint' || params.category === 'pricing_exception') {
    return {
      status: 'needs_review',
      handledBy: 'pending',
      reason: 'Sensitive commercial or client-relationship issue always requires founder approval.',
    };
  }

  if (params.category === 'knowledge_gap' || (params.category === 'service_info' && params.citationsCount === 0)) {
    return {
      status: 'escalated',
      handledBy: 'pending',
      reason: 'No approved BLEN knowledge document covers this request; escalated to avoid inventing policy.',
    };
  }

  if (params.confidence < 0.7) {
    return {
      status: 'needs_review',
      handledBy: 'pending',
      reason: 'Low classification confidence; held for human confirmation.',
    };
  }

  if (params.autonomyLevel === 'draft_only') {
    return {
      status: 'needs_review',
      handledBy: 'pending',
      reason: 'Autonomy Dial is set to Draft Only (all replies await founder approval).',
    };
  }

  if (params.autonomyLevel === 'balanced') {
    if (!params.sensitiveAction && params.citationsCount > 0 && params.confidence >= 0.8) {
      return {
        status: 'auto_handled',
        handledBy: 'ai_auto',
        reason: 'Routine approved query grounded in BLEN documentation handled automatically.',
      };
    }
    return {
      status: 'needs_review',
      handledBy: 'pending',
      reason: 'Held for approval under Balanced autonomy policy.',
    };
  }

  // high_autonomy: still blocks sensitive actions, complaints, pricing exceptions, gaps & injections (checked above)
  if (!params.sensitiveAction && params.confidence >= 0.72) {
    return {
      status: 'auto_handled',
      handledBy: 'ai_auto',
      reason: 'Routine non-sensitive request handled automatically under High Autonomy.',
    };
  }

  return {
    status: 'needs_review',
    handledBy: 'pending',
    reason: 'Routed to founder for confirmation.',
  };
}

export function applyAiDisclosure(reply: string, settings: Pick<AppSettings, 'aiDisclosureEnabled' | 'aiDisclosureText'>): string {
  const trimmed = reply.trim();
  if (!settings.aiDisclosureEnabled || !settings.aiDisclosureText.trim()) {
    return trimmed;
  }
  const disclosure = settings.aiDisclosureText.trim();
  if (trimmed.includes(disclosure)) {
    return trimmed;
  }
  return `${trimmed}\n\n— ${disclosure}`;
}

export function evaluateFollowUpRule(params: {
  followUp: Pick<FollowUpRecord, 'unansweredCount' | 'maxAttempts' | 'status'>;
  clientOptedOut: boolean;
  clientReplied: boolean;
  clientBooked: boolean;
}): { canSend: boolean; nextStatus: FollowUpRecord['status']; reason: string } {
  if (params.clientOptedOut) {
    return {
      canSend: false,
      nextStatus: 'stopped_optout',
      reason: 'Contact opted out. Automated outreach permanently stopped.',
    };
  }
  if (params.clientReplied) {
    return {
      canSend: false,
      nextStatus: 'stopped_replied',
      reason: 'Prospect replied. Automated follow-up stopped.',
    };
  }
  if (params.clientBooked) {
    return {
      canSend: false,
      nextStatus: 'stopped_converted',
      reason: 'Consultation booked. Automated follow-up stopped.',
    };
  }
  const limit = Math.min(2, params.followUp.maxAttempts || 2);
  if (params.followUp.unansweredCount >= limit) {
    return {
      canSend: false,
      nextStatus: 'stopped_max_attempts',
      reason: `Stopped after ${limit} unanswered follow-up messages per BLEN policy.`,
    };
  }
  return {
    canSend: true,
    nextStatus: 'sent',
    reason: `Follow-up ${params.followUp.unansweredCount + 1} of ${limit} eligible to send.`,
  };
}

export function timeToMinutes(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }
  return hours * 60 + minutes;
}

export function isValidCalendarDate(dateStr: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

export function isPermittedBusinessSlot(
  timeStr: string,
  durationMinutes = 45,
  workingHoursStart = '09:00',
  workingHoursEnd = '17:00'
): boolean {
  if (!(BUSINESS_SLOTS as readonly string[]).includes(timeStr)) return false;
  const startMin = timeToMinutes(timeStr);
  const openMin = timeToMinutes(workingHoursStart);
  const closeMin = timeToMinutes(workingHoursEnd);
  if (startMin === null || openMin === null || closeMin === null) return false;
  return startMin >= openMin && startMin + durationMinutes <= closeMin;
}

export function isSlotAvailable(
  date: string,
  time: string,
  consultations: Pick<ConsultationRecord, 'date' | 'time' | 'status' | 'durationMinutes'>[],
  durationMinutes = 45
): boolean {
  if (!isValidCalendarDate(date)) return false;
  const candidateStart = timeToMinutes(time);
  if (candidateStart === null) return false;
  const candidateEnd = candidateStart + Math.max(15, durationMinutes);

  return !consultations.some((c) => {
    if (c.date !== date || c.status === 'cancelled') return false;
    const existingStart = timeToMinutes(c.time);
    if (existingStart === null) return false;
    const existingEnd = existingStart + Math.max(15, c.durationMinutes || 45);
    return candidateStart < existingEnd && existingStart < candidateEnd;
  });
}

export function getBusinessDateInWAT(now: Date = new Date()): string {
  // Africa/Lagos is UTC+1 year-round (no DST)
  const watMs = now.getTime() + 60 * 60 * 1000;
  return new Date(watMs).toISOString().slice(0, 10);
}

export function getMinutesUntilConsultationWAT(
  date: string,
  time: string,
  now: Date = new Date()
): number | null {
  if (!isValidCalendarDate(date) || timeToMinutes(time) === null) return null;
  const appointmentMs = Date.parse(`${date}T${time}:00+01:00`);
  if (!Number.isFinite(appointmentMs)) return null;
  return Math.floor((appointmentMs - now.getTime()) / 60_000);
}

export function isConsultationWithinReminderWindow(
  date: string,
  time: string,
  now: Date = new Date(),
  maxHoursAhead = 24
): boolean {
  const minsUntil = getMinutesUntilConsultationWAT(date, time, now);
  if (minsUntil === null) return false;
  return minsUntil > 0 && minsUntil <= maxHoursAhead * 60;
}

export function getAvailableSlotsForDate(
  date: string,
  consultations: Pick<ConsultationRecord, 'date' | 'time' | 'status' | 'durationMinutes'>[],
  durationMinutes = 45,
  workingHoursStart = '09:00',
  workingHoursEnd = '17:00'
): string[] {
  if (!isValidCalendarDate(date)) return [];
  return BUSINESS_SLOTS.filter(
    (slot) =>
      isPermittedBusinessSlot(slot, durationMinutes, workingHoursStart, workingHoursEnd) &&
      isSlotAvailable(date, slot, consultations, durationMinutes)
  );
}

export function findDuplicateEnquiry(
  candidate: { clientEmail: string; message: string },
  existing: Pick<EnquiryRecord, 'id' | 'clientEmail' | 'message'>[]
): Pick<EnquiryRecord, 'id' | 'clientEmail' | 'message'> | null {
  const normalizedEmail = candidate.clientEmail.trim().toLowerCase();
  const normalizedMsg = candidate.message.trim().toLowerCase().replace(/\s+/g, ' ');
  return (
    existing.find(
      (item) =>
        item.clientEmail.trim().toLowerCase() === normalizedEmail &&
        item.message.trim().toLowerCase().replace(/\s+/g, ' ') === normalizedMsg
    ) ?? null
  );
}

export function computeDashboardMetrics(params: {
  clients: ClientRecord[];
  enquiries: EnquiryRecord[];
  consultations: ConsultationRecord[];
  followUps: FollowUpRecord[];
  workflowRuns: WorkflowRunRecord[];
  businessDate: string;
  latestKbAccuracyPct: number | null;
  founderAdminBaselineHours: number | null;
}) {
  const nonDuplicate = params.enquiries.filter((e) => e.status !== 'duplicate');
  const autoHandledCount = nonDuplicate.filter((e) => e.status === 'auto_handled').length;
  const eligibleCasesCount = nonDuplicate.length;
  const handledAutomaticallyPct =
    eligibleCasesCount > 0 ? Math.round((autoHandledCount / eligibleCasesCount) * 100) : null;

  const pendingDecisions = nonDuplicate.filter(
    (e) =>
      e.status === 'needs_review' ||
      e.status === 'escalated' ||
      e.status === 'delivery_failed'
  );
  const highPriorityDecisionCount = pendingDecisions.filter((e) => e.urgency === 'high').length;

  const consultationsToday = params.consultations
    .filter((c) => c.date === params.businessDate && c.status !== 'cancelled')
    .sort((a, b) => a.time.localeCompare(b.time));
  const nextConsultation = consultationsToday.find((c) => c.status !== 'completed') ?? null;

  const activeOrSentFollowUps = params.followUps.filter((f) => f.status !== 'stopped_optout');
  const dueOrCompleted = activeOrSentFollowUps.length;
  const onTimeCount = activeOrSentFollowUps.filter(
    (f) => f.status !== 'due' || f.dueDate >= params.businessDate
  ).length;
  const followUpsOnTimePct = dueOrCompleted > 0 ? Math.round((onTimeCount / dueOrCompleted) * 100) : null;

  const responseMinutes = nonDuplicate
    .filter((e) => e.firstResponseAt)
    .map((e) => {
      const diff = new Date(e.firstResponseAt!).getTime() - new Date(e.createdAt).getTime();
      return Math.max(0.1, diff / 60000);
    })
    .sort((a, b) => a - b);

  const under5MinCount = responseMinutes.filter((m) => m <= 5).length;
  const pctRepliesUnder5Min =
    responseMinutes.length > 0 ? Math.round((under5MinCount / responseMinutes.length) * 100) : null;
  const medianFirstResponseMinutes =
    responseMinutes.length > 0
      ? Number(responseMinutes[Math.floor(responseMinutes.length / 2)].toFixed(1))
      : null;

  const nonCancelledBookings = params.consultations.filter((c) => c.status !== 'cancelled');
  const autoBookings = nonCancelledBookings.filter((c) => c.bookedAutomatically).length;
  const pctBookingsWithoutManualSteps =
    nonCancelledBookings.length > 0 ? Math.round((autoBookings / nonCancelledBookings.length) * 100) : null;

  const completedOrStoppedFollowUps = params.followUps.filter(
    (f) => f.status !== 'due' && f.status !== 'scheduled'
  ).length;
  const followUpCompletionPct =
    params.followUps.length > 0
      ? Math.round((completedOrStoppedFollowUps / params.followUps.length) * 100)
      : null;

  const completeClients = params.clients.filter(
    (c) => c.name.trim() && c.email.trim() && c.interest.trim() && c.consentGiven
  ).length;
  const recordCompletenessPct =
    params.clients.length > 0 ? Math.round((completeClients / params.clients.length) * 100) : null;

  const successfulRuns = params.workflowRuns.filter((r) => r.outcome !== 'error').length;
  const workflowSuccessPct =
    params.workflowRuns.length > 0 ? Math.round((successfulRuns / params.workflowRuns.length) * 100) : null;

  const escalatedCount = nonDuplicate.filter(
    (e) => e.status === 'escalated' || e.status === 'needs_review' || e.handledBy === 'human_takeover'
  ).length;
  const humanEscalationPct =
    nonDuplicate.length > 0 ? Math.round((escalatedCount / nonDuplicate.length) * 100) : null;

  const optedOutClients = new Set(params.clients.filter((c) => c.optedOut).map((c) => c.id));
  const violatedOptOut = params.followUps.some(
    (f) => optedOutClients.has(f.clientId) && (f.status === 'due' || f.status === 'scheduled')
  );
  const optOutCompliancePct =
    optedOutClients.size > 0 || params.followUps.length > 0 ? (violatedOptOut ? 0 : 100) : null;

  const bookedClients = params.clients.filter(
    (c) => c.stage === 'consultation_booked' || c.stage === 'active_client'
  ).length;
  const leadConversionPct =
    params.clients.length > 0 ? Math.round((bookedClients / params.clients.length) * 100) : null;

  return {
    handledAutomaticallyPct,
    autoHandledCount,
    eligibleCasesCount,
    needsDecisionCount: pendingDecisions.length,
    highPriorityDecisionCount,
    consultationsTodayCount: consultationsToday.length,
    nextConsultationTime: nextConsultation ? nextConsultation.time : null,
    followUpsOnTimePct,
    followUpsOnTimeCount: onTimeCount,
    followUpsDueTotal: dueOrCompleted,
    pipeline: {
      newEnquiries: params.clients.filter((c) => c.stage === 'new_enquiry' || c.stage === 'qualified').length,
      consultationBooked: params.clients.filter((c) => c.stage === 'consultation_booked').length,
      awaitingFollowUp: params.clients.filter((c) => c.stage === 'awaiting_followup').length,
      activeClients: params.clients.filter((c) => c.stage === 'active_client').length,
    },
    reports: {
      pctRepliesUnder5Min,
      medianFirstResponseMinutes,
      pctBookingsWithoutManualSteps,
      kbSupportedAnswerPct: params.latestKbAccuracyPct,
      followUpCompletionPct,
      leadConversionPct,
      recordCompletenessPct,
      workflowSuccessPct,
      humanEscalationPct,
      optOutCompliancePct,
    },
  };
}
