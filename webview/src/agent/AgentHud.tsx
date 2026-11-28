// 画布顶部的 Agent 浮层:谁在用哪个 skill 改导图、正在做第几步、步骤列表、停止 / 回放 / 撤销
import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import type { AgentUi } from "./useAgent";

interface Props {
  ui: AgentUi;
  onStop(): void;
  onReplay(): void;
  onExitReplay(): void;
  onUndo(): void;
  onDismiss(): void;
  onSpeed(): void;
}

/** 各家 Agent 的点缀色,其余用编辑器强调色 */
function accentOf(agent: string): string | undefined {
  const a = agent.toLowerCase();
  if (a.includes("claude")) return "#D97757";
  if (a.includes("codex") || a.includes("gpt")) return "#10A37F";
  if (a.includes("gemini")) return "#4C8DF6";
  return undefined;
}

function Orb({ state }: { state: "work" | "done" | "stopped" | "replay" }) {
  return (
    <div className={"wm-ah-orb wm-ah-orb-" + state} aria-hidden>
      <span className="wm-ah-orb-ring" />
      <span className="wm-ah-orb-core">
        {state === "work" && (
          <svg viewBox="0 0 24 24" width="13" height="13">
            <path d="M12 2.5 L13.6 9.2 L20.2 7.2 L15.2 12 L20.2 16.8 L13.6 14.8 L12 21.5 L10.4 14.8 L3.8 16.8 L8.8 12 L3.8 7.2 L10.4 9.2 Z" fill="currentColor" />
          </svg>
        )}
        {state === "done" && (
          <svg viewBox="0 0 24 24" width="13" height="13">
            <path d="M5 12.5 L10 17 L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
        {state === "stopped" && (
          <svg viewBox="0 0 24 24" width="12" height="12">
            <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />
          </svg>
        )}
        {state === "replay" && (
          <svg viewBox="0 0 24 24" width="12" height="12">
            <path d="M8 5.5 L18.5 12 L8 18.5 Z" fill="currentColor" />
          </svg>
        )}
      </span>
    </div>
  );
}

export function AgentHud({ ui, onStop, onReplay, onExitReplay, onUndo, onDismiss, onSpeed }: Props) {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
  const s = ui.session;
  const steps = s?.steps ?? [];
  const agent = s?.agent ?? "Agent";
  const replaying = !!ui.replay;
  const active = ui.phase === "active";
  // 当前步骤:回放时是正在播的那步;进行中是最新一步;结束后全部算完成
  const current = replaying ? Math.max(1, ui.replay!.i) : active ? (ui.playing?.n ?? steps.length) : steps.length + 1;

  // 当前步骤滚到列表可见处
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(".wm-ah-li-cur")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [open, current]);

  if (!s || ui.phase === "idle") return null;

  const state: "work" | "done" | "stopped" | "replay" = replaying ? "replay" : active ? "work" : ui.phase === "stopped" ? "stopped" : "done";
  const label = ui.playing?.label ?? (replaying ? undefined : steps[steps.length - 1]?.label);
  const n = ui.playing?.n ?? (replaying ? ui.replay!.i : steps.length);

  let title: React.ReactNode;
  let sub: React.ReactNode;
  if (replaying) {
    title = <>{t("agentReplaying", Math.max(1, ui.replay!.i), ui.replay!.total)}</>;
    sub = label ? <span key={"r" + n}>{label}</span> : <span key="r0">{t("agentReplayStart")}</span>;
  } else if (active) {
    title = t("agentWorking", agent);
    sub = label ? (
      <span key={"s" + n}>
        <em>{t("agentStep", n)}</em>
        {label}
      </span>
    ) : (
      <span key="prep">{s.title ? s.title : t("agentPreparing")}</span>
    );
  } else {
    title = ui.phase === "stopped" ? t("agentStopped", agent) : ui.endReason === "timeout" ? t("agentQuiet", agent) : t("agentDone", agent);
    sub = <span key="end">{ui.undone ? t("agentUndoneShort") : ui.phase === "stopped" ? t("agentKept", steps.length) : t("agentSummary", steps.length)}</span>;
  }

  const accent = accentOf(agent);
  return (
    <div className={"wm-agent-hud wm-ah-" + state + (open ? " wm-ah-open" : "")} style={accent ? ({ "--wm-ah-accent": accent } as React.CSSProperties) : undefined} onPointerDown={(e) => e.stopPropagation()}>
      <div className="wm-ah-row">
        <Orb state={state} />
        <div className="wm-ah-main">
          <div className="wm-ah-title">
            <span className="wm-ah-title-text">{title}</span>
            <span className="wm-ah-skill" title={s.skill}>
              {s.skill}
            </span>
          </div>
          <div className="wm-ah-sub">{sub}</div>
        </div>
        <div className="wm-ah-actions">
          {steps.length > 0 && (
            <button className={"wm-ah-btn wm-ah-count" + (open ? " on" : "")} onClick={() => setOpen((o) => !o)} title={t("agentSteps")}>
              <span>{steps.length}</span>
              <svg viewBox="0 0 12 12" width="10" height="10" className="wm-ah-chev">
                <path d="M3 4.5 L6 7.5 L9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
          {active && !replaying && (
            <button className="wm-ah-btn wm-ah-stop" onClick={onStop} title={t("agentStopTip", agent)}>
              <svg viewBox="0 0 12 12" width="9" height="9">
                <rect x="1.5" y="1.5" width="9" height="9" rx="2" fill="currentColor" />
              </svg>
              {t("agentStop")}
            </button>
          )}
          {replaying && (
            <>
              <button className="wm-ah-btn wm-ah-speed" onClick={onSpeed} title={t("agentSpeed")}>
                {ui.speed}×
              </button>
              <button className="wm-ah-btn" onClick={onExitReplay}>
                {t("agentExitReplay")}
              </button>
            </>
          )}
          {!active && !replaying && (
            <>
              {ui.canReplay && (
                <button className="wm-ah-btn wm-ah-primary" onClick={onReplay}>
                  <svg viewBox="0 0 12 12" width="9" height="9">
                    <path d="M3 1.8 L10 6 L3 10.2 Z" fill="currentColor" />
                  </svg>
                  {t("agentReplay")}
                </button>
              )}
              {ui.canUndo && (
                <button className="wm-ah-btn" onClick={onUndo} title={t("agentUndoTip")}>
                  {t("agentUndo")}
                </button>
              )}
              <button className="wm-ah-btn wm-ah-x" onClick={onDismiss} title={t("agentClose")}>
                <svg viewBox="0 0 12 12" width="10" height="10">
                  <path d="M3 3 L9 9 M9 3 L3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
            </>
          )}
        </div>
      </div>
      {open && steps.length > 0 && (
        <ol className="wm-ah-list" ref={listRef}>
          {steps.map((x) => {
            const cls = x.n < current ? "wm-ah-li-done" : x.n === current ? "wm-ah-li-cur" : "wm-ah-li-todo";
            return (
              <li key={x.n} className={cls}>
                <span className="wm-ah-dot">{x.n < current || (!active && !replaying) ? "✓" : x.n}</span>
                <span className="wm-ah-li-text">{x.label}</span>
              </li>
            );
          })}
        </ol>
      )}
      {(active || replaying) && <div className="wm-ah-bar" />}
    </div>
  );
}

/** 用户自己动过视角后出现,点一下镜头重新跟着生长的位置走 */
export function FollowPill({ agent, onClick }: { agent: string; onClick(): void }) {
  return (
    <button className="wm-ah-follow" onClick={onClick}>
      <svg viewBox="0 0 16 16" width="13" height="13">
        <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="8" cy="8" r="2" fill="currentColor" />
      </svg>
      {t("agentFollow", agent)}
    </button>
  );
}
