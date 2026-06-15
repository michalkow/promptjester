import path from "node:path";
import pc from "picocolors";

import type {
  ModelEvaluationResult,
  RunSummary,
  SampledEvaluationResult,
  SingleEvaluationResult,
  TestRunResult
} from "./types";

export interface ReportOptions {
  showResponseComparison?: boolean;
  showResults?: boolean;
}

function statusSymbol(passed: boolean): string {
  return passed ? pc.green("✓") : pc.red("✗");
}

function formatScore(value: number): string {
  return Number.isInteger(value) ? `${value}` : value.toFixed(1);
}

function metricLines(evaluation: SingleEvaluationResult, indent: string): string[] {
  return evaluation.metrics.map((metric) => {
    const status = metric.passed ? pc.green("pass") : pc.red("fail");
    const baseline =
      metric.baselineScore !== undefined ? `, baseline ${metric.baselineScore}/10` : "";
    const regression = metric.regressed ? pc.red(", regressed") : "";

    return `${indent}${metric.name}: ${metric.score}/10 (min ${metric.passingScore}) ${status}${baseline}${regression}`;
  });
}

function responseComparisonLines(
  evaluation: SingleEvaluationResult,
  indent: string
): string[] {
  const baselineResponse = evaluation.regression.baselineResponse;

  if (!baselineResponse) {
    return [];
  }

  const baselineLabel = evaluation.regression.baselineTimestamp
    ? `previous response (${evaluation.regression.baselineTimestamp})`
    : "previous response";

  return [
    `${indent}response comparison:`,
    `${indent}  ${pc.dim(baselineLabel)}`,
    ...baselineResponse.split(/\r?\n/).map((line) => `${indent}    ${line}`),
    `${indent}  ${pc.dim("current response")}`,
    ...evaluation.response.split(/\r?\n/).map((line) => `${indent}    ${line}`)
  ];
}

function singleEvaluationLines(
  evaluation: SingleEvaluationResult,
  indent: string,
  options: ReportOptions
): string[] {
  const lines = [
    `${indent}model: ${evaluation.subjectModel ?? "<unknown>"} (${evaluation.totalScore}/${evaluation.maxScore})`,
    ...metricLines(evaluation, `${indent}  `),
    `${indent}  summary: ${evaluation.summary}`
  ];

  if (evaluation.regression.checked && !evaluation.regression.passed) {
    lines.push(
      `${indent}  ${pc.red("regression")}: ${evaluation.regression.regressedMetrics.join(", ")}`
    );
  }

  if (options.showResponseComparison) {
    lines.push(...responseComparisonLines(evaluation, `${indent}  `));
  }

  return lines;
}

function sampledEvaluationLines(
  evaluation: SampledEvaluationResult,
  indent: string,
  options: ReportOptions
): string[] {
  const lines = [
    `${indent}model: ${evaluation.subjectModel ?? "<unknown>"} (${evaluation.passedRuns}/${evaluation.runs} passed, strategy ${evaluation.passStrategy}, avg ${formatScore(evaluation.averageTotalScore)}/${evaluation.maxScore})`,
    `${indent}  summary: ${evaluation.summary}`
  ];

  for (const attempt of evaluation.attemptResults) {
    const label = attempt.promptRunIndex ? `run ${attempt.promptRunIndex}` : "run";
    lines.push(
      `${indent}  ${statusSymbol(attempt.passed)} ${label} (${attempt.totalScore}/${attempt.maxScore})`
    );
    lines.push(...metricLines(attempt, `${indent}    `));
    lines.push(`${indent}    summary: ${attempt.summary}`);

    if (attempt.regression.checked && !attempt.regression.passed) {
      lines.push(
        `${indent}    ${pc.red("regression")}: ${attempt.regression.regressedMetrics.join(", ")}`
      );
    }

    if (options.showResponseComparison) {
      lines.push(...responseComparisonLines(attempt, `${indent}    `));
    }
  }

  return lines;
}

function modelResultSummary(result: ModelEvaluationResult): string {
  if (result.kind === "sampled") {
    return `${result.passedRuns}/${result.runs} passed, strategy ${result.passStrategy}, avg ${formatScore(result.averageTotalScore)}/${result.maxScore}`;
  }

  return `${result.totalScore}/${result.maxScore}`;
}

function benchmarkLines(result: TestRunResult, options: ReportOptions): string[] {
  if (!result.evaluation || result.evaluation.kind !== "benchmark") {
    return [];
  }

  const lines = [];

  if (result.evaluation.winner) {
    lines.push(
      `    benchmark winner: ${result.evaluation.winner.subjectModel ?? "<unknown>"} (${modelResultSummary(result.evaluation.winner)})`
    );
  }

  for (const modelResult of result.evaluation.modelResults) {
    lines.push(
      `    ${statusSymbol(modelResult.passed)} ${modelResult.subjectModel ?? "<unknown>"} (${modelResultSummary(modelResult)})`
    );

    if (modelResult.kind === "sampled") {
      lines.push(`      summary: ${modelResult.summary}`);

      for (const attempt of modelResult.attemptResults) {
        const label = attempt.promptRunIndex ? `run ${attempt.promptRunIndex}` : "run";
        lines.push(
          `      ${statusSymbol(attempt.passed)} ${label} (${attempt.totalScore}/${attempt.maxScore})`
        );
        lines.push(...metricLines(attempt, "        "));
        lines.push(`        summary: ${attempt.summary}`);

        if (attempt.regression.checked && !attempt.regression.passed) {
          lines.push(
            `        ${pc.red("regression")}: ${attempt.regression.regressedMetrics.join(", ")}`
          );
        }

        if (options.showResponseComparison) {
          lines.push(...responseComparisonLines(attempt, "        "));
        }
      }

      continue;
    }

    lines.push(...metricLines(modelResult, "      "));
    lines.push(`      summary: ${modelResult.summary}`);

    if (modelResult.regression.checked && !modelResult.regression.passed) {
      lines.push(
        `      ${pc.red("regression")}: ${modelResult.regression.regressedMetrics.join(", ")}`
      );
    }

    if (options.showResponseComparison) {
      lines.push(...responseComparisonLines(modelResult, "      "));
    }
  }

  if (options.showResults) {
    lines.push("    benchmark results:");
    lines.push(...benchmarkResultsTable(result.evaluation.modelResults, "      "));
  }

  return lines;
}

function pad(value: string, width: number): string {
  return value.padEnd(width, " ");
}

function wrapText(value: string, width: number): string[] {
  if (!value) {
    return [""];
  }

  const wrapped: string[] = [];

  for (const sourceLine of value.split(/\r?\n/)) {
    if (!sourceLine) {
      wrapped.push("");
      continue;
    }

    let current = "";

    for (const word of sourceLine.split(/\s+/)) {
      if (!word) {
        continue;
      }

      if (word.length > width) {
        if (current) {
          wrapped.push(current);
          current = "";
        }

        for (let index = 0; index < word.length; index += width) {
          wrapped.push(word.slice(index, index + width));
        }

        continue;
      }

      const candidate = current ? `${current} ${word}` : word;

      if (candidate.length <= width) {
        current = candidate;
        continue;
      }

      wrapped.push(current);
      current = word;
    }

    if (current) {
      wrapped.push(current);
    }
  }

  return wrapped.length ? wrapped : [""];
}

function tableSeparator(widths: number[]): string {
  return `+${widths.map((width) => "-".repeat(width + 2)).join("+")}+`;
}

function tableRow(cells: string[], widths: number[]): string {
  return `| ${cells.map((cell, index) => pad(cell, widths[index] ?? 0)).join(" | ")} |`;
}

function tableMultiRow(label: string, values: string[], widths: number[]): string[] {
  const wrappedValues = values.map((value, index) => wrapText(value, widths[index + 1] ?? 20));
  const labelLines = wrapText(label, widths[0] ?? 8);
  const height = Math.max(labelLines.length, ...wrappedValues.map((lines) => lines.length));
  const lines: string[] = [];

  for (let lineIndex = 0; lineIndex < height; lineIndex += 1) {
    lines.push(
      tableRow(
        [
          labelLines[lineIndex] ?? "",
          ...wrappedValues.map((lines) => lines[lineIndex] ?? "")
        ],
        widths
      )
    );
  }

  return lines;
}

function benchmarkResultsTable(
  modelResults: ModelEvaluationResult[],
  indent: string
): string[] {
  if (!modelResults.length) {
    return [];
  }

  const labelWidth = 8;
  const modelColumnWidths = modelResults.map((result) => {
    const scoreLabel =
      result.kind === "sampled"
        ? `${result.passedRuns}/${result.runs} ${result.passed ? "pass" : "fail"} (${result.passStrategy}, avg ${formatScore(result.averageTotalScore)}/${result.maxScore})`
        : `${result.totalScore}/${result.maxScore} ${result.passed ? "pass" : "fail"}`;
    return Math.min(
      Math.max((result.subjectModel ?? "<unknown>").length, scoreLabel.length, 24),
      48
    );
  });
  const widths = [labelWidth, ...modelColumnWidths];
  const separator = tableSeparator(widths);
  const header = tableRow(["field", ...modelResults.map((result) => result.subjectModel ?? "<unknown>")], widths);
  const scoreRow = tableRow(
    [
      "score",
      ...modelResults.map((result) =>
        result.kind === "sampled"
          ? `${result.passedRuns}/${result.runs} ${result.passed ? "pass" : "fail"} (${result.passStrategy}, avg ${formatScore(result.averageTotalScore)}/${result.maxScore})`
          : `${result.totalScore}/${result.maxScore} ${result.passed ? "pass" : "fail"}`
      )
    ],
    widths
  );
  const responseRows = tableMultiRow(
    "response",
    modelResults.map((result) =>
      result.kind === "sampled"
        ? result.attemptResults
            .map((attempt) => `run ${attempt.promptRunIndex ?? "?"}: ${attempt.response}`)
            .join("\n")
        : result.response
    ),
    widths
  );

  return [
    `${indent}${separator}`,
    `${indent}${header}`,
    `${indent}${separator}`,
    `${indent}${scoreRow}`,
    `${indent}${separator}`,
    ...responseRows.map((line) => `${indent}${line}`),
    `${indent}${separator}`
  ];
}

function resultLines(result: TestRunResult, cwd: string, options: ReportOptions): string[] {
  const relativeFile = path.relative(cwd, result.test.filePath);
  const suiteLabel = result.test.suitePath.length ? result.test.suitePath.join(" > ") : relativeFile;
  const lines = [`${pc.bold(suiteLabel)}`, `  ${statusSymbol(result.passed)} ${result.test.name}`];

  if (result.error) {
    lines.push(`    ${pc.red(result.error.message)}`);
    return lines;
  }

  if (!result.evaluation) {
    return lines;
  }

  if (result.evaluation.kind === "single") {
    lines.push(...singleEvaluationLines(result.evaluation, "    ", options));
    return lines;
  }

  if (result.evaluation.kind === "sampled") {
    lines.push(...sampledEvaluationLines(result.evaluation, "    ", options));
    return lines;
  }

  lines.push(...benchmarkLines(result, options));
  return lines;
}

export function formatRunSummary(summary: RunSummary, options: ReportOptions = {}): string {
  const lines: string[] = [];

  for (const warning of summary.warnings) {
    lines.push(pc.yellow(`Warning: ${warning}`));
  }

  if (summary.warnings.length) {
    lines.push("");
  }

  lines.push(pc.dim(`mode: ${summary.mode}`));

  if (summary.mode === "benchmark" && summary.benchmarkModels.length) {
    lines.push(pc.dim(`benchmark models: ${summary.benchmarkModels.join(", ")}`));
  }

  if (summary.results.length) {
    lines.push("");
  }

  for (const result of summary.results) {
    lines.push(...resultLines(result, summary.cwd, options));
    lines.push("");
  }

  const passed = summary.results.filter((result) => result.passed).length;
  const failed = summary.results.length - passed;
  const status = summary.passed ? pc.green("PASS") : pc.red("FAIL");

  lines.push(`${status} ${passed} passed, ${failed} failed, ${summary.results.length} total`);

  return lines.join("\n").trimEnd();
}

export function printRunSummary(summary: RunSummary, options: ReportOptions = {}): void {
  console.log(formatRunSummary(summary, options));
}
