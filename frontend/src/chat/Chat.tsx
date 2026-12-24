import { memo, useLayoutEffect, useRef, useState } from "react";
import { folderName, message } from "../App";
import * as bridge from "../bridge";
import type { Dialog } from "../bridge";
import { formatTokens, type AssistantBlock, type ChatItem } from "./chat-state";
import { Markdown } from "./Markdown";
import { useSession } from "./useSession";

export function Chat(props: { host: string; session: string; onReopen: (cwd: string, sessionFile?: string) => Promise<void>; onBack: () => void }) {
  const { host, session } = props;
  const { chat, state, loaded, tell } = useSession(host, session);
  const ended = state?.gone || !!state?.exit || state?.session?.state === "exited";
  const readOnly = state?.writer === "other";
  const info = state?.session;

  const list = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    const el = list.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  });

  const run = (work: Promise<unknown>) => work.catch((e) => tell(message(e)));

  const submit = async (text: string) => {
    atEnd.current = true;
    const shell = /^(!!?)\s*([^!\s][\s\S]*)$/.exec(text);
    if (shell) {
      // Answered when the command ends: don't hold the text until then.
      void run(bridge.send(host, session, { type: "bash", command: shell[2], excludeFromContext: shell[1] === "!!" }));
      return;
    }
    await bridge.send(host, session, { type: "prompt", message: text, ...(chat.running ? { streamingBehavior: "steer" } : {}) });
  };

  return (
    <section className="chat">
      <header>
        <button className="ghost back" aria-label="대화 목록" onClick={props.onBack}>
          ‹
        </button>
        <strong>{info ? folderName(info.cwd) : "대화"}</strong>
        <span className="path">{info?.cwd}</span>
        {chat.running && <span className="working">작업 중…</span>}
      </header>

      <div
        className="items"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        <div className="column" role="log" aria-label="대화 내용">
          {chat.items.map((item) => (
            <Item key={item.key} item={item} />
          ))}
          {loaded && chat.items.length === 0 && <p className="hint">무엇을 할지 적어 보세요.</p>}
          {!loaded && !state?.problem && !ended && <p className="hint">불러오는 중…</p>}
          {[...chat.queue.steering, ...chat.queue.followUp].map((text, i) => (
            <div className="user waiting" key={`q${i}`}>
              {text}
              <small>곧 전달됩니다</small>
            </div>
          ))}
        </div>
      </div>

      <div className="column bottom">
        {state?.problem && <div className="banner error">{state.problem}</div>}
        {ended ? (
          <div className="banner">
            <span>
              {state?.gone ? "이 대화는 더 이상 열려 있지 않습니다." : "Pi가 끝났습니다."}
              {state?.exit?.stderrTail.trim() && <pre>{state.exit.stderrTail.trim().split("\n").slice(-8).join("\n")}</pre>}
            </span>
            {info?.sessionFile && <button onClick={() => void props.onReopen(info.cwd, info.sessionFile)}>이어서 다시 열기</button>}
          </div>
        ) : (
          <>
            {readOnly && (
              <div className="banner">
                <span>다른 앱이 이 대화에 입력하고 있어 보기만 할 수 있습니다.</span>
                <button onClick={() => void run(bridge.claimWriter(host, session))}>제어 가져오기</button>
              </div>
            )}
            {state?.dialogs.map((d) => (
              <Question key={d.id} dialog={d} disabled={readOnly} onAnswer={(reply) => void run(bridge.answer(host, session, { id: d.id, ...reply }))} />
            ))}
            <Composer
              disabled={readOnly}
              running={chat.running}
              onSubmit={submit}
              onStop={() => void run(bridge.send(host, session, { type: "abort" }))}
              onProblem={tell}
            />
          </>
        )}
      </div>
    </section>
  );
}

/** A touch keyboard: it has no Shift+Enter, and opens over what is being read. */
const touch = matchMedia("(pointer: coarse)").matches;

function Composer(props: {
  disabled: boolean;
  running: boolean;
  onSubmit: (text: string) => Promise<void>;
  onStop: () => void;
  onProblem: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = area.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);

  const submit = async () => {
    const value = text.trim();
    if (!value || sending || props.disabled) return;
    setSending(true);
    try {
      await props.onSubmit(value);
      setText("");
    } catch (e) {
      props.onProblem(message(e)); // the text stays, to be sent again
    } finally {
      setSending(false);
      area.current?.focus();
    }
  };

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <textarea
        ref={area}
        autoFocus={!touch}
        rows={1}
        value={text}
        readOnly={sending}
        aria-label="메시지"
        placeholder={touch ? "Pi에게 할 말" : props.running ? "작업 중에 보낼 말 (Enter)" : "Pi에게 할 말 (Enter로 보내기, Shift+Enter로 줄 바꿈, !로 명령 실행)"}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // Enter while a Korean syllable is being composed only ends it;
          // WebKit tells so by keyCode 229 alone.
          if (touch || e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          void submit();
        }}
      />
      {props.running && (
        <button type="button" onClick={props.onStop}>
          중지
        </button>
      )}
      <button className="primary" disabled={props.disabled || sending || !text.trim()}>
        보내기
      </button>
    </form>
  );
}

function Question(props: { dialog: Dialog; disabled: boolean; onAnswer: (reply: Record<string, unknown>) => void }) {
  const { dialog, onAnswer, disabled } = props;
  const [value, setValue] = useState(dialog.prefill ?? "");
  const writes = dialog.method === "input" || dialog.method === "editor";
  return (
    <div className="banner question" role="group" aria-label={dialog.title || "질문"}>
      <div>
        <strong>{dialog.title}</strong>
        {dialog.message && <p>{dialog.message}</p>}
        {writes && (
          <textarea
            autoFocus
            rows={dialog.method === "editor" ? 6 : 1}
            value={value}
            placeholder={dialog.placeholder}
            onChange={(e) => setValue(e.target.value)}
          />
        )}
      </div>
      <div className="actions">
        {dialog.method === "select" &&
          dialog.options?.map((o, i) => (
            <button key={i} disabled={disabled} onClick={() => onAnswer({ value: o })}>
              {o}
            </button>
          ))}
        {dialog.method === "confirm" && (
          <button className="primary" disabled={disabled} onClick={() => onAnswer({ confirmed: true })}>
            확인
          </button>
        )}
        {writes && (
          <button className="primary" disabled={disabled} onClick={() => onAnswer({ value })}>
            확인
          </button>
        )}
        <button disabled={disabled} onClick={() => onAnswer(dialog.method === "confirm" ? { confirmed: false } : { cancelled: true })}>
          취소
        </button>
      </div>
    </div>
  );
}

/** Drawn again only when it changed: chat-state keeps the others' objects. */
const Item = memo(function Item({ item }: { item: ChatItem }) {
  switch (item.kind) {
    case "user":
      return (
        <div className="user">
          {item.images?.map((image, i) => <img key={i} alt="보낸 이미지" src={`data:${image.mimeType};base64,${image.data}`} />)}
          {item.text}
        </div>
      );
    case "assistant":
      return (
        <div className="assistant" aria-busy={!item.done}>
          {item.blocks.map((block, i) => (
            <Block key={i} block={block} />
          ))}
          {!item.done && <span className="cursor" />}
          {item.stopReason === "aborted" && <p className="problem">중지했습니다.</p>}
          {item.stopReason === "error" && <p className="problem">{item.errorMessage || "응답을 받지 못했습니다."}</p>}
          {item.usage && (
            <small className="usage">
              입력 {formatTokens(item.usage.input + item.usage.cacheRead + item.usage.cacheWrite)} · 출력 {formatTokens(item.usage.output)}
              {item.usage.cost ? ` · $${item.usage.cost.toFixed(4)}` : ""}
            </small>
          )}
        </div>
      );
    case "tool":
      return <Tool item={item} />;
    case "notice":
      return item.detail ? (
        <details className={`notice ${item.level}`}>
          <summary>{item.text}</summary>
          <Markdown text={item.detail} />
        </details>
      ) : (
        <p className={`notice ${item.level}`}>{item.text}</p>
      );
  }
});

function Block({ block }: { block: AssistantBlock }) {
  if (block.type === "text") return <Markdown text={block.text} />;
  if (block.type === "thinking" && block.text.trim()) {
    return (
      <details className="thinking">
        <summary>생각</summary>
        <div>{block.text}</div>
      </details>
    );
  }
  return null; // a call has its own card below
}

function Tool({ item }: { item: Extract<ChatItem, { kind: "tool" }> }) {
  const args = (typeof item.args === "object" && item.args !== null ? item.args : {}) as Record<string, unknown>;
  const main = args.command ?? args.path ?? args.file_path ?? args.pattern ?? args.query ?? args.url;
  const diff = (item.details as { diff?: unknown } | undefined)?.diff;
  const seconds = item.durationMs !== undefined && item.durationMs >= 1000 ? `${(item.durationMs / 1000).toFixed(1)}초` : "";
  const failed = item.status === "error" ? (item.exitCode ? `종료 코드 ${item.exitCode}` : "실패") : "";
  return (
    <details className={`tool ${item.status}`} open={item.toolName.startsWith("!")}>
      <summary>
        <b>{item.toolName}</b> <code>{typeof main === "string" ? main : ""}</code>
        <span>{[failed, seconds, item.status === "running" ? "실행 중…" : ""].filter(Boolean).join(" · ")}</span>
      </summary>
      {main === undefined && Object.keys(args).length > 0 && <pre>{JSON.stringify(args, null, 2)}</pre>}
      {typeof diff === "string" ? (
        <pre className="diff">
          {diff.split("\n").map((line, i) => (
            <span key={i} className={line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : ""}>
              {line + "\n"}
            </span>
          ))}
        </pre>
      ) : (
        item.output && <pre>{item.output}</pre>
      )}
    </details>
  );
}
