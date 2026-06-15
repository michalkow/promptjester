import { defineConfig } from "promptjester";

export default defineConfig({
  evaluator: {
    model: "openai/gpt-4o-mini"
  },
  defaults: {
    subjectModel: "openai/gpt-4o-mini"
  },
  promptRuns: {
    runs: 3,
    passStrategy: "most"
  }
});
