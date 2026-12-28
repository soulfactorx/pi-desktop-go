import { X } from "lucide-react";
import { useEffect, useState } from "react";
import * as bridge from "../bridge";
import { Modal } from "../dialogs";
import { matches } from "../text";

type Entry = NonNullable<bridge.Batch["events"]>[number];

/** Kept, and shown at a time */
const KEPT = 1000;
const SHOWN = 200;

const kind = (e: Entry) => String((e.event as { type?: unknown } | null)?.type ?? "?");

/** What Pi sent, as it came: for whoever writes extensions or looks for a fault. */
export function Events(props: { host: string; session: string; last: number; onClose: () => void }) {
  const { host, session } = props;
  const [from] = useState(Math.max(1, props.last - KEPT));
  const [events, setEvents] = useState<Entry[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [held, setHeld] = useState<Entry[]>();
  useEffect(
    () =>
      bridge.follow(
        host,
        session,
        ({ snapshot, events: more = [] }) => {
          // Too long ago: only from here on.
          if (snapshot || more.length) setEvents((all) => [...(snapshot ? [] : all), ...more].slice(-KEPT));
        },
        from,
      ),
    [host, session, from],
  );
  const all = held ?? events;
  const kinds = new Map<string, number>();
  for (const e of all) kinds.set(kind(e), (kinds.get(kind(e)) ?? 0) + 1);
  const shown = all.filter((e) => !hidden.includes(kind(e)) && (!query || matches(query, [JSON.stringify(e.event)])));
  return (
    <Modal label="Pi가 보낸 것" className="wide-box manage" onClose={props.onClose}>
      <header>
        <h2>Pi가 보낸 것</h2>
        <button className="ghost" aria-label="닫기" onClick={props.onClose}>
          <X />
        </button>
      </header>
      <div className="page events">
        <div className="buttons">
          <input type="search" aria-label="이벤트 찾기" placeholder="찾기" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button aria-pressed={!!held} onClick={() => setHeld(held ? undefined : events)}>
            {held ? "이어 받기" : "멈추기"}
          </button>
          {bridge.inspect && <button onClick={() => void bridge.inspect!()}>웹 화면 검사</button>}
        </div>
        <div className="buttons kinds">
          {[...kinds].map(([name, count]) => (
            <button key={name} aria-pressed={!hidden.includes(name)} onClick={() => setHidden((h) => (h.includes(name) ? h.filter((n) => n !== name) : [...h, name]))}>
              {name} {count}
            </button>
          ))}
        </div>
        <p className="hint">
          {all.length === 0 ? "아직 온 것이 없습니다. 메시지를 보내면 여기에 나타납니다." : `최근 것이 위에 있습니다. ${shown.length}개 가운데 ${Math.min(shown.length, SHOWN)}개를 보입니다.`}
        </p>
        {shown
          .slice(-SHOWN)
          .reverse()
          .map((e) => (
            <Event key={e.seq} entry={e} />
          ))}
      </div>
    </Modal>
  );
}

function Event({ entry }: { entry: Entry }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        #{entry.seq} {new Date(entry.at).toLocaleTimeString("ko-KR", { hour12: false })} <b>{kind(entry)}</b>
      </summary>
      {open && <pre>{JSON.stringify(entry.event, null, 2)}</pre>}
    </details>
  );
}
