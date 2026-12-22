import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import type {
  AppSettings,
  Citation,
  ClientRecord,
  ConsultationRecord,
  EnquiryCategory,
  EnquiryChannel,
  EnquiryRecord,
  KnowledgeAccessLevel,
  KnowledgeDoc,
  PriorityLevel,
  WorkflowNodeStep,
  WorkflowRunRecord,
} from '../src/types';
import {
  applyAiDisclosure,
  classifyEnquiryHeuristic,
  decideRoutingAction,
  detectOptOut,
  detectPromptInjection,
  findDuplicateEnquiry,
  getAvailableSlotsForDate,
  retrieveApprovedDocs,
  verifyDraftClaimsAgainstCitations,
} from '../src/lib/domain';
import { classifyAndDraftWithGemini, generateTextEmbedding } from './gemini';

export interface RunEnquiryGraphInput {
  clientName: string;
  clientEmail: string;
  company?: string;
  channel: EnquiryChannel;
  subject: string;
  message: string;
  consentGiven: boolean;
  existingClients: ClientRecord[];
  existingEnquiries: EnquiryRecord[];
  existingConsultations: ConsultationRecord[];
  knowledgeDocs: KnowledgeDoc[];
  allowedAccessLevels?: KnowledgeAccessLevel[];
  settings: AppSettings;
  vectorSearch?: (
    queryEmbedding: number[],
    topK: number,
    allowedAccessLevels: KnowledgeAccessLevel[]
  ) => Promise<Array<{ doc: KnowledgeDoc; similarity: number }>>;
}

export interface RunEnquiryGraphOutput {
  enquiry: EnquiryRecord;
  client: ClientRecord;
  isNewClient: boolean;
  workflowRun: WorkflowRunRecord;
  isDuplicate: boolean;
  optedOutClientId?: string;
}

const EnquiryGraphState = Annotation.Root({
  input: Annotation<RunEnquiryGraphInput>(),
  threadId: Annotation<string>(),
  promptInjectionFlag: Annotation<boolean>(),
  isOptOut: Annotation<boolean>(),
  isDuplicate: Annotation<boolean>(),
  duplicateOfId: Annotation<string | undefined>(),
  category: Annotation<EnquiryCategory>(),
  urgency: Annotation<PriorityLevel>(),
  need: Annotation<string>(),
  preferredTime: Annotation<string | undefined>(),
  missingFields: Annotation<string[]>(),
  reasonBadge: Annotation<string>(),
  sensitiveAction: Annotation<boolean>(),
  confidence: Annotation<number>(),
  citations: Annotation<Citation[]>(),
  draftReply: Annotation<string>(),
  aiRecommendation: Annotation<string>(),
  suggestedSlot: Annotation<string | undefined>(),
  routingStatus: Annotation<EnquiryRecord['status']>(),
  handledBy: Annotation<EnquiryRecord['handledBy']>(),
  modelUsed: Annotation<string>(),
  steps: Annotation<WorkflowNodeStep[]>(),
});

export async function runEnquiryWorkflow(input: RunEnquiryGraphInput): Promise<RunEnquiryGraphOutput> {
  const threadId = `thr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const workflow = new StateGraph(EnquiryGraphState)
    // STEP 1 — Deterministic ingestion, prompt-injection, opt-out & duplicate check
    .addNode('ingestAndGuard', async (state) => {
      const start = Date.now();
      const inj = detectPromptInjection(`${state.input.subject} ${state.input.message}`);
      const optOut = detectOptOut(`${state.input.subject} ${state.input.message}`);
      const duplicate = findDuplicateEnquiry(
        { clientEmail: state.input.clientEmail, message: state.input.message },
        state.input.existingEnquiries
      );
      const outcome: WorkflowNodeStep['outcome'] = inj.flagged
        ? 'flagged'
        : optOut || duplicate
          ? 'flagged'
          : 'ok';
      return {
        promptInjectionFlag: inj.flagged,
        isOptOut: optOut,
        isDuplicate: Boolean(duplicate),
        duplicateOfId: duplicate?.id,
        steps: [
          ...state.steps,
          {
            node: 'ingestAndGuard',
            type: 'deterministic',
            summary: inj.flagged
              ? 'Prompt-injection pattern detected and isolated'
              : optOut
                ? 'Opt-out request detected; outreach suppression queued'
                : duplicate
                  ? `Duplicate enquiry detected (matches ${duplicate.id})`
                  : 'Input validated; safety & duplicate checks passed',
            durationMs: Math.max(4, Date.now() - start),
            outcome,
          },
        ],
      };
    })

    // STEP 2 — Approved-only & access-scoped RAG retrieval (fail-closed: defaults to 'public' only)
    .addNode('retrieveApprovedKnowledge', async (state) => {
      const start = Date.now();
      const query = `${state.input.subject} ${state.input.message}`;
      const allowedAccessLevels: KnowledgeAccessLevel[] =
        state.input.allowedAccessLevels && state.input.allowedAccessLevels.length > 0
          ? state.input.allowedAccessLevels
          : ['public'];
      const allowedSet = new Set(allowedAccessLevels);
      const scopedDocs = state.input.knowledgeDocs.filter(
        (d) => d.approvalStatus === 'approved' && allowedSet.has(d.accessLevel)
      );
      const queryEmbedding = await generateTextEmbedding(query);

      let citations: Citation[] = [];
      let retrievalSource = 'in-memory lexical/cosine fallback';

      if (queryEmbedding && state.input.vectorSearch) {
        const pgHits = await state.input.vectorSearch(queryEmbedding, 3, allowedAccessLevels);
        const filtered = pgHits.filter(
          (hit) =>
            hit.similarity >= 0.35 &&
            hit.doc.approvalStatus === 'approved' &&
            allowedSet.has(hit.doc.accessLevel)
        );
        if (filtered.length > 0) {
          citations = filtered.map((hit) => ({
            docId: hit.doc.id,
            title: hit.doc.title,
            version: hit.doc.version,
            category: hit.doc.category,
            score: Number(hit.similarity.toFixed(2)),
            excerpt: hit.doc.content.slice(0, 260),
          }));
          retrievalSource = 'native pgvector cosine search';
        }
      }

      if (citations.length === 0) {
        citations = retrieveApprovedDocs(query, scopedDocs, {
          queryEmbedding: queryEmbedding ?? undefined,
          topK: 3,
          allowedAccessLevels,
        });
      }

      return {
        citations,
        steps: [
          ...state.steps,
          {
            node: 'retrieveApprovedKnowledge',
            type: 'ai',
            summary:
              citations.length > 0
                ? `Retrieved ${citations.length} approved doc(s) via ${retrievalSource} [scope: ${allowedAccessLevels.join(',')}]`
                : `No approved knowledge document met threshold (${retrievalSource}) [scope: ${allowedAccessLevels.join(',')}]`,
            durationMs: Math.max(8, Date.now() - start),
            outcome: citations.length > 0 ? 'ok' : 'flagged',
          },
        ],
      };
    })

    // STEP 2B & 4 — Classify, extract structured fields, and draft contextual response
    .addNode('classifyAndDraft', async (state) => {
      const start = Date.now();

      // Immediate deterministic handling for prompt injection or opt-out
      if (state.promptInjectionFlag) {
        return {
          category: 'prompt_injection' as EnquiryCategory,
          urgency: 'high' as PriorityLevel,
          need: 'Potential instruction override attempt blocked',
          missingFields: [],
          reasonBadge: 'Security check',
          sensitiveAction: true,
          confidence: 0.96,
          modelUsed: 'guardrail-rules',
          aiRecommendation: 'Quarantined automatically. Verify sender intent before any reply.',
          draftReply: applyAiDisclosure(
            'Thank you for contacting BLEN Consult. Your message has been flagged for manual review by our team before we respond.',
            state.input.settings
          ),
          steps: [
            ...state.steps,
            {
              node: 'classifyAndDraft',
              type: 'deterministic',
              summary: 'Blocked untrusted override instruction via rule guard',
              durationMs: Math.max(3, Date.now() - start),
              outcome: 'escalated',
            },
          ],
        };
      }

      if (state.isOptOut) {
        return {
          category: 'opt_out' as EnquiryCategory,
          urgency: 'high' as PriorityLevel,
          need: 'Stop future automated outreach (opt-out request)',
          missingFields: [],
          reasonBadge: 'Opt-out request',
          sensitiveAction: false,
          confidence: 0.99,
          modelUsed: 'guardrail-rules',
          aiRecommendation: 'Do-Not-Contact flag applied immediately. No further follow-ups will run.',
          draftReply: applyAiDisclosure(
            'We have updated your preferences right away and stopped all automated follow-up messages.',
            state.input.settings
          ),
          steps: [
            ...state.steps,
            {
              node: 'classifyAndDraft',
              type: 'deterministic',
              summary: 'Opt-out applied deterministically; follow-up rules suppressed',
              durationMs: Math.max(3, Date.now() - start),
              outcome: 'ok',
            },
          ],
        };
      }

      const heuristic = classifyEnquiryHeuristic(state.input.message, state.input.subject);
      let llmResult: Awaited<ReturnType<typeof classifyAndDraftWithGemini>> = null;
      try {
        llmResult = await classifyAndDraftWithGemini({
          subject: state.input.subject,
          message: state.input.message,
          citations: state.citations,
          clientName: state.input.clientName,
        });
      } catch (err) {
        console.warn('Gemini classification failed; using deterministic fallback:', (err as Error)?.message);
      }

      if (llmResult) {
        const d = llmResult.data;
        const safeCategory =
          heuristic.category === 'pricing_exception' || heuristic.category === 'complaint'
            ? heuristic.category
            : d.category;
        const safeSensitive = heuristic.sensitiveAction || d.sensitiveAction;
        return {
          category: safeCategory,
          urgency: d.urgency,
          need: d.need,
          preferredTime: d.preferredTime ?? heuristic.preferredTime,
          missingFields: d.missingFields,
          reasonBadge: heuristic.reasonBadge,
          sensitiveAction: safeSensitive,
          confidence: Math.max(0, Math.min(1, d.confidence)),
          modelUsed: llmResult.modelUsed,
          aiRecommendation: d.aiRecommendation,
          draftReply: applyAiDisclosure(d.draftReply, state.input.settings),
          steps: [
            ...state.steps,
            {
              node: 'classifyAndDraft',
              type: 'ai',
              summary: `Gemini classified as ${safeCategory} (${Math.round(d.confidence * 100)}% confidence)`,
              durationMs: Math.max(12, Date.now() - start),
              outcome: safeSensitive ? 'flagged' : 'ok',
            },
          ],
        };
      }

      // Deterministic grounded fallback when GEMINI_API_KEY is unset
      let draftText = '';
      let recommendation = '';

      if (heuristic.category === 'pricing_exception') {
        recommendation = 'Review against approved pricing rules before replying.';
        draftText =
          `Thank you for reaching out, ${state.input.clientName}. Any discount or custom pricing concession requires personal founder review under our approved commercial policy. We have escalated your request and will get back to you shortly.`;
      } else if (heuristic.category === 'complaint') {
        recommendation = 'Check delivery status and prepare an update for the client.';
        draftText =
          `Thank you for flagging this, ${state.input.clientName}. We apologise for the delay and have escalated your message directly to our founder to confirm delivery status and send an urgent update.`;
      } else if (heuristic.category === 'knowledge_gap') {
        recommendation = 'Escalate for clarification. Do not make an unsupported service commitment.';
        draftText =
          `Thank you for your enquiry, ${state.input.clientName}. This request falls outside our currently approved service documentation, so we have routed it to our founder for an accurate reply.`;
      } else if (heuristic.category === 'missing_info') {
        recommendation = 'Request missing service details and preferred timeline before proposing a slot.';
        draftText =
          `Hello ${state.input.clientName}, thank you for contacting BLEN Consult. Could you share a little more about the business challenge you would like to discuss and your preferred timeline so we can prepare a helpful reply?`;
      } else if (state.citations.length > 0) {
        const top = state.citations[0];
        recommendation = `Grounded response drafted from ${top.title} v${top.version}.`;
        draftText = `Hello ${state.input.clientName}, thank you for reaching out to BLEN Consult. Based on our approved guidance (${top.title} v${top.version}): ${top.excerpt}`;
      } else {
        recommendation = 'No approved document matched — escalated for founder review.';
        draftText = `Hello ${state.input.clientName}, thank you for contacting BLEN Consult. Our founder will review your message and respond with confirmed details.`;
      }

      return {
        category: heuristic.category,
        urgency: heuristic.urgency,
        need: heuristic.need,
        preferredTime: heuristic.preferredTime,
        missingFields: heuristic.missingFields,
        reasonBadge: heuristic.reasonBadge,
        sensitiveAction: heuristic.sensitiveAction,
        confidence: heuristic.confidence,
        modelUsed: 'deterministic-rules',
        aiRecommendation: recommendation,
        draftReply: applyAiDisclosure(draftText, state.input.settings),
        steps: [
          ...state.steps,
          {
            node: 'classifyAndDraft',
            type: 'ai',
            summary: `Classified as ${heuristic.category} (${Math.round(heuristic.confidence * 100)}% confidence)`,
            durationMs: Math.max(6, Date.now() - start),
            outcome: heuristic.sensitiveAction ? 'flagged' : 'ok',
          },
        ],
      };
    })

    // STEP 5 — Deterministic calendar availability tool check (never AI-guessed)
    .addNode('checkCalendarAndSchedule', async (state) => {
      const start = Date.now();
      const openSlots = getAvailableSlotsForDate(
        state.input.settings.businessDate,
        state.input.existingConsultations
      );
      const suggestedSlot =
        state.category === 'consultation_booking' ? openSlots[0] : undefined;

      const updatedDraft =
        state.category === 'consultation_booking' && openSlots.length > 0
          ? applyAiDisclosure(
              `Hello ${state.input.clientName}, thank you for requesting a consultation with BLEN Consult. Live calendar availability for ${state.input.settings.businessDate} includes: ${openSlots.slice(0, 3).join(', ')} WAT. Reply with your preferred time and we will confirm your booking immediately.`,
              state.input.settings
            )
          : state.draftReply;

      return {
        suggestedSlot,
        draftReply: updatedDraft,
        aiRecommendation:
          state.category === 'consultation_booking'
            ? openSlots.length > 0
              ? `Live calendar checked: ${openSlots.slice(0, 3).join(', ')} available on ${state.input.settings.businessDate}.`
              : `No open slots on ${state.input.settings.businessDate}; offer next business day.`
            : state.aiRecommendation,
        steps: [
          ...state.steps,
          {
            node: 'checkCalendarAndSchedule',
            type: 'deterministic',
            summary:
              openSlots.length > 0
                ? `Checked live calendar: ${openSlots.length} open slot(s) on ${state.input.settings.businessDate}`
                : `No free slots on ${state.input.settings.businessDate}`,
            durationMs: Math.max(4, Date.now() - start),
            outcome: 'ok',
          },
        ],
      };
    })

    // STEP 6 — Autonomy Dial human-in-the-loop gate
    .addNode('routeByAutonomyDial', async (state) => {
      const start = Date.now();
      if (state.isDuplicate) {
        return {
          routingStatus: 'duplicate' as EnquiryRecord['status'],
          handledBy: 'ai_auto' as EnquiryRecord['handledBy'],
          steps: [
            ...state.steps,
            {
              node: 'routeByAutonomyDial',
              type: 'deterministic',
              summary: 'Duplicate suppressed to prevent double outreach',
              durationMs: 2,
              outcome: 'flagged',
            },
          ],
        };
      }

      const requiresCitation = state.category === 'service_info';
      const claimCheck =
        state.isOptOut || state.promptInjectionFlag
          ? { grounded: true as const }
          : verifyDraftClaimsAgainstCitations({
              draftReply: state.draftReply,
              category: state.category,
              citations: state.citations,
              requiresCitation,
            });
      const enforceClaimHold = !claimCheck.grounded;
      const effectiveSensitive = state.sensitiveAction || enforceClaimHold;

      let decision = decideRoutingAction({
        autonomyLevel: state.input.settings.autonomyLevel,
        category: state.category,
        confidence: state.confidence,
        citationsCount: state.citations.length,
        sensitiveAction: effectiveSensitive,
        promptInjectionFlag: state.promptInjectionFlag,
      });

      if (enforceClaimHold && decision.status === 'auto_handled') {
        decision = {
          status: claimCheck.violation === 'no_approved_citation' ? 'escalated' : 'needs_review',
          handledBy: 'pending',
          reason: `Rule-based claim check failed (${claimCheck.violation ?? 'unverified_claim'}); held for founder confirmation.`,
        };
      }

      const summarySuffix = enforceClaimHold
        ? ` [Claim check flagged: ${claimCheck.violation}]`
        : !state.isOptOut && !state.promptInjectionFlag
          ? ' [Rule-based claim check passed]'
          : '';

      return {
        sensitiveAction: effectiveSensitive,
        aiRecommendation: enforceClaimHold
          ? `${state.aiRecommendation} [Claim check failed: ${claimCheck.violation}]`
          : state.aiRecommendation,
        routingStatus: decision.status,
        handledBy: decision.handledBy,
        steps: [
          ...state.steps,
          {
            node: 'routeByAutonomyDial',
            type: 'human_gate',
            summary: `${decision.reason}${summarySuffix}`,
            durationMs: Math.max(3, Date.now() - start),
            outcome:
              decision.status === 'escalated'
                ? 'escalated'
                : decision.status === 'needs_review' || enforceClaimHold
                  ? 'paused'
                  : 'ok',
          },
        ],
      };
    })

    .addEdge(START, 'ingestAndGuard')
    .addEdge('ingestAndGuard', 'retrieveApprovedKnowledge')
    .addEdge('retrieveApprovedKnowledge', 'classifyAndDraft')
    .addConditionalEdges('classifyAndDraft', (state) =>
      state.category === 'consultation_booking' && !state.isDuplicate
        ? 'checkCalendarAndSchedule'
        : 'routeByAutonomyDial'
    )
    .addEdge('checkCalendarAndSchedule', 'routeByAutonomyDial')
    .addEdge('routeByAutonomyDial', END);

  const compiled = workflow.compile();

  const finalState = await compiled.invoke({
    input,
    threadId,
    promptInjectionFlag: false,
    isOptOut: false,
    isDuplicate: false,
    duplicateOfId: undefined,
    category: 'general',
    urgency: 'medium',
    need: '',
    preferredTime: undefined,
    missingFields: [],
    reasonBadge: 'Routine enquiry',
    sensitiveAction: false,
    confidence: 0.5,
    citations: [],
    draftReply: '',
    aiRecommendation: '',
    suggestedSlot: undefined,
    routingStatus: 'needs_review',
    handledBy: 'pending',
    modelUsed: 'deterministic-rules',
    steps: [],
  });

  const nowIso = new Date().toISOString();
  const existingClient = input.existingClients.find(
    (c) => c.email.trim().toLowerCase() === input.clientEmail.trim().toLowerCase()
  );

  const isNewClient = !existingClient;
  const client: ClientRecord = existingClient
    ? {
        ...existingClient,
        updatedAt: nowIso,
        optedOut: existingClient.optedOut || finalState.isOptOut,
        optedOutAt: finalState.isOptOut ? nowIso : existingClient.optedOutAt,
        stage: finalState.isOptOut ? 'opted_out' : existingClient.stage,
      }
    : {
        id: `cl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: input.clientName.trim(),
        email: input.clientEmail.trim().toLowerCase(),
        company: input.company?.trim() || 'Independent / SME',
        stage: finalState.isOptOut
          ? 'opted_out'
          : finalState.category === 'pricing_exception' || finalState.category === 'consultation_booking'
            ? 'qualified'
            : 'new_enquiry',
        interest: finalState.need || input.subject,
        consentGiven: input.consentGiven,
        consentTimestamp: nowIso,
        optedOut: finalState.isOptOut,
        optedOutAt: finalState.isOptOut ? nowIso : undefined,
        sourceChannel: input.channel,
        createdAt: nowIso,
        updatedAt: nowIso,
        notes: finalState.aiRecommendation,
      };

  const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
  const enquiryId = `enq-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;

  const enquiry: EnquiryRecord = {
    id: enquiryId,
    clientId: client.id,
    clientName: client.name,
    clientEmail: client.email,
    channel: input.channel,
    subject: input.subject.trim() || finalState.need,
    message: input.message.trim(),
    category: finalState.category,
    urgency: finalState.urgency,
    need: finalState.need,
    preferredTime: finalState.preferredTime,
    missingFields: finalState.missingFields,
    reasonBadge: finalState.reasonBadge,
    status: finalState.routingStatus,
    confidence: Number(finalState.confidence.toFixed(2)),
    aiRecommendation: finalState.aiRecommendation,
    draftReply: finalState.draftReply,
    finalReply: undefined,
    citations: finalState.citations,
    sensitiveAction: finalState.sensitiveAction,
    promptInjectionFlag: finalState.promptInjectionFlag,
    suggestedSlot: finalState.suggestedSlot,
    createdAt: nowIso,
    firstResponseAt: undefined,
    resolvedAt: undefined,
    handledBy: finalState.handledBy,
    threadId,
    workflowRunId: runId,
  };

  const workflowOutcome: WorkflowRunRecord['outcome'] = finalState.promptInjectionFlag
    ? 'blocked_injection'
    : finalState.isOptOut
      ? 'opted_out'
      : finalState.routingStatus === 'escalated'
        ? 'escalated'
        : finalState.routingStatus === 'needs_review'
          ? 'needs_review'
          : 'auto_handled';

  const workflowRun: WorkflowRunRecord = {
    id: runId,
    threadId,
    enquiryId,
    label: `${finalState.reasonBadge} (${client.name})`,
    outcome: workflowOutcome,
    autonomyLevel: input.settings.autonomyLevel,
    confidence: Number(finalState.confidence.toFixed(2)),
    steps: finalState.steps,
    modelUsed: finalState.modelUsed,
    createdAt: nowIso,
  };

  return {
    enquiry,
    client,
    isNewClient,
    workflowRun,
    isDuplicate: finalState.isDuplicate,
    optedOutClientId: finalState.isOptOut ? client.id : undefined,
  };
}
