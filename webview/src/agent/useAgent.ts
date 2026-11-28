// Agent 会话在画布这一侧的状态:锁定、实时播放、回放、撤销整批修改、镜头跟随
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MindDoc } from "../../../src/core/types";
import type { NodeBox } from "../../../src/core/layout";
import { textRev, type AgentSession } from "../../../src/core/agent";
import { buildScene, type Scene } from "../scene";
import type { Viewport } from "../Canvas";
import { Director, type AnimView, type Item, type Version } from "./director";

export type Phase = "idle" | "active" | "done" | "stopped";
export type EndReason = "done" | "stopped" | "timeout";

export interface AgentMsg {
  type: "agent";
  session: AgentSession;
  stopped: boolean;
  ended?: EndReason;
}

export interface AgentUi {
  phase: Phase;
  session: AgentSession | null;
  endReason?: EndReason;
  /** 正在播放的那一步 */
  playing: { label?: string; n?: number } | null;
  /** 回放进度 */
  replay: { i: number; total: number } | null;
  follow: boolean;
  speed: number;
  canUndo: boolean;
  canReplay: boolean;
  /** 撤销过本次修改 */
  undone: boolean;
}

interface Opts {
  dark: boolean;
  docRef: React.MutableRefObject<MindDoc | null>;
  sceneRef: React.MutableRefObject<Scene | null>;
  vpRef: React.MutableRefObject<Viewport>;
  size: React.MutableRefObject<{ w: number; h: number }>;
  setViewport: (v: Viewport) => void;
  /** 会话开始锁定画布时:放弃正在进行的编辑、关掉弹窗 */
  onLock: () => void;
}

interface Rec {
  rev: string;
  doc: MindDoc;
}

/** 收到的版本记最近这么多份,用来找会话开始前的样子 */
const RING = 60;
/** 会话结束后这么久内到达的版本仍算这次会话的(文件变化通知可能比会话结束晚到) */
const LATE_MS = 2500;

export function useAgent(o: Opts) {
  const opts = useRef(o);
  opts.current = o;
  const [view, setView] = useState<AnimView | null>(null);
  const [phase, setPhaseState] = useState<Phase>("idle");
  const phaseRef = useRef<Phase>("idle");
  const [session, setSession] = useState<AgentSession | null>(null);
  const sessionRef = useRef<AgentSession | null>(null);
  const [endReason, setEndReason] = useState<EndReason | undefined>();
  const endedAt = useRef(0);
  const [playing, setPlaying] = useState<AgentUi["playing"]>(null);
  const [replay, setReplay] = useState<AgentUi["replay"]>(null);
  const replayRef = useRef(false);
  const [follow, setFollowState] = useState(true);
  const followRef = useRef(true);
  const [speed, setSpeed] = useState(1);
  const [undone, setUndone] = useState(false);
  const ring = useRef<Rec[]>([]);
  const base = useRef<MindDoc | null>(null);
  const versions = useRef<Rec[]>([]);
  /** 最后排进队列的版本,下一段动画从它开始 */
  const tail = useRef<Version | null>(null);

  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  const setFollow = useCallback((f: boolean) => {
    followRef.current = f;
    setFollowState(f);
  }, []);

  const director = useMemo(
    () =>
      new Director(
        (v) => {
          setView(v);
          if (!v) tail.current = null;
        },
        (item) => {
          setPlaying(item ? { label: item.label ?? labelFor(item), n: item.n } : null);
          if (replayRef.current) {
            if (item?.n) setReplay((r) => (r ? { ...r, i: item.n! } : r));
            else if (!item) {
              replayRef.current = false;
              setReplay(null);
            }
          }
        },
        (box, dt) => camera(box, dt),
      ),
    [],
  );
  useEffect(() => () => director.finish(), [director]);

  /** 步骤说明:按版本指纹到会话里找 */
  const revOf = useRef(new WeakMap<MindDoc, string>());
  function labelFor(item: Item): string | undefined {
    const rev = revOf.current.get(item.to.doc);
    const s = sessionRef.current;
    return rev && s ? s.steps.find((x) => x.rev === rev)?.label : undefined;
  }

  /** 镜头:让正在生长的节点留在视野里,平滑地移过去;用户自己动过视角后不再跟随 */
  function camera(box: NodeBox | null, dt: number) {
    if (!followRef.current || !box) return;
    const { w, h } = opts.current.size.current;
    if (!w) return;
    const v = opts.current.vpRef.current;
    const m = Math.max(48, Math.min(w, h) * 0.16);
    const sx = box.x * v.k + v.x;
    const sy = box.y * v.k + v.y;
    const ex = sx + box.w * v.k;
    const ey = sy + box.h * v.k;
    let dx = 0;
    let dy = 0;
    if (ex - sx > w - 2 * m) dx = w / 2 - (sx + ex) / 2;
    else if (sx < m) dx = m - sx;
    else if (ex > w - m) dx = w - m - ex;
    if (ey - sy > h - 2 * m) dy = h / 2 - (sy + ey) / 2;
    else if (sy < m) dy = m - sy;
    else if (ey > h - m) dy = h - m - ey;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    const a = 1 - Math.exp(-dt / 280);
    opts.current.setViewport({ ...v, x: v.x + dx * a, y: v.y + dy * a });
  }

  const remember = (doc: MindDoc, rev: string) => {
    revOf.current.set(doc, rev);
    ring.current.push({ rev, doc });
    if (ring.current.length > RING) ring.current.shift();
  };

  const versionOf = (doc: MindDoc): Version => ({ doc, scene: buildScene(doc, opts.current.dark) });

  const inSession = () => phaseRef.current === "active" || (endedAt.current && Date.now() - endedAt.current < LATE_MS && phaseRef.current !== "idle");

  /** 文件被外部改了(Agent、git、文本编辑器) */
  const external = (prev: MindDoc | null, next: MindDoc, text: string) => {
    remember(next, textRev(text));
    const agent = !!inSession();
    if (agent) versions.current.push({ rev: textRev(text), doc: next });
    if (!prev) return;
    if (replayRef.current) exitReplay();
    const from = tail.current ?? (opts.current.sceneRef.current ? { doc: prev, scene: opts.current.sceneRef.current } : versionOf(prev));
    const to = versionOf(next);
    director.hand = to.scene.look === "hand";
    tail.current = to;
    const s = sessionRef.current;
    const step = agent && s ? s.steps.find((x) => x.rev === textRev(text)) : undefined;
    director.enqueue({ from, to, label: step?.label, n: step?.n, structuralOnly: !agent });
  };

  /** 用户自己改了:记下版本,停掉动画直接显示结果 */
  const own = (next: MindDoc, text: string) => {
    remember(next, textRev(text));
    if (director.busy) director.finish();
  };

  const start = (s: AgentSession) => {
    const r = ring.current;
    let idx = -1;
    for (let i = r.length - 1; i >= 0; i--) if (r[i].rev === s.baseRev) {
      idx = i;
      break;
    }
    base.current = idx >= 0 ? r[idx].doc : opts.current.docRef.current;
    versions.current = idx >= 0 ? r.slice(idx + 1) : [];
    endedAt.current = 0;
    setUndone(false);
    setEndReason(undefined);
    setFollow(true);
    if (replayRef.current) exitReplay();
    opts.current.onLock();
  };

  const message = (m: AgentMsg) => {
    const cur = sessionRef.current;
    if (m.ended) {
      if (!cur || cur.id !== m.session.id) return;
      sessionRef.current = m.session;
      setSession(m.session);
      endedAt.current = Date.now();
      setEndReason(m.ended);
      setPhase(m.stopped || m.ended === "stopped" ? "stopped" : "done");
      return;
    }
    if (!cur || cur.id !== m.session.id || phaseRef.current === "idle" || phaseRef.current === "done") start(m.session);
    sessionRef.current = m.session;
    setSession(m.session);
    setPhase(m.stopped ? "stopped" : "active");
    if (m.stopped) setEndReason("stopped");
  };

  const stop = (post: () => void) => {
    if (phaseRef.current !== "active") return;
    post();
    setPhase("stopped");
    setEndReason("stopped");
  };

  const lastDoc = () => versions.current[versions.current.length - 1]?.doc;

  const replayAll = () => {
    const b = base.current;
    const vs = versions.current;
    if (!b || !vs.length) return;
    director.finish();
    replayRef.current = true;
    setReplay({ i: 0, total: vs.length });
    setFollow(true);
    const s = sessionRef.current;
    let prev = versionOf(b);
    director.hand = prev.scene.look === "hand";
    vs.forEach((v, i) => {
      const to = versionOf(v.doc);
      const step = s?.steps.find((x) => x.rev === v.rev);
      director.enqueue({ from: prev, to, label: step?.label, n: i + 1, pause: i === 0 ? 420 : 360 });
      prev = to;
    });
    tail.current = null;
  };

  function exitReplay() {
    replayRef.current = false;
    setReplay(null);
    director.finish();
  }

  /** 撤销本次 Agent 的全部修改:返回会话开始前的文档,由调用方提交 */
  const undoAll = (): MindDoc | null => {
    const b = base.current;
    if (!b) return null;
    setUndone(true);
    return b;
  };

  const dismiss = () => {
    if (replayRef.current) exitReplay();
    setPhase("idle");
    sessionRef.current = null;
    setSession(null);
    setEndReason(undefined);
    endedAt.current = 0;
  };

  const cycleSpeed = () =>
    setSpeed((sp) => {
      const next = sp === 1 ? 2 : sp === 2 ? 0.5 : 1;
      director.speed = next;
      return next;
    });

  /** 用户自己缩放 / 拖动了视角 */
  const userCamera = useCallback(() => {
    if (followRef.current && (phaseRef.current === "active" || director.busy)) setFollow(false);
  }, [director, setFollow]);

  const cur = o.docRef.current;
  const finished = phase === "done" || phase === "stopped";
  const ui: AgentUi = {
    phase,
    session,
    endReason,
    playing,
    replay,
    follow,
    speed,
    canUndo: finished && !undone && !!base.current && !!cur && cur === lastDoc() && base.current !== cur,
    canReplay: finished && !!base.current && versions.current.length > 0,
    undone,
  };

  return {
    ui,
    view,
    locked: phase === "active" || !!replay,
    external,
    own,
    message,
    stop,
    replay: replayAll,
    exitReplay,
    undoAll,
    dismiss,
    cycleSpeed,
    setFollow,
    userCamera,
    finish: () => director.finish(),
  };
}
