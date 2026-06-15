import { describe, test } from "promptjester";

describe("benchmark mode", () => {
  test("compares concise explanations", async ({ runPrompt, evaluate }) => {
    const prompt = "Explain circuit breakers in one sentence. Be concise.";
    const response = await runPrompt({ prompt });

    await evaluate({
      prompt,
      response,
      metrics: [
        {
          name: "clarity",
          rubric: "The answer should be easy to understand for a backend engineer.",
          passingScore: 8
        },
        {
          name: "brevity",
          rubric: "The answer should stay concise and avoid unrelated explanation.",
          passingScore: 8
        }
      ]
    });
  });

  test("compares release-note summaries", async ({ runPrompt, evaluate }) => {
    const prompt = `
Summarize the following release notes for backend engineers.
Return exactly 2 bullet points.

Release notes:
- Renamed retryDelayMs to backoffMs.
- Default request timeout increased from 5s to 10s.
- Added x-request-id to error responses.
    `.trim();
    const response = await runPrompt({ prompt });

    await evaluate({
      prompt,
      response,
      metrics: [
        {
          name: "coverage",
          rubric: "The answer should capture the most important changes from the release notes.",
          passingScore: 8
        },
        {
          name: "format",
          rubric: "The answer should return exactly 2 bullet points and keep them easy to scan.",
          passingScore: 8
        }
      ]
    });
  });

  test("compares structured incident triage output", async ({ runPrompt, evaluate }) => {
    const prompt = `
Classify the incident below.
Return valid JSON with exactly these keys: priority, owner, summary.

Incident:
"Checkout is failing for all EU users after the latest deploy. Payments are timing out."
    `.trim();
    const response = await runPrompt({ prompt });

    await evaluate({
      prompt,
      response,
      metrics: [
        {
          name: "schema adherence",
          rubric: "The answer should be valid JSON and include exactly the requested keys.",
          passingScore: 8
        },
        {
          name: "triage quality",
          rubric: "The answer should assign a sensible priority and owner and summarize the issue clearly.",
          passingScore: 8
        }
      ]
    });
  });

  test("compares customer-safe rewrites", async ({ runPrompt, evaluate }) => {
    const prompt = `
Rewrite this error message for a customer.
Keep it under 18 words and avoid technical jargon.

Original:
"HTTP 503 upstream connect error or disconnect/reset before headers."
    `.trim();
    const response = await runPrompt({ prompt });

    await evaluate({
      prompt,
      response,
      metrics: [
        {
          name: "audience fit",
          rubric: "The answer should sound understandable to a non-technical customer.",
          passingScore: 8
        },
        {
          name: "constraint following",
          rubric: "The answer should stay under 18 words and avoid technical jargon.",
          passingScore: 8
        }
      ]
    });
  });
});
