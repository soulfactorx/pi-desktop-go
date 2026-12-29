import { ArrowUp, Plus, Square } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { searchFiles } from "../bridge";
import { message } from "../text";
import { touch } from "../touch";
import { APP_COMMANDS, completionAt, filePicks, fileText, findCommands, leavesText, type Completion } from "./input";
import { kindOf, MAX_PICTURES, quoteFile, readPicture, type Picture } from "./images";
import { withQuote } from "./quoting";
import { readVideo } from "./video";
import type { PiCommand } from "./useInfo";

const LISTED = 50;

export function Composer(props: {
  host: string;
  cwd: string;
  /** Where the unsent text is kept: a phone drops pages it needs the room of */
  draft: string;
  /** A text to write on, taken in when it changes; quote puts it under what is there */
  fill?: { text: string; quote?: boolean };
  disabled: boolean;
  running: boolean;
  commands: PiCommand[];
  /** What was sent before, the latest last */
  sent: string[];
  /** later: after the work at hand, not in the middle of it */
  onSubmit: (text: string, pictures: Picture[], later: boolean) => Promise<void>;
  onStop: () => void;
  onProblem: (text: string) => void;
  /** Beside the buttons */
  children?: ReactNode;
  /** What may be written next */
  guess?: string;
}) {
  const [text, setText] = useState(() => sessionStorage.getItem(props.draft) ?? "");
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [sending, setSending] = useState(false);
  const [over, setOver] = useState(false);
  const [asked, setAsked] = useState<Completion>();
  const [files, setFiles] = useState<string[]>([]);
  const [at, setAt] = useState(0);
  /** Which of `sent` is shown, and what was being written before */
  const [past, setPast] = useState<{ index: number; own: string }>();
  const area = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number>();
  const chooser = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = area.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 240)}px`;
    if (caret.current !== undefined) {
      el.setSelectionRange(caret.current, caret.current);
      caret.current = undefined;
    }
    if (text) sessionStorage.setItem(props.draft, text);
    else sessionStorage.removeItem(props.draft);
  }, [text, props.draft]);

  useEffect(() => {
    if (!props.fill) return;
    const { text: given, quote } = props.fill;
    setText((now) => {
      const next = quote ? withQuote(now, given) : given;
      caret.current = next.length;
      return next;
    });
    area.current?.focus();
  }, [props.fill]);

  const look = (value: string, position: number) => {
    const next = completionAt(value, position);
    setAsked(next);
    setAt(0);
    if (next?.kind !== "file") setFiles([]);
  };
  const query = asked?.kind === "file" ? asked.query : undefined;
  useEffect(() => {
    if (query === undefined) return;
    let stale = false;
    const timer = setTimeout(() => {
      searchFiles(props.host, props.cwd, query).then(
        (r) => !stale && setFiles(filePicks(query, r.files)),
        () => !stale && setFiles([]),
      );
    }, 80);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, props.host, props.cwd]);

  const picks =
    asked?.kind === "command"
      ? findCommands([...APP_COMMANDS, ...props.commands], asked.query)
          .slice(0, LISTED)
          .map((c) => ({ text: `/${c.name} `, label: `/${c.name}`, note: c.description }))
      : asked?.kind === "file"
        ? files.map((f) => ({ text: fileText(f, asked.query), label: f, note: undefined }))
        : [];
  useEffect(() => void list.current?.querySelector(".at")?.scrollIntoView({ block: "nearest" }), [at]);

  const pick = (insert: string) => {
    const end = area.current!.selectionEnd;
    const value = text.slice(0, asked!.start) + insert + text.slice(end);
    caret.current = asked!.start + insert.length;
    setText(value);
    look(value, caret.current);
    area.current!.focus();
  };

  const attach = async (chosen: File[]) => {
    let room = MAX_PICTURES - pictures.length;
    const add = (text: string) => setText((now) => `${now.trimEnd()}${now.trim() ? "\n\n" : ""}${text}\n`);
    for (const file of chosen) {
      try {
        const kind = kindOf(file);
        if (kind === "text") {
          add(await quoteFile(file));
          continue;
        }
        if (room <= 0) {
          props.onProblem(`이미지는 한 번에 ${MAX_PICTURES}장까지 보낼 수 있습니다`);
          break;
        }
        if (kind === "video") {
          const { pictures: frames, note } = await readVideo(file, room);
          room -= frames.length;
          setPictures((all) => [...all, ...frames]);
          add(note);
          continue;
        }
        const picture = await readPicture(file);
        room--;
        setPictures((all) => [...all, picture]);
      } catch (e) {
        props.onProblem(message(e));
      }
    }
  };

  const submit = async (later = false) => {
    const value = text.trim();
    if ((!value && pictures.length === 0) || sending || props.disabled) return;
    setSending(true);
    setAsked(undefined);
    try {
      await props.onSubmit(value, pictures, later);
      setText("");
      setPictures([]);
      setPast(undefined);
    } catch (e) {
      props.onProblem(message(e)); // the text stays, to be sent again
    } finally {
      setSending(false);
      area.current?.focus();
    }
  };

  const recall = (step: -1 | 1) => {
    const index = (past?.index ?? props.sent.length) + step;
    if (index < 0 || index > props.sent.length) return;
    const own = past?.own ?? text;
    const value = index === props.sent.length ? own : props.sent[index]!;
    setPast(index === props.sent.length ? undefined : { index, own });
    caret.current = value.length;
    setText(value);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Keys pressed while a Korean syllable is being composed belong to it;
    // WebKit tells so by keyCode 229 alone.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (picks.length > 0) {
      if (step) {
        e.preventDefault();
        return setAt((at + step + picks.length) % picks.length);
      }
      const chosen = picks[at]!;
      // Enter sends a command that is written out already.
      const written = asked!.kind === "command" && chosen.label === `/${asked!.query}`;
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !written)) {
        e.preventDefault();
        return pick(chosen.text);
      }
      if (e.key === "Escape") {
        e.preventDefault();
        return setAsked(undefined);
      }
    }
    if (e.key === "Tab" && !e.shiftKey && props.guess && !text) {
      e.preventDefault();
      caret.current = props.guess.length;
      return setText(props.guess);
    }
    const el = e.currentTarget;
    if (step && !e.shiftKey && !e.altKey && el.selectionStart === el.selectionEnd && (text === "" || past) && leavesText(text, el.selectionStart, step)) {
      if (props.sent.length === 0) return;
      e.preventDefault();
      return recall(step);
    }
    if (e.key === "Enter" && !e.shiftKey && !touch) {
      e.preventDefault();
      void submit(e.altKey);
    }
  };

  return (
    <form
      className={`composer${over ? " over" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void attach([...e.dataTransfer.files]);
      }}
    >
      {picks.length > 0 && (
        <div className="picks" role="listbox" aria-label={asked!.kind === "file" ? "파일" : "명령"} ref={list}>
          {picks.map((p, i) => (
            <button
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={i === at}
              key={p.label}
              className={i === at ? "at" : ""}
              // The keyboard of a phone stays when the focus does.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => pick(p.text)}
            >
              <span>{p.label}</span>
              {p.note && <small>{p.note}</small>}
            </button>
          ))}
        </div>
      )}
      {props.guess && !text && (
        <button
          type="button"
          className="guess"
          title="입력창에 넣습니다 (Tab)"
          onClick={() => {
            caret.current = props.guess!.length;
            setText(props.guess!);
            area.current!.focus();
          }}
        >
          {props.guess}
        </button>
      )}
      <div className="card">
        {pictures.length > 0 && (
          <div className="pictures">
            {pictures.map((p, i) => (
              <button type="button" key={i} title="빼기" aria-label={`이미지 ${i + 1} 빼기`} onClick={() => setPictures(pictures.filter((_, j) => j !== i))}>
                <img alt="" src={`data:${p.mimeType};base64,${p.data}`} />
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={area}
          autoFocus={!touch}
          rows={1}
          value={text}
          readOnly={sending}
          aria-label="메시지"
          placeholder={
            touch
              ? "Pi에게 할 말"
              : props.running
                ? "작업 중에 보낼 말 (Alt+Enter는 끝난 뒤에 전달)"
                : "Pi에게 할 말 (/ 명령, @ 파일, ! 셸, Shift+Enter 줄 바꿈)"
          }
          onChange={(e) => {
            setText(e.target.value);
            setPast(undefined);
            look(e.target.value, e.target.selectionEnd);
          }}
          onSelect={(e) => {
            const el = e.currentTarget;
            const next = completionAt(el.value, el.selectionEnd);
            if (asked && (next?.start !== asked.start || next.query !== asked.query)) look(el.value, el.selectionEnd);
          }}
          onBlur={() => setAsked(undefined)}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            // An office program gives a picture of the text along with it.
            const found = e.clipboardData.types.includes("text/plain") ? [] : [...e.clipboardData.files];
            if (found.length === 0) return;
            e.preventDefault();
            void attach(found);
          }}
        />
        <div className="line">
          <button type="button" className="ghost" title="이미지, 동영상, 글 파일 붙이기" aria-label="파일 붙이기" disabled={props.disabled} onClick={() => chooser.current!.click()}>
            <Plus />
          </button>
          <input
            ref={chooser}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              void attach([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          {props.children}
          {props.running && (
            <button type="button" className="send" title="중지" aria-label="중지" onClick={props.onStop}>
              <Square />
            </button>
          )}
          <button className="primary send" title="보내기 (Enter)" aria-label="보내기" disabled={props.disabled || sending || (!text.trim() && pictures.length === 0)}>
            <ArrowUp />
          </button>
        </div>
      </div>
    </form>
  );
}
