import { defineConfig } from "promptjester";

export default defineConfig({
  benchmark: {
    models: ["openai/gpt-4o-mini", "anthropic/claude-3.5-sonnet"]
  },
  evaluator: {
    model: "openai/gpt-4o-mini"
  }
});
