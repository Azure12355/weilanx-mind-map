// Agent 会话协议:wm 命令行(Agent 用)和插件之间,通过导图旁边的两个隐藏文件通信。
//
//   .<导图名>.wmind.agent.json  会话文件,只由 wm 写:谁在改、第几步、每一步改了什么
//   .<导图名>.wmind.stop        停止标记,只由插件写:用户在画布上点了「停止」
//
// 会话开始:wm session begin(或第一次修改时自动开始)写出会话文件;
// 每次修改:wm 先追加一步(带修改后全文的指纹 rev),再写 .wmind;
// 会话结束:wm session end 删除这两个文件,插件看到会话文件消失就知道结束了。
// Agent 忘了 end 时,插件按空闲超时自己结束并清理。
//
// 这个文件不碰文件系统,画布(webview)也会用到;读写文件的部分在 src/node/agentFiles.ts。

export interface AgentStep {
  /** 第几步,从 1 开始 */
  n: number;
  /** wm 子命令 */
  cmd: string;
  /** 给人看的一句话,如「在「产品规划」下添加「竞品分析」「定价策略」」 */
  label: string;
  /** 这一步写完之后 .wmind 全文的指纹,画布用它把收到的文件版本和步骤对上 */
  rev: string;
  at: number;
}

export interface AgentSession {
  v: 1;
  id: string;
  /** Agent 的名字,如 Claude、Codex */
  agent: string;
  /** 调用的 skill 名 */
  skill: string;
  /** 这次要做什么(begin 时可选) */
  title?: string;
  /** 没有 begin、由第一次修改自动开始的会话 */
  implicit?: boolean;
  startedAt: number;
  updatedAt: number;
  /** 会话开始前 .wmind 全文的指纹(文件不存在时为空串的指纹) */
  baseRev: string;
  steps: AgentStep[];
}

export interface AgentStop {
  sessionId: string;
  at: number;
}

/** 多久没有新步骤就当作 Agent 已经结束(插件端判断) */
export const IDLE_MS = { implicit: 30_000, explicit: 180_000 };
/** wm 遇到超过这么久没动的会话文件,当作上次没清理干净,直接接管 */
export const STALE_MS = 10 * 60_000;

/** 会话文件名:同目录下的隐藏文件 */
export function sessionName(wmindBase: string): string {
  return `.${wmindBase}.agent.json`;
}
export function stopName(wmindBase: string): string {
  return `.${wmindBase}.stop`;
}

/** 全文指纹:FNV-1a 32 位,够区分相邻的几个版本 */
export function textRev(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function idleLimit(s: AgentSession): number {
  return s.implicit ? IDLE_MS.implicit : IDLE_MS.explicit;
}

/** 解析会话文件;格式不对返回 null */
export function parseSession(text: string): AgentSession | null {
  try {
    const o = JSON.parse(text);
    if (!o || o.v !== 1 || typeof o.id !== "string" || !Array.isArray(o.steps)) return null;
    return o as AgentSession;
  } catch {
    return null;
  }
}

export function parseStop(text: string): AgentStop | null {
  try {
    const o = JSON.parse(text);
    return o && typeof o.sessionId === "string" ? (o as AgentStop) : null;
  } catch {
    return null;
  }
}

/** 步骤说明里引用节点文字:去掉换行,太长截断 */
export function quote(s: string | undefined, max = 18): string {
  const one = (s ?? "").replace(/\s*\n\s*/g, " ").trim() || "(空)";
  return "「" + (one.length > max ? one.slice(0, max - 1) + "…" : one) + "」";
}

export function quoteList(list: string[], max = 3): string {
  const shown = list.slice(0, max).map((s) => quote(s, 14)).join("");
  return list.length > max ? `${shown} 等 ${list.length} 个` : shown;
}
