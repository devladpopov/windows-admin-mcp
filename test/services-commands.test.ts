import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bulkServiceCommand, setStartupCommand, startupReadbackCommand } from "../src/modules/services/commands.js";
import { runPowerShellJson } from "../src/utils/powershell.js";

describe("services command builders", () => {
  describe("bulkServiceCommand", () => {
    it("never passes -Force to Start-Service (it has no such parameter)", () => {
      assert.equal(bulkServiceCommand("Start", "Spooler", true), "Start-Service -Name 'Spooler' -ErrorAction Stop");
      assert.equal(bulkServiceCommand("Start", "Spooler", false), "Start-Service -Name 'Spooler' -ErrorAction Stop");
    });

    it("passes -Force to Stop/Restart only when requested", () => {
      assert.equal(bulkServiceCommand("Stop", "Spooler", false), "Stop-Service -Name 'Spooler' -ErrorAction Stop");
      assert.equal(bulkServiceCommand("Stop", "Spooler", true), "Stop-Service -Name 'Spooler' -Force -ErrorAction Stop");
      assert.equal(bulkServiceCommand("Restart", "Spooler", true), "Restart-Service -Name 'Spooler' -Force -ErrorAction Stop");
    });

    it("escapes the service name", () => {
      assert.equal(bulkServiceCommand("Stop", "a'b", false), "Stop-Service -Name 'a''b' -ErrorAction Stop");
    });
  });

  describe("setStartupCommand", () => {
    it("uses Set-Service for startup types every PowerShell version supports", () => {
      assert.equal(setStartupCommand("Spooler", "Manual"), "Set-Service -Name 'Spooler' -StartupType 'Manual'");
    });

    it("uses sc.exe for AutomaticDelayedStart, which Windows PowerShell 5.1 does not accept", () => {
      const cmd = setStartupCommand("Spooler", "AutomaticDelayedStart");
      assert.match(cmd, /sc\.exe config 'Spooler' start= delayed-auto/);
      assert.match(cmd, /\$LASTEXITCODE -ne 0/);
      assert.doesNotMatch(cmd, /Set-Service/);
    });

    it("reads back the delayed-start flag from the service's registry key", () => {
      const expected = "('HKLM:" + "\\SYSTEM\\CurrentControlSet\\Services\\" + "' + $_.Name)";
      assert.ok(startupReadbackCommand("Spooler").includes(expected), startupReadbackCommand("Spooler"));
    });

    if (process.platform === "win32") {
      it("readback runs and returns StartType and DelayedAutoStart (read-only)", async () => {
        const r = await runPowerShellJson<{ Name: string; DelayedAutoStart: boolean }>(startupReadbackCommand("Spooler"));
        assert.equal(r.Name, "Spooler");
        assert.equal(typeof r.DelayedAutoStart, "boolean");
      });
    }

    it("escapes the service name for sc.exe too", () => {
      assert.match(setStartupCommand("a'b", "AutomaticDelayedStart"), /sc\.exe config 'a''b' start= delayed-auto/);
    });
  });
});
