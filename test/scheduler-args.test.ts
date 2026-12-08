import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { formatDaysOfWeek, isValidDaysOfWeek } from "../src/modules/scheduler/args.js";

describe("scheduler args: daysOfWeek", () => {
  it("formats a single day as a quoted PowerShell array", () => {
    assert.equal(formatDaysOfWeek("Monday"), "@('Monday')");
  });

  it("formats a comma-separated list, trimming spaces", () => {
    assert.equal(formatDaysOfWeek("Monday, Wednesday ,Friday"), "@('Monday','Wednesday','Friday')");
  });

  it("normalizes case to the canonical DayOfWeek name", () => {
    assert.equal(formatDaysOfWeek("monday,FRIDAY"), "@('Monday','Friday')");
  });

  it("removes duplicate days", () => {
    assert.equal(formatDaysOfWeek("Monday,monday"), "@('Monday')");
  });

  const rejected = [
    "",
    " ",
    "Funday",
    "Monday;",
    "Monday; Write-Output pwned",
    "Monday,$(Write-Output pwned)",
    "Monday`nWrite-Output pwned",
    "Monday' ; Write-Output 'x",
    "Monday,,Friday",
    "Mon",
  ];
  for (const value of rejected) {
    it(`rejects ${JSON.stringify(value)}`, () => {
      assert.equal(isValidDaysOfWeek(value), false);
      assert.throws(() => formatDaysOfWeek(value), /Invalid daysOfWeek/);
    });
  }

  if (process.platform === "win32") {
    it("produces a single PowerShell statement (parsed, not executed)", () => {
      const fragment = formatDaysOfWeek("Monday,Wednesday");
      const command = `New-ScheduledTaskTrigger -Weekly -At '09:00' -DaysOfWeek ${fragment}`;
      const script =
        "$errs=$null; $ast=[System.Management.Automation.Language.Parser]::ParseInput($env:WAM_TEST_CMD,[ref]$null,[ref]$errs); " +
        "Write-Output ($ast.EndBlock.Statements.Count.ToString() + ':' + $errs.Count)";
      const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
        env: { ...process.env, WAM_TEST_CMD: command },
        encoding: "utf8",
      }).trim();
      assert.equal(out, "1:0");
    });
  }
});
