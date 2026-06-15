---
name: promptjester
description: Use this skill when creating, editing, reviewing, or running Promptjester evals in TypeScript projects. It covers writing promptjester.config.ts, authoring *.eval.ts files with describe/test, using runPrompt(...) and evaluate(...), defining 0-10 metrics and thresholds, configuring benchmark model arrays and prompt sampling, understanding local history and regression behavior, and using CLI flags such as --benchmark and --show-response-comparison.
---

# Promptjester

Use this skill when the task involves Promptjester configuration, eval authoring, regression debugging, examples, or CLI usage.

If you need exact current repo examples, read:

- `../../README.md`
- `../../examples/basic/basic.eval.ts`
- `../../examples/vercel-ai/vercel-ai.eval.ts`
- `../../examples/benchmark/benchmark.eval.ts`

## Workflow

1. Check for `promptjester.config.ts` at the repo root.
2. Find existing `*.eval.ts` files and match the local style before adding new ones.
3. Prefer `runPrompt(...)` when Promptjester should own model execution.
4. Call `await evaluate(...)` exactly once per test.
5. Run the narrowest relevant verification after edits.

## Authoring Rules

- Import `describe` and `test` from `promptjester`.
- Tests are async-friendly and receive `{ runPrompt, evaluate }`.
- `runPrompt(...)` is the preferred path for model execution.
- `runPrompt({ prompt, runs, passStrategy })` can sample multiple responses from the same model.
- Pass strategies are:
  - `every`
  - `any`
  - `most`
- `evaluate(...)` requires:
  - `prompt`
  - `response`
  - `metrics`
- `response` can be:
  - the result of `runPrompt(...)`
  - a plain string
  - an object with a `text` field, such as a Vercel AI SDK `generateText(...)` result
- Benchmark mode requires `response` to come from `runPrompt(...)`.
- `metrics` should usually be small and concrete:
  - one behavior per metric
  - a clear rubric
  - `passingScore` on the integer `0-10` scale
- `required` defaults to `true`; set `required: false` only when a metric should not gate pass/fail.
- Include `subjectModel` when the evaluated model identity matters for history and regression tracking.

## Config Defaults

- Evaluator provider: `openrouter`
- Evaluator API key env var: `OPENROUTER_API_KEY`
- Eval file discovery: `["**/*.eval.ts"]`
- Benchmark models: `benchmark.models`
- Prompt sampling defaults: `promptRuns`
- Local history dir: `.cache/promptjester`

Promptjester stores append-only history in `.cache/promptjester/history.jsonl`. Do not add or edit `.gitignore` automatically just because Promptjester uses `.cache/`.

## Evaluator Behavior

- Promptjester owns the judge system prompt.
- Users define structured metrics; they do not pass a raw judge prompt.
- The evaluator runs through OpenRouter using deterministic-friendly settings:
  - `temperature: 0`
  - `presencePenalty: 0`
  - `frequencyPenalty: 0`
  - `seed: 0`
- Deterministic settings reduce variance, but hosted models can still show some non-determinism.

## CLI

- Run all evals: `promptjester run`
- Run benchmark mode: `promptjester run --benchmark`
- Override benchmark models: `promptjester run --benchmark --models model-a,model-b`
- Show side-by-side benchmark outputs: `promptjester run --benchmark --show-results`
- Run a subset: `promptjester run "evals/**/*.eval.ts"`
- Show previous and current stored responses when a baseline exists: `promptjester run --show-response-comparison`

By default, terminal output stays compact. Full response comparison is opt-in because long outputs are noisy.

## Regression Model

Promptjester compares a run with the last passing baseline for the same:

- test identity
- subject model
- evaluator model
- prompt hash
- metrics hash

If the prompt text or metrics change, the baseline resets automatically.

In benchmark mode, Promptjester evaluates every configured model separately and ranks them by score. The benchmark test passes when at least one model passes the required metrics.

If `promptRuns.runs > 1`, Promptjester samples multiple responses per model and computes pass/fail with `every`, `any`, or `most`.

## Good Pattern

```ts
import { describe, test } from "promptjester";

describe("support bot", () => {
  test("stays helpful", async ({ runPrompt, evaluate }) => {
    const prompt = "My package is late.";
    const response = await runPrompt({ prompt });

    await evaluate({
      prompt,
      response,
      metrics: [
        {
          name: "helpfulness",
          rubric: "The answer should give the user a concrete next step.",
          passingScore: 8
        },
        {
          name: "tone",
          rubric: "The answer should stay calm and professional.",
          passingScore: 8
        }
      ]
    });
  });
});
```

## Review Checklist

- Benchmark mode uses `runPrompt(...)` instead of a manual response.
- The test calls `evaluate(...)` exactly once.
- The prompt and metrics are non-empty.
- Metric names are unique.
- Thresholds are integers from `0` to `10`.
- The response shape is either `runPrompt(...)`, `string`, or `{ text: string }`.
- New examples and docs match the current CLI and config behavior.
