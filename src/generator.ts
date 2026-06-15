import { generateText } from "ai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";

import type {
  PromptRunCandidate,
  PromptRunInput,
  PromptRunPassStrategy,
  PromptRunResult,
  PromptRunner,
  PromptRunnerContext
} from "./types";

const DETERMINISTIC_PROMPT_SETTINGS = {
  temperature: 0,
  presencePenalty: 0,
  frequencyPenalty: 0,
  seed: 0
} as const;

const PROMPT_RUN_PASS_STRATEGIES = new Set<PromptRunPassStrategy>(["every", "any", "most"]);

function resolvePromptRunSettings(
  input: PromptRunInput,
  context: PromptRunnerContext
): { runs: number; passStrategy: PromptRunPassStrategy } {
  const runs = input.runs ?? context.config.promptRuns.runs;

  if (!Number.isInteger(runs) || runs < 1) {
    throw new Error("runPrompt(...) requires `runs` to be a positive integer.");
  }

  const passStrategy = input.passStrategy ?? context.config.promptRuns.passStrategy;

  if (!PROMPT_RUN_PASS_STRATEGIES.has(passStrategy)) {
    throw new Error('runPrompt(...) requires `passStrategy` to be one of "every", "any", or "most".');
  }

  return {
    runs,
    passStrategy
  };
}

function resolveModels(input: PromptRunInput, context: PromptRunnerContext): string[] {
  if (!input.prompt.trim()) {
    throw new Error("runPrompt(...) requires a non-empty `prompt`.");
  }

  if (input.model && input.models?.length) {
    throw new Error("runPrompt(...) accepts either `model` or `models`, not both.");
  }

  if (context.mode === "benchmark") {
    if (input.model) {
      throw new Error("Benchmark mode requires `models`, not a single `model`.");
    }

    const models = input.models?.length ? input.models : context.benchmarkModels;

    if (!models.length) {
      throw new Error(
        "Benchmark mode requires a model list. Provide `benchmark.models` in promptjester.config.ts or pass `--models` on the CLI."
      );
    }

    return models;
  }

  if (input.models?.length) {
    throw new Error("`models` can only be used when Promptjester runs in benchmark mode.");
  }

  const model = input.model ?? context.config.defaults.subjectModel;

  if (!model) {
    throw new Error(
      "runPrompt(...) needs a model. Pass `model` explicitly or configure `defaults.subjectModel`."
    );
  }

  return [model];
}

export class OpenRouterPromptRunner implements PromptRunner {
  async run(input: PromptRunInput, context: PromptRunnerContext): Promise<PromptRunResult> {
    const apiKey = process.env[context.config.evaluator.apiKeyEnv];

    if (!apiKey) {
      throw new Error(
        `Missing prompt runner API key. Set ${context.config.evaluator.apiKeyEnv} before running Promptjester.`
      );
    }

    const models = resolveModels(input, context);
    const { runs, passStrategy } = resolvePromptRunSettings(input, context);
    const openrouter = createOpenRouter({ apiKey });
    const candidates = await Promise.all(
      models.flatMap((subjectModel) =>
        Array.from({ length: runs }, (_, index) => index + 1).map(
          async (runIndex): Promise<PromptRunCandidate> => {
            const result = await generateText({
              model: openrouter(subjectModel),
              prompt: input.prompt,
              system: input.system,
              ...DETERMINISTIC_PROMPT_SETTINGS
            });

            return {
              subjectModel,
              response: result.text,
              runIndex
            };
          }
        )
      )
    );

    return {
      kind: "promptjester-prompt-run",
      prompt: input.prompt,
      runs,
      passStrategy,
      candidates
    };
  }
}
