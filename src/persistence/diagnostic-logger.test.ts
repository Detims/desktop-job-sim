import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiagnosticLogger } from "./diagnostic-logger.js";

const temporaryDirectories: string[] = [];

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "desktop-pet-log-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("DiagnosticLogger", () => {
  it("creates the log directory and writes the supplied event fields", () => {
    const path = join(fixture(), "diagnostics", "diagnostics.jsonl");
    new DiagnosticLogger(path).write("error", "database.test", "Save failed.");
    const record = JSON.parse(readFileSync(path, "utf8"));
    expect(record).toEqual({
      timestamp: expect.any(String),
      severity: "error",
      eventCode: "database.test",
      message: "Save failed.",
    });
  });

  it("keeps one previous log", () => {
    const path = join(fixture(), "diagnostics.jsonl");
    const logger = new DiagnosticLogger(path, 170);
    for (let index = 0; index < 4; index += 1) {
      logger.write("info", "test." + index, "A diagnostic record.");
    }
    expect(readFileSync(path, "utf8")).toContain("test.3");
    expect(readFileSync(path + ".1", "utf8")).toContain("test.2");
    expect(existsSync(path + ".2")).toBe(false);
  });

  it("does not throw if its destination is unavailable", () => {
    const blocked = join(fixture(), "file");
    writeFileSync(blocked, "");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const logger = new DiagnosticLogger(join(blocked, "diagnostics.jsonl"));
    expect(() => logger.write("error", "database.test", "Save failed.")).not.toThrow();
    expect(error).toHaveBeenCalledWith("Unable to write the local diagnostic log.", "database.test");
  });
});
