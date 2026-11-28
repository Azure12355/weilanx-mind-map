// 动画调度:把收到的一版版导图排成队,逐个播放生长动画。
// Agent 连续改得很快时队列会变长,播放自动加速(最多 3 倍)追上进度,不会越落越远。
import type { NodeBox } from "../../../src/core/layout";
import type { MindDoc } from "../../../src/core/types";
import type { Scene } from "../scene";
import { frameAt, makePlan, type Frame, type Plan } from "./motion";

export interface Version {
  doc: MindDoc;
  scene: Scene;
}

export interface Item {
  from: Version;
  to: Version;
  /** 这一步的说明和序号(回放和实时播放时显示) */
  label?: string;
  n?: number;
  /** 开始前停顿(回放时每步之间留一口气) */
  pause?: number;
  /** 不是 Agent 改的(git、文本编辑器):只在有节点增删 / 移动时播放 */
  structuralOnly?: boolean;
}

/** Canvas 要画的东西:frame 为空时静态地画 scene */
export interface AnimView {
  scene: Scene;
  from?: Scene;
  frame?: Frame;
}

/** 超过这么多节点的变化不播动画(比如整张大图替换),直接显示结果 */
const MAX_ANIMATED = 600;

export class Director {
  private queue: Item[] = [];
  private cur: { item: Item; plan: Plan; t: number } | null = null;
  private raf = 0;
  private last = 0;
  /** 回放速度倍数 */
  speed = 1;
  hand = false;

  constructor(
    private readonly onView: (v: AnimView | null) => void,
    private readonly onStep: (item: Item | null) => void,
    private readonly onCamera: (focus: NodeBox | null, dt: number) => void,
  ) {}

  get busy(): boolean {
    return !!this.cur || this.queue.length > 0;
  }

  enqueue(item: Item) {
    this.queue.push(item);
    if (!this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  /** 停止播放,直接显示最终结果 */
  finish() {
    this.queue = [];
    this.cur = null;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.onView(null);
    this.onStep(null);
  }

  private next(): boolean {
    while (this.queue.length) {
      const item = this.queue.shift()!;
      const plan = makePlan(item.from, item.to);
      if (!plan.visible && !item.pause) continue;
      if (item.structuralOnly && !plan.structural) continue;
      if (plan.nodes.size > MAX_ANIMATED) continue;
      this.cur = { item, plan, t: -(item.pause ?? 0) };
      this.onStep(item);
      return true;
    }
    return false;
  }

  private tick = (now: number) => {
    const dt = Math.min(64, now - this.last);
    this.last = now;
    if (!this.cur && !this.next()) {
      this.raf = 0;
      this.onView(null);
      this.onStep(null);
      return;
    }
    const c = this.cur!;
    // 队列里还有没播的版本:加速追赶
    // __wmindSlow:预览 / 测试时把动画放慢,方便截图检查中间帧
    const slow = (window as { __wmindSlow?: number }).__wmindSlow ?? 1;
    // 回放的每一步都带 pause,按设定速度播,不追赶
    const rush = c.item.pause === undefined ? Math.min(3, 1 + 0.6 * this.queue.length) : 1;
    const rate = rush * this.speed * slow;
    c.t += dt * rate;
    if (c.t < 0) {
      this.onView({ scene: c.item.from.scene });
      this.onCamera(null, dt);
    } else {
      const frame = frameAt(c.plan, c.t, this.hand);
      this.onView({ scene: c.item.to.scene, from: c.item.from.scene, frame });
      this.onCamera(this.focusBox(c.plan, c.t, frame, c.item.to.scene), dt);
      if (frame.done) this.cur = null;
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  /** 镜头该看哪:最近开始生长 / 正在变化的节点(稍微提前一点,让镜头领先半拍) */
  private focusBox(plan: Plan, t: number, frame: Frame, scene: Scene): NodeBox | null {
    let id: string | null = null;
    for (const f of plan.focus) {
      if (f.at <= t + 260) id = f.id;
      else break;
    }
    if (!id) return null;
    const box = scene.layout.nodes.get(id);
    if (!box) return null;
    const off = frame.offsets.get(id);
    // 新节点看它最终落下的位置,镜头不用追着线头跑
    const n = plan.nodes.get(id);
    if (n?.kind === "enter" || !off) return box;
    return { ...box, x: box.x + off.dx, y: box.y + off.dy };
  }
}
