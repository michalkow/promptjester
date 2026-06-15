import { cac } from "cac";

import pkg from "../package.json";
import { printRunSummary } from "./report";
import { runPromptjester } from "./runner";
import { toError } from "./utils";

const cli = cac("promptjester");

function parseModels(value?: string): string[] | undefined {
  if (!value) {
    return undefined;
  }

  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

cli
  .command("run [...globs]", "Run Promptjester evaluation files.")
  .option("--config <path>", "Path to a Promptjester config file.")
  .option("--cwd <path>", "Working directory to run from.")
  .option("--benchmark", "Run in benchmark mode across multiple models.")
  .option(
    "--models <models>",
    "Comma-separated model list for benchmark mode. Overrides benchmark.models from config."
  )
  .option(
    "--show-results",
    "In benchmark mode, display a side-by-side table of model scores and current responses."
  )
  .option(
    "--show-response-comparison",
    "Display the previous and current evaluated responses when a baseline exists."
  )
  .action(async (globs, options) => {
    try {
      const summary = await runPromptjester({
        cwd: options.cwd,
        configPath: options.config,
        globs,
        benchmark: Boolean(options.benchmark),
        benchmarkModels: parseModels(options.models)
      });

      printRunSummary(summary, {
        showResults: Boolean(options.showResults),
        showResponseComparison: Boolean(options.showResponseComparison)
      });
      process.exitCode = summary.passed ? 0 : 1;
    } catch (error) {
      console.error(`Promptjester failed: ${toError(error).message}`);
      process.exitCode = 1;
    }
  });

cli.help();
cli.version(pkg.version);
cli.parse();
