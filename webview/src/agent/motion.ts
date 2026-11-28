// 生长动画:比较前后两版场景,排出时间表(plan),再算出任意时刻的画面(frame)。
//
// 节奏(rate = 1 时):
//   已有节点让位 / 换位置   0 → 560ms,缓出(先快后慢,像被轻轻推开)
//   删除的节点              0 → 380ms,缩回父节点并淡出,连线跟着收回
//   新节点                  连线从父节点像藤蔓一样伸出来(480ms),节点骑在线头上,
//                           从 0.35 倍放大到 1 倍并略微回弹(680ms),落定后外圈泛起一圈柔光
//   多个新节点              按大纲顺序依次长出,间隔随数量自动收紧,子节点等父节点先长出一截
//   改了文字 / 样式的节点    轻轻放大一下再回落,同时泛起柔光
//   外框、概括、联系线      节点都落定后再淡入 / 描出来
import type { Edge, LayoutResult, NodeBox } from "../../../src/core/layout";
import { relationshipGeom } from "../../../src/core/layout/geometry";
import type { MindDoc, Topic } from "../../../src/core/types";
import type { Scene } from "../scene";

export const MOVE_MS = 560;
export const EXIT_MS = 380;
export const GROW_MS = 480;
export const POP_MS = 680;
export const GLOW_MS = 1100;
export const DECOR_MS = 620;

export type Kind = "enter" | "exit" | "move" | "stay";

export interface NodePlan {
  id: string;
  kind: Kind;
  /** 旧位置(exit / move / stay) */
  from?: NodeBox;
  /** 新位置(enter / move / stay) */
  to?: NodeBox;
  /** 新节点开始生长的时间 */
  start: number;
  /** 内容或样式变了:泛光 + 轻弹 */
  changed: boolean;
  /** 新布局里的父节点(用来跟随父节点的移动) */
  parentId?: string;
  /** 新节点的入边;没有入边的(中心主题、自由主题、概括)原地放大 */
  edge?: Edge;
  /** 旧入边(删除 / 移动的节点) */
  oldEdge?: Edge;
}

export interface Plan {
  nodes: Map<string, NodePlan>;
  /** 画的顺序:父节点在前 */
  order: string[];
  /** 外框 / 概括括号 / 联系线中,几何有变化的:id → 开始淡入的时间 */
  decor: Map<string, number>;
  /** 镜头关注点:时间 → 节点 */
  focus: { at: number; id: string }[];
  duration: number;
  /** 有没有值得播放的变化 */
  visible: boolean;
  /** 有节点增删或移动(只改文字 / 样式时为 false) */
  structural: boolean;
}

// ---------- 缓动 ----------

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
export const easeOutQuint = (t: number) => 1 - Math.pow(1 - t, 5);
export const easeInCubic = (t: number) => t * t * t;
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** 带一点回弹的放大 */
export const easeOutBack = (t: number, s = 1.25) => 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ---------- 比较 ----------

/** 节点自身的内容(不含子节点),用来判断有没有改过 */
function ownSig(tp: Topic | undefined): string {
  if (!tp) return "";
  const { children: _c, summaries: _s, boundaries: _b, collapsed: _f, ...rest } = tp;
  return JSON.stringify(rest);
}

const boxMoved = (a: NodeBox, b: NodeBox) => Math.abs(a.x - b.x) > 0.5 || Math.abs(a.y - b.y) > 0.5;

function decorSigs(scene: Scene, doc: MindDoc): Map<string, string> {
  const L = scene.layout;
  const m = new Map<string, string>();
  for (const g of L.boundaries) m.set(g.id, `${g.x | 0},${g.y | 0},${g.w | 0},${g.h | 0},${JSON.stringify(scene.ranges.get(g.id)?.range ?? "")}`);
  for (const g of L.summaries) m.set(g.id + "#bracket", JSON.stringify(g));
  for (const r of doc.relationships ?? []) {
    const a = L.nodes.get(r.from);
    const b = L.nodes.get(r.to);
    if (a && b) m.set(r.id, relationshipGeom(a, b, r.controls).d + JSON.stringify(r));
  }
  return m;
}

/**
 * 排时间表。prev / next 是前后两版的场景与文档。
 * 新节点按新布局里的大纲顺序(先父后子、兄弟从上到下)依次生长。
 */
export function makePlan(prev: { scene: Scene; doc: MindDoc }, next: { scene: Scene; doc: MindDoc }): Plan {
  const A = prev.scene.layout;
  const B = next.scene.layout;
  const nodes = new Map<string, NodePlan>();
  const edgeTo = (L: LayoutResult) => new Map(L.edges.map((e) => [e.to, e]));
  const inA = edgeTo(A);
  const inB = edgeTo(B);

  // 新布局的大纲顺序
  const order: string[] = [];
  const seen = new Set<string>();
  const kids = new Map<string, string[]>();
  for (const b of B.nodes.values()) {
    if (!b.parentId) continue;
    if (!kids.has(b.parentId)) kids.set(b.parentId, []);
    kids.get(b.parentId)!.push(b.id);
  }
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    order.push(id);
    for (const c of kids.get(id) ?? []) visit(c);
  };
  for (const b of B.nodes.values()) if (!b.parentId || !B.nodes.has(b.parentId)) visit(b.id);
  for (const b of B.nodes.values()) visit(b.id);

  let moved = 0;
  let changedCount = 0;
  const enters: string[] = [];
  const exits: string[] = [];
  for (const id of order) {
    const to = B.nodes.get(id)!;
    const from = A.nodes.get(id);
    if (!from) {
      enters.push(id);
      nodes.set(id, { id, kind: "enter", to, start: 0, changed: false, parentId: to.parentId, edge: inB.get(id) });
      continue;
    }
    // 换到中心主题另一侧的分支:不从中心横穿过去,在原来那侧缩回、在新的一侧重新长出来
    if (from.dir !== to.dir) {
      enters.push(id);
      nodes.set(id, { id, kind: "enter", to, start: 0, changed: false, parentId: to.parentId, edge: inB.get(id) });
      nodes.set("flip:" + id, { id, kind: "exit", from, start: 0, changed: false, parentId: from.parentId, oldEdge: inA.get(id) });
      exits.push("flip:" + id);
      continue;
    }
    const isMove = boxMoved(from, to);
    const changed = ownSig(prev.scene.topics.get(id)) !== ownSig(next.scene.topics.get(id)) || from.w !== to.w || from.h !== to.h;
    if (isMove) moved++;
    if (changed) changedCount++;
    nodes.set(id, { id, kind: isMove ? "move" : "stay", from, to, start: 0, changed, parentId: to.parentId, edge: inB.get(id), oldEdge: inA.get(id) });
  }
  for (const b of A.nodes.values()) {
    if (B.nodes.has(b.id)) continue;
    exits.push(b.id);
    nodes.set(b.id, { id: b.id, kind: "exit", from: b, start: 0, changed: false, parentId: b.parentId, oldEdge: inA.get(b.id) });
  }
  // 换主题之类一下改了很多节点时不逐个泛光,免得满屏闪
  if (changedCount > 14) for (const n of nodes.values()) n.changed = false;

  // 新节点的出场时间
  const lead = moved || exits.length ? 170 : 0;
  const stagger = enters.length <= 1 ? 0 : Math.max(38, Math.min(125, 2600 / enters.length));
  let cursor = lead;
  let lastLand = lead;
  for (const id of enters) {
    const n = nodes.get(id)!;
    const parent = n.parentId ? nodes.get(n.parentId) : undefined;
    let start = cursor;
    // 父节点也是新长出来的:等它的线伸出一大半再长
    if (parent?.kind === "enter") start = Math.max(start, parent.start + GROW_MS * 0.62);
    if (n.to!.kind === "summary") start = Math.max(start, lastLand - 120);
    n.start = start;
    cursor = start + stagger;
    lastLand = Math.max(lastLand, start + GROW_MS);
  }

  // 外框、概括、联系线
  const da = decorSigs(prev.scene, prev.doc);
  const db = decorSigs(next.scene, next.doc);
  const decorAt = Math.max(enters.length ? lastLand - 80 : 0, moved || exits.length ? MOVE_MS * 0.75 : 0);
  const decor = new Map<string, number>();
  for (const [id, sig] of db) if (da.get(id) !== sig) decor.set(id, decorAt);

  // 镜头关注点:先是被改动 / 让位的节点,再依次是新节点
  const focus: Plan["focus"] = [];
  for (const n of nodes.values()) if (n.kind !== "enter" && n.kind !== "exit" && n.changed) focus.push({ at: 0, id: n.id });
  for (const id of enters) focus.push({ at: nodes.get(id)!.start, id });
  focus.sort((a, b) => a.at - b.at);

  const glowTail = [...nodes.values()].some((n) => n.changed) ? GLOW_MS : 0;
  const duration = Math.max(
    moved ? MOVE_MS : 0,
    exits.length ? EXIT_MS : 0,
    enters.length ? lastLand + (POP_MS - GROW_MS) + 160 : 0,
    decor.size ? decorAt + DECOR_MS : 0,
    glowTail,
  );
  const visible = enters.length + exits.length + moved + changedCount + decor.size > 0;
  return { nodes, order: [...order, ...exits], decor, focus, duration, visible, structural: enters.length + exits.length + moved > 0 };
}

// ---------- 画面 ----------

export interface FrameNode {
  id: string;
  /** 用前一版还是后一版的场景画(删除的节点只在前一版里) */
  side: "from" | "to";
  /** 画在哪(尺寸用最终尺寸) */
  box: NodeBox;
  /** 以 origin 为中心缩放 */
  scale: number;
  origin: { x: number; y: number };
  alpha: number;
}

export interface FrameEdge {
  key: string;
  side: "from" | "to";
  edge: Edge;
  alpha: number;
  /** 手绘画法用描边显现代替几何生长:0~1 */
  reveal?: number;
}

export interface Glow {
  id: string;
  box: NodeBox;
  /** 0~1 */
  t: number;
}

export interface Frame {
  nodes: FrameNode[];
  edges: FrameEdge[];
  glows: Glow[];
  /** 外框 / 概括 / 联系线的透明度,没列出的是 1 */
  decor: Map<string, number>;
  /** 节点当前的位移(相对最终位置),给镜头用 */
  offsets: Map<string, { dx: number; dy: number }>;
  done: boolean;
}

/** t 时刻的画面。hand = 手绘画法(连线是抖动的线,不能逐帧改几何,改用描边显现 / 交叉淡化) */
export function frameAt(plan: Plan, t: number, hand: boolean): Frame {
  const offsets = new Map<string, { dx: number; dy: number }>();
  const out: FrameNode[] = [];
  const edges: FrameEdge[] = [];
  const glows: Glow[] = [];
  const pm = easeOutQuint(clamp01(t / MOVE_MS));

  for (const id of plan.order) {
    const n = plan.nodes.get(id)!;
    if (n.kind === "exit") continue;
    const to = n.to!;
    const parentOff = (n.parentId && offsets.get(n.parentId)) || { dx: 0, dy: 0 };
    if (n.kind === "stay" || n.kind === "move") {
      const dx = n.kind === "move" ? lerp(n.from!.x - to.x, 0, pm) : 0;
      const dy = n.kind === "move" ? lerp(n.from!.y - to.y, 0, pm) : 0;
      offsets.set(id, { dx, dy });
      let scale = 1;
      if (n.changed) {
        const b = clamp01(t / 520);
        scale = 1 + 0.06 * Math.sin(Math.PI * b) * (1 - b * 0.3);
        if (t < GLOW_MS) glows.push({ id, box: { ...to, x: to.x + dx, y: to.y + dy }, t: t / GLOW_MS });
      }
      out.push({ id, side: "to", box: { ...to, x: to.x + dx, y: to.y + dy }, scale, origin: { x: to.x + dx + to.w / 2, y: to.y + dy + to.h / 2 }, alpha: 1 });
      continue;
    }
    // 新节点
    const local = t - n.start;
    if (local <= 0) {
      offsets.set(id, { dx: parentOff.dx, dy: parentOff.dy });
      continue;
    }
    const g = easeOutCubic(clamp01(local / GROW_MS));
    const pop = clamp01(local / POP_MS);
    const scale = 0.35 + 0.65 * easeOutBack(pop);
    const alpha = easeOutCubic(clamp01(local / 260));
    const e = n.edge;
    let dx = parentOff.dx;
    let dy = parentOff.dy;
    let origin = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
    if (e && !hand) {
      // 节点骑在线头上:线头从父节点出发,伸到最终位置
      dx += (e.x1 - e.x2) * (1 - g);
      dy += (e.y1 - e.y2) * (1 - g);
      origin = { x: e.x2, y: e.y2 };
    } else if (e && hand) {
      dx += (e.x1 - e.x2) * (1 - g) * 0.35;
      dy += (e.y1 - e.y2) * (1 - g) * 0.35;
      origin = { x: e.x2, y: e.y2 };
    }
    offsets.set(id, { dx, dy });
    out.push({ id, side: "to", box: { ...to, x: to.x + dx, y: to.y + dy }, scale, origin: { x: origin.x + dx, y: origin.y + dy }, alpha });
    if (local > GROW_MS * 0.85 && local < GROW_MS * 0.85 + GLOW_MS) glows.push({ id, box: to, t: (local - GROW_MS * 0.85) / GLOW_MS });
  }

  // 连线:跟着两端节点走
  for (const id of plan.order) {
    const n = plan.nodes.get(id)!;
    if (n.kind === "exit") continue;
    const e = n.edge ?? null;
    const own = offsets.get(id) ?? { dx: 0, dy: 0 };
    const par = (n.parentId && offsets.get(n.parentId)) || { dx: 0, dy: 0 };
    if (n.kind !== "enter") {
      if (!e) continue;
      const live = { ...e, x1: e.x1 + par.dx, y1: e.y1 + par.dy, x2: e.x2 + own.dx, y2: e.y2 + own.dy };
      const o = n.oldEdge;
      const same = !!o && o.from === e.from && Math.abs(o.x1 - e.x1) + Math.abs(o.y1 - e.y1) + Math.abs(o.x2 - e.x2) + Math.abs(o.y2 - e.y2) < 1;
      if (!hand || same || !o) edges.push({ key: id, side: "to", edge: hand ? e : live, alpha: 1 });
      else if (pm >= 1) edges.push({ key: id, side: "to", edge: e, alpha: 1 });
      else {
        edges.push({ key: "o-" + id, side: "from", edge: o, alpha: 1 - pm });
        edges.push({ key: id, side: "to", edge: e, alpha: pm });
      }
      continue;
    }
    {
      if (!e) continue;
      const local = t - n.start;
      if (local <= 0) continue;
      const g = easeOutCubic(clamp01(local / GROW_MS));
      if (hand) edges.push({ key: id, side: "to", edge: { ...e, x1: e.x1 + par.dx, y1: e.y1 + par.dy, x2: e.x2 + par.dx, y2: e.y2 + par.dy }, alpha: 1, reveal: g });
      else edges.push({ key: id, side: "to", edge: { ...e, x1: e.x1 + par.dx, y1: e.y1 + par.dy, x2: e.x2 + own.dx, y2: e.y2 + own.dy }, alpha: 1 });
    }
  }

  // 删除的节点:缩回父节点
  const pe = clamp01(t / EXIT_MS);
  const ex = easeInCubic(pe);
  for (const key of plan.order) {
    const n = plan.nodes.get(key)!;
    if (n.kind !== "exit" || pe >= 1) continue;
    const id = n.id;
    const from = n.from!;
    const e = n.oldEdge;
    const dx = e ? (e.x1 - e.x2) * ex * 0.6 : 0;
    const dy = e ? (e.y1 - e.y2) * ex * 0.6 : 0;
    out.push({ id, side: "from", box: { ...from, x: from.x + dx, y: from.y + dy }, scale: 1 - 0.55 * ex, origin: e ? { x: e.x2 + dx, y: e.y2 + dy } : { x: from.x + from.w / 2, y: from.y + from.h / 2 }, alpha: 1 - easeOutCubic(pe) });
    if (e) {
      if (hand) edges.push({ key: "x-" + key, side: "from", edge: e, alpha: 1 - pe });
      else {
        // 连线比节点收得快一点,最后完全淡出,不留线头
        const r = easeOutCubic(pe);
        edges.push({ key: "x-" + key, side: "from", edge: { ...e, x2: lerp(e.x2, e.x1, r), y2: lerp(e.y2, e.y1, r) }, alpha: 1 - easeInCubic(pe) });
      }
    }
  }

  const decor = new Map<string, number>();
  for (const [id, at] of plan.decor) decor.set(id, easeInOutCubic(clamp01((t - at) / DECOR_MS)));

  return { nodes: out, edges, glows, decor, offsets, done: t >= plan.duration };
}

