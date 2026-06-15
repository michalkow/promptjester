# Examples

These examples live in the git repository only. They are not included in the published npm package.

## Examples

- `basic/`: a minimal eval that passes a plain string response into `evaluate(...)`
- `vercel-ai/`: evals that show both a direct Vercel AI SDK `generateText(...)` result and a sampled `runPrompt(...)` flow
- `benchmark/`: a small benchmark suite that uses `runPrompt(...)` across concise explanation, summarization, structured JSON, and customer-rewrite tasks

## Run them

From the repo root:

```bash
pnpm install
pnpm build
pnpm example:basic
pnpm example:vercel-ai
pnpm example:benchmark
```
