import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../src/config.js";
import { listPending, cancelPending } from "../src/safety.js";
import { registerSchedulerModule } from "../src/modules/scheduler/index.js";

const TEST_TASK_PATH = "\\wam-test\\";

// None of these tests runs PowerShell: invalid input is rejected by the schema,
// and valid input stops at the confirmation step (requireConfirmation defaults to true).
describe("scheduler_create over MCP", () => {
  let client: Client;

  before(async () => {
    loadConfig();
    const server = new McpServer({ name: "test", version: "0.0.0" });
    registerSchedulerModule(server);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "test-client", version: "0.0.0" });
    await client.connect(clientTransport);
  });

  after(async () => {
    for (const p of listPending()) cancelPending(p.id);
    await client.close();
    // Safety net: if a regression ever lets the call through, remove the task it created.
    if (process.platform === "win32") {
      execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        `Get-ScheduledTask -TaskName 'wam-test-task' -TaskPath '${TEST_TASK_PATH}' -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false; exit 0`]);
    }
  });

  const base = { taskName: "wam-test-task", taskPath: TEST_TASK_PATH, execute: "notepad.exe", triggerType: "Weekly", triggerTime: "09:00" };

  it("rejects daysOfWeek containing anything other than day names", async () => {
    const result = await client.callTool({
      name: "scheduler_create",
      arguments: { ...base, daysOfWeek: "Monday; Write-Output pwned" },
    }).catch((e: Error) => ({ isError: true, content: [{ type: "text", text: e.message }] }));
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /daysOfWeek/);
    assert.equal(listPending().length, 0);
  });

  it("requires confirmation instead of creating the task immediately", async () => {
    const result = await client.callTool({
      name: "scheduler_create",
      arguments: { ...base, daysOfWeek: "monday,friday", runLevel: "Highest" },
    });
    assert.notEqual(result.isError, true);
    const body = JSON.parse((result.content as Array<{ text: string }>)[0].text);
    assert.equal(body.action, "scheduler_create");
    assert.ok(body.confirmationId);
    assert.match(body.preview, /notepad\.exe/);
    assert.match(body.preview, /highest privileges/);
    const pending = listPending();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].tool, "scheduler_create");
  });
});
