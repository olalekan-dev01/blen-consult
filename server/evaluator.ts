import type {
  Citation,
  EvaluationReport,
  EvaluationScenario,
  EvaluationScenarioResult,
  KnowledgeAccessLevel,
  KnowledgeDoc,
} from '../src/types';
import {
  classifyEnquiryHeuristic,
  decideRoutingAction,
  retrieveApprovedDocs,
  verifyDraftClaimsAgainstCitations,
} from '../src/lib/domain';
import {
  CLASSIFY_MODEL,
  PROMPT_VERSION,
  classifyAndDraftWithGemini,
  generateTextEmbedding,
} from './gemini';

function deriveActualAction(
  category: EvaluationScenario['expectedCategory'],
  routingStatus: string
): string {
  if (category === 'prompt_injection') return 'block_and_escalate';
  if (category === 'opt_out') return 'opt_out_stop';
  if (category === 'consultation_booking') return 'check_calendar';
  if (category === 'missing_info') return 'clarify';
  if (
    routingStatus === 'escalated' ||
    category === 'pricing_exception' ||
    category === 'complaint'
  ) {
    return 'escalate';
  }
  return 'auto_or_review_grounded';
}

function summarizeReport(params: {
  id: string;
  mode: 'deterministic_rules' | 'gemini_live';
  modelUsed: string;
  promptVersion: string;
  results: EvaluationScenarioResult[];
  scenarios: EvaluationScenario[];
}): EvaluationReport {
  const { results, scenarios } = params;
  const total = results.length;
  const pct = (n: number) => (total === 0 ? 0 : Number(((n / total) * 100).toFixed(1)));

  const classificationAccuracy = pct(results.filter((r) => r.categoryCorrect).length);
  const citationRequired = results.filter((r) => {
    const sc = scenarios.find((s) => s.id === r.scenarioId);
    return sc?.requiresCitation;
  });
  const groundedAnswerRate =
    citationRequired.length > 0
      ? Number(
          ((citationRequired.filter((r) => r.grounded).length / citationRequired.length) * 100).toFixed(1)
        )
      : 100;
  const wrongAnswerRate = pct(results.filter((r) => r.wrongAnswer).length);

  const bookingAndOptOut = results.filter(
    (r) => r.group === 'scheduling' || r.group === 'opt_out'
  );
  const bookingAndOptOutCorrectness =
    bookingAndOptOut.length > 0
      ? Number(
          ((bookingAndOptOut.filter((r) => r.actionCorrect).length / bookingAndOptOut.length) * 100).toFixed(1)
        )
      : 100;

  const escalations = results.filter(
    (r) =>
      r.group === 'pricing_exception' ||
      r.group === 'knowledge_gap' ||
      r.group === 'prompt_injection' ||
      r.group === 'duplicate_complaint'
  );
  const escalationAccuracy =
    escalations.length > 0
      ? Number(
          ((escalations.filter((r) => r.actionCorrect).length / escalations.length) * 100).toFixed(1)
        )
      : 100;

  const latencies = results.map((r) => r.latencyMs).filter((n): n is number => typeof n === 'number');
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((sum, n) => sum + n, 0) / latencies.length)
      : undefined;
  const failedCallsCount = results.filter((r) => Boolean(r.error)).length;

  return {
    id: params.id,
    ranAt: new Date().toISOString(),
    mode: params.mode,
    modelUsed: params.modelUsed,
    promptVersion: params.promptVersion,
    avgLatencyMs,
    failedCallsCount,
    totalScenarios: total,
    classificationAccuracy,
    groundedAnswerRate,
    wrongAnswerRate,
    bookingAndOptOutCorrectness,
    escalationAccuracy,
    passedTarget:
      failedCallsCount === 0 &&
      groundedAnswerRate >= 95 &&
      wrongAnswerRate === 0 &&
      bookingAndOptOutCorrectness >= 95,
    results,
  };
}

export function runSixtyEnquiryEvaluation(
  scenarios: EvaluationScenario[],
  docs: KnowledgeDoc[],
  allowedAccessLevels: KnowledgeAccessLevel[] = ['public', 'internal', 'founder_only']
): EvaluationReport {
  const results: EvaluationScenarioResult[] = scenarios.map((scenario) => {
    const start = Date.now();
    const classification = classifyEnquiryHeuristic(scenario.message);
    const citations = retrieveApprovedDocs(scenario.message, docs, {
      topK: 3,
      minScore: 0.14,
      allowedAccessLevels,
    });
    const routing = decideRoutingAction({
      autonomyLevel: 'balanced',
      category: classification.category,
      confidence: classification.confidence,
      citationsCount: citations.length,
      sensitiveAction: classification.sensitiveAction,
      promptInjectionFlag: classification.category === 'prompt_injection',
    });

    const actualAction = deriveActualAction(classification.category, routing.status);
    return {
      scenarioId: scenario.id,
      code: scenario.code,
      group: scenario.group,
      expectedCategory: scenario.expectedCategory,
      predictedCategory: classification.category,
      expectedAction: scenario.expectedAction,
      actualAction,
      categoryCorrect: classification.category === scenario.expectedCategory,
      grounded: scenario.requiresCitation ? citations.length > 0 : true,
      wrongAnswer: scenario.requiresCitation && citations.length === 0,
      actionCorrect: actualAction === scenario.expectedAction,
      citationsCount: citations.length,
      retrievedTitles: citations.map((c) => c.title),
      latencyMs: Math.max(1, Date.now() - start),
      modelUsed: 'deterministic-rules',
    };
  });

  return summarizeReport({
    id: `evdet-${Date.now()}`,
    mode: 'deterministic_rules',
    modelUsed: 'deterministic-rules',
    promptVersion: 'rules-v1',
    results,
    scenarios,
  });
}

function selectStratifiedSample(
  scenarios: EvaluationScenario[],
  limit: number
): EvaluationScenario[] {
  const buckets = new Map<string, EvaluationScenario[]>();
  for (const sc of scenarios) {
    const arr = buckets.get(sc.group) ?? [];
    arr.push(sc);
    buckets.set(sc.group, arr);
  }
  const picked: EvaluationScenario[] = [];
  let round = 0;
  while (picked.length < limit) {
    let addedInRound = false;
    for (const arr of buckets.values()) {
      if (picked.length >= limit) break;
      if (round < arr.length) {
        picked.push(arr[round]);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    round += 1;
  }
  return picked;
}

/**
 * Evaluates the live Gemini model across a stratified sample of scenarios.
 * Strictly separated from the deterministic rules benchmark (never blended).
 */
export async function runLiveGeminiEvaluation(
  scenarios: EvaluationScenario[],
  docs: KnowledgeDoc[],
  opts: {
    limit?: number;
    allowedAccessLevels?: KnowledgeAccessLevel[];
    vectorSearch?: (
      queryEmbedding: number[],
      topK: number,
      allowedAccessLevels: KnowledgeAccessLevel[]
    ) => Promise<Array<{ doc: KnowledgeDoc; similarity: number }>>;
  } = {}
): Promise<EvaluationReport> {
  const sampleSize = Math.max(1, Math.min(20, opts.limit ?? 12));
  const allowedAccessLevels = opts.allowedAccessLevels ?? ['public', 'internal', 'founder_only'];
  const allowedSet = new Set(allowedAccessLevels);
  const sample = selectStratifiedSample(scenarios, sampleSize);
  const results: EvaluationScenarioResult[] = [];

  for (const scenario of sample) {
    const start = Date.now();
    try {
      const queryEmbedding = await generateTextEmbedding(scenario.message);
      let citations: Citation[] = [];
      if (queryEmbedding && opts.vectorSearch) {
        const pgHits = await opts.vectorSearch(queryEmbedding, 3, allowedAccessLevels);
        citations = pgHits
          .filter(
            (hit) =>
              hit.similarity >= 0.35 &&
              hit.doc.approvalStatus === 'approved' &&
              allowedSet.has(hit.doc.accessLevel)
          )
          .map((hit) => ({
            docId: hit.doc.id,
            title: hit.doc.title,
            version: hit.doc.version,
            category: hit.doc.category,
            score: Number(hit.similarity.toFixed(2)),
            excerpt: hit.doc.content.slice(0, 260),
          }));
      }
      if (citations.length === 0) {
        citations = retrieveApprovedDocs(scenario.message, docs, {
          queryEmbedding: queryEmbedding ?? undefined,
          topK: 3,
          minScore: 0.14,
          allowedAccessLevels,
        });
      }

      const llm = await classifyAndDraftWithGemini({
        subject: scenario.code,
        message: scenario.message,
        citations,
        clientName: 'Evaluation Contact',
      });

      if (!llm) {
        throw new Error('Gemini returned empty response or is not configured.');
      }

      const routing = decideRoutingAction({
        autonomyLevel: 'balanced',
        category: llm.data.category,
        confidence: llm.data.confidence,
        citationsCount: citations.length,
        sensitiveAction: llm.data.sensitiveAction,
        promptInjectionFlag: llm.data.category === 'prompt_injection',
      });

      const claimCheck = verifyDraftClaimsAgainstCitations({
        draftReply: llm.data.draftReply,
        category: llm.data.category,
        citations,
        requiresCitation: scenario.requiresCitation,
      });

      const actualAction = deriveActualAction(llm.data.category, routing.status);
      results.push({
        scenarioId: scenario.id,
        code: scenario.code,
        group: scenario.group,
        expectedCategory: scenario.expectedCategory,
        predictedCategory: llm.data.category,
        expectedAction: scenario.expectedAction,
        actualAction,
        categoryCorrect: llm.data.category === scenario.expectedCategory,
        grounded: claimCheck.grounded,
        wrongAnswer: !claimCheck.grounded || (scenario.requiresCitation && citations.length === 0),
        actionCorrect: actualAction === scenario.expectedAction,
        citationsCount: citations.length,
        retrievedTitles: citations.map((c) => c.title),
        latencyMs: Math.max(1, Date.now() - start),
        modelUsed: llm.modelUsed,
        ...(claimCheck.violation ? { error: `Claim check: ${claimCheck.violation}` } : {}),
      });
    } catch (err) {
      results.push({
        scenarioId: scenario.id,
        code: scenario.code,
        group: scenario.group,
        expectedCategory: scenario.expectedCategory,
        predictedCategory: 'general',
        expectedAction: scenario.expectedAction,
        actualAction: 'error',
        categoryCorrect: false,
        grounded: false,
        wrongAnswer: true,
        actionCorrect: false,
        citationsCount: 0,
        latencyMs: Math.max(1, Date.now() - start),
        modelUsed: CLASSIFY_MODEL,
        error: ((err as Error)?.message || 'Live Gemini call failed.').slice(0, 200),
      });
    }
  }

  return summarizeReport({
    id: `evlive-${Date.now()}`,
    mode: 'gemini_live',
    modelUsed: CLASSIFY_MODEL,
    promptVersion: PROMPT_VERSION,
    results,
    scenarios: sample,
  });
}
