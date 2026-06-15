import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import pkg from "../package.json";
import { JUDGE_PROMPT_VERSION } from "./evaluator";
import { formatRunSummary } from "./report";
import { runPromptjester } from "./runner";
import type { Judge, PromptRunner } from "./types";
import { hashText, stableSerialize } from "./utils";

const tempDirectories: string[] = [];
const publicEntryPath = path.resolve(process.cwd(), "src/index.ts");

async function createWorkspace(files: Record<string, string>): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "promptjester-"));
  tempDirectories.push(directory);

  for (const [relativePath, contents] of Object.entries(files)) {
    const absolutePath = path.join(directory, relativePath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, contents, "utf8");
  }

  return directory;
}

afterEach(async () => {
  await Promise.all(
    tempDirectories.splice(0, tempDirectories.length).map((directory) =>
      rm(directory, { force: true, recursive: true })
    )
  );
});

describe("runPromptjester", () => {
  it("loads TypeScript eval files, stores history, and fails on regression", async () => {
    const workspace = await createWorkspace({
      ".gitignore": ".cache/\n",
      "promptjester.config.ts": `
        import { defineConfig } from ${JSON.stringify(publicEntryPath)};

        export default defineConfig({
          evaluator: {
            model: "openai/gpt-4o-mini"
          }
        });
      `,
      "support.eval.ts": `
        import { describe, test } from ${JSON.stringify(publicEntryPath)};

        describe("support bot", () => {
          test("stays helpful", async ({ evaluate }) => {
            await evaluate({
              prompt: "Answer politely",
              response: "Of course, I can help with that.",
              metrics: [
                {
                  name: "helpfulness",
                  rubric: "The answer should directly help the user.",
                  passingScore: 6
                }
              ]
            });
          });
        });
      `
    });

    const judge: Judge = {
      evaluate: vi
        .fn()
        .mockResolvedValueOnce({
          summary: "Strong response.",
          metrics: [{ name: "helpfulness", score: 10 as const, rationale: "It answers directly." }]
        })
        .mockResolvedValueOnce({
          summary: "Still acceptable, but weaker.",
          metrics: [{ name: "helpfulness", score: 8 as const, rationale: "It is less complete." }]
        })
    };

    const firstRun = await runPromptjester({ cwd: workspace, judge });
    const secondRun = await runPromptjester({ cwd: workspace, judge });
    const historyPath = path.join(workspace, ".cache", "promptjester", "history.jsonl");
    const historyContent = await readFile(historyPath, "utf8");

    expect(firstRun.passed).toBe(true);
    expect(firstRun.mode).toBe("standard");
    expect(firstRun.results).toHaveLength(1);
    expect(secondRun.passed).toBe(false);
    expect(secondRun.results[0]?.evaluation?.kind).toBe("single");
    expect(secondRun.results[0]?.evaluation?.kind === "single" && secondRun.results[0]?.evaluation.regression.checked).toBe(true);
    expect(
      secondRun.results[0]?.evaluation?.kind === "single"
        ? secondRun.results[0].evaluation.regression.baselineResponse
        : undefined
    ).toBe(
      "Of course, I can help with that."
    );
    expect(
      secondRun.results[0]?.evaluation?.kind === "single"
        ? secondRun.results[0].evaluation.regression.regressedMetrics
        : []
    ).toEqual(["helpfulness"]);
    expect(historyContent.trim().split("\n")).toHaveLength(2);

    const defaultReport = formatRunSummary(secondRun);
    const verboseReport = formatRunSummary(secondRun, {
      showResponseComparison: true
    });

    expect(defaultReport).not.toContain("response comparison:");
    expect(verboseReport).toContain("response comparison:");
    expect(verboseReport).toContain("previous response");
    expect(verboseReport).toContain("current response");
  });

  it("normalizes SDK text responses and merges default metadata", async () => {
    const workspace = await createWorkspace({
      ".gitignore": ".cache/\n",
      "promptjester.config.ts": `
        import { defineConfig } from ${JSON.stringify(publicEntryPath)};

        export default defineConfig({
          defaults: {
            subjectModel: "subject-model",
            metadata: {
              suite: "smoke"
            }
          }
        });
      `,
      "sdk.eval.ts": `
        import { describe, test } from ${JSON.stringify(publicEntryPath)};

        describe("sdk response", () => {
          test("accepts text objects", async ({ evaluate }) => {
            await evaluate({
              prompt: "Say hello",
              response: { text: "Hello there" },
              metadata: {
                case: "text-object"
              },
              metrics: [
                {
                  name: "clarity",
                  rubric: "The answer should be easy to understand.",
                  passingScore: 8
                }
              ]
            });
          });
        });
      `
    });

    const judge = {
      evaluate: vi.fn(async (input) => {
        expect(input.response).toBe("Hello there");

        return {
          summary: "Clear and concise.",
          metrics: [{ name: "clarity", score: 10 as const, rationale: "Very easy to read." }]
        };
      })
    } satisfies Judge;

    const summary = await runPromptjester({ cwd: workspace, judge });
    const result = summary.results[0]?.evaluation;

    expect(summary.passed).toBe(true);
    expect(result?.kind).toBe("single");
    expect(result?.kind === "single" ? result.subjectModel : undefined).toBe("subject-model");
    expect(result?.kind === "single" ? result.metadata : undefined).toEqual({
      case: "text-object",
      suite: "smoke"
    });
  });

  it("applies prompt sampling to arrays of SDK-style text responses", async () => {
    const workspace = await createWorkspace({
      ".gitignore": ".cache/\n",
      "promptjester.config.ts": `
        import { defineConfig } from ${JSON.stringify(publicEntryPath)};

        export default defineConfig({
          defaults: {
            subjectModel: "openai/gpt-4o-mini"
          },
          promptRuns: {
            runs: 3,
            passStrategy: "most"
          }
        });
      `,
      "sdk-sampled.eval.ts": `
        import { describe, test } from ${JSON.stringify(publicEntryPath)};

        describe("sdk sampled response", () => {
          test("accepts arrays of text objects", async ({ evaluate }) => {
            await evaluate({
              prompt: "Explain idempotency in one sentence.",
              response: [
                { text: "Run 1" },
                { text: "Run 2" },
                { text: "Run 3" }
              ],
              metrics: [
                {
                  name: "clarity",
                  rubric: "The answer should be easy to understand.",
                  passingScore: 8
                }
              ]
            });
          });
        });
      `
    });

    const judge = {
      evaluate: vi.fn(async (input) => ({
        summary: `Scored ${input.response}`,
        metrics: [
          {
            name: "clarity",
            score: input.response === "Run 3" ? (6 as const) : (8 as const),
            rationale: "Scored sampled SDK response."
          }
        ]
      }))
    } satisfies Judge;

    const summary = await runPromptjester({ cwd: workspace, judge });
    const evaluation = summary.results[0]?.evaluation;
    const report = formatRunSummary(summary);

    expect(summary.passed).toBe(true);
    expect(evaluation?.kind).toBe("sampled");
    expect(evaluation?.kind === "sampled" ? evaluation.subjectModel : undefined).toBe(
      "openai/gpt-4o-mini"
    );
    expect(evaluation?.kind === "sampled" ? evaluation.passedRuns : undefined).toBe(2);
    expect(report).toContain("2/3 passed");
    expect(report).toContain("strategy most");
  });

  it("benchmarks an array of models from config when runPrompt is used", async () => {
    const workspace = await createWorkspace({
      ".gitignore": ".cache/\n",
      "promptjester.config.ts": `
        import { defineConfig } from ${JSON.stringify(publicEntryPath)};

        export default defineConfig({
          benchmark: {
            models: ["model-a", "model-b"]
          }
        });
      `,
      "benchmark.eval.ts": `
        import { describe, test } from ${JSON.stringify(publicEntryPath)};

        describe("benchmarks", () => {
          test("ranks candidate models", async ({ runPrompt, evaluate }) => {
            const prompt = "Explain retries in one sentence.";
            const response = await runPrompt({ prompt });

            await evaluate({
              prompt,
              response,
              metrics: [
                {
                  name: "clarity",
                  rubric: "The answer should be easy to understand.",
                  passingScore: 8
                }
              ]
            });
          });
        });
      `
    });

    const promptRunner: PromptRunner = {
      run: vi.fn(async () => ({
        kind: "promptjester-prompt-run" as const,
        prompt: "Explain retries in one sentence.",
        runs: 1,
        passStrategy: "every" as const,
        candidates: [
          {
            subjectModel: "model-a",
            response: "Retries repeat the same request if it fails.",
            runIndex: 1
          },
          {
            subjectModel: "model-b",
            response: "Retries rerun a failed operation to recover from temporary errors.",
            runIndex: 1
          }
        ]
      }))
    };
    const judge: Judge = {
      evaluate: vi.fn(async (input) => ({
        summary: `Scored ${input.subjectModel}`,
        metrics: [
          {
            name: "clarity",
            score: input.subjectModel === "model-b" ? (10 as const) : (6 as const),
            rationale: "Ranked for clarity."
          }
        ]
      }))
    };

    const summary = await runPromptjester({
      cwd: workspace,
      benchmark: true,
      judge,
      promptRunner
    });
    const report = formatRunSummary(summary);
    const resultsReport = formatRunSummary(summary, { showResults: true });
    const evaluation = summary.results[0]?.evaluation;

    expect(summary.mode).toBe("benchmark");
    expect(summary.passed).toBe(true);
    expect(evaluation?.kind).toBe("benchmark");
    expect(evaluation?.kind === "benchmark" ? evaluation.winner?.subjectModel : undefined).toBe(
      "model-b"
    );
    expect(
      evaluation?.kind === "benchmark"
        ? evaluation.modelResults.map((result) => result.subjectModel)
        : []
    ).toEqual(["model-b", "model-a"]);
    expect(report).toContain("benchmark winner: model-b");
    expect(report).toContain("✓ model-b");
    expect(report).toContain("✗ model-a");
    expect(report).not.toContain("benchmark results:");
    expect(resultsReport).toContain("benchmark results:");
    expect(resultsReport).toContain("| field");
    expect(resultsReport).toContain("response");
    expect(resultsReport).toContain("Retries repeat the same");
    expect(resultsReport).toContain("request if it fails.");
  });

  it("warns when .cache is not ignored and fails tests that never call evaluate", async () => {
    const workspace = await createWorkspace({
      "missing-eval.eval.ts": `
        import { test } from ${JSON.stringify(publicEntryPath)};

        test("forgets to evaluate", async () => {
          return;
        });
      `
    });

    const summary = await runPromptjester({
      cwd: workspace,
      judge: {
        evaluate: vi.fn()
      }
    });

    expect(summary.passed).toBe(false);
    expect(summary.warnings[0]).toContain("No .gitignore file was found");
    expect(summary.results[0]?.error?.message).toContain("Test did not call evaluate()");
  });

  it("applies config-driven prompt sampling in standard mode", async () => {
    const workspace = await createWorkspace({
      ".gitignore": ".cache/\n",
      "promptjester.config.ts": `
        import { defineConfig } from ${JSON.stringify(publicEntryPath)};

        export default defineConfig({
          defaults: {
            subjectModel: "model-a"
          },
          promptRuns: {
            runs: 5,
            passStrategy: "most"
          }
        });
      `,
      "sampling.eval.ts": `
        import { describe, test } from ${JSON.stringify(publicEntryPath)};

        describe("sampling", () => {
          test("passes when most runs pass", async ({ runPrompt, evaluate }) => {
            const prompt = "Explain cache invalidation in one sentence.";
            const response = await runPrompt({ prompt });

            await evaluate({
              prompt,
              response,
              metrics: [
                {
                  name: "clarity",
                  rubric: "The answer should be easy to understand.",
                  passingScore: 8
                }
              ]
            });
          });
        });
      `
    });

    const promptRunner: PromptRunner = {
      run: vi.fn(async (input, context) => {
        expect(context.config.promptRuns).toEqual({
          runs: 5,
          passStrategy: "most"
        });
        expect(input.runs).toBeUndefined();
        expect(input.passStrategy).toBeUndefined();

        return {
          kind: "promptjester-prompt-run" as const,
          prompt: "Explain cache invalidation in one sentence.",
          runs: 5,
          passStrategy: "most" as const,
          candidates: [
            { subjectModel: "model-a", response: "run 1", runIndex: 1 },
            { subjectModel: "model-a", response: "run 2", runIndex: 2 },
            { subjectModel: "model-a", response: "run 3", runIndex: 3 },
            { subjectModel: "model-a", response: "run 4", runIndex: 4 },
            { subjectModel: "model-a", response: "run 5", runIndex: 5 }
          ]
        };
      })
    };
    const judge: Judge = {
      evaluate: vi.fn(async (input) => ({
        summary: `Scored ${input.response}`,
        metrics: [
          {
            name: "clarity",
            score:
              input.response === "run 1" || input.response === "run 2" || input.response === "run 4"
                ? (8 as const)
                : (6 as const),
            rationale: "Scored for sampling."
          }
        ]
      }))
    };

    const summary = await runPromptjester({ cwd: workspace, judge, promptRunner });
    const evaluation = summary.results[0]?.evaluation;
    const report = formatRunSummary(summary, { showResults: true });

    expect(summary.passed).toBe(true);
    expect(evaluation?.kind).toBe("sampled");
    expect(evaluation?.kind === "sampled" ? evaluation.passedRuns : undefined).toBe(3);
    expect(evaluation?.kind === "sampled" ? evaluation.requiredPassedRuns : undefined).toBe(3);
    expect(report).toContain("strategy most");
    expect(report).toContain("3/5 passed");
    expect(report).toContain("run 4");
  });

  it("lets runPrompt override sampling strategy per call", async () => {
    const workspace = await createWorkspace({
      ".gitignore": ".cache/\n",
      "promptjester.config.ts": `
        import { defineConfig } from ${JSON.stringify(publicEntryPath)};

        export default defineConfig({
          defaults: {
            subjectModel: "model-a"
          },
          promptRuns: {
            runs: 5,
            passStrategy: "every"
          }
        });
      `,
      "override.eval.ts": `
        import { describe, test } from ${JSON.stringify(publicEntryPath)};

        describe("sampling override", () => {
          test("passes when any sampled run passes", async ({ runPrompt, evaluate }) => {
            const prompt = "Explain retries.";
            const response = await runPrompt({
              prompt,
              runs: 3,
              passStrategy: "any"
            });

            await evaluate({
              prompt,
              response,
              metrics: [
                {
                  name: "clarity",
                  rubric: "The answer should be easy to understand.",
                  passingScore: 8
                }
              ]
            });
          });
        });
      `
    });

    const promptRunner: PromptRunner = {
      run: vi.fn(async (input) => {
        expect(input.runs).toBe(3);
        expect(input.passStrategy).toBe("any");

        return {
          kind: "promptjester-prompt-run" as const,
          prompt: "Explain retries.",
          runs: 3,
          passStrategy: "any" as const,
          candidates: [
            { subjectModel: "model-a", response: "run 1", runIndex: 1 },
            { subjectModel: "model-a", response: "run 2", runIndex: 2 },
            { subjectModel: "model-a", response: "run 3", runIndex: 3 }
          ]
        };
      })
    };
    const judge: Judge = {
      evaluate: vi.fn(async (input) => ({
        summary: `Scored ${input.response}`,
        metrics: [
          {
            name: "clarity",
            score: input.response === "run 2" ? (8 as const) : (6 as const),
            rationale: "Scored for override."
          }
        ]
      }))
    };

    const summary = await runPromptjester({ cwd: workspace, judge, promptRunner });
    const evaluation = summary.results[0]?.evaluation;

    expect(summary.passed).toBe(true);
    expect(evaluation?.kind).toBe("sampled");
    expect(evaluation?.kind === "sampled" ? evaluation.passStrategy : undefined).toBe("any");
    expect(evaluation?.kind === "sampled" ? evaluation.passedRuns : undefined).toBe(1);
    expect(evaluation?.kind === "sampled" ? evaluation.requiredPassedRuns : undefined).toBe(1);
  });

  it("aggregates repeated prompt runs per model in benchmark mode", async () => {
    const workspace = await createWorkspace({
      ".gitignore": ".cache/\n",
      "promptjester.config.ts": `
        import { defineConfig } from ${JSON.stringify(publicEntryPath)};

        export default defineConfig({
          benchmark: {
            models: ["model-a", "model-b"]
          },
          promptRuns: {
            runs: 3,
            passStrategy: "most"
          }
        });
      `,
      "benchmark-sampling.eval.ts": `
        import { describe, test } from ${JSON.stringify(publicEntryPath)};

        describe("benchmark sampling", () => {
          test("ranks models by sampled pass rate", async ({ runPrompt, evaluate }) => {
            const prompt = "Explain retries in one sentence.";
            const response = await runPrompt({ prompt });

            await evaluate({
              prompt,
              response,
              metrics: [
                {
                  name: "clarity",
                  rubric: "The answer should be easy to understand.",
                  passingScore: 8
                }
              ]
            });
          });
        });
      `
    });

    const promptRunner: PromptRunner = {
      run: vi.fn(async (_input, context) => {
        expect(context.mode).toBe("benchmark");
        expect(context.config.promptRuns).toEqual({
          runs: 3,
          passStrategy: "most"
        });

        return {
          kind: "promptjester-prompt-run" as const,
          prompt: "Explain retries in one sentence.",
          runs: 3,
          passStrategy: "most" as const,
          candidates: [
            { subjectModel: "model-a", response: "a1", runIndex: 1 },
            { subjectModel: "model-a", response: "a2", runIndex: 2 },
            { subjectModel: "model-a", response: "a3", runIndex: 3 },
            { subjectModel: "model-b", response: "b1", runIndex: 1 },
            { subjectModel: "model-b", response: "b2", runIndex: 2 },
            { subjectModel: "model-b", response: "b3", runIndex: 3 }
          ]
        };
      })
    };
    const judge: Judge = {
      evaluate: vi.fn(async (input) => ({
        summary: `Scored ${input.response}`,
        metrics: [
          {
            name: "clarity",
            score:
              input.response === "a1" || input.response === "a2" || input.response === "b3"
                ? (8 as const)
                : (6 as const),
            rationale: "Scored for benchmark sampling."
          }
        ]
      }))
    };

    const summary = await runPromptjester({
      cwd: workspace,
      benchmark: true,
      judge,
      promptRunner
    });
    const evaluation = summary.results[0]?.evaluation;
    const report = formatRunSummary(summary, { showResults: true });

    expect(summary.passed).toBe(true);
    expect(evaluation?.kind).toBe("benchmark");
    expect(evaluation?.kind === "benchmark" ? evaluation.winner?.subjectModel : undefined).toBe(
      "model-a"
    );
    expect(evaluation?.kind === "benchmark" ? evaluation.modelResults[0]?.kind : undefined).toBe(
      "sampled"
    );
    expect(report).toContain("2/3 passed");
    expect(report).toContain("run 1: a1");
    expect(report).toContain("run 3: b3");
  });

  it("resets regression baselines when the judge prompt version changes", async () => {
    const prompt = "Explain retries briefly.";
    const metrics = [
      {
        name: "clarity",
        rubric: "The answer should be understandable to an engineer.",
        passingScore: 8
      }
    ] as const;

    const workspace = await createWorkspace({
      ".gitignore": ".cache/\n",
      "versioned.eval.ts": `
        import { describe, test } from ${JSON.stringify(publicEntryPath)};

        describe("judge prompt version", () => {
          test("does not compare against older evaluator calibration", async ({ evaluate }) => {
            await evaluate({
              prompt: ${JSON.stringify(prompt)},
              response: "Retries rerun failed operations after transient errors.",
              metrics: ${JSON.stringify(metrics)}
            });
          });
        });
      `
    });

    await mkdir(path.join(workspace, ".cache", "promptjester"), { recursive: true });
    await writeFile(
      path.join(workspace, ".cache", "promptjester", "history.jsonl"),
      `${JSON.stringify({
        runId: "older-run",
        timestamp: "2026-03-20T10:00:00.000Z",
        suiteId: "versioned.eval.ts::judge prompt version",
        suitePath: ["judge prompt version"],
        testId: "versioned.eval.ts::judge prompt version::does not compare against older evaluator calibration",
        testName: "judge prompt version > does not compare against older evaluator calibration",
        filePath: "versioned.eval.ts",
        evaluatorModel: "openai/gpt-4o-mini",
        prompt,
        response: "Retries rerun failed operations after transient errors.",
        promptHash: hashText(prompt),
        metricsHash: hashText(stableSerialize(metrics)),
        metadata: {},
        judgePromptVersion: "v1",
        metrics: [
          {
            name: "clarity",
            rubric: "The answer should be understandable to an engineer.",
            passingScore: 8,
            required: true,
            score: 10,
            rationale: "Very clear.",
            passed: true
          }
        ],
        summary: "Strong response.",
        totalScore: 10,
        maxScore: 10,
        passed: true,
        regression: {
          checked: false,
          passed: true,
          regressedMetrics: []
        }
      })}\n`,
      "utf8"
    );

    const judge: Judge = {
      evaluate: vi.fn().mockResolvedValue({
        summary: "Good enough under the new calibration.",
        metrics: [{ name: "clarity", score: 8 as const, rationale: "Meets the rubric." }]
      })
    };

    const summary = await runPromptjester({ cwd: workspace, judge });
    const evaluation = summary.results[0]?.evaluation;
    const historyContent = await readFile(
      path.join(workspace, ".cache", "promptjester", "history.jsonl"),
      "utf8"
    );

    expect(JUDGE_PROMPT_VERSION).toBe("v4");
    expect(summary.passed).toBe(true);
    expect(evaluation?.kind).toBe("single");
    expect(evaluation?.kind === "single" ? evaluation.regression.checked : undefined).toBe(false);
    expect(historyContent.trim().split("\n")).toHaveLength(2);
  });
});

describe("package metadata", () => {
  it("publishes dist and README without examples", () => {
    expect(pkg.files).toEqual(["dist", "README.md"]);
  });
});
