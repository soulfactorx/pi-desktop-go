import { Ellipsis, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** A box over the page. Escape and a click beside it close it. */
export function Modal(props: { label: string; onClose: () => void; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    const before = document.activeElement;
    if (!box.current!.contains(before)) box.current!.focus();
    const onKey = (e: KeyboardEvent) => {
      // One box can be over another: the last one is on top.
      if (e.key === "Escape" && !e.isComposing && [...document.querySelectorAll(".box")].at(-1) === box.current) close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return (
    <div className="veil" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className={`box ${props.className ?? ""}`} role="dialog" aria-modal="true" aria-label={props.label} tabIndex={-1} ref={box}>
        {props.children}
      </div>
    </div>
  );
}

/** A large box of pages, with their names at its side; on a phone, above. */
export function Tabbed<K extends string>(props: { label: string; tabs: Record<K, { name: string; icon: ReactNode }>; tab: K; onTab: (tab: K) => void; onClose: () => void; children: ReactNode }) {
  return (
    <Modal label={props.label} className="wide-box manage tabbed" onClose={props.onClose}>
      <header>
        <h2>{props.label}</h2>
        <div role="tablist" aria-orientation="vertical">
          {(Object.keys(props.tabs) as K[]).map((t) => (
            <button key={t} role="tab" aria-selected={t === props.tab} onClick={() => props.onTab(t)}>
              {props.tabs[t].icon}
              {props.tabs[t].name}
            </button>
          ))}
        </div>
        <button className="ghost" aria-label="닫기" onClick={props.onClose}>
          <X />
        </button>
      </header>
      <div className="body">
        <h2 aria-hidden>{props.tabs[props.tab].name}</h2>
        {props.children}
      </div>
    </Modal>
  );
}

/** Asks for a line of text. */
export function AskText(props: { label: string; value: string; onAnswer: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState(props.value);
  return (
    <Modal label={props.label} onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          props.onAnswer(text.trim());
        }}
      >
        <label>
          {props.label}
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} />
        </label>
        <div className="actions">
          <button type="button" onClick={props.onClose}>
            취소
          </button>
          <button className="primary">확인</button>
        </div>
      </form>
    </Modal>
  );
}

export interface MenuItem {
  label: string;
  run: () => void;
  disabled?: boolean;
  icon?: ReactNode;
  /** Begins another group, after a line */
  apart?: boolean;
}

/** A button with a list of things to do under it, or over it. */
export function Menu(props: { label: string; items: MenuItem[]; up?: boolean; icon?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const at = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !at.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div className={props.up ? "menu up" : "menu"} ref={at}>
      <button className="ghost" aria-label={props.label} title={props.label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {props.icon ?? <Ellipsis />}
      </button>
      {open && (
        <div role="menu">
          {props.items.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              className={item.apart ? "apart" : undefined}
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.run();
              }}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
