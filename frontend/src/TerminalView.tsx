import { useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import * as bridge from "./bridge";
import { hardKey, KEYS, keyCode, Mirror, wheel } from "./terminal-keys";
import { message } from "./text";
import { touch } from "./touch";

const mac = /Mac/.test(navigator.platform);

/** How long Pi's screen has to be still before it is typed into */
const STILL = 700;

/** As much as one read gives; less means that was all (terminalRead in internal/hostd) */
const FULL_READ = 64 << 10;

/**
 * What the field for a touch keyboard starts with: something to delete, or
 * the delete key would say nothing.
 */
const BLANK = "\n".repeat(32);

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/**
 * One terminal. What it printed is read from its beginning, so it looks the
 * same after a reload. A touch keyboard writes into a field of ours that
 * lies over it: those keyboards change words after the fact, which xterm's
 * own field can't follow.
 */
export function TerminalView(props: { host: string; id: string; /** Opened by this page just now; written once it is ready. Undefined: it was there before */ first?: string; onEnd: () => void }) {
  const { host, id } = props;
  const place = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState("");
  const [ctrl, setCtrl] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef(new Mirror(BLANK));
  const composing = useRef(false);
  const live = useRef<{ term: Terminal; write: (data: string) => void }>();
  const onEnd = useRef(props.onEnd);
  onEnd.current = props.onEnd;
  const first = useRef(props.first);

  useEffect(() => {
    const el = place.current!;
    const css = getComputedStyle(document.documentElement);
    const color = (name: string) => css.getPropertyValue(name).trim();
    const dark = document.documentElement.dataset.scheme === "dark";
    const term = new Terminal({
      fontFamily: 'ui-monospace, "SF Mono", Consolas, "D2Coding", "Noto Sans Mono CJK KR", monospace',
      fontSize: parseInt(color("--code")) - (touch ? 1 : 0),
      scrollback: 5000,
      minimumContrastRatio: 4.5,
      theme: {
        background: color("--bg"),
        foreground: color("--text"),
        cursor: color("--accent"),
        selectionBackground: dark ? "#ffffff40" : "#00000030",
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    if (touch && term.textarea) term.textarea.disabled = true; // not a second place to write

    // One write after another: two requests on their way could change places.
    let waiting = "";
    let writing = false;
    const write = async (data: string) => {
      waiting += data;
      if (writing) return;
      writing = true;
      try {
        while (waiting) {
          const now = waiting;
          waiting = "";
          await bridge.writeTerminal(host, id, now);
        }
        setProblem("");
      } catch (e) {
        waiting = "";
        setProblem(message(e));
      }
      writing = false;
    };
    live.current = { term, write: (d) => void write(d) };
    // What a program asked the terminal long ago (where the cursor is, say)
    // was answered then: not again when its output is shown again.
    let again = first.current === undefined;
    term.onData((d) => again || void write(d));

    term.attachCustomKeyEventHandler((e) => {
      const copy = mac ? e.metaKey && e.key === "c" : e.ctrlKey && (e.key === "C" || (e.key === "c" && term.hasSelection()));
      if (copy) {
        if (e.type === "keydown" && term.hasSelection()) {
          e.preventDefault();
          void navigator.clipboard?.writeText(term.getSelection());
          term.clearSelection();
        }
        return false;
      }
      // The browser's own paste, which xterm takes in.
      return !(!mac && e.ctrlKey && (e.key === "v" || e.key === "V"));
    });

    let stopped = false;
    let still: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      let after = 0;
      let wait = 500;
      while (!stopped) {
        try {
          const out = await bridge.readTerminal(host, id, after);
          if (stopped) return;
          wait = 500;
          setProblem("");
          after = out.next;
          const data = out.data ? bytes(out.data) : new Uint8Array();
          term.write(data, () => {
            if (data.length < FULL_READ) again = false;
          });
          if (first.current && out.data) {
            clearTimeout(still);
            still = setTimeout(() => {
              if (first.current) void write(first.current);
              first.current = undefined;
            }, STILL);
          }
          if (out.ended) {
            term.write(`\r\n\x1b[2m[끝났습니다${out.exitCode ? `: 코드 ${out.exitCode}` : ""}]\x1b[0m`);
            return onEnd.current();
          }
        } catch (e) {
          if (stopped) return;
          setProblem(message(e));
          await new Promise((r) => setTimeout(r, wait));
          wait = Math.min(wait * 2, 10_000);
        }
      }
    };

    let told = "";
    const resize = () => {
      if (!el.offsetWidth || !el.offsetHeight) return;
      fit.fit();
      const now = `${term.cols}x${term.rows}`;
      if (now === told) return;
      told = now;
      bridge.resizeTerminal(host, id, term.cols, term.rows).catch(() => {}); // the reading tells what is wrong
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    void read();
    if (touch) field.current?.focus();
    else term.focus();

    // A finger moves what is shown, or turns the wheel of a program that
    // draws the whole screen itself.
    let y: number | undefined;
    const start = (e: TouchEvent) => (y = e.touches.length === 1 ? e.touches[0]!.clientY : undefined);
    const move = (e: TouchEvent) => {
      if (y === undefined || e.touches.length !== 1) return;
      e.preventDefault();
      const box = el.querySelector(".xterm-screen")!.getBoundingClientRect();
      const height = box.height / term.rows;
      const lines = Math.trunc((y - e.touches[0]!.clientY) / height);
      if (!lines) return;
      y -= lines * height;
      if (term.modes.mouseTrackingMode !== "none") {
        const at = e.touches[0]!;
        void write(wheel(lines, Math.ceil(((at.clientX - box.left) / box.width) * term.cols), Math.ceil((at.clientY - box.top) / height)));
      } else if (term.buffer.active.type === "alternate") {
        void write(keyCode(lines < 0 ? "↑" : "↓", term.modes.applicationCursorKeysMode).repeat(Math.abs(lines)));
      } else term.scrollLines(lines);
    };
    const screen = el.parentElement!; // the field lies in it too
    screen.addEventListener("touchstart", start, { passive: true });
    screen.addEventListener("touchmove", move, { passive: false });

    return () => {
      stopped = true;
      clearTimeout(still);
      observer.disconnect();
      screen.removeEventListener("touchstart", start);
      screen.removeEventListener("touchmove", move);
      live.current = undefined;
      term.dispose();
    };
  }, [host, id]);

  const type = (text: string) => live.current?.write(text);
  const application = () => !!live.current?.term.modes.applicationCursorKeysMode;

  /** Empties the field between words, once the keyboard is through with it. */
  const tidy = () =>
    setTimeout(() => {
      const f = field.current;
      if (!f || composing.current || f.value === BLANK) return;
      if (f.value.length > BLANK.length && f.value.length < 500 && !f.value.endsWith("\n")) return;
      f.value = BLANK;
      mirror.current = new Mirror(BLANK);
      f.setSelectionRange(BLANK.length, BLANK.length);
    });
  const toEnd = (f: HTMLTextAreaElement) => {
    const end = f.value.length;
    if (!composing.current && f.selectionStart !== end) f.setSelectionRange(end, end);
  };
  /** xterm shows a cursor only once its own field had the focus, and filled only while it has. */
  const tellFocus = (kind: "focus" | "blur") => live.current?.term.textarea?.dispatchEvent(new FocusEvent(kind));
  const typed = (f: HTMLTextAreaElement) => {
    // Written before the blank lines, if it came ahead of toEnd: it counts as after them.
    const tail = /\n*$/.exec(f.value.slice(f.selectionEnd))![0];
    const early = tail && tail.length === f.value.length - f.selectionEnd;
    const text = mirror.current.update(early ? tail + f.value.slice(0, f.selectionEnd) : f.value, ctrl);
    if (text) {
      type(text);
      live.current?.term.scrollToBottom();
      if (ctrl) setCtrl(false);
    }
    tidy();
  };

  return (
    <div className="terminal">
      {problem && <p className="problem">{problem}</p>}
      <div className="screen">
        <div className="output" ref={place} />
        {touch && (
          <textarea
            ref={field}
            className="type"
            aria-label="터미널 입력"
            defaultValue={BLANK}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => typed(e.currentTarget)}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={() => {
              composing.current = false;
              tidy();
            }}
            // It is written at the end, wherever the tap was.
            onFocus={(e) => {
              toEnd(e.currentTarget);
              tellFocus("focus");
            }}
            onBlur={() => tellFocus("blur")}
            onSelect={(e) => toEnd(e.currentTarget)}
            onKeyDown={(e) => {
              const code = e.nativeEvent.isComposing ? "" : hardKey(e, application());
              if (!code) return;
              e.preventDefault();
              type(code);
            }}
          />
        )}
      </div>
      {touch && (
        <div className="keys" role="toolbar" aria-label="키">
          {KEYS.map((k) => (
            <button
              key={k}
              aria-pressed={k === "Ctrl" ? ctrl : undefined}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => (k === "Ctrl" ? setCtrl(!ctrl) : type(keyCode(k, application())))}
            >
              {k}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
