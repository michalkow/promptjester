import type {
  PromptRunPassStrategy,
  PromptjesterConfig,
  ResolvedPromptjesterConfig
} from "./types";

const PROMPT_RUN_PASS_STRATEGIES = new Set<PromptRunPassStrategy>(["every", "any", "most"]);

const DEFAULT_CONFIG: ResolvedPromptjesterConfig = {
  evaluator: {
    provider: "openrouter",
    model: "openai/gpt-4o-mini",
    apiKeyEnv: "OPENROUTER_API_KEY"
  },
  benchmark: {
    models: []
  },
  promptRuns: {
    runs: 1,
    passStrategy: "every"
  },
  files: ["**/*.eval.ts"],
  storage: {
    dir: ".cache/promptjester"
  },
  defaults: {
    metadata: {}
  }
};

export function defineConfig(config: PromptjesterConfig): PromptjesterConfig {
  return config;
}

export function resolveConfig(
  config: PromptjesterConfig | undefined
): ResolvedPromptjesterConfig {
  const promptRunCount = config?.promptRuns?.runs ?? DEFAULT_CONFIG.promptRuns.runs;
  const promptRunPassStrategy =
    config?.promptRuns?.passStrategy ?? DEFAULT_CONFIG.promptRuns.passStrategy;

  if (!Number.isInteger(promptRunCount) || promptRunCount < 1) {
    throw new Error("promptRuns.runs must be a positive integer.");
  }

  if (!PROMPT_RUN_PASS_STRATEGIES.has(promptRunPassStrategy)) {
    throw new Error('promptRuns.passStrategy must be one of "every", "any", or "most".');
  }

  return {
    evaluator: {
      provider: config?.evaluator?.provider ?? DEFAULT_CONFIG.evaluator.provider,
      model: config?.evaluator?.model ?? DEFAULT_CONFIG.evaluator.model,
      apiKeyEnv: config?.evaluator?.apiKeyEnv ?? DEFAULT_CONFIG.evaluator.apiKeyEnv
    },
    benchmark: {
      models: config?.benchmark?.models?.length
        ? [...config.benchmark.models]
        : [...DEFAULT_CONFIG.benchmark.models]
    },
    promptRuns: {
      runs: promptRunCount,
      passStrategy: promptRunPassStrategy
    },
    files: config?.files?.length ? [...config.files] : [...DEFAULT_CONFIG.files],
    storage: {
      dir: config?.storage?.dir ?? DEFAULT_CONFIG.storage.dir
    },
    defaults: {
      subjectModel: config?.defaults?.subjectModel,
      metadata: {
        ...DEFAULT_CONFIG.defaults.metadata,
        ...config?.defaults?.metadata
      }
    }
  };
}
