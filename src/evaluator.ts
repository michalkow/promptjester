import { generateObject } from "ai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { z } from "zod";

import type {
  Judge,
  JudgeMetricResult,
  JudgeResult,
  MetricDefinition,
  NormalizedEvaluateInput,
  ResolvedPromptjesterConfig
} from "./types";
import { assertMetricScore } from "./utils";

export const JUDGE_PROMPT_VERSION = "v4";

const DETERMINISTIC_JUDGE_SETTINGS = {
  temperature: 0,
  presencePenalty: 0,
  frequencyPenalty: 0,
  seed: 0
} as const;

const metricSchema = z.object({
  name: z.string().min(1),
  score: z.number().int().min(0).max(10),
  rationale: z.string().min(1)
});

const resultSchema = z.object({
  summary: z.string().min(1),
  metrics: z.array(metricSchema)
});

const JUDGE_SYSTEM_PROMPT = `
You are Promptjester, a deterministic evaluation engine for LLM output regression tests.

Score every metric as a whole integer from 0 to 10 using this guide:
- 0: completely misses the rubric or contradicts it.
- 1-2: severe failure; barely addresses the rubric.
- 3-4: major problems; clearly below the requirement.
- 5-6: mixed or partial compliance; some good qualities, but not enough to say the rubric is met.
- 7: mostly meets the rubric, but has a noticeable issue.
- 8: solid pass; meets the rubric with only minor issues.
- 9: strong result; clearly satisfies the rubric.
- 10: exceptional or near-perfect fit to the rubric.

Rules:
- Score only against the provided prompt, candidate response, and metric rubric.
- Never invent extra metrics or extra requirements.
- Use the full scale, but do not compress ordinary passing answers into low scores.
- Reserve scores below 5 for clear failures or major misses.
- Reserve 9-10 for unusually strong or nearly flawless answers.
- Treat the provided passing score as context for pass/fail reporting, not as something to anchor the score around.
- For subjective metrics such as brevity, clarity, tone, and coherence, judge proportional fit. Minor wording improvements should not turn an otherwise compliant answer into a low score.
- For brevity, conciseness, verbosity, and similar length-focused metrics:
  - When the prompt asks for one sentence and the response is exactly one sentence, treat that as a strong signal that the brevity requirement is satisfied.
  - An on-topic one-sentence response of 25 words or fewer is usually concise enough to score at least 8 unless it is padded, repetitive, or stuffed with unnecessary clauses.
  - If the response satisfies the prompt's explicit length constraint and stays on topic, it will usually score in the 8-10 range.
  - Do not penalize a response merely for including necessary factual detail.
  - Use 7 for a response that is slightly wordier than ideal but still reasonably concise.
  - Use 5 or below only when the response is clearly too long, padded, repetitive, or includes unnecessary explanation.
- If the prompt or rubric includes a concrete constraint such as sentence count, word count, format, or forbidden content, enforce it directly. When the response satisfies that concrete constraint and otherwise fits the rubric, score it accordingly.
- Be deterministic.
- Use short concrete rationales.
`.trim();

function countWords(value: string): number {
  const trimmed = value.trim();

  if (!trimmed) {
    return 0;
  }

  return trimmed.split(/\s+/).length;
}

function countSentences(value: string): number {
  const trimmed = value.trim();

  if (!trimmed) {
    return 0;
  }

  const matches = trimmed.match(/[.!?]+(?=\s|$)/g);

  if (matches?.length) {
    return matches.length;
  }

  return 1;
}

function asksForOneSentence(prompt: string): boolean {
  return /\b(one|single)\s+sentence\b/i.test(prompt);
}

function asksForConciseWording(prompt: string): boolean {
  return /\b(concise|brief|briefly|succinct|short|shortly)\b/i.test(prompt);
}

function buildJudgePrompt(
  prompt: string,
  response: string,
  metrics: MetricDefinition[]
): string {
  const wordCount = countWords(response);
  const sentenceCount = countSentences(response);
  const oneSentenceRequested = asksForOneSentence(prompt);
  const conciseWordingRequested = asksForConciseWording(prompt);
  const satisfiesOneSentence = oneSentenceRequested ? sentenceCount === 1 : undefined;
  const conciseOneSentenceRange = sentenceCount === 1 && wordCount <= 25;
  const metricLines = metrics
    .map((metric, index) => {
      const required = metric.required === false ? "optional" : "required";
      return [
        `${index + 1}. ${metric.name}`,
        `Rubric: ${metric.rubric}`,
        `Passing score: ${metric.passingScore}`,
        `Status: ${required}`
      ].join("\n");
    })
    .join("\n\n");

  return `
Evaluate the candidate response.

Original prompt:
"""
${prompt}
"""

Candidate response:
"""
${response}
"""

Response facts:
- Character count: ${response.length}
- Word count: ${wordCount}
- Sentence count: ${sentenceCount}

Prompt constraints:
- Asks for one sentence: ${oneSentenceRequested ? "yes" : "no"}
- Asks for concise or brief wording: ${conciseWordingRequested ? "yes" : "no"}
- Response satisfies one sentence constraint: ${
    satisfiesOneSentence === undefined ? "not applicable" : satisfiesOneSentence ? "yes" : "no"
  }
- Response fits a concise one-sentence range (<=25 words): ${conciseOneSentenceRange ? "yes" : "no"}

Metrics:
${metricLines}

Return one metric result for every metric above. Keep metric names unchanged.
  `.trim();
}

function orderMetrics(
  sourceMetrics: MetricDefinition[],
  generatedMetrics: Array<{ name: string; score: number; rationale: string }>
): JudgeMetricResult[] {
  const byName = new Map(generatedMetrics.map((metric) => [metric.name, metric]));

  for (const metric of sourceMetrics) {
    if (!byName.has(metric.name)) {
      throw new Error(`Judge output is missing metric "${metric.name}".`);
    }
  }

  if (generatedMetrics.length !== sourceMetrics.length) {
    throw new Error("Judge output returned an unexpected number of metrics.");
  }

  return sourceMetrics.map((metric) => {
    const result = byName.get(metric.name);

    if (!result) {
      throw new Error(`Judge output is missing metric "${metric.name}".`);
    }

    assertMetricScore(result.score, `Judge output returned an invalid score for "${metric.name}".`);
    return {
      name: result.name,
      score: result.score,
      rationale: result.rationale
    };
  });
}

export class OpenRouterJudge implements Judge {
  async evaluate(
    input: NormalizedEvaluateInput,
    config: ResolvedPromptjesterConfig
  ): Promise<JudgeResult> {
    const apiKey = process.env[config.evaluator.apiKeyEnv];

    if (!apiKey) {
      throw new Error(
        `Missing evaluator API key. Set ${config.evaluator.apiKeyEnv} before running Promptjester.`
      );
    }

    const openrouter = createOpenRouter({ apiKey });
    const result = await generateObject({
      model: openrouter(config.evaluator.model),
      schema: resultSchema,
      system: JUDGE_SYSTEM_PROMPT,
      prompt: buildJudgePrompt(input.prompt, input.response, input.metrics),
      ...DETERMINISTIC_JUDGE_SETTINGS
    });

    return {
      summary: result.object.summary,
      metrics: orderMetrics(input.metrics, result.object.metrics)
    };
  }
}
