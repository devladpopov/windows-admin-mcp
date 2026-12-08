import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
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

    it("services_bulk refuses a pattern that matches a blocklisted service", async () => {
      const result = await call("services_bulk", { namePattern: "TrustedInstaller", action: "Stop" });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /BLOCKED/);
      assert.equal(listPending().length, 0);
    });
  });
}
