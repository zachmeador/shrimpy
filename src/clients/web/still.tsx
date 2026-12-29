/* What is queued for a thread's agents and what is still going there between turns, in one block above the input: a row for each kind, which opens in place where it has more to show. */
import { Fragment } from "preact";
import type { QueuedRow, StillProcess, StillTrigger, StillWatch, ThreadStill } from "../view/index.ts";
import { backgroundCommandsCount, EMPTY, moreCount, NOT_RUNNING, queuedCount } from "../view/index.ts";
import { Glyph, Lamp, Sigil } from "./marks.tsx";
import { CONTROLS, stopWaitingTitle, waitThreadTitle } from "./words.ts";

/** Which rows of the thread's `.still` block are opened in place. */
export interface StillOpen {
  queued: boolean;
  proc: boolean;
  wait: boolean;
  trig: boolean;
}

function ProcessTail({ output }: { output: StillProcess["output"] }) {
  if (output === undefined) return null;
  if ("note" in output) return <pre>{output.note}</pre>;
  return <pre data-follow="end">{output.length > 0 ? output.join("\n") : EMPTY}</pre>;
}

/** A count of what is queued, which opens to a line for each input: when it is taken, and what it is. */
function Queued({ rows, open, toggle }: { rows: readonly QueuedRow[]; open: boolean; toggle: () => void }) {
  return (
    <>
      <button class="srow" type="button" aria-expanded={open} title={CONTROLS.stillQueuedTitle} onClick={toggle}>
        <span class="mk">
          <Glyph name="queue" />
        </span>
        <span class="what">{queuedCount(rows.length)}</span>
        <Glyph name="fold" />
      </button>
      {open && (
        <ul class="sbody tight queue">
          {rows.map(({ when, what }, at) => (
            <li key={at} class="titem cq">
              <span class="when">{when}</span>
              <span class="say">{what}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * What is queued in a thread, where there is more than one input, and what is
 * still going there between turns: background commands, open watches, triggers,
 * and agents waiting on this thread.
 */
export function Still({
  queued,
  still,
  open,
  toggle,
  jump,
  killProcess,
  cancelWatch,
  cancelTrigger,
  switchTrigger,
}: {
  queued: readonly QueuedRow[];
  still: ThreadStill;
  open: StillOpen;
  toggle: (which: keyof StillOpen) => void;
  jump: (agentId: string, threadId: string) => void;
  killProcess: (agentId: string, procId: string) => void;
  cancelWatch: (agentId: string, watchId: string) => void;
  cancelTrigger: (agentId: string, triggerId: string) => void;
  switchTrigger: (agentId: string, name: string, on: boolean) => void;
}) {
  const { manyAgents, processes, watches, triggers, waitedBy } = still;
  const several = queued.length > 1;
  if (!several && processes.length === 0 && watches.length === 0 && triggers.length === 0 && waitedBy.length === 0) return null;

  const whose = (agentName: string): string => (manyAgents ? `${agentName} · ` : "");
  const [firstProc] = processes;
  const loneProc = processes.length === 1;

  const watchGroups: { byAgent: string; byName: string; items: StillWatch[] }[] = [];
  for (const w of watches) {
    const group = watchGroups.find((each) => each.byAgent === w.byAgent);
    if (group !== undefined) group.items.push(w);
    else watchGroups.push({ byAgent: w.byAgent, byName: w.byName, items: [w] });
  }

  const pair = (w: StillWatch) => (
    <span class="pair">
      <button class={`on pg-${w.onLook.pigment}`} type="button" title={waitThreadTitle(w.byName, w.onName)} onClick={() => jump(w.byAgent, w.toThread)}>
        <Sigil look={w.onLook} size="s12" off={!w.onRunning} />
        {w.onName}
      </button>
      <span class={`age${w.onRunning ? "" : " down"}`}>
        {w.since}
        {!w.onRunning && ` · ${NOT_RUNNING}`}
      </span>
    </span>
  );

  const [firstTrig] = triggers;
  const trigSaid = (t: StillTrigger): string =>
    `${whose(t.agentName)}${t.kind === "once" ? `once at ${t.when} · ${t.say}` : `trigger ${t.id} · ${t.on ? `next ${t.when}` : t.when}`}`;
  const trigAction = (t: StillTrigger) =>
    t.kind === "once" ? (
      <button class="act" type="button" onClick={() => cancelTrigger(t.agent, t.id)}>
        {CONTROLS.cancel}
      </button>
    ) : (
      <button class="act" type="button" onClick={() => switchTrigger(t.agent, t.id, !t.on)}>
        {t.on ? CONTROLS.pause : CONTROLS.resume}
      </button>
    );

  return (
    <section class="still stepbox" aria-label={CONTROLS.stillGoing}>
      {several && <Queued rows={queued} open={open.queued} toggle={() => toggle("queued")} />}
      {firstProc !== undefined && (
        <>
          <button
            class={`srow${open.proc && loneProc ? " whole" : ""}`}
            type="button"
            aria-expanded={open.proc}
            title={CONTROLS.stillProcTitle}
            onClick={() => toggle("proc")}
          >
            <span class="mk">
              <Lamp />
            </span>
            <span class="what">{open.proc && !loneProc ? backgroundCommandsCount(processes.length) : <code>$ {firstProc.command}</code>}</span>
            {!open.proc && <span class="age">running {firstProc.since}</span>}
            {!open.proc && !loneProc && <span class="more">{moreCount(processes.length - 1)}</span>}
            <Glyph name="fold" />
          </button>
          {open.proc && (
            <ul class="sbody">
              {processes.map((proc) => (
                <li key={`${proc.agent}\n${proc.id}`}>
                  {!loneProc && <p class="cmd">$ {proc.command}</p>}
                  <ProcessTail output={proc.output} />
                  <p class="foot">
                    <span>
                      {whose(proc.agentName)}
                      {proc.id}
                      <span class="dot">·</span>
                      started {proc.started}
                      <span class="dot">·</span>
                      running {proc.since}
                    </span>
                    <button class="act end" type="button" onClick={() => killProcess(proc.agent, proc.id)}>
                      {CONTROLS.kill}
                    </button>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {watchGroups.map((group) => (
        <Fragment key={group.byAgent}>
          <div class="srow wrap">
            <span class="mk">
              <Glyph name="wait" />
            </span>
            <span class="what">
              {manyAgents ? `${group.byName} is waiting on` : "waiting on"}
              {!open.wait &&
                group.items.map((w) => (
                  <Fragment key={w.id}>
                    {" "}
                    {pair(w)}
                  </Fragment>
                ))}
            </span>
            <button
              class="unfold"
              type="button"
              aria-expanded={open.wait}
              title={CONTROLS.stillWaitTitle}
              aria-label={CONTROLS.stillWaitTitle}
              onClick={() => toggle("wait")}
            >
              <Glyph name="fold" />
            </button>
          </div>
          {open.wait && (
            <ul class="sbody tight">
              {group.items.map((w) => (
                <li key={w.id} class="titem cw">
                  <span class="who">{pair(w)}</span>
                  <button class="act" type="button" title={stopWaitingTitle(w.onName)} onClick={() => cancelWatch(w.byAgent, w.id)}>
                    {CONTROLS.stopWaiting}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Fragment>
      ))}
      {firstTrig !== undefined && triggers.length === 1 && (
        <div class="srow one">
          <span class="mk">
            <Glyph name="clock" />
          </span>
          <span class="what">{trigSaid(firstTrig)}</span>
          {trigAction(firstTrig)}
        </div>
      )}
      {firstTrig !== undefined && triggers.length > 1 && (
        <>
          <button class="srow" type="button" aria-expanded={open.trig} onClick={() => toggle("trig")}>
            <span class="mk">
              <Glyph name="clock" />
            </span>
            <span class="what">{trigSaid(firstTrig)}</span>
            <span class="more">{moreCount(triggers.length - 1)}</span>
            <Glyph name="fold" />
          </button>
          {open.trig && (
            <ul class="sbody tight">
              {triggers.map((t) => (
                <li key={`${t.kind}\n${t.agent}\n${t.id}`} class={`titem ${manyAgents ? "c4" : "c3"} pg-${t.agentLook.pigment}`}>
                  <time>{t.kind === "once" ? t.when : t.on ? `next ${t.when}` : t.when}</time>
                  {manyAgents && <b>{t.agentName}</b>}
                  <span class="say">{t.kind === "once" ? t.say : `trigger ${t.id} · ${t.say}`}</span>
                  {trigAction(t)}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {waitedBy.map((w) => (
        <div key={`${w.byAgent}\n${w.fromThread}`} class={`srow wrap pg-${w.byLook.pigment}`}>
          <span class="mk">
            <Glyph name="wait" />
          </span>
          <span class="what">
            <b class="on">
              <Sigil look={w.byLook} size="s12" />
              {w.byName}
            </b>
            {" waiting on this from "}
            <button class="lk to" type="button" title={CONTROLS.waitsFromTitle} onClick={() => jump(w.byAgent, w.fromThread)}>
              {w.fromLabel}
            </button>
          </span>
        </div>
      ))}
    </section>
  );
}
