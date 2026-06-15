import { beforeEach, describe, expect, it, vi } from "vitest";

const generateTextMock = vi.fn();
const openrouterModelMock = vi.fn((model: string) => `model:${model}`);
const createOpenRouterMock = vi.fn(() => openrouterModelMock);

vi.mock("ai", () => ({
  generateText: generateTextMock
}));

vi.mock("@openrouter/ai-sdk-provider", () => ({
  createOpenRouter: createOpenRouterMock
}));

const baseConfig = {
  evaluator: {
    provider: "openrouter" as const,
    model: "openai/gpt-4o-mini",
    apiKeyEnv: "OPENROUTER_API_KEY"
  },
  benchmark: {
    models: []
  },
  promptRuns: {
    runs: 1,
    passStrategy: "every" as const
  },
  files: ["**/*.eval.ts"],
  storage: {
    dir: ".cache/promptjester"
  },
  defaults: {
    subjectModel: "subject-model",
    metadata: {}
  }
};

describe("OpenRouterPromptRunner", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    openrouterModelMock.mockClear();
    createOpenRouterMock.mockClear();
    process.env.OPENROUTER_API_KEY = "test-key";
  });

  it("uses config defaults for repeated prompt runs", async () => {
    generateTextMock
      .mockResolvedValueOnce({ text: "response 1" })
      .mockResolvedValueOnce({ text: "response 2" })
      .mockResolvedValueOnce({ text: "response 3" });

    const { OpenRouterPromptRunner } = await import("./generator");

    const runner = new OpenRouterPromptRunner();
    const result = await runner.run(
      {
        prompt: "Say hello."
      },
      {
        config: {
          ...baseConfig,
          promptRuns: {
            runs: 3,
            passStrategy: "most"
          }
        },
        mode: "standard",
        benchmarkModels: []
      }
    );

    expect(createOpenRouterMock).toHaveBeenCalledWith({ apiKey: "test-key" });
    expect(generateTextMock).toHaveBeenCalledTimes(3);
    expect(openrouterModelMock).toHaveBeenCalledTimes(3);
    expect(result.runs).toBe(3);
    expect(result.passStrategy).toBe("most");
    expect(result.candidates).toEqual([
      { subjectModel: "subject-model", response: "response 1", runIndex: 1 },
      { subjectModel: "subject-model", response: "response 2", runIndex: 2 },
      { subjectModel: "subject-model", response: "response 3", runIndex: 3 }
    ]);
  });

  it("lets runPrompt override sampling settings in benchmark mode", async () => {
    generateTextMock
      .mockResolvedValueOnce({ text: "a1" })
      .mockResolvedValueOnce({ text: "a2" })
      .mockResolvedValueOnce({ text: "b1" })
      .mockResolvedValueOnce({ text: "b2" });

    const { OpenRouterPromptRunner } = await import("./generator");

    const runner = new OpenRouterPromptRunner();
    const result = await runner.run(
      {
        prompt: "Explain retries.",
        models: ["model-a", "model-b"],
        runs: 2,
        passStrategy: "any"
      },
      {
        config: {
          ...baseConfig,
          promptRuns: {
            runs: 5,
            passStrategy: "every"
          }
        },
        mode: "benchmark",
        benchmarkModels: ["unused-default"]
      }
    );

    expect(generateTextMock).toHaveBeenCalledTimes(4);
    expect(result.runs).toBe(2);
    expect(result.passStrategy).toBe("any");
    expect(result.candidates).toEqual([
      { subjectModel: "model-a", response: "a1", runIndex: 1 },
      { subjectModel: "model-a", response: "a2", runIndex: 2 },
      { subjectModel: "model-b", response: "b1", runIndex: 1 },
      { subjectModel: "model-b", response: "b2", runIndex: 2 }
    ]);
  });
});
