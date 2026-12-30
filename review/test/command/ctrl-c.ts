import { execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { WINDOWS } from "../windows.ts";
import { PATIENCE_MS } from "../patience.ts";

/**
 * Windows has no signals: `kill` ends a process there at once, whatever it is called. What a person
 * causes with Ctrl+C is an event of the console, and it goes to all programs in that console. So
 * this one enters the console of the command, says that it does not listen itself, and causes it.
 */
const PRESS = `
$ErrorActionPreference = "Stop"
$console = Add-Type -PassThru -Namespace Vizzori -Name Console -MemberDefinition '
[DllImport("kernel32.dll")] public static extern bool FreeConsole();
[DllImport("kernel32.dll")] public static extern bool AttachConsole(uint process);
[DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
[DllImport("kernel32.dll")] public static extern bool GenerateConsoleCtrlEvent(uint what, uint group);'
[void]$console::FreeConsole()
if (-not $console::AttachConsole(PROCESS)) { exit 3 }
[void]$console::SetConsoleCtrlHandler([IntPtr]::Zero, $true)
if (-not $console::GenerateConsoleCtrlEvent(0, 0)) { exit 4 }
`;

/** The command must have a console of its own, or the tests would stop themselves. See `start`. */
export async function pressCtrlC(child: ChildProcess): Promise<void> {
  if (!WINDOWS) {
    child.kill("SIGINT");
    return;
  }
  const script = PRESS.replace("PROCESS", String(child.pid));
  await promisify(execFile)(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { timeout: PATIENCE_MS, windowsHide: true },
  );
}
