import {
  AppWindow,
  Braces,
  ChartPie,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleX,
  Copy,
  CopyPlus,
  FileDown,
  FileText,
  FoldVertical,
  Folder,
  FolderGit2,
  FolderInput,
  GitBranch,
  Hammer,
  Info,
  LoaderCircle,
  MessageSquarePlus,
  MonitorUp,
  PenLine,
  RotateCw,
  Search,
  SquareArrowOutUpRight,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as bridge from "../bridge";
import type { Dialog, SessionSummary } from "../bridge";
import { copy } from "../clipboard";
import mark from "../icon.svg";
import { AskText, Menu, Modal, type MenuItem } from "../dialogs";
import { TextEditor } from "../TextEditor";
import { folderName, message } from "../text";
import { About } from "./About";
import { approvalOf, optionOf } from "./approval";
import { formatTokens, lastFailed, type AssistantBlock, type ChatItem } from "./chat-state";
import { Composer } from "./Composer";
import { Context } from "./Context";
import { parse } from "./input";
import type { Picture } from "./images";
import { Find } from "./Find";
import { Markdown } from "./Markdown";
import { Events } from "./Events";
import { ModelPicker } from "./ModelPicker";
import { Pictures } from "./Pictures";
import { Quote } from "./Quote";
import { RightClick } from "./RightClick";
import { TreePanel } from "./TreePanel";
import { Turns } from "./Turns";
import { useInfo } from "./useInfo";
import { placeOf } from "./touched";
import { useDevMode } from "./useDevMode";
import { useNext } from "./useNext";
import { useSession } from "./useSession";
import { Today, useToday, When } from "./When";
import { WorkFolder } from "./WorkFolder";

/** What of Pi's thinking levels is shown */
const LEVELS: Record<string, string> = { off: "끔", minimal: "최소", low: "낮음", medium: "보통", high: "높음", xhigh: "매우 높음", max: "최대" };

const TOOLS: Record<string, ReactNode> = {
  bash: <SquareTerminal />,
  read: <FileText />,
  edit: <PenLine />,
  write: <PenLine />,
  grep: <Search />,
  find: <Search />,
  ls: <Folder />,
};

/** What a tool's card can do; neither is there for who may only look. */
const CardWork = createContext<{
  /** Stops the command the user runs with `!` */
  stopBash?: () => void;
  /** Shows the file of a tool's arguments */
  openFile?: (args: unknown) => void;
  /** Opens the branches at a question, by when it was sent */
  manage?: (at: number) => void;
}>({});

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
  onSettings: () => void;
  /** Everything there is to do, found by typing */
  onPalette: (query?: string) => void;
  /** What can be done here now, for the palette */
  offer: { current: MenuItem[] };
  onTerminal: (kind: "shell" | "pi", cwd: string) => void;
  /** Whether the terminals are shown under the conversation, and to change that */
  terminals: boolean;
  onTerminals: () => void;
  /** The title may be another one now */
  onChanged: () => void;
  /** To another computer, as a file */
  onMove: (sessionFile: string) => void;
  /** Goes on with this conversation's file in another folder */
  onElsewhere: (sessionFile: string) => void;
  /** Goes on with it in Pi's own screen */
  onToTerminal?: () => void;
  /** Shows the files of a folder */
  onFiles: (folder: string) => void;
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
  const [panel, setPanel] = useState<"model" | "tree" | "name" | "events" | "about" | "context" | "folder">();
  const [fill, setFill] = useState<{ text: string; quote?: boolean }>();
  /** The question the branches open at */
  const [question, setQuestion] = useState<number>();
  const [finding, setFinding] = useState(false);
  const today = useToday();
  /** Typed after /model */
  const [wanted, setWanted] = useState("");
  const [saving, setSaving] = useState(false);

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

  const lastAnswer = () => {
    const item = chat.items.findLast((i) => i.kind === "assistant" && textOf(i.blocks));
    return item?.kind === "assistant" ? textOf(item.blocks) : "";
  };
  const copyAnswer = async () => {
    if (!(await copy(lastAnswer()))) throw new Error("복사하지 못했습니다");
  };
  const savePage = async () => {
    setSaving(true);
    try {
      const page = await bridge.exportPage(host, session);
      tell(`대화를 저장했습니다: ${await bridge.moveOut(host, page, () => {})}`, "info");
    } finally {
      setSaving(false);
    }
  };
  const clone = async () => {
    anew.current = "지금까지의 대화로 새 대화를 만들었습니다. 앞의 것은 지난 대화에 있습니다";
    await pi({ type: "clone" });
    props.onChanged();
  };
  // Told once the chat is begun anew: what is said before goes with the old one.
  const anew = useRef("");
  useEffect(() => {
    if (!anew.current) return;
    tell(anew.current, "info");
    anew.current = "";
  }, [snapshots, tell]);
  const prune = async (remove: bridge.PruneRemove) => {
    anew.current = "지웠습니다. 지우기 전의 대화는 휴지통에 있습니다";
    try {
      const { trashId } = await bridge.pruneSession(host, session, remove);
      if (!trashId) tell("지우기 전의 대화를 휴지통으로 옮기지 못했습니다. 지난 대화에 남아 있습니다");
    } catch (e) {
      anew.current = "";
      throw e;
    }
  };
  const stopBash = useCallback(() => void bridge.send(host, session, { type: "abort_bash" }).catch((e) => tell(message(e))), [host, session, tell]);

  const openTree = useCallback((at?: number) => {
    setQuestion(at);
    setPanel("tree");
  }, []);

  const reload = async () => {
    if (!info.commands.some((c) => c.name === "desktop:reload")) throw new Error("이 대화의 Pi는 앱을 업데이트하기 전에 켜졌습니다. 메뉴에서 Pi를 다시 시작하세요");
    await pi({ type: "prompt", message: "/desktop:reload" });
    await refresh();
  };
  const dev = useDevMode({ host, session, cwd: readOnly || ended ? "" : cwd, running: chat.running, reload, tell });
  const next = useNext({ host, items: chat.items, running: chat.running, quiet: readOnly || ended, model: info.model && `${info.model.provider}/${info.model.id}` });

  /** The commands that Pi's terminal has and its RPC mode hasn't */
  const appCommand = async (command: string, rest: string) => {
    if (command === "compact")
      void compact(rest); // told of in the chat, when it ends too
    else if (command === "model") {
      setWanted(rest);
      setPanel("model");
    } else if (command === "tree" || command === "fork") openTree();
    else if (command === "session") setPanel("about");
    else if (command === "context") setPanel("context");
    else if (command === "copy") await copyAnswer();
    else if (command === "export") void run(savePage());
    else if (command === "clone") await clone();
    else if (command === "resume") props.onPalette("대화 ");
    else if (command === "hotkeys") props.onPalette();
    else if (command === "settings") props.onSettings();
    else if (command === "thinking") {
      if (!info.levels.includes(rest)) throw new Error(`생각 수준은 이 가운데 하나입니다: ${info.levels.join(", ")}`);
      await pi({ type: "set_thinking_level", level: rest });
      await refresh();
    } else if (command === "new") await props.onOpen(cwd);
    else if (command === "login" || command === "logout") props.onLogin();
    else if (command === "name") rest ? await rename(rest) : setPanel("name");
    else if (command === "reload") await reload();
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

  const waiting = chat.queue.steering.length + chat.queue.followUp.length > 0;
  const takeBack = async () => {
    const left = (await pi({ type: "clear_queue" })) as { steering?: string[]; followUp?: string[] };
    const texts = [...(left.steering ?? []), ...(left.followUp ?? [])];
    if (texts.length > 0) setFill({ text: texts.join("\n\n") });
  };
  const stop = async () => {
    // What waits would make Pi go on: it goes back to be written on.
    if (waiting) await takeBack();
    await pi({ type: "abort" });
  };

  const sent = useMemo(() => chat.items.flatMap((i) => (i.kind === "user" && i.text ? [i.text] : [])), [chat.items]);

  const outside = !!props.summary?.outside && !ended;
  const shut = ended || readOnly;
  const [opened, setOpened] = useState("");
  const cardWork = useMemo(() => ({ stopBash: shut ? undefined : stopBash, openFile: viewer ? undefined : (args: unknown) => setOpened(placeOf(args, cwd) ?? ""), manage: shut ? undefined : openTree }), [shut, stopBash, viewer, cwd, openTree]);
  const items: MenuItem[] = [
    { label: "대화에서 찾기", icon: <Search />, run: () => setFinding(true) },
    { label: "컨텍스트", icon: <ChartPie />, run: () => setPanel("context"), disabled: ended },
    { label: "대화 정보", icon: <Info />, run: () => setPanel("about"), disabled: ended },
    ...(viewer
      ? []
      : [
          { label: "작업 폴더", icon: <FolderGit2 />, run: () => setPanel("folder"), disabled: !cwd },
          { label: "이름 바꾸기", icon: <PenLine />, run: () => setPanel("name"), disabled: shut },
          { label: "대화의 갈래", icon: <GitBranch />, run: () => openTree(), disabled: shut },
          { label: "컨텍스트 요약하기", icon: <FoldVertical />, run: () => void compact(), disabled: shut || chat.running },
          { label: "마지막 답 복사", icon: <Copy />, apart: true, run: () => void run(copyAnswer()), disabled: !lastAnswer() },
          { label: "HTML로 저장", icon: <FileDown />, run: () => void run(savePage()), disabled: ended || saving || chat.items.length === 0 },
          { label: "대화 복제", icon: <CopyPlus />, run: () => void run(clone()), disabled: shut || chat.running || chat.items.length === 0 },
          { label: "같은 폴더에서 새 대화", icon: <MessageSquarePlus />, apart: true, run: () => void props.onOpen(cwd), disabled: !cwd },
          { label: "다른 폴더에서 이어 가기", icon: <FolderInput />, run: () => props.onElsewhere(file!), disabled: !file || chat.running || chat.items.length === 0 },
          { label: "이 폴더에서 터미널", icon: <SquareTerminal />, apart: true, run: () => props.onTerminal("shell", cwd), disabled: !cwd },
          { label: "Pi 화면 (터미널)", icon: <AppWindow />, run: () => props.onTerminal("pi", cwd), disabled: !cwd },
          ...(props.onToTerminal ? [{ label: "터미널의 Pi로 이어 가기", icon: <SquareArrowOutUpRight />, run: props.onToTerminal, disabled: !file || shut || chat.running || chat.items.length === 0 }] : []),
          { label: "다른 컴퓨터로 옮기기", icon: <MonitorUp />, run: () => props.onMove(file!), disabled: !file || readOnly || chat.running || chat.items.length === 0 },
          { label: "Pi 다시 시작", icon: <RotateCw />, apart: true, run: () => void run(props.onRestart(session, cwd, file)), disabled: !cwd || readOnly || chat.running },
          { label: dev.on ? "확장 개발 모드 끄기" : "확장 개발 모드 켜기", icon: <Hammer />, run: dev.toggle, disabled: shut },
          { label: "Pi가 보낸 것 (개발자용)", icon: <Braces />, run: () => setPanel("events") },
        ]),
  ];
  const { offer } = props;
  offer.current = items;
  useEffect(() => () => void (offer.current = []), [offer]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "F2" && !viewer && !shut && !document.querySelector(".veil") && !(e.target as Element).closest?.(".terminals")) {
        e.preventDefault();
        return setPanel("name");
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== "KeyF") return;
      if ((e.target as Element).closest?.(".terminals, .box")) return;
      e.preventDefault();
      setFinding(true);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [viewer, shut]);

  const used = info.context?.percent ?? 0;
  /** The model, how hard it thinks, and what was used */
  const facts = info.loaded && (
    <div className="info">
      <button type="button" className="ghost" title="모델 고르기" aria-label="모델 고르기" disabled={readOnly} onClick={() => (setWanted(""), setPanel("model"))}>
        {info.model ? info.model.name || info.model.id : "모델 없음"} <ChevronDown />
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
      <button type="button" className="ghost usage" title="무엇이 컨텍스트를 차지하는지 보기" onClick={() => setPanel("context")}>
        컨텍스트{" "}
        <progress className={used >= 80 ? "full" : undefined} max={100} value={used} aria-hidden />
        {info.context?.percent == null ? "–" : `${Math.round(used)}%`}
        {info.context && <span> / {formatTokens(info.context.contextWindow)}</span>}
      </button>
      {!!info.cost && (
        <span className="cost" title="이 대화에 쓴 비용">
          ${info.cost.toFixed(info.cost < 1 ? 3 : 2)}
        </span>
      )}
    </div>
  );

  return (
    <section className="chat">
      <header>
        <button className="ghost back" aria-label="대화 목록" onClick={props.onBack}>
          <ChevronLeft />
        </button>
        <span className="names">
          <strong>{title || (cwd ? folderName(cwd) : "대화")}</strong>
          <span className="path" title={cwd}>
            {cwd}
          </span>
        </span>
        {chat.running && <span className="working">작업 중…</span>}
        <span className="tools">
          <button className="ghost" title="대화에서 찾기 (Ctrl+F)" aria-label="대화에서 찾기" aria-pressed={finding} onClick={() => setFinding(!finding)}>
            <Search />
          </button>
          {!viewer && (
            <>
              <button className="ghost" title="작업 폴더: 바뀐 파일과 git" aria-label="작업 폴더" disabled={!cwd} onClick={() => setPanel("folder")}>
                <FolderGit2 />
              </button>
              <button className="ghost" title="터미널 보이기와 숨기기" aria-label="터미널 보이기" aria-pressed={props.terminals} onClick={props.onTerminals}>
                <SquareTerminal />
              </button>
            </>
          )}
        </span>
        <Menu label="대화 메뉴" items={items} />
      </header>

      <div className="view">
        {finding && <Find view={list} again={chat.items} onClose={() => setFinding(false)} />}
        <div
          className="items"
          ref={list}
          onScroll={(e) => {
            const el = e.currentTarget;
            atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          }}
        >
          <div className="column" role="log" aria-label="대화 내용">
            <CardWork.Provider value={cardWork}>
              <Today.Provider value={today}>
                {chat.items.map((item) => (
                  <Item key={item.key} item={item} />
                ))}
              </Today.Provider>
            </CardWork.Provider>
            {loaded && chat.items.length === 0 && (
              <div className="welcome">
                <img src={mark} alt="" />
                <h2>무엇을 할까요?</h2>
                <p>
                  <b>{folderName(cwd)}</b> 폴더에서 일합니다. 무엇을 할지 적어 보세요.
                </p>
              </div>
            )}
            {!loaded && !state?.problem && !ended && <p className="hint">불러오는 중…</p>}
            {[...chat.queue.steering, ...chat.queue.followUp].map((text, i) => (
              <div className="user waiting" key={`q${i}`}>
                {text}
                <small>{i < chat.queue.steering.length ? "곧 전달됩니다" : "작업이 끝나면 전달됩니다"}</small>
              </div>
            ))}
            {waiting && !readOnly && (
              <button className="ghost take-back" onClick={() => void run(takeBack())}>
                기다리는 말을 입력창으로 되돌리기
              </button>
            )}
          </div>
        </div>
        <Turns
          view={list}
          onEnd={() => {
            atEnd.current = true;
            list.current!.scrollTop = list.current!.scrollHeight;
          }}
        />
      </div>
      <RightClick view={list} onFind={() => setFinding(true)} />
      <Quote view={list} onQuote={viewer ? undefined : (text) => setFill({ text, quote: true })} />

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
            {chat.retry && (
              <div className="banner">
                <span>
                  응답을 받지 못해 곧 다시 시도합니다 ({chat.retry.attempt}/{chat.retry.maxAttempts}).
                </span>
                {!readOnly && <button onClick={() => void run(pi({ type: "abort_retry" }))}>그만두기</button>}
              </div>
            )}
            {!readOnly && lastFailed(chat) && sent.length > 0 && (
              <div className="banner">
                <span>마지막 질문에 답을 받지 못했습니다.</span>
                <button onClick={() => setFill({ text: sent.at(-1)! })}>다시 쓰기</button>
              </div>
            )}
            {outside && (
              <div className="banner error" role="alert">
                <span>터미널의 Pi 같은 다른 프로그램이 이 대화에 이어 썼습니다. 여기에는 아직 보이지 않습니다.</span>
                {!readOnly && (
                  <span className="actions">
                    <button
                      title="여기에서 보이는 곳부터 이어 갑니다. 다른 프로그램이 쓴 것은 갈래로 남습니다"
                      onClick={() => void run(bridge.outsideSeen(host, session).then(props.onChanged))}
                    >
                      그대로 계속
                    </button>
                    <button className="primary" disabled={chat.running} onClick={() => void run(props.onRestart(session, cwd, file))}>
                      다시 읽기
                    </button>
                  </span>
                )}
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
            {viewer ? (
              facts
            ) : (
              <Composer
                host={host}
                cwd={cwd}
                draft={`pi-desktop.draft.${session}`}
                fill={fill}
                guess={next.guess}
                disabled={readOnly || outside}
                running={chat.running}
                commands={info.commands}
                sent={sent}
                onSubmit={submit}
                onStop={() => void run(stop())}
                onProblem={tell}
              >
                {facts}
              </Composer>
            )}
          </>
        )}
      </div>

      {panel === "model" && (
        <ModelPicker
          host={host}
          session={session}
          current={info.model}
          query={wanted}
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
      {opened && (
        <Modal label="파일" className="wide-box manage" onClose={() => setOpened("")}>
          <TextEditor host={host} path={opened} own onSaved={() => {}} onClose={() => setOpened("")} />
        </Modal>
      )}
      {panel === "folder" && (
        <WorkFolder
          host={host}
          cwd={cwd}
          items={chat.items}
          onFiles={() => {
            setPanel(undefined);
            props.onFiles(cwd);
          }}
          onClose={() => setPanel(undefined)}
        />
      )}
      {panel === "about" && <About host={host} session={session} cwd={cwd} pi={known.current?.piVersion} onClose={() => setPanel(undefined)} />}
      {panel === "context" && (
        <Context
          host={host}
          session={session}
          cwd={cwd}
          info={info}
          readOnly={readOnly}
          running={chat.running}
          onCompact={(instructions) => {
            setPanel(undefined);
            void compact(instructions);
          }}
          onSettings={
            viewer
              ? undefined
              : () => {
                  setPanel(undefined);
                  props.onSettings();
                }
          }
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
          at={question}
          onPrune={prune}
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
          <textarea autoFocus rows={dialog.method === "editor" ? 6 : 1} value={value} placeholder={dialog.placeholder} onChange={(e) => setValue(e.target.value)} />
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
          {item.images && <Pictures list={item.images} />}
          {item.text}
          {item.at && (
            <small>
              <When ms={item.at} />
            </small>
          )}
          {item.at !== undefined && <Manage at={item.at} />}
        </div>
      );
    case "assistant":
      return (
        <div className="assistant" aria-busy={!item.done}>
          {item.blocks.map((block, i) => (
            <Block key={i} block={block} writing={!item.done} />
          ))}
          {!item.done && <span className="cursor" />}
          {item.stopReason === "aborted" && <p className="problem">중지했습니다.</p>}
          {item.stopReason === "error" && <p className="problem">{item.errorMessage || "응답을 받지 못했습니다."}</p>}
          {(item.at || item.usage) && (
            <small className="usage">
              {item.at && <When ms={item.at} />}
              {item.at && item.usage && " · "}
              {item.usage && `입력 ${formatTokens(item.usage.input + item.usage.cacheRead + item.usage.cacheWrite)} · 출력 ${formatTokens(item.usage.output)}`}
              {item.usage?.cost ? ` · $${item.usage.cost.toFixed(4)}` : ""}
            </small>
          )}
          {item.done && textOf(item.blocks) && <CopyAnswer text={textOf(item.blocks)} />}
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

const textOf = (blocks: AssistantBlock[]) => blocks.flatMap((b) => (b.type === "text" && b.text.trim() ? [b.text.trim()] : [])).join("\n\n");

function Manage({ at }: { at: number }) {
  const { manage } = useContext(CardWork);
  if (!manage) return null;
  return (
    <button className="ghost manage-turn" title="이 질문을 지우거나, 여기로 돌아가 다시 묻기" aria-label="질문 지우기·다시 묻기" onClick={() => manage(at)}>
      <GitBranch />
    </button>
  );
}

function CopyAnswer({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="ghost copy"
      title="이 답 복사"
      onClick={() =>
        void copy(text).then((done) => {
          setCopied(done);
          setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      {copied ? <Check /> : <Copy />}
      {copied ? "복사했습니다" : "복사"}
    </button>
  );
}

function Block({ block, writing }: { block: AssistantBlock; writing: boolean }) {
  if (block.type === "text") return <Markdown text={block.text} writing={writing} />;
  if (block.type === "thinking" && block.text.trim()) {
    return (
      <details className="thinking">
        <summary>
          <ChevronRight className="turn" /> 생각
        </summary>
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
  const own = item.toolName.startsWith("!");
  const { stopBash, openFile } = useContext(CardWork);
  const path = openFile && placeOf(item.args, "");
  return (
    <details className={`tool ${item.status}`} open={own}>
      <summary>
        {TOOLS[item.toolName] ?? (own ? <SquareTerminal /> : <Wrench />)}
        <b>{item.toolName}</b> <code>{typeof main === "string" ? main : ""}</code>
        <span>{[failed, seconds, item.status === "running" ? "실행 중…" : ""].filter(Boolean).join(" · ")}</span>
        {item.status === "running" ? <LoaderCircle className="spin" /> : item.status === "error" ? <CircleX /> : <Check />}
        {own && item.status === "running" && stopBash && (
          <button
            onClick={(e) => {
              e.preventDefault();
              stopBash();
            }}
          >
            멈춤
          </button>
        )}
        <ChevronRight className="turn" />
      </summary>
      {path && (
        <button className="link" onClick={() => openFile(item.args)}>
          파일 열기
        </button>
      )}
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
