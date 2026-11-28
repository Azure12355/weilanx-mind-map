// 节点图片字段、图片路径命名、备注 Markdown 渲染与格式化
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, serialize, validate } from "../src/core/doc";
import * as ops from "../src/core/ops";
import { getTopic } from "../src/core/query";
import { fromMarkdown, toMarkdown } from "../src/core/markdown";
import { newImagePath } from "../src/core/assets";
import { MindDoc } from "../src/core/types";
import { codeBlock, cycleHeading, insertLink, toggleLinePrefix, toggleWrap } from "../webview/src/markdown";

const base = (): MindDoc => ({ version: 1, root: { id: "r", text: "R", children: [{ id: "a", text: "A" }] } });

test("image:updateTopic 设置与删除,序列化键序", () => {
  let d = ops.updateTopic(base(), "a", { image: { src: "m.assets/x.png", width: 120, height: 80 } });
  const text = serialize(d);
  assert.match(text, /"text": "A",\n\s+"image": \{\n\s+"src": "m.assets\/x.png",\n\s+"width": 120,\n\s+"height": 80/);
  assert.deepEqual(parse(text).doc!.root.children![0].image, { src: "m.assets/x.png", width: 120, height: 80 });
  d = ops.updateTopic(d, "a", { image: undefined });
  assert.equal(getTopic(d, "a")!.image, undefined);
  assert.doesNotMatch(serialize(d), /image/);
});

test("image:解析时修正非法值", () => {
  const r = parse(JSON.stringify({ version: 1, root: { id: "r", text: "R", children: [
    { id: "a", text: "A", image: "a.png" },
    { id: "b", text: "B", image: { width: 10 } },
    { id: "c", text: "C", image: { src: "c.png", width: -1, height: "x" } },
  ] } }));
  const [a, b, c] = r.doc!.root.children!;
  assert.deepEqual(a.image, { src: "a.png" });
  assert.equal(b.image, undefined);
  assert.deepEqual(c.image, { src: "c.png" });
});

test("image:validate 报告缺 src 和非法宽高", () => {
  const d = base();
  (d.root.children![0] as Record<string, unknown>).image = { width: 5 };
  d.root.image = { src: "x.png", width: 0 };
  const msgs = validate(d).map((i) => i.message).join("\n");
  assert.match(msgs, /缺少 src/);
  assert.match(msgs, /宽高必须是正数/);
  assert.equal(validate(ops.updateTopic(base(), "a", { image: { src: "ok.png", width: 3 } })).length, 0);
});

test("image:Markdown 往返", () => {
  const d: MindDoc = {
    version: 1,
    root: { id: "r", text: "R", image: { src: "m.assets/root.png" }, children: [
      { id: "a", text: "A", image: { src: "m.assets/a b.png", width: 100 }, note: "说明\n![](m.assets/n.png)", children: [
        { id: "a1", text: "A1", image: { src: "m.assets/a1.png" } },
      ] },
    ] },
  };
  const md = toMarkdown(d);
  assert.match(md, /^# R\n\n!\[\]\(m\.assets\/root\.png\)\n/);
  assert.match(md, /## A\n\n!\[\]\(m\.assets\/a%20b\.png\)\n\n> 说明\n> !\[\]\(m\.assets\/n\.png\)/);
  assert.match(md, /- A1\n  !\[\]\(m\.assets\/a1\.png\)/);
  const back = fromMarkdown(md);
  assert.equal(back.root.image?.src, "m.assets/root.png");
  const a = back.root.children![0];
  assert.equal(a.image?.src, "m.assets/a b.png");
  assert.equal(a.note, "说明\n![](m.assets/n.png)");
  assert.equal(a.children![0].image?.src, "m.assets/a1.png");
});

test("image:不紧跟节点的图片行算备注", () => {
  const d = fromMarkdown("# R\n\n正文\n\n![](x.png)\n");
  assert.equal(d.root.image, undefined);
  assert.equal(d.root.note, "正文\n![](x.png)");
});

test("assets:图片路径不重名", async () => {
  const now = new Date(2026, 9, 11, 8, 46, 21);
  const taken = new Set(["产品.assets/img-20261011-084621.png", "产品.assets/img-20261011-084621-2.png"]);
  assert.equal(await newImagePath("产品", "png", (r) => taken.has(r), now), "产品.assets/img-20261011-084621-3.png");
  assert.equal(await newImagePath("产品", "jpg", (r) => taken.has(r), now), "产品.assets/img-20261011-084621.jpg");
});

test("markdown:包裹与取消包裹", () => {
  // 选中「世界」加粗
  let s = toggleWrap({ value: "你好世界", start: 2, end: 4 }, "**", "加粗");
  assert.deepEqual(s, { value: "你好**世界**", start: 4, end: 6 });
  // 再点一次取消
  assert.deepEqual(toggleWrap(s, "**", "加粗"), { value: "你好世界", start: 2, end: 4 });
  // 选中内容自带标记
  assert.deepEqual(toggleWrap({ value: "a**b**", start: 1, end: 6 }, "**", "x"), { value: "ab", start: 1, end: 2 });
  // 没有选中:插入占位并选中
  s = toggleWrap({ value: "ab", start: 1, end: 1 }, "*", "斜体");
  assert.deepEqual(s, { value: "a*斜体*b", start: 2, end: 4 });
});

test("markdown:行前缀", () => {
  const v = "一\n二\n三";
  const ul = toggleLinePrefix({ value: v, start: 0, end: v.length }, "ul");
  assert.equal(ul.value, "- 一\n- 二\n- 三");
  assert.equal(toggleLinePrefix({ ...ul, start: 0, end: ul.value.length }, "ul").value, v);
  const ol = toggleLinePrefix({ value: ul.value, start: 0, end: ul.value.length }, "ol");
  assert.equal(ol.value, "1. 一\n2. 二\n3. 三");
  assert.equal(toggleLinePrefix({ value: "x", start: 1, end: 1 }, "task").value, "- [ ] x");
  assert.equal(toggleLinePrefix({ value: "- [ ] x", start: 3, end: 3 }, "ul").value, "- x");
  const q = toggleLinePrefix({ value: "a\nb", start: 2, end: 2 }, "quote");
  assert.deepEqual(q, { value: "a\n> b", start: 4, end: 4 });
});

test("markdown:标题循环、代码块、链接", () => {
  let s = { value: "标题", start: 0, end: 0 };
  s = cycleHeading(s);
  assert.equal(s.value, "# 标题");
  s = cycleHeading(cycleHeading(s));
  assert.equal(s.value, "### 标题");
  assert.equal(cycleHeading(s).value, "标题");
  assert.deepEqual(codeBlock({ value: "ab", start: 1, end: 1 }), { value: "a\n```\n\n```\nb", start: 6, end: 6 });
  const l = insertLink({ value: "看这里", start: 1, end: 3 }, "链接");
  assert.equal(l.value, "看[这里](https://)");
  assert.equal(l.value.slice(l.start, l.end), "https://");
});
