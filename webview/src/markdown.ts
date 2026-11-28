// 备注工具栏用到的源码格式化(纯函数,便于测试)

// ---------- 源码格式化 ----------

/** textarea 的内容和选区 */
export interface TextState {
  value: string;
  start: number;
  end: number;
}

/** 在选区两侧包裹标记;已包裹时取消。没有选中文字时插入占位并选中占位 */
export function toggleWrap(s: TextState, marker: string, placeholder: string): TextState {
  const { value, start, end } = s;
  const n = marker.length;
  const sel = value.slice(start, end);
  // 选区外侧已经有标记
  if (value.slice(start - n, start) === marker && value.slice(end, end + n) === marker) {
    return { value: value.slice(0, start - n) + sel + value.slice(end + n), start: start - n, end: end - n };
  }
  // 选区本身带着标记
  if (sel.length >= n * 2 && sel.startsWith(marker) && sel.endsWith(marker)) {
    const inner = sel.slice(n, sel.length - n);
    return { value: value.slice(0, start) + inner + value.slice(end), start, end: start + inner.length };
  }
  const body = sel || placeholder;
  return { value: value.slice(0, start) + marker + body + marker + value.slice(end), start: start + n, end: start + n + body.length };
}

/** 选区覆盖的整行范围 */
function lineRange(value: string, start: number, end: number): [number, number] {
  const a = value.lastIndexOf("\n", start - 1) + 1;
  // 选区以换行结尾时不算下一行
  const e = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const nl = value.indexOf("\n", e);
  return [a, nl === -1 ? value.length : nl];
}

function replaceLines(s: TextState, map: (lines: string[]) => string[]): TextState {
  const [a, b] = lineRange(s.value, s.start, s.end);
  const lines = s.value.slice(a, b).split("\n");
  const out = map(lines).join("\n");
  const value = s.value.slice(0, a) + out + s.value.slice(b);
  if (s.start === s.end && lines.length === 1) {
    // 只有光标:保持光标在原来那行文字的相对位置
    const caret = Math.max(a, s.start + (out.length - (b - a)));
    return { value, start: caret, end: caret };
  }
  return { value, start: a, end: a + out.length };
}

export type LineKind = "ul" | "ol" | "task" | "quote";

const LINE_RE: Record<LineKind, RegExp> = {
  ul: /^(\s*)[-*+]\s(?!\[[ xX]\]\s)/,
  ol: /^(\s*)\d+[.)]\s/,
  task: /^(\s*)[-*+]\s\[[ xX]\]\s/,
  quote: /^(\s*)>\s?/,
};

/** 给选中的每一行加 / 去掉列表、任务、引用前缀 */
export function toggleLinePrefix(s: TextState, kind: LineKind): TextState {
  return replaceLines(s, (lines) => {
    const re = LINE_RE[kind];
    const filled = lines.filter((l) => l.trim());
    const all = filled.length > 0 && filled.every((l) => re.test(l));
    if (all) return lines.map((l) => l.replace(re, "$1"));
    let n = 0;
    return lines.map((l) => {
      if (!l.trim() && lines.length > 1) return l;
      // 先去掉其他种类的前缀,避免叠成「- 1. 」
      let body = l;
      for (const k of Object.keys(LINE_RE) as LineKind[]) body = body.replace(LINE_RE[k], "$1");
      const indent = /^\s*/.exec(body)![0];
      const text = body.slice(indent.length);
      n++;
      const prefix = kind === "ul" ? "- " : kind === "ol" ? `${n}. ` : kind === "task" ? "- [ ] " : "> ";
      return indent + prefix + text;
    });
  });
}

/** 标题:正文 → # → ## → ### → 正文 循环 */
export function cycleHeading(s: TextState): TextState {
  return replaceLines(s, (lines) =>
    lines.map((l) => {
      const m = /^(#{1,6})\s+/.exec(l);
      const level = m ? m[1].length : 0;
      const body = m ? l.slice(m[0].length) : l;
      const next = level >= 3 ? 0 : level + 1;
      return next ? "#".repeat(next) + " " + body : body;
    })
  );
}

/** 代码块:选中内容放进 ``` 围栏;没有选中时插入空代码块,光标放在里面 */
export function codeBlock(s: TextState): TextState {
  const { value, start, end } = s;
  const sel = value.slice(start, end);
  const before = start > 0 && value[start - 1] !== "\n" ? "\n" : "";
  const after = end < value.length && value[end] !== "\n" ? "\n" : "";
  const head = before + "```\n";
  const block = head + sel + "\n```" + after;
  const caret = start + head.length;
  return { value: value.slice(0, start) + block + value.slice(end), start: caret, end: caret + sel.length };
}

/** 链接:[选中文字](url),选中 url 方便直接输入 */
export function insertLink(s: TextState, textPlaceholder: string): TextState {
  const { value, start, end } = s;
  const text = value.slice(start, end) || textPlaceholder;
  const url = "https://";
  const ins = `[${text}](${url})`;
  const urlStart = start + text.length + 3;
  return { value: value.slice(0, start) + ins + value.slice(end), start: urlStart, end: urlStart + url.length };
}

/** 在选区处插入文字,光标放在插入内容之后 */
export function insertText(s: TextState, text: string): TextState {
  const value = s.value.slice(0, s.start) + text + s.value.slice(s.end);
  const caret = s.start + text.length;
  return { value, start: caret, end: caret };
}

/** 图片的 Markdown;路径里的空格转义,否则不是合法链接 */
export function imageMarkdown(src: string, alt = ""): string {
  return `![${alt}](${src.replace(/ /g, "%20")})`;
}
