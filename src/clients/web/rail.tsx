/*
 * The first level: the tide with its lighthouse, the agents, the rooms and
 * recent on flecked wool, and who you are on this device, with the time of day.
 */
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { Mode } from "../look/index.ts";
import type { AgentGroup, AgentsLevel, Others, Recent, Row, Section, SectionName } from "../view/index.ts";
import { OUT_OF_DATE, sectionsOf } from "../view/index.ts";
import { ThreadRow } from "./list.tsx";
import { Fleck, Glyph, Lamp, Sigil, Wordmark } from "./marks.tsx";
import { Tide } from "./tide.tsx";
import { Notes } from "./thread.tsx";
import { CONTROLS, earlierRow, noRecent, onlyLabel, RECENT_SHOWN, sectionTitle } from "./words.ts";

interface RailProps {
  agents: AgentsLevel;
  /** The member IDs of the agents that are running. */
  running: ReadonlySet<string>;
  /** The row whose list is open, by what opens it. */
  current: string | undefined;
  thread: string | undefined;
  searching: boolean;
  /** What is not working, as the page shows it here: an invitation's refusal, and what the first level says. */
  notes: string[];
  retry: string | undefined;
  me: string | undefined;
  device: string;
  mode: Mode;
  shut: ReadonlySet<SectionName>;
  /** The names of the groups that are open. */
  opened: ReadonlySet<string>;
  only: readonly string[];
  /** The pane is a strip of sigils, which has no room for a group's name. */
  strip: boolean;
  /** Buttons over the tide's right-hand corner. */
  corner: ComponentChildren;
  /** Buttons beside the time of day. */
  footer: ComponentChildren;
  choose: (row: Row) => void;
  toggleShut: (name: SectionName) => void;
  toggleGroup: (name: string) => void;
  /** Give the agents and rooms the page, from their strip of sigils beside a list or a thread. */
  widen: () => void;
  setOnly: (only: string[]) => void;
  search: () => void;
  toggleMode: () => void;
}

/** How many messages are new, a fleck beside that, and a lantern while someone works. */
function Marks({ of }: { of: Pick<Row, "unread" | "working"> }) {
  return (
    <>
      {of.unread > 0 && <span class="count">{of.unread}</span>}
      {of.unread > 0 && <Fleck />}
      {of.working && <Lamp />}
    </>
  );
}

/** An agent or a room, in its section or in what a search found. */
export function RailRow({ row, current, running, choose }: { row: Row; current: boolean; running: boolean; choose: () => void }) {
  return (
    <button class={`row${row.look === undefined ? "" : ` pg-${row.look.pigment}`}`} type="button" aria-current={current} onClick={choose}>
      {row.kind === "agent" ? <Sigil look={row.look} off={!running} /> : <span class="hash">#</span>}
      <span class="row-main">
        <b class="who">{row.name}</b>
        <span class={`sub${row.working && row.kind === "agent" ? " busy" : ""}`}>{row.detail}</span>
      </span>
      <span class="row-end">
        <Marks of={row} />
      </span>
    </button>
  );
}

function Part({ section, shut, toggle, end, children }: { section: Section; shut: boolean; toggle: () => void; end?: ComponentChildren; children: ComponentChildren }) {
  return (
    <section class={`part ${section.name}`} data-shut={String(shut)} aria-label={section.name}>
      <h2 class="label sect">
        <button class="shut" type="button" aria-expanded={!shut} title={sectionTitle(section.name, shut)} onClick={toggle}>
          <Glyph name="fold" />
          <span>{shut ? `${section.name} · ${String(section.rows.length)}` : section.name}</span>
          {shut && <Marks of={section} />}
        </button>
        {!shut && end}
      </h2>
      <div class="held">{children}</div>
    </section>
  );
}

/** The line of a group, which opens its agents in place. */
function Group({ group, open, toggle, row }: { group: AgentGroup; open: boolean; toggle: () => void; row: (each: Row) => ComponentChildren }) {
  return (
    <section class="group" data-open={String(open)} aria-label={group.name}>
      <button class="label fold" type="button" aria-expanded={open} title={sectionTitle(group.name, !open)} onClick={toggle}>
        <span class="named">
          <span>{group.name}</span>
          {!open && ` · ${String(group.rows.length)}`}
        </span>
        {!open && <Marks of={group} />}
        <Glyph name="fold" />
      </button>
      {open && <div class="rows">{group.rows.map(row)}</div>}
    </section>
  );
}

/** The mark a strip of sigils has for all the agents it leaves out. */
function Rest({ others, widen }: { others: Others; widen: () => void }) {
  return (
    <button class="row rest" type="button" title={CONTROLS.allAgents} aria-label={CONTROLS.allAgents} onClick={widen}>
      <span class="more">+{others.count}</span>
      <span class="row-end">
        <Marks of={others} />
      </span>
    </button>
  );
}

function RecentPart({ section, props }: { section: Section; props: RailProps }) {
  const [picking, setPicking] = useState(false);
  const [older, setOlder] = useState(false);
  const agentRows = props.agents.rows.filter((row) => row.kind === "agent");
  const offered = agentRows.filter((row) => props.only.includes(row.id) || props.agents.sigils.some((each) => each.id === row.id));
  const picked = agentRows.filter((row) => props.only.includes(row.id)).map((row) => row.name);
  const rows = props.agents.recent;
  const row = (each: Recent) => <ThreadRow key={each.id} row={each} current={each.id === props.thread} open={() => props.choose(each)} />;
  const pick = (id: string): void => props.setOnly(props.only.includes(id) ? props.only.filter((each) => each !== id) : [...props.only, id]);
  const rest = rows.slice(RECENT_SHOWN);
  const switcher = (
    <button class="lk" type="button" aria-expanded={picking} title={CONTROLS.filterRecent} onClick={() => setPicking(!picking)}>
      {onlyLabel(picked, agentRows.length)}
    </button>
  );
  return (
    <Part section={section} shut={props.shut.has(section.name)} toggle={() => props.toggleShut(section.name)} end={switcher}>
      {picking && (
        <div class="picker" role="group" aria-label={CONTROLS.filterRecent}>
          <button class="all" type="button" aria-pressed={picked.length === 0} onClick={() => props.setOnly([])}>
            {CONTROLS.all}
          </button>
          {offered.map((each) => (
            <button key={each.id} type="button" aria-pressed={props.only.includes(each.id)} title={each.name} aria-label={each.name} onClick={() => pick(each.id)}>
              <Sigil look={each.look} off={!props.running.has(each.id)} />
            </button>
          ))}
        </div>
      )}
      {rows.length === 0 ? <p class="hint">{noRecent(picked)}</p> : rows.slice(0, RECENT_SHOWN).map(row)}
      {rest.length > 0 && (
        <button class="label fold" type="button" aria-expanded={older} onClick={() => setOlder(!older)}>
          <span>{earlierRow(rest.length)}</span>
          <Glyph name="fold" />
        </button>
      )}
      {older && rest.map(row)}
    </Part>
  );
}

export function Rail(props: RailProps) {
  const { agents } = props;
  const [scrolled, setScrolled] = useState(false);
  const [agentSection, roomSection, recentSection] = sectionsOf(agents);
  const row = (each: Row) => (
    <RailRow key={each.id} row={each} current={each.id === props.current} running={props.running.has(each.id)} choose={() => props.choose(each)} />
  );
  const part = (section: Section | undefined, listed: readonly Row[], under?: ComponentChildren) =>
    section !== undefined &&
    section.rows.length > 0 && (
      <Part section={section} shut={props.shut.has(section.name)} toggle={() => props.toggleShut(section.name)}>
        <div class="rows">{listed.map(row)}</div>
        {under}
      </Part>
    );
  const groups = agents.groups.length > 0 && (
    <div class="groups">
      {agents.groups.map((group) => (
        <Group key={group.name} group={group} open={props.opened.has(group.name)} toggle={() => props.toggleGroup(group.name)} row={row} />
      ))}
    </div>
  );
  const rest = agents.others !== undefined && <Rest others={agents.others} widen={props.widen} />;
  return (
    <>
      <Tide connected={agents.connected} working={agentSection?.rows.filter((each) => each.working).length ?? 0} fresh={agents.stale ? 0 : agents.unread} mode={props.mode}>
        <div class="brand">
          <Wordmark />
        </div>
        {props.corner}
      </Tide>
      <Notes notes={props.notes} retry={props.retry} />
      <div class="body" data-under={String(scrolled)}>
        <div class="scroll" onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}>
          {props.strip ? part(agentSection, agents.sigils, rest) : part(agentSection, agents.listed, groups)}
          {part(roomSection, roomSection?.rows ?? [])}
          {recentSection !== undefined && (agentSection?.rows.length ?? 0) > 0 && <RecentPart section={recentSection} props={props} />}
          {agents.empty !== undefined && <p class="hint">{agents.empty}</p>}
        </div>
      </div>
      <footer class="me">
        <Sigil look={undefined} />
        <span class="row-main">
          <b>{props.me ?? ""}</b>
          <span class="sub">{agents.stale ? `${props.device} · ${OUT_OF_DATE}` : props.device}</span>
        </span>
        {props.footer}
        <button class="ib search" type="button" aria-pressed={props.searching} title={CONTROLS.search} aria-label={CONTROLS.search} onClick={props.search}>
          <Glyph name="find" />
        </button>
        <button class="ib" type="button" title={CONTROLS.mode} aria-label={CONTROLS.mode} onClick={props.toggleMode}>
          <Glyph name={props.mode === "dusk" ? "moon" : "sun"} />
        </button>
      </footer>
    </>
  );
}
