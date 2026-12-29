import { ChevronDown, ChevronLeft, Plus, SquareTerminal, X } from "lucide-react";
import { lazy, Suspense } from "react";
import type { Terminal } from "./bridge";
import { folderName } from "./text";

// Loaded when the first terminal opens: it is as large as the rest of the UI.
const TerminalView = lazy(() => import("./TerminalView").then((m) => ({ default: m.TerminalView })));

const NAMES: Partial<Record<Terminal["kind"], string>> = { pi: "Pi", install: "Pi 설치", update: "Pi 업데이트", package: "패키지" };

/** The terminals, one at a time, under the conversation; on a phone in its place. */
export function TerminalPanel(props: {
  host: string;
  list: Terminal[];
  selected: string;
  /** What to write into a terminal first, by its id */
  first: Record<string, string>;
  onSelect: (id: string) => void;
  onNew: () => void;
  onCloseTerminal: (id: string) => void;
  onEnd: (id: string) => void;
  onHide: () => void;
}) {
  return (
    <section className="terminals" aria-label="터미널">
      <header>
        <button className="ghost back" aria-label="터미널 숨기기" onClick={props.onHide}>
          <ChevronLeft />
        </button>
        <div role="tablist">
          {props.list.map((t) => (
            <span key={t.id} className={t.id === props.selected ? "tab selected" : "tab"}>
              <button role="tab" aria-selected={t.id === props.selected} title={t.cwd} onClick={() => props.onSelect(t.id)}>
                <SquareTerminal /> {NAMES[t.kind] ?? folderName(t.cwd)}
              </button>
              <button className="ghost" aria-label="터미널 닫기" title="터미널 닫기" onClick={() => props.onCloseTerminal(t.id)}>
                <X />
              </button>
            </span>
          ))}
        </div>
        <button className="ghost" aria-label="새 터미널" title="새 터미널" onClick={props.onNew}>
          <Plus />
        </button>
        <button className="ghost hide" aria-label="숨기기" onClick={props.onHide} title="숨기기 (터미널은 계속됩니다)">
          <ChevronDown />
        </button>
      </header>
      <Suspense fallback={<p className="hint">불러오는 중…</p>}>
        {props.selected && <TerminalView key={props.selected} host={props.host} id={props.selected} first={props.first[props.selected]} onEnd={() => props.onEnd(props.selected)} />}
      </Suspense>
    </section>
  );
}
