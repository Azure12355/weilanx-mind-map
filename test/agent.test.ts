// Agent 会话:wm 记录步骤、被用户停止后拒绝写入、结束后清理;以及画布动画的时间表
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseSession, textRev, quote } from "../src/core/agent";

const WM = path.resolve("skills/weilanx-mind-map/scripts/wm.mjs");
const env = { ...process.env, WM_AGENT: "Tester", WM_AGENT_SESSION: "1" };
const wm = (...args: string[]) => execFileSync("node", [WM, ...args], { encoding: "utf8", env });
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wm-agent-")), "m.wmind");
const sess = (f: string) => path.join(path.dirname(f), ".m.wmind.agent.json");
const stop = (f: string) => path.join(path.dirname(f), ".m.wmind.stop");
const read = (f: string) => parseSession(fs.readFileSync(sess(f), "utf8"))!;

test("agent:begin / 步骤 / end", () => {
  const f = tmp();
  wm("new", f, "计划");
  const before = fs.readFileSync(f, "utf8");
  wm("session", "begin", f, "--title", "加分支");
  let s = read(f);
  assert.equal(s.agent, "Tester");
  assert.equal(s.title, "加分支");
  assert.equal(s.baseRev, textRev(before));
  assert.equal(s.steps.length, 0, "begin 会丢掉 new 自动开始的会话");
  wm("add", f, "--parent", "计划", "视频", "网站");
  wm("set", f, "计划/视频", "--text", "视频主线", "--marker", "priority-1");
  wm("set", f, "计划/视频主线", "--text", "视频主线"); // 内容没变:不记步骤
  s = read(f);
  assert.deepEqual(
    s.steps.map((x) => x.label),
    ["在「计划」下添加「视频」「网站」", "把「视频」改成「视频主线」,并修改标记"],
  );
  assert.equal(s.steps[1].rev, textRev(fs.readFileSync(f, "utf8")), "rev 是写完后全文的指纹");
  assert.match(wm("session", "end", f), /共 2 步/);
  assert.ok(!fs.existsSync(sess(f)));
});

test("agent:用户停止后拒绝写入,退出码 3,文件不变", () => {
  const f = tmp();
  wm("new", f, "R");
  wm("session", "begin", f);
  wm("add", f, "--parent", "R", "A");
  const s = read(f);
  fs.writeFileSync(stop(f), JSON.stringify({ sessionId: s.id, at: Date.now() }));
  const text = fs.readFileSync(f, "utf8");
  const r = spawnSync("node", [WM, "add", f, "--parent", "R", "B"], { encoding: "utf8", env });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /停止/);
  assert.match(r.stderr, /1\. 在「R」下添加「A」/);
  assert.equal(fs.readFileSync(f, "utf8"), text);
  assert.match(wm("session", "status", f), /已被用户停止/);
  assert.match(wm("session", "end", f), /用户中途停止/);
  assert.ok(!fs.existsSync(stop(f)) && !fs.existsSync(sess(f)));
  // 新会话不受旧停止标记影响
  wm("session", "begin", f);
  wm("add", f, "--parent", "R", "C");
  wm("session", "end", f);
});

test("agent:没有 begin 时第一次修改自动开始会话;WM_AGENT_SESSION=0 关闭", () => {
  const f = tmp();
  wm("new", f, "R");
  const s = read(f);
  assert.equal(s.implicit, true);
  assert.equal(s.steps[0].cmd, "new");
  wm("session", "end", f);
  execFileSync("node", [WM, "add", f, "--parent", "R", "X"], { env: { ...env, WM_AGENT_SESSION: "0" } });
  assert.ok(!fs.existsSync(sess(f)));
});

test("agent:步骤说明里的引用", () => {
  assert.equal(quote("a\nb"), "「a b」");
  assert.equal(quote("一二三四五六七八九十一二三四五六七八九十"), "「一二三四五六七八九十一二三四五六七…」");
});
