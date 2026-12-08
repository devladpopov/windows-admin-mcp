# `scheduler_create`: `daysOfWeek` reaches PowerShell unquoted, and the tool skips confirmation and audit

This file explains why branch `fix/scheduler-create-input-validation` exists. It can be removed before merging.

## Summary

`scheduler_create` builds a PowerShell command from its arguments. Every argument is wrapped in single quotes and escaped with `escapePsString()`, except `daysOfWeek`. That value is inserted without quotes, so PowerShell parses whatever follows a day name as more of the command, not as data.

The tool also runs without the confirmation step and without an audit entry. It is the only tool that can schedule an arbitrary program, optionally with highest privileges, yet it is less guarded than `services_stop` or `scheduler_delete`.

Affected: v1.1.0 (commit `35b2c93`), `src/modules/scheduler/index.ts`.

## Details

### 1. Unquoted `daysOfWeek`

The schema accepts any string:

```ts
daysOfWeek: z.string().optional().describe("Days of week for Weekly trigger (e.g. 'Monday,Wednesday,Friday')"),
```

and the value is inserted without surrounding quotes:

```ts
case "Weekly": triggerCmd += ` -Weekly -At '${time}' -DaysOfWeek ${escapePsString(daysOfWeek || "Monday")}`; break;
```

`escapePsString()` only doubles single quotes. That makes a value safe *inside* single quotes, but this value is not inside quotes. CONTRIBUTING.md says all interpolation must go through `escapePsString()`, and here it does, but without the quotes the escaping does not help.

To see the effect without running anything, parse the generated command with PowerShell's own parser:

```powershell
$cmd = "New-ScheduledTaskTrigger -Weekly -At '09:00' -DaysOfWeek Monday; Get-Date"
$ast = [System.Management.Automation.Language.Parser]::ParseInput($cmd, [ref]$null, [ref]$null)
$ast.EndBlock.Statements.Count   # 2: the text after the day name is a separate statement
```

### 2. No confirmation and no audit entry

`scheduler_delete`, `services_stop`, `services_restart`, `processes_kill` and the bulk tools return a `confirmationId` when `safety.requireConfirmation` is on, and they log through `auditedCall`. `scheduler_create` does neither, so:

- with the default config, a task that runs any program (optionally `-RunLevel Highest`) is registered immediately;
- the audit log has no record that it happened.

## Why it matters

The arguments of an MCP tool call are written by the model, not typed by a person. A model can be steered by text it reads through other tools, such as event log messages, service descriptions or task actions. So any argument that reaches PowerShell unquoted should be treated as untrusted input. Scheduled tasks are also a common way to make a change persist across reboots, which is why the other destructive tools in this server already require confirmation.

## Expected behaviour

- `daysOfWeek` accepts only day names (`Sunday` … `Saturday`, comma-separated, case-insensitive) and is passed to PowerShell as a quoted array.
- `scheduler_create` follows the same confirmation flow and audit logging as the other destructive tools, with a preview that names the program, arguments, trigger and run level.

## Fix in this branch

This branch, `fix/scheduler-create-input-validation`, makes two changes:

1. **Validate and quote `daysOfWeek`**: a schema regex rejects anything that is not a comma-separated list of day names. The handler converts the value to canonical names and emits `@('Monday','Friday')`, so no caller-supplied text reaches the command line. Includes unit tests, plus a Windows-only test that parses (does not run) the generated command and asserts it is a single statement.
2. **Confirmation and audit for `scheduler_create`**: it uses `requestConfirmation` and `auditedCall` like `scheduler_delete`. The preview reads, for example: `Will create scheduled task '\Folder\Name' running 'program.exe args' (Weekly on Monday,Friday at 09:00) with highest privileges`. Includes MCP-level tests over an in-memory transport.

**Behaviour change:** with `safety.requireConfirmation: true` (the default), `scheduler_create` now returns a `confirmationId` instead of creating the task immediately. Clients call `confirm_action` to proceed, as they already do for `scheduler_delete`.

## Related, not changed in this fix

Worth discussing separately, because they are design decisions rather than bugs:

- `confirm_action` can be called by the model itself, so the confirmation step relies on the client asking a human before calling it.
- `services_start`, `services_set_startup`, `scheduler_enable`, `scheduler_disable` and `scheduler_run` change state without confirmation. Their audit gap is fixed separately in branch `fix/powershell-and-safety-bugs`.
