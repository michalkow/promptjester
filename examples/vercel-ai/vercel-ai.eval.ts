import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { generateText } from "ai";
import { describe, test } from "promptjester";

const openrouter = createOpenRouter({
  apiKey: process.env.OPENROUTER_API_KEY
});

describe("vercel ai sdk response", () => {
  test("accepts an SDK result object with text", async ({ runPrompt, evaluate }) => {
    const prompt = "Explain what idempotency means in one sentence.";
    const response = await runPrompt({ prompt });

    await evaluate({
      prompt,
      response,
      subjectModel: "openai/gpt-4o-mini",
      metrics: [
        {
          name: "clarity",
          rubric: "The explanation should be easy to understand for a backend engineer.",
          passingScore: 8
        },
        {
          name: "brevity",
          rubric: "The answer should stay concise and avoid extra explanation.",
          passingScore: 8
        }
      ]
    });
  });

  test("uses runPrompt with global promptRuns strategy", async ({
    runPrompt,
    evaluate
  }) => {
    const prompt = "Explain what a retry policy does in one sentence. Be concise.";
    const response = await runPrompt({ prompt });

    await evaluate({
      prompt,
      response,
      metrics: [
        {
          name: "clarity",
          rubric: "The explanation should be easy to understand for a backend engineer.",
          passingScore: 8
        },
        {
          name: "brevity",
          rubric: "The answer should stay concise and avoid extra explanation.",
          passingScore: 8
        }
      ]
    });
  });
});
