import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getConfig } from "../config.js";

const execFileAsync = promisify(execFile);

const POWERSHELL_EXE = process.env.POWERSHELL_EXE || "powershell.exe";

/**
 * Prepended to every command. Windows PowerShell 5.1 writes redirected output in
 * the console's OEM code page, which turns non-ASCII text (service display names,
 * event messages, file paths) into mojibake once Node decodes it as UTF-8.
 */
const UTF8_PRELUDE = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ";

export interface PowerShellResult {
  stdout: string;
  stderr: string;
}

export interface PowerShellOptions {
  /** Kill the PowerShell process after this many milliseconds. Defaults to limits.powershellTimeoutMs. */
  timeoutMs?: number;
}

/**
 * Escape a string for safe embedding inside PowerShell single quotes.
 * PowerShell single-quoted strings only need ' doubled to ''.
 */
export function escapePsString(value: string): string {
  return value.replace(/'/g, "''");
}

export async function runPowerShell(command: string, options: PowerShellOptions = {}): Promise<PowerShellResult> {
  const timeoutMs = options.timeoutMs ?? getConfig().limits.powershellTimeoutMs;
  try {
    const { stdout, stderr } = await execFileAsync(POWERSHELL_EXE, [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      UTF8_PRELUDE + command,
    ], {
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
      timeout: timeoutMs,
      encoding: "utf8",
    });
    return { stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err: unknown) {
    const e = err as { killed?: boolean; signal?: string | null };
    if (timeoutMs > 0 && e.killed) {
      throw new Error(`PowerShell command timed out after ${timeoutMs} ms and was terminated.`);
    }
    throw err;
  }
}

export async function runPowerShellChecked(command: string, options?: PowerShellOptions): Promise<string> {
  const { stdout, stderr } = await runPowerShell(command, options);
  if (stderr) throw new Error(stderr);
  return stdout;
}

export async function runPowerShellJson<T = unknown>(command: string, options?: PowerShellOptions): Promise<T> {
  const { stdout, stderr } = await runPowerShell(`${command} | ConvertTo-Json -Depth 5`, options);
  if (stderr && !stdout) throw new Error(stderr);
  if (!stdout) return null as unknown as T;
  return JSON.parse(stdout);
}
