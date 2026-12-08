import { escapePsString } from "../../utils/powershell.js";

export type BulkServiceAction = "Start" | "Stop" | "Restart";
export type StartupType = "Automatic" | "Manual" | "Disabled" | "AutomaticDelayedStart";

/**
 * Command for one service in services_bulk.
 * Start-Service has no -Force parameter, so it is only added for Stop/Restart,
 * and only when the caller asked to also stop dependent services.
 */
export function bulkServiceCommand(action: BulkServiceAction, name: string, force: boolean): string {
  const forceFlag = force && action !== "Start" ? " -Force" : "";
  return `${action}-Service -Name '${escapePsString(name)}'${forceFlag} -ErrorAction Stop`;
}

/**
 * Command for services_set_startup.
 * Windows PowerShell 5.1's Set-Service only accepts Boot, System, Automatic,
 * Manual and Disabled; AutomaticDelayedStart was added in PowerShell 6. sc.exe
 * works on every version, so it is used for delayed start.
 */
export function setStartupCommand(name: string, startupType: StartupType): string {
  const escaped = escapePsString(name);
  if (startupType === "AutomaticDelayedStart") {
    return `$out = sc.exe config '${escaped}' start= delayed-auto 2>&1; if ($LASTEXITCODE -ne 0) { throw ("sc.exe failed (exit " + $LASTEXITCODE + "): " + ($out -join ' ')) }`;
  }
  return `Set-Service -Name '${escaped}' -StartupType '${startupType}'`;
}

const SERVICES_REGISTRY_KEY = "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\";

/**
 * Read back the startup type after services_set_startup. Windows PowerShell 5.1
 * reports a delayed-start service as plain Automatic, so the registry
 * DelayedAutostart flag is returned as well.
 */
export function startupReadbackCommand(name: string): string {
  return (
    `Get-Service -Name '${escapePsString(name)}' | Select-Object Name, StartType, ` +
    `@{N='DelayedAutoStart';E={ [bool](Get-ItemProperty -LiteralPath ('${SERVICES_REGISTRY_KEY}' + $_.Name) ` +
    `-Name DelayedAutostart -ErrorAction SilentlyContinue).DelayedAutostart }}`
  );
}
