// 备注弹窗:贴在节点旁边,用 CodeMirror 编辑 Markdown。三种模式照搬 weilanx-markdown:
// 锁定(只读,全部渲染)/ 编辑(实时预览:光标所在行显示源码,其余渲染)/ 源码。默认是编辑模式,
// 点哪里光标就落在哪里,只有那一行露出源码,不会整篇切换、滚动位置也不跳。可以放大成沉浸模式
import { useEffect, useRef, useState } from "react";
import { Compartment, EditorState, Transaction, type Extension } from "@codemirror/state";
import { EditorView, drawSelection, dropCursor, highlightSpecialChars, keymap, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from "@codemirror/commands";
import { indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { markdown, markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { classHighlighter } from "@lezer/highlight";
import { codeBlock, cycleHeading, imageMarkdown, toggleLinePrefix, type LineKind } from "./markdown";
import { livePreview } from "./note/preview";
import { applyText, indentList, insertLink, outdentList, toggleWrap } from "./note/format";
import { noteTheme } from "./note/theme";
import { t } from "./i18n";
import { Icon } from "./icons";
import { stopKey, type HostKind } from "./host";

export interface NoteAnchor {
  /** 节点在画布区域里的屏幕坐标 */
  x: number;
  y: number;
  w: number;
  h: number;
}

export type NoteMode = "read" | "live" | "source";

interface Props {
  note: string;
  anchor: NoteAnchor;
  stage: { w: number; h: number };
  readOnly: boolean;
  hostKind: HostKind;
  onCommit(note: string): void;
  onClose(): void;
  /** 保存图片,返回相对路径;失败时抛错 */
  saveImage(file: Blob): Promise<string>;
  openLink(url: string): void;
  notify(msg: string): void;
}

const W = 380;
const H = 440;
const GAP = 12;
const MARGIN = 8;

let uploadSeq = 0;

/** 剪贴板 / 文件选择里的第一张图片 */
export function imageFromData(dt: DataTransfer | null): File | null {
  if (!dt) return null;
  for (const f of Array.from(dt.files)) if (f.type.startsWith("image/")) return f;
  for (const it of Array.from(dt.items ?? [])) {
    if (it.kind === "file" && it.type.startsWith("image/")) {
      const f = it.getAsFile();
      if (f) return f;
    }
  }
  return null;
}

/** 当前打开的备注编辑器:宿主转发的撤销 / 重做在编辑器有焦点时交给它 */
let activeView: EditorView | null = null;

export function noteCommand(c: "undo" | "redo"): boolean {
  const v = activeView;
  if (!v || !v.hasFocus) return false;
  (c === "undo" ? undo : redo)(v);
  return true;
}

function modeExtensions(m: NoteMode): Extension {
  if (m === "read") return [livePreview(true), EditorState.readOnly.of(true), EditorView.editable.of(false)];
  if (m === "source") return EditorView.editorAttributes.of({ class: "wmd-source" });
  return livePreview(false);
}

const MODE_ICONS: Record<NoteMode, React.ReactElement> = {
  read: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="7" width="10" height="7" rx="2" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  ),
  live: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.5 2.5l3 3L6 13H3v-3z" />
      <path d="M9 4l3 3" />
    </svg>
  ),
  source: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10" />
    </svg>
  ),
};

export function NotePopover({ note, anchor, stage, readOnly, hostKind, onCommit, onClose, saveImage, openLink, notify }: Props) {
  const [mode, setModeState] = useState<NoteMode>(readOnly ? "read" : "live");
  const modeRef = useRef(mode);
  const [expanded, setExpanded] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const modeComp = useRef(new Compartment()).current;

  // 回调放进 ref:编辑器只创建一次,里面读到的总是最新的 props
  const props = useRef({ onCommit, saveImage, openLink, notify, readOnly });
  props.current = { onCommit, saveImage, openLink, notify, readOnly };
  /** 最近一次提交(或从文档读到)的内容 */
  const committed = useRef(note);

  const commit = () => {
    const v = viewRef.current;
    if (!v || props.current.readOnly) return;
    const text = v.state.doc.toString();
    if (text === committed.current) return;
    committed.current = text;
    props.current.onCommit(text);
  };

  const upload = (v: EditorView, file: Blob) => {
    const mark = `![](${t("imageUploading")}-${++uploadSeq})`;
    const r = v.state.selection.main;
    v.dispatch({ changes: { from: r.from, to: r.to, insert: mark }, selection: { anchor: r.from + mark.length }, userEvent: "input.paste" });
    const replace = (insert: string) => {
      const at = v.state.doc.toString().indexOf(mark);
      if (at < 0) return;
      v.dispatch({ changes: { from: at, to: at + mark.length, insert } });
      // 编辑器已经失焦(内容提交过了),补一次提交
      if (!v.hasFocus) commit();
    };
    props.current.saveImage(file).then(
      (src) => replace(imageMarkdown(src)),
      (err: unknown) => {
        replace("");
        props.current.notify(t("imageSaveFailed", err instanceof Error ? err.message : String(err)));
      }
    );
  };

  // ---------- 创建编辑器 ----------

  useEffect(() => {
    const isPreview = hostKind === "preview";
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: note,
        extensions: [
          history(),
          drawSelection(),
          dropCursor(),
          highlightSpecialChars(),
          indentOnInput(),
          EditorView.lineWrapping,
          noteTheme,
          markdown({ base: markdownLanguage }),
          syntaxHighlighting(classHighlighter),
          placeholder(t("noteEmpty")),
          keymap.of([
            { key: "Mod-b", run: (v) => toggleWrap(v, "**", t("mdBoldText")) },
            { key: "Mod-i", run: (v) => toggleWrap(v, "*", t("mdItalicText")) },
            { key: "Mod-k", run: insertLink },
            // VS Code / Obsidian 里撤销由宿主快捷键转发过来(noteCommand),编辑器自己再处理会执行两遍
            ...(isPreview ? historyKeymap : []),
            { key: "Tab", run: indentList, shift: outdentList },
            ...markdownKeymap,
            indentWithTab,
            ...defaultKeymap,
          ]),
          modeComp.of(modeExtensions(modeRef.current)),
          EditorView.updateListener.of((u) => {
            if (u.focusChanged && !u.view.hasFocus) commit();
          }),
          EditorView.domEventHandlers({
            mousedown: onMouseDown,
            paste(e, v) {
              const img = imageFromData(e.clipboardData);
              if (!img || v.state.readOnly) return false;
              e.preventDefault();
              upload(v, img);
              return true;
            },
          }),
          EditorView.contentAttributes.of({ spellcheck: "false" }),
        ],
      }),
    });
    viewRef.current = view;
    activeView = view;
    // 空备注直接进入输入状态
    if (!note && !readOnly) requestAnimationFrame(() => view.focus());
    return () => {
      commit();
      if (activeView === view) activeView = null;
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // 文档里的备注被外部改了(画布撤销、文件变化):编辑器没在输入时跟着刷新,不进编辑器自己的撤销历史
  useEffect(() => {
    const v = viewRef.current;
    if (!v || v.hasFocus || note === v.state.doc.toString()) return;
    committed.current = note;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: note }, annotations: Transaction.addToHistory.of(false) });
  }, [note]);

  // 放大 / 还原后尺寸变了,让编辑器重新量一次
  useEffect(() => {
    viewRef.current?.requestMeasure();
  }, [expanded]);

  /** ⌘ / Ctrl + 点击(锁定模式下直接点击)打开链接;点击渲染好的表格、图片时把光标放进源码 */
  function onMouseDown(e: MouseEvent, v: EditorView): boolean {
    const target = e.target as HTMLElement;
    const link = target.closest<HTMLElement>("[data-href]");
    if (link && (e.metaKey || e.ctrlKey || modeRef.current === "read")) {
      e.preventDefault();
      const href = link.dataset.href ?? "";
      if (href) props.current.openLink(href);
      return true;
    }
    if (modeRef.current === "read") return false;
    const block = target.closest<HTMLElement>(".wmd-table");
    if (block?.dataset.pos && e.button === 0) {
      e.preventDefault();
      v.dispatch({ selection: { anchor: v.state.doc.lineAt(Number(block.dataset.pos)).to } });
      v.focus();
      return true;
    }
    const img = target.closest<HTMLElement>(".wmd-image:not(.wmd-image-block)");
    if (img?.dataset.to && e.button === 0) {
      e.preventDefault();
      v.dispatch({ selection: { anchor: Number(img.dataset.to) } });
      v.focus();
      return true;
    }
    return false;
  }

  // ---------- 模式 ----------

  const setMode = (m: NoteMode) => {
    const v = viewRef.current;
    if (readOnly && m !== "read") return;
    modeRef.current = m;
    setModeState(m);
    if (!v) return;
    if (m === "read") commit();
    // 切换前后保持阅读位置:记住视口顶部那一行
    const top = v.lineBlockAtHeight(v.scrollDOM.scrollTop);
    v.dispatch({ effects: modeComp.reconfigure(modeExtensions(m)) });
    requestAnimationFrame(() => {
      v.dispatch({ effects: EditorView.scrollIntoView(top.from, { y: "start" }) });
      if (m !== "read") v.focus();
    });
  };

  // ---------- 工具栏 ----------

  const run = (fn: (v: EditorView) => unknown) => {
    const v = viewRef.current;
    if (!v || v.state.readOnly) return;
    fn(v);
    v.focus();
  };

  const tools: { key: string; icon: () => React.ReactElement; title: string; run: () => void }[] = [
    { key: "b", icon: Icon.bold, title: t("mdBold") + " (⌘B)", run: () => run((v) => toggleWrap(v, "**", t("mdBoldText"))) },
    { key: "i", icon: Icon.italic, title: t("mdItalic") + " (⌘I)", run: () => run((v) => toggleWrap(v, "*", t("mdItalicText"))) },
    { key: "s", icon: Icon.strike, title: t("mdStrike"), run: () => run((v) => toggleWrap(v, "~~", t("mdStrikeText"))) },
    { key: "h", icon: Icon.heading, title: t("mdHeading"), run: () => run((v) => applyText(v, cycleHeading)) },
    ...(["ul", "ol", "task", "quote"] as LineKind[]).map((k) => ({
      key: k,
      icon: Icon[k],
      title: t(k === "ul" ? "mdUl" : k === "ol" ? "mdOl" : k === "task" ? "mdTask" : "mdQuote"),
      run: () => run((v) => applyText(v, (s) => toggleLinePrefix(s, k))),
    })),
    { key: "code", icon: Icon.code, title: t("mdCode"), run: () => run((v) => toggleWrap(v, "`", t("mdCodeText"))) },
    { key: "codeBlock", icon: Icon.codeBlock, title: t("mdCodeBlock"), run: () => run((v) => applyText(v, codeBlock)) },
    { key: "link", icon: Icon.link, title: t("mdLink") + " (⌘K)", run: () => run(insertLink) },
    { key: "image", icon: Icon.image, title: t("mdImage"), run: () => fileRef.current?.click() },
  ];

  const onKeyDown = (e: React.KeyboardEvent) => {
    // 不让画布的快捷键(删除节点、方向键等)响应弹窗里的按键;⌘ / Ctrl 组合键照常交给宿主(复制粘贴靠它)
    stopKey(e);
    if (e.nativeEvent.isComposing) return;
    const mod = e.metaKey || e.ctrlKey;
    // 编辑器自己处理的格式快捷键不再交给 VS Code,否则 ⌘B 还会同时开关侧栏
    if (mod && !e.altKey && /^[bik]$/i.test(e.key)) e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      if (expanded) setExpanded(false);
      else onClose();
    }
  };

  // ---------- 位置 ----------

  let style: React.CSSProperties = {};
  if (!expanded) {
    const w = Math.min(W, stage.w - MARGIN * 2);
    const h = Math.min(H, stage.h - MARGIN * 2);
    let left = anchor.x + anchor.w + GAP;
    if (left + w > stage.w - MARGIN) {
      const l2 = anchor.x - GAP - w;
      left = l2 >= MARGIN ? l2 : stage.w - MARGIN - w;
    }
    left = Math.max(MARGIN, left);
    let top = anchor.y + anchor.h / 2 - 60;
    top = Math.max(MARGIN, Math.min(top, stage.h - MARGIN - h));
    style = { left, top, width: w, height: h };
  }

  const modes: NoteMode[] = readOnly ? ["read"] : ["read", "live", "source"];
  const modeTitle: Record<NoteMode, string> = { read: t("modeRead"), live: t("modeLive"), source: t("modeSource") };

  return (
    <div
      className={"wm-note" + (expanded ? " wm-note-expanded" : "")}
      data-mode={mode}
      style={style}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="wm-note-head">
        <span className="wm-note-title">
          <Icon.note />
          {t("note")}
        </span>
        <span className="wm-note-modes" role="radiogroup">
          {modes.map((m) => (
            <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} title={modeTitle[m]} onMouseDown={(e) => e.preventDefault()} onClick={() => setMode(m)}>
              {MODE_ICONS[m]}
            </button>
          ))}
        </span>
        <span className="wm-note-actions">
          <button className="wm-icon-btn" title={expanded ? t("noteRestore") : t("noteExpand")} onMouseDown={(e) => e.preventDefault()} onClick={() => setExpanded((x) => !x)}>
            {expanded ? <Icon.exitFullscreen /> : <Icon.fullscreen />}
          </button>
          <button className="wm-icon-btn" title={t("close")} onMouseDown={(e) => e.preventDefault()} onClick={onClose}>
            <Icon.close />
          </button>
        </span>
      </div>
      {mode !== "read" && (
        <div className="wm-note-tools">
          {tools.map((x) => (
            <button key={x.key} className="wm-icon-btn" title={x.title} onMouseDown={(e) => e.preventDefault()} onClick={x.run}>
              <x.icon />
            </button>
          ))}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f && viewRef.current) upload(viewRef.current, f);
            }}
          />
        </div>
      )}
      <div className="wm-note-body wm-md-live" ref={hostRef} />
    </div>
  );
}
