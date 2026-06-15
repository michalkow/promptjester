import { defineConfig } from "promptjester";

export default defineConfig({
  evaluator: {
    model: "openai/gpt-4o-mini"
  },
  defaults: {
    subjectModel: "demo/static-string-model"
  }
});
