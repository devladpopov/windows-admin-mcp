import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../src/config.js";
import { readAuditLog } from "../src/audit.js";
import { registerServicesModule } from "../src/modules/services/index.js";
import { registerSchedulerModule } from "../src/modules/scheduler/index.js";

// Every call targets an object that does not exist, so nothing on the machine
// changes; the call fails and the failure must still be audited.
if (process.platform === "win32") {
  describe("state-changing tools write an audit entry", () => {
    let client: Client;
    const missingTask = { taskName: "wam-test-no-such-task", taskPath: "\\wam-test\\" };
    const missingService = { name: "wam_test_no_such_service" };

    before(async () => {
      loadConfig();
      const server = new McpServer({ name: "test", version: "0.0.0" });
      registerServicesModule(server);
      registerSchedulerModule(server);
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      client = new Client({ name: "test-client", version: "0.0.0" });
      await client.connect(clientTransport);
    });

    after(async () => {
      await client.close();
    });

    const cases: Array<[string, Record<string, unknown>]> = [
      ["services_start", missingService],
      ["services_set_startup", { ...missingService, startupType: "Manual" }],
      ["scheduler_enable", missingTask],
      ["scheduler_disable", missingTask],
      ["scheduler_run", missingTask],
    ];

    for (const [tool, args] of cases) {
      it(`${tool} audits a failed call`, async () => {
        const startedAt = new Date().toISOString();
        const result = (await client.callTool({ name: tool, arguments: args })) as { isError?: boolean };
        assert.equal(result.isError, true);
        const entry = readAuditLog(20).reverse().find((e) => e.tool === tool && e.timestamp >= startedAt);
        assert.ok(entry, `no audit entry for ${tool}`);
        assert.equal(entry!.result, "error");
        assert.deepEqual(entry!.params, args);
      });
    }
  });
}
