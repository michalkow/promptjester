import { beforeEach, describe, expect, it, vi } from "vitest";

const generateObjectMock = vi.fn();
const openrouterModelMock = vi.fn();
const createOpenRouterMock = vi.fn(() => openrouterModelMock);

vi.mock("ai", () => ({
  generateObject: generateObjectMock
}));

vi.mock("@openrouter/ai-sdk-provider", () => ({
  createOpenRouter: createOpenRouterMock
}));

describe("OpenRouterJudge", () => {
  beforeEach(() => {
    generateObjectMock.mockReset();
    openrouterModelMock.mockReset();
    createOpenRouterMock.mockClear();
    process.env.OPENROUTER_API_KEY = "test-key";
  });

  it("calls generateObject with deterministic judge settings", async () => {
    generateObjectMock.mockResolvedValue({
      object: {
        summary: "Deterministic enough.",
        metrics: [{ name: "clarity", score: 10, rationale: "Consistent." }]
      }
    });
    openrouterModelMock.mockReturnValue("model-instance");

    const { OpenRouterJudge } = await import("./evaluator");

    const judge = new OpenRouterJudge();
    await judge.evaluate(
      {
        prompt: "Say hello in one sentence. Be concise.",
        response: "Hello.",
        metrics: [
          {
            name: "clarity",
            rubric: "The answer should be easy to understand.",
            passingScore: 8
          }
        ],
        metadata: {}
      },
      {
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
      }
    );

    expect(createOpenRouterMock).toHaveBeenCalledWith({ apiKey: "test-key" });
    expect(openrouterModelMock).toHaveBeenCalledWith("openai/gpt-4o-mini");
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "model-instance",
        temperature: 0,
        presencePenalty: 0,
        frequencyPenalty: 0,
        seed: 0
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        system: expect.stringContaining("8: solid pass; meets the rubric with only minor issues.")
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        system: expect.stringContaining("Reserve scores below 5 for clear failures or major misses.")
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        system: expect.stringContaining(
          "If the response satisfies the prompt's explicit length constraint and stays on topic, it will usually score in the 8-10 range."
        )
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        system: expect.stringContaining(
          "An on-topic one-sentence response of 25 words or fewer is usually concise enough to score at least 8 unless it is padded, repetitive, or stuffed with unnecessary clauses."
        )
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: expect.stringContaining("Response facts:")
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: expect.stringContaining("- Word count: 1")
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: expect.stringContaining("- Sentence count: 1")
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: expect.stringContaining("Prompt constraints:")
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: expect.stringContaining("- Asks for one sentence: yes")
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: expect.stringContaining("- Asks for concise or brief wording: yes")
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: expect.stringContaining("- Response satisfies one sentence constraint: yes")
      })
    );
    expect(generateObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: expect.stringContaining("- Response fits a concise one-sentence range (<=25 words): yes")
      })
    );
  });
});
