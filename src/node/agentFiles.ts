// Agent 会话文件的读写(Node 端:wm 命令行和 VS Code 插件共用)。协议说明见 src/core/agent.ts
import * as fs from "fs";
import * as path from "path";
import { parseSession, parseStop, sessionName, stopName, type AgentSession, type AgentStop } from "../core/agent";

export function sessionFile(wmind: string): string {
  return path.join(path.dirname(wmind), sessionName(path.basename(wmind)));
}

export function stopFile(wmind: string): string {
  return path.join(path.dirname(wmind), stopName(path.basename(wmind)));
}

export function readSession(wmind: string): AgentSession | null {
  try {
    return parseSession(fs.readFileSync(sessionFile(wmind), "utf8"));
  } catch {
    return null;
  }
}

export function readStop(wmind: string): AgentStop | null {
  try {
    return parseStop(fs.readFileSync(stopFile(wmind), "utf8"));
  } catch {
    return null;
  }
}

/** 先写临时文件再改名,插件不会读到写了一半的 JSON */
export function writeSession(wmind: string, s: AgentSession): void {
  const target = sessionFile(wmind);
  const tmp = target + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2), "utf8");
  fs.renameSync(tmp, target);
}

export function writeStop(wmind: string, stop: AgentStop): void {
  fs.writeFileSync(stopFile(wmind), JSON.stringify(stop), "utf8");
}

export function removeSessionFiles(wmind: string): void {
  for (const f of [sessionFile(wmind), stopFile(wmind)]) {
    try {
      fs.unlinkSync(f);
    } catch {
      /* 不存在 */
    }
  }
}
