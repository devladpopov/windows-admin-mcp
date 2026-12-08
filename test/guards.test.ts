import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig, getConfig } from "../src/config.js";
import { listPending, cancelPending } from "../src/safety.js";
import { registerDiagnosticsModule } from "../src/modules/diagnostics/index.js";
import { registerProcessesModule } from "../src/modules/processes/index.js";

type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

// These tests only read system state. Every mutating path either stops at a guard
// or at the confirmation step (requireConfirmation is on by default), and any
// confirmation created here is cancelled in after().
if (process.platform === "win32") {
  describe("safety guards over MCP", () => {
    let client: Client;

    before(async () => {
      loadConfig();
      assert.equal(getConfig().safety.requireConfirmation, true);
      const server = new McpServer({ name: "test", version: "0.0.0" });
      registerDiagnosticsModule(server);
      registerProcessesModule(server);
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      client = new Client({ name: "test-client", version: "0.0.0" });
      await client.connect(clientTransport);
    });

    after(async () => {
      for (const p of listPending()) cancelPending(p.id);
      await client.close();
      loadConfig();
    });

    const call = async (name: string, args: Record<string, unknown>) =>
      (await client.callTool({ name, arguments: args })) as ToolResult;

    it("processes_kill by PID checks the blocklist (lsass)", async () => {
      const lsassPid = Number(
        execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(Get-Process -Name lsass).Id"], { encoding: "utf8" }).trim()
      );
      assert.ok(lsassPid > 0);
      const result = await call("processes_kill", { pid: lsassPid });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /BLOCKED/);
      assert.equal(listPending().length, 0);
    });

    it("processes_kill by wildcard name checks every matched process against the blocklist", async () => {
      const result = await call("processes_kill", { name: "lsas*" });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /BLOCKED/);
      assert.equal(listPending().length, 0);
    });

    describe("with two helper processes", () => {
      const helpers: ChildProcess[] = [];

      before(async () => {
        for (let i = 0; i < 2; i++) {
          helpers.push(spawn("ping.exe", ["-n", "120", "127.0.0.1"], { stdio: "ignore", windowsHide: true }));
        }
        await new Promise((r) => setTimeout(r, 500));
      });

      after(() => {
        for (const h of helpers) h.kill();
      });

      it("processes_kill enforces limits.maxProcessesToKill", async () => {
        const original = getConfig().limits.maxProcessesToKill;
        getConfig().limits.maxProcessesToKill = 1;
        try {
          const result = await call("processes_kill", { name: "PING" });
          assert.equal(result.isError, true);
          assert.match(result.content[0].text, /maxProcessesToKill/);
          assert.equal(listPending().length, 0);
        } finally {
          getConfig().limits.maxProcessesToKill = original;
        }
      });

      it("processes_kill by name lists the resolved PIDs in the confirmation preview", async () => {
        const result = await call("processes_kill", { name: "PING" });
        assert.notEqual(result.isError, true);
        const body = JSON.parse(result.content[0].text);
        assert.ok(body.confirmationId);
        for (const h of helpers) assert.match(body.preview, new RegExp(`\\b${h.pid}\\b`));
        cancelPending(body.confirmationId);
      });
    });

    it("services_bulk refuses a pattern that matches a blocklisted service", async () => {
      const result = await call("services_bulk", { namePattern: "TrustedInstaller", action: "Stop" });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /BLOCKED/);
      assert.equal(listPending().length, 0);
    });
  });
}
