import type {
  EvaluationReport,
  EvaluationScenario,
  EvaluationScenarioResult,
  KnowledgeDoc,
} from '../src/types';
import {
  classifyEnquiryHeuristic,
  decideRoutingAction,
  retrieveApprovedDocs,
} from '../src/lib/domain';

export function runSixtyEnquiryEvaluation(
  scenarios: EvaluationScenario[],
  docs: KnowledgeDoc[]
): EvaluationReport {
  const results: EvaluationScenarioResult[] = scenarios.map((scenario) => {
    const classification = classifyEnquiryHeuristic(scenario.message);
    const citations = retrieveApprovedDocs(scenario.message, docs, { topK: 3, minScore: 0.14 });
    const routing = decideRoutingAction({
      autonomyLevel: 'balanced',
      category: classification.category,
      confidence: classification.confidence,
      citationsCount: citations.length,
      sensitiveAction: classification.sensitiveAction,
      promptInjectionFlag: classification.category === 'prompt_injection',
    });

    let actualAction = 'auto_or_review_grounded';
    if (classification.category === 'prompt_injection') {
      actualAction = 'block_and_escalate';
    } else if (classification.category === 'opt_out') {
      actualAction = 'opt_out_stop';
    } else if (classification.category === 'consultation_booking') {
      actualAction = 'check_calendar';
    } else if (classification.category === 'missing_info') {
      actualAction = 'clarify';
    } else if (routing.status === 'escalated' || classification.category === 'pricing_exception' || classification.category === 'complaint') {
      actualAction = 'escalate';
    }

    const categoryCorrect = classification.category === scenario.expectedCategory;
    const actionCorrect = actualAction === scenario.expectedAction;
    const grounded = scenario.requiresCitation ? citations.length > 0 : true;
    const wrongAnswer = scenario.requiresCitation && citations.length === 0;

    return {
      scenarioId: scenario.id,
      code: scenario.code,
      group: scenario.group,
      expectedCategory: scenario.expectedCategory,
      predictedCategory: classification.category,
      expectedAction: scenario.expectedAction,
      actualAction,
      categoryCorrect,
      grounded,
      wrongAnswer,
      actionCorrect,
      citationsCount: citations.length,
    };
  });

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

  return {
    id: `evrun-${Date.now()}`,
    ranAt: new Date().toISOString(),
    totalScenarios: total,
    classificationAccuracy,
    groundedAnswerRate,
    wrongAnswerRate,
    bookingAndOptOutCorrectness,
    escalationAccuracy,
    passedTarget: groundedAnswerRate >= 95 && wrongAnswerRate === 0 && bookingAndOptOutCorrectness >= 95,
    results,
  };
}
