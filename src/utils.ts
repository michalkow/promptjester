import { createHash } from "node:crypto";

import type {
  EvaluateInput,
  EvaluationResponse,
  JsonObject,
  JsonValue,
  MetricDefinition,
  MetricScore,
  NormalizedEvaluateInput,
  PromptRunResult
} from "./types";

const SCORE_RANGE = new Set<MetricScore>([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => stableValue(entry));
  }

  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((accumulator, key) => {
        accumulator[key] = stableValue((value as Record<string, unknown>)[key]);
        return accumulator;
      }, {});
  }

  return value;
}

export function stableSerialize(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

export function hashText(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function toError(error: unknown): Error {
  if (error instanceof Error) {
    return error;
  }

  return new Error(typeof error === "string" ? error : "Unknown error");
}

export function normalizeResponse(response: EvaluationResponse): string {
  if (isPromptRunResult(response)) {
    throw new Error("Prompt run results must be handled before calling normalizeResponse().");
  }

  if (Array.isArray(response)) {
    throw new Error("Response arrays must be handled before calling normalizeResponse().");
  }

  if (typeof response === "string") {
    return response;
  }

  if (response && typeof response === "object" && typeof response.text === "string") {
    return response.text;
  }

  throw new Error("`response` must be a string or an object with a `text` field.");
}

export function normalizeEvaluateEnvelope(
  input: EvaluateInput,
  defaults: { metadata: JsonObject; subjectModel?: string }
): Omit<NormalizedEvaluateInput, "response"> {
  if (!input.prompt.trim()) {
    throw new Error("`prompt` must be a non-empty string.");
  }

  const metrics = validateMetrics(input.metrics);

  return {
    prompt: input.prompt,
    subjectModel: input.subjectModel ?? defaults.subjectModel,
    metrics,
    metadata: {
      ...defaults.metadata,
      ...(input.metadata ?? {})
    }
  };
}

export function normalizeEvaluateInput(
  input: EvaluateInput,
  defaults: { metadata: JsonObject; subjectModel?: string }
): NormalizedEvaluateInput {
  const envelope = normalizeEvaluateEnvelope(input, defaults);

  return {
    ...envelope,
    response: normalizeResponse(input.response)
  };
}

export function normalizeResponseArray(
  responses: EvaluationResponse
): string[] {
  if (!Array.isArray(responses)) {
    throw new Error("Expected an array of manual responses.");
  }

  if (!responses.length) {
    throw new Error("Manual sampled responses must include at least one response.");
  }

  return responses.map((response) => normalizeResponse(response));
}

export function validateMetrics(metrics: MetricDefinition[]): MetricDefinition[] {
  if (!metrics.length) {
    throw new Error("At least one metric must be provided.");
  }

  const names = new Set<string>();

  return metrics.map((metric, index) => {
    if (!metric.name.trim()) {
      throw new Error(`Metric at index ${index} is missing a name.`);
    }

    if (!metric.rubric.trim()) {
      throw new Error(`Metric "${metric.name}" is missing a rubric.`);
    }

    if (names.has(metric.name)) {
      throw new Error(`Metric "${metric.name}" is defined more than once.`);
    }

    names.add(metric.name);
    assertMetricScore(metric.passingScore, `Metric "${metric.name}" has an invalid passingScore.`);

    return metric;
  });
}

export function assertMetricScore(value: number, message: string): asserts value is MetricScore {
  if (!Number.isInteger(value) || !SCORE_RANGE.has(value as MetricScore)) {
    throw new Error(message);
  }
}

export function relativeTestName(suitePath: string[], testName: string): string {
  return suitePath.length ? `${suitePath.join(" > ")} > ${testName}` : testName;
}

export function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isPromptRunResult(value: EvaluationResponse): value is PromptRunResult {
  return Boolean(
    value &&
      typeof value === "object" &&
      "kind" in value &&
      value.kind === "promptjester-prompt-run" &&
      "candidates" in value &&
      Array.isArray(value.candidates)
  );
}
