// 画布 ↔ 宿主 的消息桥。VS Code 走 acquireVsCodeApi;Obsidian 由视图直接实现 Host;
// 浏览器预览(npm run dev:web / 无头测试)见 previewHost.ts
import type { AgentSession } from "../../src/core/agent";

export type OutMsg =
  | { type: "ready" }
  | { type: "edit"; text: string }
  | { type: "export"; format: "png" | "svg" | "md"; data: string; encoding: "base64" | "utf8"; defaultName: string; note?: string }
  | { type: "openLink"; target: string }
  | { type: "openText" }
  /** 画布自己进不了全屏时(VS Code webview 的 iframe 不允许),请宿主切换全屏 */
  | { type: "fullscreen" }
  | { type: "notify"; level: "info" | "warn" | "error"; message: string }
  /** 粘贴的图片交给宿主写到 <导图名>.assets/,宿主用 imageSaved 回复相对路径 */
  | { type: "saveImage"; reqId: string; data: string; ext: ImageExt }
  /** 用户在画布上点了停止 Agent */
  | { type: "agentStop" };

export type ImageExt = "png" | "jpg" | "gif" | "webp";

/**
 * 宿主类型。vscode / obsidian:撤销、缩放等快捷键由宿主注册后转发(否则会触发宿主自己的同名快捷键);
 * preview:画布自己处理。只有 vscode 能「用文本编辑器打开」。
 */
export type HostKind = "vscode" | "obsidian" | "preview";

export type HostCommand = "undo" | "redo" | "zoomIn" | "zoomOut" | "fit" | "export" | "find" | "replace";

export type InMsg =
  /** baseUri:.wmind 所在目录对应的可访问地址(以 / 结尾),用来显示相对路径的图片 */
  | { type: "init"; text: string; lang: string; fileName: string; host: HostKind; baseUri?: string }
  | { type: "imageSaved"; reqId: string; src?: string; error?: string }
  | { type: "update"; text: string }
  | { type: "command"; command: HostCommand }
  /** Agent 会话状态(见 src/core/agent.ts);ended 表示会话已结束 */
  | { type: "agent"; session: AgentSession; stopped: boolean; ended?: "done" | "stopped" | "timeout" };

/**
 * 输入框里阻止按键冒泡时要放过 ⌘ / Ctrl 组合键:VS Code 的 webview 在 window 上监听这些按键,
 * 由它执行复制、粘贴、剪切、全选再转回页面;拦掉之后这些操作都会失效
 */
export function stopKey(e: { metaKey: boolean; ctrlKey: boolean; stopPropagation(): void }): void {
  if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
}

export interface Host {
  post(msg: OutMsg): void;
  subscribe(handler: (msg: InMsg) => void): () => void;
}

export interface VsCodeApi {
  postMessage(msg: unknown): void;
}

declare global {
  interface Window {
    acquireVsCodeApi?: () => VsCodeApi;
    /** 预览模式下给测试脚本用:模拟外部修改文件 */
    __wmindExternalEdit?: (text: string) => void;
    __wmindText?: () => string;
    __wmindAgent?: (m: Extract<InMsg, { type: "agent" }>) => void;
  }
}

export function vscodeHost(api: VsCodeApi): Host {
  return {
    post: (msg) => api.postMessage(msg),
    subscribe(handler) {
      const listener = (e: MessageEvent) => handler(e.data as InMsg);
      window.addEventListener("message", listener);
      return () => window.removeEventListener("message", listener);
    },
  };
}
