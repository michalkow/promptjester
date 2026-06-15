import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import { createJiti } from "jiti";
import fg from "fast-glob";

import { resolveConfig } from "./config";
import { OpenRouterJudge, JUDGE_PROMPT_VERSION } from "./evaluator";
import { OpenRouterPromptRunner } from "./generator";
import { HistoryStore, buildHistoryLookupKey, getCacheWarning } from "./history";
import { getRegisteredTests, resetRegistry, setRegistryFilePath } from "./registry";
import type {
  EvaluateInput,
  EvaluationResult,
  EvaluatedMetricResult,
  HistoryRecord,
  Judge,
  ModelEvaluationResult,
  PromptRunCandidate,
  PromptRunPassStrategy,
  PromptRunner,
  PromptjesterConfig,
  RegressionSummary,
  RunSummary,
  SampledEvaluationResult,
  SingleEvaluationResult,
  TestDefinition,
  TestRunResult
} from "./types";
import {
  hashText,
  isPromptRunResult,
  normalizeEvaluateEnvelope,
  normalizeEvaluateInput,
  normalizeResponse,
  normalizeResponseArray,
  relativeTestName,
  stableSerialize,
  toError
} from "./utils";

const CONFIG_CANDIDATES = [
  "promptjester.config.ts",
  "promptjester.config.mts",
  "promptjester.config.js",
  "promptjester.config.mjs"
];

export interface RunPromptjesterOptions {
  cwd?: string;
  configPath?: string;
  globs?: string[];
  benchmark?: boolean;
  benchmarkModels?: string[];
  judge?: Judge;
  promptRunner?: PromptRunner;
}

interface LoadedProject {
  config: ReturnType<typeof resolveConfig>;
  evalFiles: string[];
}

interface ExecutionContext {
  config: LoadedProject["config"];
  cwd: string;
  historyStore: HistoryStore;
  judge: Judge;
  promptRunner: PromptRunner;
  runId: string;
  mode: "standard" | "benchmark";
  benchmarkModels: string[];
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function resolveConfigPath(cwd: string, providedPath?: string): Promise<string | undefined> {
  if (providedPath) {
    return path.resolve(cwd, providedPath);
  }

  for (const candidate of CONFIG_CANDIDATES) {
    const candidatePath = path.join(cwd, candidate);

    if (await fileExists(candidatePath)) {
      return candidatePath;
    }
  }

  return undefined;
}

function unwrapModule<T>(loadedModule: T | { default: T }): T {
  if (
    loadedModule &&
    typeof loadedModule === "object" &&
    "default" in loadedModule &&
    loadedModule.default
  ) {
    return loadedModule.default;
  }

  return loadedModule as T;
}

async function loadProject(cwd: string, options: RunPromptjesterOptions): Promise<LoadedProject> {
  const jiti = createJiti(import.meta.url, {
    fsCache: false,
    moduleCache: false
  });
  const configPath = await resolveConfigPath(cwd, options.configPath);
  const loadedConfig = configPath
    ? unwrapModule<PromptjesterConfig>(await jiti.import(configPath))
    : undefined;
  const config = resolveConfig(loadedConfig);
  const patterns = options.globs?.length ? options.globs : config.files;
  const evalFiles = await fg(patterns, {
    absolute: true,
    cwd,
    dot: false,
    ignore: ["**/node_modules/**", "**/.git/**"],
    onlyFiles: true
  });

  return {
    config,
    evalFiles: evalFiles.sort((left, right) => left.localeCompare(right))
  };
}

function stableSuiteId(test: TestDefinition, cwd: string): string {
  const relativeFile = path.relative(cwd, test.filePath);
  return test.suitePath.length ? `${relativeFile}::${test.suitePath.join(" > ")}` : relativeFile;
}

function stableTestId(test: TestDefinition, cwd: string): string {
  return `${stableSuiteId(test, cwd)}::${test.name}`;
}

function resolveMode(
  config: LoadedProject["config"],
  options: RunPromptjesterOptions
): Pick<ExecutionContext, "mode" | "benchmarkModels"> {
  if (options.benchmarkModels?.length && !options.benchmark) {
    throw new Error("`--models` can only be used together with `--benchmark`.");
  }

  return {
    mode: options.benchmark ? "benchmark" : "standard",
    benchmarkModels: options.benchmarkModels?.length
      ? [...options.benchmarkModels]
      : [...config.benchmark.models]
  };
}

function requiredPassedRuns(
  passStrategy: PromptRunPassStrategy,
  runs: number
): number {
  switch (passStrategy) {
    case "every":
      return runs;
    case "any":
      return 1;
    case "most":
      return Math.floor(runs / 2) + 1;
  }
}

function averageTotalScore(results: SingleEvaluationResult[]): number {
  if (!results.length) {
    return 0;
  }

  return results.reduce((sum, result) => sum + result.totalScore, 0) / results.length;
}

function representativeResult(results: SingleEvaluationResult[]): SingleEvaluationResult {
  return [...results].sort((left, right) => {
    if (left.passed !== right.passed) {
      return left.passed ? -1 : 1;
    }

    if (left.totalScore !== right.totalScore) {
      return right.totalScore - left.totalScore;
    }

    return (left.promptRunIndex ?? 0) - (right.promptRunIndex ?? 0);
  })[0] as SingleEvaluationResult;
}

function aggregatePromptRunResults(
  results: SingleEvaluationResult[],
  passStrategy: PromptRunPassStrategy
): ModelEvaluationResult {
  if (results.length === 1) {
    return results[0] as SingleEvaluationResult;
  }

  const passedRuns = results.filter((result) => result.passed).length;
  const requiredRuns = requiredPassedRuns(passStrategy, results.length);
  const representative = representativeResult(results);

  return {
    kind: "sampled",
    prompt: representative.prompt,
    subjectModel: representative.subjectModel,
    evaluatorModel: representative.evaluatorModel,
    metadata: representative.metadata,
    passed: passedRuns >= requiredRuns,
    summary: `${passedRuns}/${results.length} prompt runs passed with strategy ${passStrategy} (requires ${requiredRuns}).`,
    passStrategy,
    runs: results.length,
    passedRuns,
    requiredPassedRuns: requiredRuns,
    averageTotalScore: averageTotalScore(results),
    maxScore: representative.maxScore,
    representativeResult: representative,
    attemptResults: [...results].sort(
      (left, right) => (left.promptRunIndex ?? 0) - (right.promptRunIndex ?? 0)
    )
  } satisfies SampledEvaluationResult;
}

function groupCandidatesByModel(
  candidates: PromptRunCandidate[]
): Map<string, PromptRunCandidate[]> {
  const grouped = new Map<string, PromptRunCandidate[]>();

  for (const candidate of candidates) {
    const key = candidate.subjectModel;
    const existing = grouped.get(key) ?? [];
    existing.push(candidate);
    grouped.set(key, existing);
  }

  return grouped;
}

function modelPassCount(result: ModelEvaluationResult): number {
  if (result.kind === "sampled") {
    return result.passedRuns;
  }

  return result.passed ? 1 : 0;
}

function modelScore(result: ModelEvaluationResult): number {
  if (result.kind === "sampled") {
    return result.averageTotalScore;
  }

  return result.totalScore;
}

function modelSubject(result: ModelEvaluationResult): string {
  return result.subjectModel ?? "";
}

function resolveBaseline(
  test: TestDefinition,
  input: {
    prompt: string;
    subjectModel?: string;
    metrics: EvaluateInput["metrics"];
  },
  context: ExecutionContext
): HistoryRecord | undefined {
  const promptHash = hashText(input.prompt);
  const metricsHash = hashText(stableSerialize(input.metrics));
  const testId = stableTestId(test, context.cwd);

  return context.historyStore.getLastPassingRecord(
    buildHistoryLookupKey({
      testId,
      subjectModel: input.subjectModel,
      evaluatorModel: context.config.evaluator.model,
      promptHash,
      metricsHash,
      judgePromptVersion: JUDGE_PROMPT_VERSION
    })
  );
}

function compareMetrics(
  metrics: EvaluatedMetricResult[],
  baseline?: HistoryRecord
): RegressionSummary {
  if (!baseline) {
    return {
      checked: false,
      passed: true,
      regressedMetrics: []
    };
  }

  const baselineScores = new Map(
    baseline.metrics.map((metric) => [metric.name, metric.score])
  );
  const regressedMetrics = metrics
    .filter((metric) => metric.required)
    .filter((metric) => {
      const previousScore = baselineScores.get(metric.name);
      return previousScore !== undefined && metric.score < previousScore;
    })
    .map((metric) => metric.name);

  return {
    checked: true,
    passed: regressedMetrics.length === 0,
    baselineTimestamp: baseline.timestamp,
    baselineRunId: baseline.runId,
    baselineResponse: baseline.response,
    regressedMetrics
  };
}

function decorateMetricsWithBaseline(
  metrics: EvaluatedMetricResult[],
  baseline?: HistoryRecord
): void {
  for (const metric of metrics) {
    const previousScore = baseline?.metrics.find((entry) => entry.name === metric.name)?.score;

    if (previousScore !== undefined) {
      metric.baselineScore = previousScore;
      metric.regressed = metric.score < previousScore;
    }
  }
}

async function evaluateSingleCandidate(
  test: TestDefinition,
  input: {
    prompt: string;
    response: string;
    subjectModel?: string;
    metrics: EvaluateInput["metrics"];
    metadata: ReturnType<typeof normalizeEvaluateEnvelope>["metadata"];
  },
  context: ExecutionContext,
  options: {
    benchmarkGroupId?: string;
    baseline?: HistoryRecord;
    promptRunIndex?: number;
    promptRunCount?: number;
    promptRunPassStrategy?: PromptRunPassStrategy;
  } = {}
): Promise<SingleEvaluationResult> {
  const judgeResult = await context.judge.evaluate(
    {
      prompt: input.prompt,
      response: input.response,
      subjectModel: input.subjectModel,
      metrics: input.metrics,
      metadata: input.metadata
    },
    context.config
  );
  const metricResultByName = new Map(judgeResult.metrics.map((metric) => [metric.name, metric]));
  const metrics: EvaluatedMetricResult[] = input.metrics.map((metric) => {
    const judgedMetric = metricResultByName.get(metric.name);

    if (!judgedMetric) {
      throw new Error(`Judge output is missing metric "${metric.name}".`);
    }

    const required = metric.required !== false;

    return {
      name: metric.name,
      rubric: metric.rubric,
      passingScore: metric.passingScore,
      required,
      score: judgedMetric.score,
      rationale: judgedMetric.rationale,
      passed: judgedMetric.score >= metric.passingScore
    };
  });

  const totalScore = metrics.reduce((sum, metric) => sum + metric.score, 0);
  const maxScore = metrics.length * 10;
  const promptHash = hashText(input.prompt);
  const metricsHash = hashText(stableSerialize(input.metrics));
  const testId = stableTestId(test, context.cwd);
  const baseline =
    options.baseline ??
    context.historyStore.getLastPassingRecord(
      buildHistoryLookupKey({
        testId,
        subjectModel: input.subjectModel,
        evaluatorModel: context.config.evaluator.model,
        promptHash,
        metricsHash,
        judgePromptVersion: JUDGE_PROMPT_VERSION
      })
    );
  const regression = compareMetrics(metrics, baseline);
  const thresholdPassed = metrics
    .filter((metric) => metric.required)
    .every((metric) => metric.passed);

  decorateMetricsWithBaseline(metrics, baseline);

  const evaluationResult: SingleEvaluationResult = {
    kind: "single",
    prompt: input.prompt,
    response: input.response,
    subjectModel: input.subjectModel,
    evaluatorModel: context.config.evaluator.model,
    metrics,
    summary: judgeResult.summary,
    passed: thresholdPassed && regression.passed,
    totalScore,
    maxScore,
    regression,
    metadata: input.metadata,
    promptRunIndex: options.promptRunIndex,
    promptRunCount: options.promptRunCount,
    promptRunPassStrategy: options.promptRunPassStrategy
  };

  const timestamp = new Date().toISOString();
  const record: HistoryRecord = {
    runId: context.runId,
    benchmarkGroupId: options.benchmarkGroupId,
    timestamp,
    suiteId: stableSuiteId(test, context.cwd),
    suitePath: test.suitePath,
    testId,
    testName: relativeTestName(test.suitePath, test.name),
    filePath: path.relative(context.cwd, test.filePath),
    subjectModel: input.subjectModel,
    evaluatorModel: context.config.evaluator.model,
    prompt: input.prompt,
    response: input.response,
    promptHash,
    metricsHash,
    metadata: input.metadata,
    judgePromptVersion: JUDGE_PROMPT_VERSION,
    promptRunIndex: options.promptRunIndex,
    promptRunCount: options.promptRunCount,
    promptRunPassStrategy: options.promptRunPassStrategy,
    metrics,
    summary: judgeResult.summary,
    totalScore,
    maxScore,
    passed: evaluationResult.passed,
    regression
  };

  await context.historyStore.append(record);
  return evaluationResult;
}

async function evaluatePromptRunCandidateGroup(
  test: TestDefinition,
  input: {
    prompt: string;
    subjectModel?: string;
    metrics: EvaluateInput["metrics"];
    metadata: ReturnType<typeof normalizeEvaluateEnvelope>["metadata"];
  },
  candidates: PromptRunCandidate[],
  promptRunResult: { runs: number; passStrategy: PromptRunPassStrategy },
  context: ExecutionContext,
  benchmarkGroupId?: string
): Promise<ModelEvaluationResult> {
  const baseline = resolveBaseline(test, input, context);
  const sortedCandidates = [...candidates].sort((left, right) => left.runIndex - right.runIndex);
  const attemptResults = await Promise.all(
    sortedCandidates.map((candidate) =>
      evaluateSingleCandidate(
        test,
        {
          ...input,
          response: candidate.response,
          subjectModel: candidate.subjectModel
        },
        context,
        {
          benchmarkGroupId,
          baseline,
          promptRunIndex: candidate.runIndex,
          promptRunCount: promptRunResult.runs,
          promptRunPassStrategy: promptRunResult.passStrategy
        }
      )
    )
  );

  return aggregatePromptRunResults(attemptResults, promptRunResult.passStrategy);
}

function sortBenchmarkResults(results: ModelEvaluationResult[]): ModelEvaluationResult[] {
  return [...results].sort((left, right) => {
    if (left.passed !== right.passed) {
      return left.passed ? -1 : 1;
    }

    if (modelPassCount(left) !== modelPassCount(right)) {
      return modelPassCount(right) - modelPassCount(left);
    }

    if (modelScore(left) !== modelScore(right)) {
      return modelScore(right) - modelScore(left);
    }

    return modelSubject(left).localeCompare(modelSubject(right));
  });
}

async function evaluateTest(
  test: TestDefinition,
  input: EvaluateInput,
  context: ExecutionContext
) {
  if (context.mode === "benchmark") {
    if (!isPromptRunResult(input.response)) {
      throw new Error("Benchmark mode requires `response` to come from runPrompt(...).");
    }

    const promptRunResult = input.response;

    const envelope = normalizeEvaluateEnvelope(input, context.config.defaults);

    if (promptRunResult.prompt !== envelope.prompt) {
      throw new Error("The prompt passed to evaluate(...) must match the prompt used in runPrompt(...).");
    }

    const benchmarkGroupId = `${context.runId}::${stableTestId(test, context.cwd)}`;
    const modelResults = await Promise.all(
      [...groupCandidatesByModel(promptRunResult.candidates).entries()].map(([subjectModel, candidates]) =>
        evaluatePromptRunCandidateGroup(
          test,
          {
            ...envelope,
            subjectModel
          },
          candidates,
          {
            runs: promptRunResult.runs,
            passStrategy: promptRunResult.passStrategy
          },
          context,
          benchmarkGroupId
        )
      )
    );
    const rankedResults = sortBenchmarkResults(modelResults);

    return {
      kind: "benchmark",
      prompt: envelope.prompt,
      metadata: envelope.metadata,
      passed: rankedResults.some((result) => result.passed),
      modelResults: rankedResults,
      winner: rankedResults[0]
    } as const;
  }

  if (isPromptRunResult(input.response)) {
    const promptRunResult = input.response;
    const groupedCandidates = [...groupCandidatesByModel(promptRunResult.candidates).entries()];

    if (groupedCandidates.length !== 1) {
      throw new Error("Multiple model responses require `--benchmark` mode.");
    }

    const envelope = normalizeEvaluateEnvelope(input, context.config.defaults);

    if (promptRunResult.prompt !== envelope.prompt) {
      throw new Error("The prompt passed to evaluate(...) must match the prompt used in runPrompt(...).");
    }

    const [subjectModel, candidates] = groupedCandidates[0] as [string, PromptRunCandidate[]];

    return evaluatePromptRunCandidateGroup(
      test,
      {
        ...envelope,
        subjectModel
      },
      candidates,
      {
        runs: promptRunResult.runs,
        passStrategy: promptRunResult.passStrategy
      },
      context
    );
  }

  if (Array.isArray(input.response)) {
    const envelope = normalizeEvaluateEnvelope(input, context.config.defaults);
    const baseline = resolveBaseline(test, envelope, context);
    const attemptResults = await Promise.all(
      normalizeResponseArray(input.response).map((response, index, responses) =>
        evaluateSingleCandidate(
          test,
          {
            ...envelope,
            response
          },
          context,
          {
            baseline,
            promptRunIndex: index + 1,
            promptRunCount: responses.length,
            promptRunPassStrategy: context.config.promptRuns.passStrategy
          }
        )
      )
    );

    return aggregatePromptRunResults(attemptResults, context.config.promptRuns.passStrategy);
  }

  const normalizedInput = normalizeEvaluateInput(input, context.config.defaults);

  return evaluateSingleCandidate(test, normalizedInput, context);
}

async function importEvalFiles(evalFiles: string[]): Promise<void> {
  resetRegistry();
  const jiti = createJiti(import.meta.url, {
    fsCache: false,
    moduleCache: false
  });

  for (const filePath of evalFiles) {
    setRegistryFilePath(filePath);
    await jiti.import(filePath);
  }
}

function sortTests(tests: TestDefinition[]): TestDefinition[] {
  return [...tests].sort((left, right) => {
    const leftName = `${left.filePath}::${left.suitePath.join(" > ")}::${left.name}`;
    const rightName = `${right.filePath}::${right.suitePath.join(" > ")}::${right.name}`;
    return leftName.localeCompare(rightName);
  });
}

async function executeTest(
  test: TestDefinition,
  context: ExecutionContext
): Promise<TestRunResult> {
  let evaluationPromise: Promise<EvaluationResult> | undefined;

  try {
    await test.callback({
      runPrompt: (input) =>
        context.promptRunner.run(input, {
          config: context.config,
          mode: context.mode,
          benchmarkModels: context.benchmarkModels
        }),
      evaluate: (input) => {
        if (evaluationPromise) {
          throw new Error("Each test can call evaluate() only once.");
        }

        evaluationPromise = evaluateTest(test, input, context);
        return evaluationPromise;
      }
    });

    if (!evaluationPromise) {
      throw new Error("Test did not call evaluate().");
    }

    const evaluation = await evaluationPromise;

    return {
      test,
      evaluation,
      passed: evaluation.passed
    };
  } catch (error) {
    return {
      test,
      error: toError(error),
      passed: false
    };
  }
}

export async function runPromptjester(
  options: RunPromptjesterOptions = {}
): Promise<RunSummary> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const project = await loadProject(cwd, options);
  const { mode, benchmarkModels } = resolveMode(project.config, options);
  const warnings: string[] = [];
  const cacheWarning = await getCacheWarning(cwd, project.config.storage.dir);

  if (cacheWarning) {
    warnings.push(cacheWarning);
  }

  if (mode === "benchmark" && !benchmarkModels.length) {
    warnings.push(
      "Benchmark mode is enabled without configured models. runPrompt(...) will fail until benchmark models are provided."
    );
  }

  if (!project.evalFiles.length) {
    warnings.push("No evaluation files were discovered.");
  }

  await importEvalFiles(project.evalFiles);

  const historyStore = new HistoryStore(cwd, project.config.storage.dir);
  await historyStore.initialize();

  const judge = options.judge ?? new OpenRouterJudge();
  const promptRunner = options.promptRunner ?? new OpenRouterPromptRunner();
  const runId = randomUUID();
  const results: TestRunResult[] = [];

  for (const test of sortTests(getRegisteredTests())) {
    results.push(
      await executeTest(test, {
        config: project.config,
        cwd,
        historyStore,
        judge,
        promptRunner,
        runId,
        mode,
        benchmarkModels
      })
    );
  }

  return {
    cwd,
    mode,
    benchmarkModels,
    config: project.config,
    warnings,
    results,
    passed: results.every((result) => result.passed)
  };
}
