# PowerShell calls can hang and garble text; bulk Start always fails; `processes_kill` bypasses the blocklist; some writes are not audited

This file explains why branch `fix/powershell-and-safety-bugs` exists. It can be removed before merging.

Affected: v1.1.0 (commit `35b2c93`). Checked on Windows 11 with Windows PowerShell 5.1.26100 (the default `POWERSHELL_EXE`) and PowerShell 7.7.

## Summary

| # | Problem | Where | Effect |
|---|---|---|---|
| 1 | No timeout on PowerShell calls | `src/utils/powershell.ts` | A service stuck in `StopPending` hangs the tool call indefinitely |
| 2 | Output decoded with the wrong code page | `src/utils/powershell.ts` | Non-ASCII text (display names, event messages, paths) arrives garbled |
| 3 | `services_bulk` with `Start` always fails | `src/modules/diagnostics/index.ts` | It passes `-Force`, which `Start-Service` does not have |
| 4 | `services_bulk` with `Stop`/`Restart` always forces | `src/modules/diagnostics/index.ts` | Dependent services are stopped without being asked |
| 5 | `services_bulk` skips the blocklist | `src/modules/diagnostics/index.ts` | A pattern can match protected services |
| 6 | `AutomaticDelayedStart` fails on PowerShell 5.1 | `src/modules/services/index.ts` | The schema offers a value that 5.1's `Set-Service` rejects |
| 7 | `processes_kill` by PID skips the blocklist | `src/modules/processes/index.ts` | A protected process (e.g. `lsass`) can be targeted by its PID |
| 8 | `processes_kill` by wildcard checks only the pattern | `src/modules/processes/index.ts` | `lsas*` passes the check but matches `lsass` |
| 9 | `limits.maxProcessesToKill` is never enforced | `src/config.ts`, `src/modules/processes/index.ts` | A name can kill any number of processes |
| 10 | Five state-changing tools write no audit entry | services and scheduler modules | `services_start`, `services_set_startup`, `scheduler_enable`, `scheduler_disable`, `scheduler_run` are missing from the audit log |

## Details

### 1. No timeout

`runPowerShell()` calls `execFile` without a `timeout`. `Stop-Service` waits for the service to reach `Stopped`, so a service that hangs in `StopPending` keeps the tool call open indefinitely, and the MCP client waits with it.

### 2. Garbled non-ASCII output

When its output is redirected, Windows PowerShell 5.1 writes in the console's OEM code page, but Node decodes stdout as UTF-8. For example, `Write-Output 'café ünï 日本'` comes back as `caf� �n� ??`.

### 3–5. `services_bulk`

Every action is built as:

```ts
await runPowerShell(`${action}-Service -Name '${svcEscaped}' -Force -ErrorAction Stop`);
```

- `Start-Service` has no `-Force` parameter (`(Get-Command Start-Service).Parameters.ContainsKey('Force')` returns `False`), so every bulk Start fails with a parameter-binding error. Each service is reported as failed.
- For `Stop` and `Restart`, `-Force` also stops dependent services. The single-service tools make this opt-in (`force` parameter), but the bulk tool always does it and does not say so in its preview.
- The matched services are never passed to `checkSafety()`. The blocklist that protects `services_stop` does not apply when the same service is matched by a pattern.

### 6. `AutomaticDelayedStart` on PowerShell 5.1

The schema allows `AutomaticDelayedStart`, and the value goes straight to `Set-Service -StartupType`. In Windows PowerShell 5.1 that parameter only accepts `Boot, System, Automatic, Manual, Disabled`. `AutomaticDelayedStart` was added in PowerShell 6. On the default executable the call always fails. Also, 5.1's `Get-Service` reports a delayed-start service as plain `Automatic`, so the read-back could not confirm the change.

### 7–9. `processes_kill`

```ts
if (name) {
  const blocked = checkSafety(name);
  if (blocked) return blocked;
}
```

- Only the `name` argument is checked. A call with `pid` skips the blocklist entirely.
- The check runs on the pattern as given. `Stop-Process -Name` accepts wildcards, so `lsas*` passes the check and then matches `lsass`.
- `limits.maxProcessesToKill` (default 5) is defined in the config but never read, so a name that matches many processes kills all of them.
- The confirmation preview names the target but not the processes it resolves to. The kill runs by name later, so it can hit processes that started after the preview.

### 10. Audit gaps

`services_stop`, `services_restart`, `scheduler_delete`, `processes_kill` and the bulk tools log through `auditedCall`, but these five do not, although they change system state: `services_start`, `services_set_startup`, `scheduler_enable`, `scheduler_disable`, `scheduler_run`.

## Fix in this branch

Four commits, each with tests:

1. **Timeout and UTF-8** (`src/utils/powershell.ts`, `src/config.ts`)
   - New `limits.powershellTimeoutMs` (default `120000`, `0` disables). On expiry the PowerShell process is killed and the call fails with `PowerShell command timed out after N ms`.
   - Every command first sets `[Console]::OutputEncoding` to UTF-8.
   - Tests: a non-ASCII round trip, and a 1-second timeout on `Start-Sleep 20`.
2. **Services** (`src/modules/services/commands.ts`, `services/index.ts`, `diagnostics/index.ts`)
   - Bulk Start no longer passes `-Force`.
   - Bulk Stop/Restart pass `-Force` only with a new `force` parameter (default `false`), and the preview says so.
   - Every matched service is checked against the blocklist and allowlist. A pattern that matches a protected service is refused.
   - `AutomaticDelayedStart` uses `sc.exe config <name> start= delayed-auto`, which works on every PowerShell version, and reports sc.exe failures with the exit code.
   - The read-back adds `DelayedAutoStart` from the service's registry key.
   - Tests: command builders, a read-only run of the read-back, and a blocklisted bulk pattern.
3. **`processes_kill`** (`src/modules/processes/index.ts`)
   - The target is resolved to processes and PIDs before the confirmation step.
   - Every resolved process name is checked against the blocklist.
   - The count is checked against `limits.maxProcessesToKill`.
   - The preview lists each process and PID, and the kill applies to exactly those PIDs.
   - Tests: `lsass` by PID and by wildcard are blocked, the limit applies, and the preview lists the PIDs. Two helper `ping.exe` processes are used; any confirmation is cancelled.
4. **Audit** (services and scheduler modules)
   - The five tools run inside `auditedCall`.
   - Tests call each on a service or task that does not exist, so nothing changes on the machine, and check that the failure is audited.

## Behaviour changes

- `services_bulk` `Stop`/`Restart` no longer stop dependent services unless `force: true` is passed.
- `processes_kill` by name terminates only the processes that matched when the request was made, not ones that started between the preview and `confirm_action`.
- A PowerShell call that runs longer than `limits.powershellTimeoutMs` now fails instead of hanging.

## Not changed here

Worth discussing separately:

- On PowerShell 5.1, `ConvertTo-Json` returns enum values as numbers (`"Status": 4` instead of `"Running"`). Fixing that changes the output format, so it is left for a separate change.
- Tools have no MCP annotations (`readOnlyHint`, `destructiveHint`).
- `services_start`, `services_set_startup` and the scheduler enable/disable/run tools change state without confirmation.
- The `scheduler_create` problems are handled in branch `fix/scheduler-create-input-validation`.
