import { useEffect, useRef, useState } from "react";
import { Modal, type MenuItem } from "./dialogs";
import { matches } from "./text";

/** Beside what has no icon of its own */
const Dot = () => <span className="no-icon" />;

export interface Command extends MenuItem {
  group: string;
  /** More to find it by */
  about?: string;
}

const LISTED = 100;

/** Everything there is to do, and every conversation, found by typing. */
export function Palette(props: { commands: Command[]; query?: string; onClose: () => void }) {
  const [query, setQuery] = useState(props.query ?? "");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const found = props.commands.filter((c) => !c.disabled && matches(query, [c.group, c.label, c.about])).slice(0, LISTED);
  useEffect(() => void list.current?.querySelector(".at")?.scrollIntoView({ block: "nearest" }), [at]);
  const run = (c: Command | undefined) => {
    if (!c) return;
    props.onClose();
    c.run();
  };
  return (
    <Modal label="무엇이든 찾기" className="tall palette" onClose={props.onClose}>
      <input
        autoFocus
        type="search"
        aria-label="찾을 것"
        placeholder="할 일이나 대화 찾기"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
          if (step) {
            e.preventDefault();
            setAt((at + step + found.length) % Math.max(1, found.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            run(found[at]);
          }
        }}
      />
      <div className="rows" ref={list}>
        {found.map((c, i) => (
          <button key={i} className={i === at ? "at" : ""} onClick={() => run(c)}>
            {c.icon ?? <Dot />}
            <span>
              {c.label} <small>{c.about}</small>
            </span>
            <small>{c.group}</small>
          </button>
        ))}
        {found.length === 0 && <p className="hint">찾는 것이 없습니다.</p>}
      </div>
    </Modal>
  );
}
