// 备注编辑器的格式命令:包裹 / 链接 / 列表缩进移植自 weilanx-markdown,
// 行前缀、标题、代码块复用 ../markdown 里的纯函数
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { indentItem, outdentItem, parseListLine } from "../../../src/core/lists";
import type { TextState } from "../markdown";

/**
 * 列表行上的 Tab / Shift+Tab:按列表结构缩进并重新编号。只替换真正变化的那几行,光标留在原文字处。
 * 不在列表行上时返回 false,交给默认的缩进命令。
 */
function listCommand(view: EditorView, fn: (lines: string[], i: number) => string[] | null): boolean {
  const state = view.state;
  if (state.readOnly) return false;
  const sel = state.selection.main;
  const first = state.doc.lineAt(sel.from).number;
  const last = state.doc.lineAt(sel.to).number;
  if (!parseListLine(state.doc.line(first).text)) return false;
  const before = state.doc.toString().split("\n");
  let lines = before;
  for (let n = first; n <= last; n++) {
    if (!parseListLine(lines[n - 1])) continue;
    lines = fn(lines, n - 1) ?? lines;
  }
  if (lines === before) return true; // 是列表行但没法再缩进(比如第一项):吞掉 Tab,不插入制表符
  let a = 0;
  while (a < lines.length && lines[a] === before[a]) a++;
  let b = 0;
  while (b < lines.length - a && lines[lines.length - 1 - b] === before[before.length - 1 - b]) b++;
  const from = state.doc.line(a + 1).from;
  const to = state.doc.line(before.length - b).to;
  const insert = lines.slice(a, lines.length - b).join("\n");
  // 光标:同一行内按「离行尾的距离」保持
  const headLine = state.doc.lineAt(sel.head);
  const fromEnd = headLine.to - sel.head;
  view.dispatch({ changes: { from, to, insert }, userEvent: "input.indent" });
  const nl = view.state.doc.line(headLine.number);
  const content = nl.from + (parseListLine(nl.text)?.contentCol ?? 0);
  view.dispatch({ selection: { anchor: Math.max(content, nl.to - fromEnd) } });
  return true;
}

export const indentList = (v: EditorView) => listCommand(v, indentItem);
export const outdentList = (v: EditorView) => listCommand(v, outdentItem);

/** 用标记包住选区;已经包着时去掉。没有选中文字时插入占位并选中 */
export function toggleWrap(view: EditorView, markText: string, placeholder = ""): boolean {
  const n = markText.length;
  view.dispatch(
    view.state.changeByRange((r) => {
      const doc = view.state.doc;
      const before = doc.sliceString(r.from - n, r.from);
      const after = doc.sliceString(r.to, r.to + n);
      if (before === markText && after === markText) {
        return {
          changes: [
            { from: r.from - n, to: r.from },
            { from: r.to, to: r.to + n },
          ],
          range: EditorSelection.range(r.from - n, r.to - n),
        };
      }
      if (r.empty && placeholder) {
        return {
          changes: { from: r.from, insert: markText + placeholder + markText },
          range: EditorSelection.range(r.from + n, r.from + n + placeholder.length),
        };
      }
      return {
        changes: [
          { from: r.from, insert: markText },
          { from: r.to, insert: markText },
        ],
        range: EditorSelection.range(r.from + n, r.to + n),
      };
    }),
    { userEvent: "input.format" }
  );
  return true;
}

export function insertLink(view: EditorView): boolean {
  view.dispatch(
    view.state.changeByRange((r) => {
      const label = view.state.sliceDoc(r.from, r.to);
      const insert = `[${label}]()`;
      // 有文字时光标进括号里填网址;没文字时光标进方括号里填文字
      const cursor = label ? r.from + insert.length - 1 : r.from + 1;
      return { changes: { from: r.from, to: r.to, insert }, range: EditorSelection.cursor(cursor) };
    }),
    { userEvent: "input.format" }
  );
  return true;
}

/** 用纯函数改写主选区所在的文字:只替换真正变化的那一段,撤销粒度和光标都自然 */
export function applyText(view: EditorView, fn: (s: TextState) => TextState): boolean {
  const state = view.state;
  if (state.readOnly) return false;
  const value = state.doc.toString();
  const sel = state.selection.main;
  const r = fn({ value, start: sel.from, end: sel.to });
  let a = 0;
  while (a < value.length && a < r.value.length && value[a] === r.value[a]) a++;
  let b = 0;
  while (b < value.length - a && b < r.value.length - a && value[value.length - 1 - b] === r.value[r.value.length - 1 - b]) b++;
  view.dispatch({
    changes: { from: a, to: value.length - b, insert: r.value.slice(a, r.value.length - b) },
    selection: EditorSelection.range(r.start, r.end),
    userEvent: "input.format",
    scrollIntoView: true,
  });
  return true;
}
