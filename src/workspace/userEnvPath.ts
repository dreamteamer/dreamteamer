import os from "node:os"
import path from "node:path"

/**
 * The user env file every workspace on this machine reads under its own `.env` (cr-dt-012, ENV D2):
 * `<home>/.config/dreamteamer/env`, or `%APPDATA%\dreamteamer\env` on Windows. It never reads
 * `XDG_CONFIG_HOME`: a terminal whose rc exports it and a Dock-launched app without it would find two files.
 */
export function userEnvPath(): string {
  if (process.platform === "win32")
    return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "dreamteamer", "env")
  return path.join(os.homedir(), ".config", "dreamteamer", "env")
}
