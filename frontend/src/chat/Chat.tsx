import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as bridge from "../bridge";
import type { Dialog, SessionSummary } from "../bridge";
import { AskText, Menu } from "../dialogs";
import { folderName, message } from "../text";
import { approvalOf, optionOf } from "./approval";
import { formatTokens, type AssistantBlock, type ChatItem } from "./chat-state";
import { Composer } from "./Composer";
import { parse } from "./input";
import type { Picture } from "./images";
import { Markdown } from "./Markdown";
import { Events } from "./Events";
import { ModelPicker } from "./ModelPicker";
import { TreePanel } from "./TreePanel";
import { useInfo } from "./useInfo";
import { useSession } from "./useSession";

/** What of Pi's thinking levels is shown */
const LEVELS: Record<string, string> = { off: "끔", minimal: "최소", low: "낮음", medium: "보통", high: "높음", xhigh: "매우 높음", max: "최대" };

export function Chat(props: {
  host: string;
  session: string;
  /** As the list has it now; the session's own state has it from when it was opened */
  summary?: SessionSummary;
  /** Changes when a sign-in may have changed (a terminal was closed) */
  signedIn: number;
  onOpen: (cwd: string, sessionFile?: string) => Promise<void>;
  onRestart: (session: string, cwd: string, sessionFile?: string) => Promise<void>;
  onLogin: () => void;
  onTerminal: (kind: "shell" | "pi", cwd: string) => void;
  /** The title may be another one now */
  onChanged: () => void;
  /** To another computer, as a file */
  onMove: (sessionFile: string) => void;
  onBack: () => void;
}) {
  const { host, session } = props;
  const { chat, state, loaded, snapshots, tell } = useSession(host, session);
  const ended = state?.gone || !!state?.exit || state?.session?.state === "exited";
  const { viewer } = bridge.signIn;
  const readOnly = viewer || state?.writer === "other";
  const known = useRef<SessionSummary>();
  known.current = props.summary ?? known.current ?? state?.session;
  const { cwd = "", sessionFile: file, title } = known.current ?? {};
  const { info, refresh, rereadModels } = useInfo(host, session, `${chat.running} ${snapshots} ${state?.online}`);
  const [panel, setPanel] = useState<"model" | "tree" | "name" | "events">();
  const [fill, setFill] = useState<{ text: string }>();

  const list = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    const el = list.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  });

  const run = (work: Promise<unknown>) => work.catch((e) => tell(message(e)));
  const pi = (command: { type: string } & Record<string, unknown>) => bridge.send(host, session, command);

  const signedIn = useRef(props.signedIn);
  useEffect(() => {
    if (signedIn.current === props.signedIn) return;
    signedIn.current = props.signedIn;
    void run(rereadModels());
  });

  const rename = async (to: string) => {
    await pi({ type: "set_session_name", name: to });
    props.onChanged();
  };
  const compact = (instructions = "") => run(pi({ type: "compact", ...(instructions ? { customInstructions: instructions } : {}) }).then(refresh));

  /** The commands that Pi's terminal has and its RPC mode hasn't */
  const appCommand = async (command: string, rest: string) => {
    if (command === "compact") void compact(rest); // told of in the chat, when it ends too
    else if (command === "model") setPanel("model");
    else if (command === "tree") setPanel("tree");
    else if (command === "new") await props.onOpen(cwd);
    else if (command === "login") props.onLogin();
    else if (command === "name") rest ? await rename(rest) : setPanel("name");
    else if (command === "reload") {
      if (!info.commands.some((c) => c.name === "desktop:reload")) throw new Error("이 대화의 Pi는 앱을 업데이트하기 전에 켜졌습니다. 메뉴에서 Pi를 다시 시작하세요");
      await pi({ type: "prompt", message: "/desktop:reload" });
      await refresh();
    }
  };

  const submit = async (text: string, pictures: Picture[], later: boolean) => {
    atEnd.current = true;
    const what = parse(text);
    if (what.kind === "app") return appCommand(what.name, what.rest);
    if (what.kind === "bash") {
      // Answered when the command ends: don't hold the text until then.
      void run(pi({ type: "bash", command: what.command, excludeFromContext: what.exclude }));
      return;
    }
    await pi({
      type: "prompt",
      message: text,
      ...(pictures.length > 0 ? { images: pictures.map((p) => ({ type: "image", ...p })) } : {}),
      ...(chat.running ? { streamingBehavior: later ? "followUp" : "steer" } : {}),
    });
  };

  const stop = async () => {
    // What waits would make Pi go on: it goes back to be written on.
    if (chat.queue.steering.length + chat.queue.followUp.length > 0) {
      const left = (await pi({ type: "clear_queue" })) as { steering?: string[]; followUp?: string[] };
      const texts = [...(left.steering ?? []), ...(left.followUp ?? [])];
      if (texts.length > 0) setFill({ text: texts.join("\n\n") });
    }
    await pi({ type: "abort" });
  };

  const sent = useMemo(() => chat.items.flatMap((i) => (i.kind === "user" && i.text ? [i.text] : [])), [chat.items]);

  return (
    <section className="chat">
      <header>
        <button className="ghost back" aria-label="대화 목록" onClick={props.onBack}>
          ‹
        </button>
        <strong>{title || (cwd ? folderName(cwd) : "대화")}</strong>
        <span className="path">{cwd}</span>
        {chat.running && <span className="working">작업 중…</span>}
        {!viewer && (
          <Menu
            label="대화 메뉴"
            items={[
              { label: "이름 바꾸기", run: () => setPanel("name"), disabled: ended || readOnly },
              { label: "대화의 갈래", run: () => setPanel("tree"), disabled: ended || readOnly },
              { label: "컨텍스트 요약하기", run: () => void compact(), disabled: ended || readOnly || chat.running },
              { label: "같은 폴더에서 새 대화", run: () => void props.onOpen(cwd), disabled: !cwd },
              { label: "이 폴더에서 터미널", run: () => props.onTerminal("shell", cwd), disabled: !cwd },
              { label: "Pi 화면 (터미널)", run: () => props.onTerminal("pi", cwd), disabled: !cwd },
              { label: "다른 컴퓨터로 옮기기", run: () => props.onMove(file!), disabled: !file || readOnly || chat.running || chat.items.length === 0 },
              { label: "Pi 다시 시작", run: () => void run(props.onRestart(session, cwd, file)), disabled: !cwd || readOnly || chat.running },
              { label: "Pi가 보낸 것 (개발자용)", run: () => setPanel("events") },
            ]}
          />
        )}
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
              <small>{i < chat.queue.steering.length ? "곧 전달됩니다" : "작업이 끝나면 전달됩니다"}</small>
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
            {cwd && file && !viewer && <button onClick={() => void run(props.onRestart(session, cwd, file))}>이어서 다시 열기</button>}
          </div>
        ) : (
          <>
            {readOnly && !viewer && (
              <div className="banner">
                <span>다른 앱이 이 대화에 입력하고 있어 보기만 할 수 있습니다.</span>
                <button onClick={() => void run(bridge.claimWriter(host, session))}>제어 가져오기</button>
              </div>
            )}
            {info.loaded && !info.model && !viewer && (
              <div className="banner">
                <span>쓸 모델이 없습니다. 로그인하거나 모델을 고르세요.</span>
                <button onClick={props.onLogin}>로그인</button>
                <button onClick={() => setPanel("model")}>모델 고르기</button>
              </div>
            )}
            {state?.dialogs.map((d) => (
              <Question key={d.id} dialog={d} disabled={readOnly} onAnswer={(reply) => void run(bridge.answer(host, session, { id: d.id, ...reply }))} />
            ))}
            {!viewer && (
              <Composer
                host={host}
                cwd={cwd}
                draft={`pi-desktop.draft.${session}`}
                fill={fill}
                disabled={readOnly}
                running={chat.running}
                commands={info.commands}
                sent={sent}
                onSubmit={submit}
                onStop={() => void run(stop())}
                onProblem={tell}
              />
            )}
            {info.loaded && (
              <div className="info">
                <button className="ghost" title="모델 고르기" aria-label="모델 고르기" disabled={readOnly} onClick={() => setPanel("model")}>
                  {info.model ? info.model.name || info.model.id : "모델 없음"} ▾
                </button>
                {info.levels.length > 1 && (
                  <select
                    aria-label="생각 수준"
                    title="생각 수준"
                    value={info.thinking}
                    disabled={readOnly}
                    onChange={(e) => void run(pi({ type: "set_thinking_level", level: e.target.value }).then(refresh))}
                  >
                    {info.levels.map((l) => (
                      <option key={l} value={l}>
                        생각 {LEVELS[l] ?? l}
                      </option>
                    ))}
                  </select>
                )}
                <span className="usage" title="쓴 컨텍스트와 비용">
                  {info.context && `${info.context.percent === null ? "–" : `${Math.round(info.context.percent)}%`} / ${formatTokens(info.context.contextWindow)}`}
                  {info.cost ? ` · $${info.cost.toFixed(info.cost < 1 ? 3 : 2)}` : ""}
                </span>
              </div>
            )}
          </>
        )}
      </div>

      {panel === "model" && (
        <ModelPicker
          host={host}
          session={session}
          current={info.model}
          reread={rereadModels}
          onDone={() => {
            setPanel(undefined);
            void refresh();
          }}
          onLogin={() => {
            setPanel(undefined);
            props.onLogin();
          }}
          onClose={() => setPanel(undefined)}
        />
      )}
      {panel === "events" && <Events host={host} session={session} last={chat.lastSeq} onClose={() => setPanel(undefined)} />}
      {panel === "tree" && (
        <TreePanel
          host={host}
          session={session}
          busy={chat.running}
          canMove={info.commands.some((c) => c.name === "desktop:tree")}
          onDone={(text) => {
            setPanel(undefined);
            props.onChanged();
            atEnd.current = true;
            if (text) setFill({ text });
          }}
          onClose={() => setPanel(undefined)}
        />
      )}
      {panel === "name" && (
        <AskText
          label="대화 이름"
          value={title ?? ""}
          onAnswer={(to) => {
            setPanel(undefined);
            void run(rename(to));
          }}
          onClose={() => setPanel(undefined)}
        />
      )}
    </section>
  );
}

function Question(props: { dialog: Dialog; disabled: boolean; onAnswer: (reply: Record<string, unknown>) => void }) {
  const { dialog, onAnswer, disabled } = props;
  const [value, setValue] = useState(dialog.prefill ?? "");
  const approval = dialog.method === "select" && approvalOf(dialog.title ?? "");
  if (approval)
    return (
      <div className="banner question" role="group" aria-label="승인 요청">
        <div>
          <strong>{approval.summary}</strong> <span className="hint">{approval.tool}</span>
          <pre>{approval.target}</pre>
        </div>
        <div className="actions">
          {[...(dialog.options ?? [])].reverse().map((o, i, all) => {
            const { label, pattern } = optionOf(o);
            return (
              <button key={o} className={i === all.length - 1 ? "primary" : ""} disabled={disabled} onClick={() => onAnswer({ value: o })}>
                {label}
                {pattern && <small>{pattern}</small>}
              </button>
            );
          })}
        </div>
      </div>
    );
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
