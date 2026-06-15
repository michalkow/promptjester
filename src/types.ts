export type MetricScore = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export type JsonValue =
  | boolean
  | null
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export interface MetricDefinition {
  name: string;
  rubric: string;
  passingScore: MetricScore;
  required?: boolean;
}

export interface EvaluatorConfig {
  provider?: "openrouter";
  model?: string;
  apiKeyEnv?: string;
}

export type PromptRunPassStrategy = "every" | "any" | "most";

export interface PromptRunSettings {
  runs?: number;
  passStrategy?: PromptRunPassStrategy;
}

export interface PromptjesterConfig {
  evaluator?: EvaluatorConfig;
  benchmark?: {
    models?: string[];
  };
  promptRuns?: PromptRunSettings;
  files?: string[];
  storage?: {
    dir?: string;
  };
  defaults?: {
    subjectModel?: string;
    metadata?: JsonObject;
  };
}

export interface ResolvedPromptjesterConfig {
  evaluator: {
    provider: "openrouter";
    model: string;
    apiKeyEnv: string;
  };
  benchmark: {
    models: string[];
  };
  promptRuns: {
    runs: number;
    passStrategy: PromptRunPassStrategy;
  };
  files: string[];
  storage: {
    dir: string;
  };
  defaults: {
    subjectModel?: string;
    metadata: JsonObject;
  };
}

export type StandardEvaluationResponse = string | { text: string };

export interface PromptRunInput extends PromptRunSettings {
  prompt: string;
  system?: string;
  model?: string;
  models?: string[];
}

export interface PromptRunCandidate {
  subjectModel: string;
  response: string;
  runIndex: number;
}

export interface PromptRunResult {
  kind: "promptjester-prompt-run";
  prompt: string;
  runs: number;
  passStrategy: PromptRunPassStrategy;
  candidates: PromptRunCandidate[];
}

export type EvaluationResponse =
  | StandardEvaluationResponse
  | StandardEvaluationResponse[]
  | PromptRunResult;

export interface EvaluateInput {
  prompt: string;
  response: EvaluationResponse;
  subjectModel?: string;
  metrics: MetricDefinition[];
  metadata?: JsonObject;
}

export interface EvaluatedMetricResult {
  name: string;
  rubric: string;
  passingScore: MetricScore;
  required: boolean;
  score: MetricScore;
  rationale: string;
  passed: boolean;
  baselineScore?: MetricScore;
  regressed?: boolean;
}

export interface RegressionSummary {
  checked: boolean;
  passed: boolean;
  baselineTimestamp?: string;
  baselineRunId?: string;
  baselineResponse?: string;
  regressedMetrics: string[];
}

export interface SingleEvaluationResult {
  kind: "single";
  prompt: string;
  response: string;
  subjectModel?: string;
  evaluatorModel: string;
  metrics: EvaluatedMetricResult[];
  summary: string;
  passed: boolean;
  totalScore: number;
  maxScore: number;
  regression: RegressionSummary;
  metadata: JsonObject;
  promptRunIndex?: number;
  promptRunCount?: number;
  promptRunPassStrategy?: PromptRunPassStrategy;
}

export interface SampledEvaluationResult {
  kind: "sampled";
  prompt: string;
  subjectModel?: string;
  evaluatorModel: string;
  metadata: JsonObject;
  passed: boolean;
  summary: string;
  passStrategy: PromptRunPassStrategy;
  runs: number;
  passedRuns: number;
  requiredPassedRuns: number;
  averageTotalScore: number;
  maxScore: number;
  representativeResult: SingleEvaluationResult;
  attemptResults: SingleEvaluationResult[];
}

export type ModelEvaluationResult = SingleEvaluationResult | SampledEvaluationResult;

export interface BenchmarkEvaluationResult {
  kind: "benchmark";
  prompt: string;
  metadata: JsonObject;
  passed: boolean;
  modelResults: ModelEvaluationResult[];
  winner?: ModelEvaluationResult;
}

export type EvaluationResult = SingleEvaluationResult | SampledEvaluationResult | BenchmarkEvaluationResult;

export interface EvaluateContext {
  runPrompt(input: PromptRunInput): Promise<PromptRunResult>;
  evaluate(input: EvaluateInput): Promise<EvaluationResult>;
}

export type TestCallback = (context: EvaluateContext) => Promise<unknown> | unknown;

export interface TestDefinition {
  id: string;
  filePath: string;
  name: string;
  suitePath: string[];
  callback: TestCallback;
}

export interface SuiteDefinition {
  id: string;
  filePath: string;
  name: string;
  suitePath: string[];
}

export interface JudgeMetricResult {
  name: string;
  score: MetricScore;
  rationale: string;
}

export interface JudgeResult {
  summary: string;
  metrics: JudgeMetricResult[];
}

export interface NormalizedEvaluateInput {
  prompt: string;
  response: string;
  subjectModel?: string;
  metrics: MetricDefinition[];
  metadata: JsonObject;
}

export interface Judge {
  evaluate(
    input: NormalizedEvaluateInput,
    config: ResolvedPromptjesterConfig
  ): Promise<JudgeResult>;
}

export interface PromptRunnerContext {
  config: ResolvedPromptjesterConfig;
  mode: "standard" | "benchmark";
  benchmarkModels: string[];
}

export interface PromptRunner {
  run(input: PromptRunInput, context: PromptRunnerContext): Promise<PromptRunResult>;
}

export interface HistoryRecord {
  runId: string;
  benchmarkGroupId?: string;
  timestamp: string;
  suiteId: string;
  suitePath: string[];
  testId: string;
  testName: string;
  filePath: string;
  subjectModel?: string;
  evaluatorModel: string;
  prompt: string;
  response: string;
  promptHash: string;
  metricsHash: string;
  metadata: JsonObject;
  judgePromptVersion: string;
  promptRunIndex?: number;
  promptRunCount?: number;
  promptRunPassStrategy?: PromptRunPassStrategy;
  metrics: EvaluatedMetricResult[];
  summary: string;
  totalScore: number;
  maxScore: number;
  passed: boolean;
  regression: RegressionSummary;
}

export interface TestRunResult {
  test: TestDefinition;
  evaluation?: EvaluationResult;
  error?: Error;
  passed: boolean;
}

export interface RunSummary {
  cwd: string;
  mode: "standard" | "benchmark";
  benchmarkModels: string[];
  config: ResolvedPromptjesterConfig;
  warnings: string[];
  results: TestRunResult[];
  passed: boolean;
}
