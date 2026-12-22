import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";

type Severity = "error" | "info" | "warning";

export class DiagnosticLogger {
  constructor(private readonly filePath: string, private readonly maxBytes = 1024 * 1024) {}

  write(severity: Severity, eventCode: string, message: string): void {
    const line = JSON.stringify({
      timestamp: new Date().toISOString(),
      severity,
      eventCode,
      message,
    }) + "\n";

    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const size = statSync(this.filePath, { throwIfNoEntry: false })?.size ?? 0;
      if (size > 0 && size + Buffer.byteLength(line) > this.maxBytes) {
        renameSync(this.filePath, this.filePath + ".1");
      }
      appendFileSync(this.filePath, line, "utf8");
    } catch {
      console.error("Unable to write the local diagnostic log.", eventCode);
    }
  }
}
