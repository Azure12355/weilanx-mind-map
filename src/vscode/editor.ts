import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import { t } from "./i18n";
import { newImagePath } from "../core/assets";
import { idleLimit, type AgentSession } from "../core/agent";
import { readSession, readStop, removeSessionFiles, sessionFile, stopFile, writeStop } from "../node/agentFiles";

/** webview → 扩展 */
type InMsg =
  | { type: "ready" }
  | { type: "edit"; text: string }
  | { type: "export"; format: "png" | "svg" | "md"; data: string; encoding: "base64" | "utf8"; defaultName: string; note?: string }
  | { type: "openLink"; target: string }
  | { type: "openText" }
  | { type: "fullscreen" }
  | { type: "notify"; level: "info" | "warn" | "error"; message: string }
  | { type: "saveImage"; reqId: string; data: string; ext: string }
  | { type: "agentStop" };

/** 扩展 → webview 的快捷键命令 */
export type HostCommand = "undo" | "redo" | "zoomIn" | "zoomOut" | "fit" | "export" | "find" | "replace";

export class MindMapEditorProvider implements vscode.CustomTextEditorProvider {
  static readonly viewType = "weilanx.mindMap";

  static register(context: vscode.ExtensionContext): vscode.Disposable {
    return vscode.window.registerCustomEditorProvider(MindMapEditorProvider.viewType, new MindMapEditorProvider(context), {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: false,
    });
  }

  constructor(private readonly context: vscode.ExtensionContext) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    new MindMapController(this.context, document, panel);
  }
}

export class MindMapController {
  /** 当前激活的导图编辑器,快捷键命令转发给它 */
  static active: MindMapController | undefined;

  /** webview 最后一次发来的全文;文档变化与它相同说明是自己写的,不回推 */
  private lastText: string | undefined;
  /** 写入队列:连续编辑只写最新的全文 */
  private pending: string | undefined;
  /** 正在写入的全文 */
  private inflight: string | undefined;
  private writing = false;
  private agent: AgentLink | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly document: vscode.TextDocument,
    private readonly panel: vscode.WebviewPanel
  ) {
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.file(path.join(context.extensionPath, "out", "webview")), ...(this.dirUri() ? [this.dirUri()!] : [])],
    };
    panel.webview.html = this.getHtml();

    const subs: vscode.Disposable[] = [];
    panel.webview.onDidReceiveMessage((m: InMsg) => this.onMessage(m), null, subs);

    // 外部修改(Agent、git、文本编辑器):内容和自己最后写的不同才推给画布
    vscode.workspace.onDidChangeTextDocument(
      (e) => {
        if (e.document.uri.toString() !== document.uri.toString() || !e.contentChanges.length) return;
        const text = document.getText();
        if (text === this.lastText || text === this.pending || text === this.inflight) return;
        this.lastText = text;
        this.panel.webview.postMessage({ type: "update", text });
      },
      null,
      subs
    );

    if (panel.active) MindMapController.active = this;
    panel.onDidChangeViewState(
      (e) => {
        if (e.webviewPanel.active) MindMapController.active = this;
        else if (MindMapController.active === this) MindMapController.active = undefined;
      },
      null,
      subs
    );
    if (document.uri.scheme === "file") {
      this.agent = new AgentLink(document.uri.fsPath, (msg) => void this.panel.webview.postMessage(msg));
      subs.push(this.agent);
    }

    panel.onDidDispose(() => {
      if (MindMapController.active === this) MindMapController.active = undefined;
      subs.forEach((d) => d.dispose());
    });
  }

  runCommand(command: HostCommand) {
    this.panel.webview.postMessage({ type: "command", command });
  }

  private onMessage(m: InMsg) {
    switch (m.type) {
      case "ready":
        this.lastText = this.document.getText();
        this.panel.webview.postMessage({
          type: "init",
          text: this.lastText,
          lang: vscode.env.language,
          fileName: path.basename(this.document.uri.fsPath, ".wmind"),
          host: "vscode",
          baseUri: this.dirUri() ? this.panel.webview.asWebviewUri(this.dirUri()!).toString() + "/" : undefined,
        });
        this.agent?.resend();
        break;
      case "agentStop":
        this.agent?.stop();
        break;
      case "saveImage":
        void this.saveImage(m.reqId, m.data, m.ext);
        break;
      case "edit":
        this.lastText = m.text;
        this.enqueue(m.text);
        break;
      case "export":
        this.handleExport(m.format, m.data, m.encoding, m.defaultName, m.note);
        break;
      case "openLink":
        this.openLink(m.target);
        break;
      case "openText":
        vscode.commands.executeCommand("vscode.openWith", this.document.uri, "default");
        break;
      case "fullscreen":
        // 最大化编辑器组(收起侧栏和面板)+ 窗口全屏;两者都是开关,再点一次原样还原。
        // 不用禅模式:它默认居中布局,会把画布挤成中间一窄条
        void vscode.commands.executeCommand("workbench.action.toggleMaximizeEditorGroup").then(undefined, () => undefined);
        void vscode.commands.executeCommand("workbench.action.toggleFullScreen");
        break;
      case "notify": {
        const fn =
          m.level === "error" ? vscode.window.showErrorMessage : m.level === "warn" ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
        fn(m.message);
        break;
      }
    }
  }

  private enqueue(text: string) {
    this.pending = text;
    if (!this.writing) void this.flush();
  }

  /** 整体替换文档内容;开启自动保存时立即落盘,Agent 读文件总能读到最新内容 */
  private async flush() {
    this.writing = true;
    try {
      while (this.pending !== undefined) {
        const text = this.pending;
        this.pending = undefined;
        this.inflight = text;
        if (text === this.document.getText()) continue;
        const edit = new vscode.WorkspaceEdit();
        const all = new vscode.Range(0, 0, this.document.lineCount, 0);
        edit.replace(this.document.uri, this.document.validateRange(all), text);
        await vscode.workspace.applyEdit(edit);
        if (vscode.workspace.getConfiguration("wmind").get<boolean>("autoSave", true) && this.pending === undefined) {
          await this.document.save();
        }
      }
    } catch (err) {
      vscode.window.showErrorMessage(t("writeFailed", (err as Error).message));
    } finally {
      this.inflight = undefined;
      this.writing = false;
    }
  }

  private async openLink(target: string) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
      await vscode.env.openExternal(vscode.Uri.parse(target));
      return;
    }
    const file = path.resolve(path.dirname(this.document.uri.fsPath), target.split("#")[0]);
    if (!fs.existsSync(file)) {
      vscode.window.showWarningMessage(t("linkNotFound", target));
      return;
    }
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(file));
  }

  private async handleExport(format: string, data: string, encoding: "base64" | "utf8", defaultName: string, note?: string) {
    const dir = path.dirname(this.document.uri.fsPath);
    const filters: Record<string, string[]> = { png: ["png"], svg: ["svg"], md: ["md"] };
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(path.join(dir, defaultName)),
      filters: { [format.toUpperCase()]: filters[format] ?? [format] },
      title: t("exportTitle"),
    });
    if (!target) return;
    try {
      await vscode.workspace.fs.writeFile(target, Buffer.from(data, encoding));
      const reveal = t("reveal");
      const msg = t("exported", path.basename(target.fsPath)) + (note ? ` ${note}` : "");
      const pick = await vscode.window.showInformationMessage(msg, reveal);
      if (pick === reveal) vscode.commands.executeCommand("revealFileInOS", target);
    } catch (err) {
      vscode.window.showErrorMessage(t("exportFailed", (err as Error).message));
    }
  }

  /** 导图所在目录;未保存的新文件没有目录 */
  private dirUri(): vscode.Uri | undefined {
    if (this.document.uri.scheme === "untitled") return undefined;
    return vscode.Uri.joinPath(this.document.uri, "..");
  }

  /** 粘贴的图片写到 <导图名>.assets/ 下,把相对路径回给画布 */
  private async saveImage(reqId: string, data: string, ext: string) {
    const dir = this.dirUri();
    const reply = (r: { src?: string; error?: string }) => this.panel.webview.postMessage({ type: "imageSaved", reqId, ...r });
    if (!dir) {
      reply({ error: t("imageUntitled") });
      return;
    }
    try {
      const stem = path.posix.basename(this.document.uri.path).replace(/\.wmind$/i, "");
      const exists = async (rel: string) => {
        try {
          await vscode.workspace.fs.stat(vscode.Uri.joinPath(dir, ...rel.split("/")));
          return true;
        } catch {
          return false;
        }
      };
      const rel = await newImagePath(stem, ext, exists);
      await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(dir, ...rel.split("/")), Buffer.from(data, "base64"));
      reply({ src: rel });
    } catch (err) {
      reply({ error: (err as Error).message });
    }
  }

  private getHtml(): string {
    const dist = path.join(this.context.extensionPath, "out", "webview");
    const indexPath = path.join(dist, "index.html");
    if (!fs.existsSync(indexPath)) {
      return `<html><body style="font-family:sans-serif;padding:2rem">Webview not built. Run <code>npm run build:web</code>.</body></html>`;
    }
    let html = fs.readFileSync(indexPath, "utf8");
    const webview = this.panel.webview;
    html = html.replace(/(href|src)="(\.\/[^"]+)"/g, (_all, attr, rel) => {
      const uri = webview.asWebviewUri(vscode.Uri.file(path.join(dist, rel)));
      return `${attr}="${uri}"`;
    });
    return html;
  }
}

/**
 * 盯住导图旁边的 Agent 会话文件(协议见 src/core/agent.ts),把会话状态转给画布:
 * 会话开始 / 新步骤 → agent 消息;会话文件消失或空闲超时 → ended;画布点停止 → 写停止标记。
 */
class AgentLink implements vscode.Disposable {
  private session: AgentSession | null = null;
  private stopped = false;
  private watcher: fs.FSWatcher | undefined;
  private poll: ReturnType<typeof setInterval>;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastRaw = "";
  private readonly names: Set<string>;

  constructor(private readonly wmind: string, private readonly post: (msg: unknown) => void) {
    this.names = new Set([path.basename(sessionFile(wmind)), path.basename(stopFile(wmind))]);
    try {
      this.watcher = fs.watch(path.dirname(wmind), (_e, name) => {
        if (!name || this.names.has(name.toString())) this.schedule();
      });
      this.watcher.on("error", () => undefined);
    } catch {
      /* 目录不能监听时只靠轮询 */
    }
    // 轮询兜底(有的文件系统不发事件),同时检查空闲超时
    this.poll = setInterval(() => this.check(), 1000);
    this.check();
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check(), 25);
  }

  private check() {
    const s = readSession(this.wmind);
    const raw = s ? JSON.stringify(s) : "";
    if (s) {
      const stop = readStop(this.wmind);
      const stopped = !!stop && stop.sessionId === s.id;
      if (this.session && this.session.id !== s.id) this.end(this.stopped ? "stopped" : "done");
      // Agent 忘了 session end:空闲太久就当它结束了
      if (Date.now() - s.updatedAt > idleLimit(s) || (stopped && Date.now() - (stop?.at ?? 0) > 60_000)) {
        removeSessionFiles(this.wmind);
        this.session = s;
        this.stopped = stopped;
        this.end(stopped ? "stopped" : "timeout");
        return;
      }
      if (raw !== this.lastRaw || stopped !== this.stopped) {
        this.lastRaw = raw;
        this.session = s;
        this.stopped = stopped;
        this.post({ type: "agent", session: s, stopped });
      }
    } else if (this.session) {
      this.end(this.stopped ? "stopped" : "done");
    }
  }

  private end(reason: "done" | "stopped" | "timeout") {
    if (!this.session) return;
    this.post({ type: "agent", session: this.session, stopped: this.stopped, ended: reason });
    this.session = null;
    this.stopped = false;
    this.lastRaw = "";
  }

  /** 画布重新加载后补发当前状态 */
  resend() {
    if (this.session) this.post({ type: "agent", session: this.session, stopped: this.stopped });
  }

  stop() {
    const s = this.session ?? readSession(this.wmind);
    if (!s) return;
    try {
      writeStop(this.wmind, { sessionId: s.id, at: Date.now() });
    } catch (err) {
      vscode.window.showErrorMessage((err as Error).message);
      return;
    }
    this.check();
  }

  dispose() {
    this.watcher?.close();
    clearInterval(this.poll);
    if (this.timer) clearTimeout(this.timer);
  }
}
