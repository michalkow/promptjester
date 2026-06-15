import { mkdir, readFile, appendFile } from "node:fs/promises";
import path from "node:path";

import type { HistoryRecord } from "./types";

function historyKey(record: HistoryRecord): string {
  return [
    record.testId,
    record.subjectModel ?? "",
    record.evaluatorModel,
    record.promptHash,
    record.metricsHash,
    record.judgePromptVersion ?? ""
  ].join("::");
}

function isCacheIgnored(gitignoreContent: string): boolean {
  return gitignoreContent
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .some((line) =>
      [
        ".cache",
        ".cache/",
        "**/.cache",
        "**/.cache/",
        "*/.cache",
        "*/.cache/",
        ".cache/*"
      ].includes(line)
    );
}

export class HistoryStore {
  private readonly recordsByKey = new Map<string, HistoryRecord>();
  private initialized = false;
  readonly dirPath: string;
  readonly filePath: string;

  constructor(cwd: string, storageDir: string) {
    this.dirPath = path.resolve(cwd, storageDir);
    this.filePath = path.join(this.dirPath, "history.jsonl");
  }

  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    try {
      const content = await readFile(this.filePath, "utf8");

      for (const line of content.split(/\r?\n/)) {
        if (!line.trim()) {
          continue;
        }

        const record = JSON.parse(line) as HistoryRecord;

        if (record.passed) {
          this.recordsByKey.set(historyKey(record), record);
        }
      }
    } catch (error) {
      const nodeError = error as NodeJS.ErrnoException;
      if (nodeError.code !== "ENOENT") {
        throw error;
      }
    }

    this.initialized = true;
  }

  getLastPassingRecord(key: string): HistoryRecord | undefined {
    return this.recordsByKey.get(key);
  }

  async append(record: HistoryRecord): Promise<void> {
    await mkdir(this.dirPath, { recursive: true });
    await appendFile(this.filePath, `${JSON.stringify(record)}\n`, "utf8");

    if (record.passed) {
      this.recordsByKey.set(historyKey(record), record);
    }
  }
}

export function buildHistoryLookupKey(input: {
  testId: string;
  subjectModel?: string;
  evaluatorModel: string;
  promptHash: string;
  metricsHash: string;
  judgePromptVersion: string;
}): string {
  return [
    input.testId,
    input.subjectModel ?? "",
    input.evaluatorModel,
    input.promptHash,
    input.metricsHash,
    input.judgePromptVersion
  ].join("::");
}

export async function getCacheWarning(
  cwd: string,
  storageDir: string
): Promise<string | undefined> {
  if (!storageDir.startsWith(".cache")) {
    return undefined;
  }

  const gitignorePath = path.join(cwd, ".gitignore");

  try {
    const gitignore = await readFile(gitignorePath, "utf8");

    if (isCacheIgnored(gitignore)) {
      return undefined;
    }
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;

    if (nodeError.code !== "ENOENT") {
      throw error;
    }

    return `No .gitignore file was found in ${cwd}. Promptjester stores history in ${storageDir}.`;
  }

  return `Storage directory ${storageDir} is not ignored by ${gitignorePath}. Override storage.dir if you want a different cache location.`;
}
