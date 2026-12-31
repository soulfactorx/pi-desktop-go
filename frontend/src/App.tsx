import {
  Activity as ActivityIcon,
  Bell,
  Blocks,
  Bot,
  FileInput,
  Folder,
  FolderPlus,
  History as HistoryIcon,
  LayoutGrid,
  LoaderCircle,
  MessageCircle,
  MessageSquareWarning,
  Monitor,
  MonitorCog,
  Search,
  Settings as SettingsIcon,
  SquareArrowOutUpRight,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as bridge from "./bridge";
import type { HostEntry, PiStatus, SessionSummary, Space, StoredSession, Terminal, Unseen } from "./bridge";
import { Activity } from "./Activity";
import { AgentPanel } from "./agent/AgentPanel";
import { AppSettings, OpenSettings, settingsPages, type SettingsPage } from "./AppSettings";
import { Chat } from "./chat/Chat";
import { Modal, type MenuItem } from "./dialogs";
import mark from "./icon.svg";
import { Palette, type Command } from "./Palette";
import { PiPanel, TABS, type Tab } from "./PiPanel";
import { ReportBox } from "./ReportBox";
import { MoveIn, MoveOut } from "./Move";
import { MatePage } from "./mate/MatePage";
import { Nav } from "./mate/Nav";
import { useMate } from "./mate/useMate";
import { Start } from "./Start";
import { Stored, titleOf, Trash } from "./Stored";
import { Files } from "./Files";
import { hiddenSpaces, SPACES } from "./spaces";
import { Edge } from "./Edge";
import { FolderPicker } from "./FolderPicker";
import { History } from "./History";
import { Hosts, isKeyProblem, keyCommand } from "./Hosts";
import * as notify from "./notify";
import { holdKeyboard } from "./touch";
import { TerminalPanel } from "./TerminalPanel";
import { folderName, message } from "./text";
import { matePage, UnseenList } from "./Unseen";

/** This machine. SSH and WSL hosts come later (docs/DESIGN.md). */
const LOCAL: HostEntry = { id: "local", name: "이 기기" };
/** Remembered for this window alone: each may show another conversation. */
const SELECTED = "pi-desktop.session";
const CHOSEN_HOST = "pi-desktop.host";
const CHOSEN_SPACE = "pi-desktop.space";
/** For how many seconds what a notice is about is looked at before the notice goes */
const SEEN_AFTER = 6;
/** The version this page came from */
let loaded: string | undefined;

/** What the palette says of the settings' pages */
const ABOUT: Record<SettingsPage, string> = {
  general: "자동 실행, 다음 말 제안, 작업 공간",
  notices: "켜고 끄기, 시험",
  look: "어둡게, 밝게, 글자 크기",
  access: "휴대폰이나 다른 PC의 브라우저로 쓰기",
};

const MAC = /Mac/.test(navigator.platform);

interface TrustQuestion {
  cwd: string;
  answer: (choice: "always" | "once" | "no" | undefined) => void;
}

const isReady = (s: PiStatus) => !!s.pi && s.node.ok;

/** The machine whose conversations are shown, and what is to be done once it is. */
interface Place {
  host: string;
  /** Undefined: the one that is shown */
  space?: Space;
  /** Typed into a new shell there */
  command?: string;
  /** Shows what the agent did by itself */
  agent?: boolean;
}

export function App() {
  const [place, setPlace] = useState<Place>(() => ({ host: sessionStorage.getItem(CHOSEN_HOST) ?? "local", space: (sessionStorage.getItem(CHOSEN_SPACE) ?? "") as Space }));
  const [hosts, setHosts] = useState<HostEntry[]>([LOCAL]);
  const go = useCallback((to: Place) => {
    sessionStorage.setItem(CHOSEN_HOST, to.host);
    if (to.space !== undefined) sessionStorage.setItem(CHOSEN_SPACE, to.space);
    setPlace((now) => ({ space: now.space, ...to }));
  }, []);
  const readHosts = useCallback(async () => {
    const now = await bridge.hosts();
    setHosts(now);
    // One that is no more can't be shown.
    if (!now.some((h) => h.id === (sessionStorage.getItem(CHOSEN_HOST) ?? "local"))) go({ host: "local" });
  }, [go]);
  useEffect(() => void readHosts().catch(() => {}), [readHosts]);
  return <Workspace key={`${place.host} ${place.space}`} host={place.host} space={place.space ?? ""} command={place.command} agent={place.agent} hosts={hosts} onGo={go} onHostsChanged={readHosts} />;
}

/** One machine's conversations and terminals. */
function Workspace(props: { host: string; space: Space; command?: string; agent?: boolean; hosts: HostEntry[]; onGo: (to: Place) => void; onHostsChanged: () => Promise<void> }) {
  const { host, space, onGo } = props;
  const { viewer } = bridge.signIn;
  const here = props.hosts.find((h) => h.id === host);
  /** The conversations of every workspace */
  const [everything, setList] = useState<SessionSummary[]>();
  const list = useMemo(() => everything?.filter((s) => (s.space ?? "") === space), [everything, space]);
  const [history, setHistory] = useState<StoredSession[]>([]);
  const [selected, setSelected] = useState(() => sessionStorage.getItem(`${SELECTED}.${host}${space}`) ?? "");
  const [status, setStatus] = useState<PiStatus>();
  const [outdated, setOutdated] = useState(false);
  const [problem, setProblem] = useState("");
  /** Why this machine can't be reached now */
  const [away, setAway] = useState("");
  const [managing, setManaging] = useState(false);
  const [agent, setAgent] = useState(!!props.agent);
  /** What is shown of the app's own settings */
  const [settings, setSettings] = useState<SettingsPage>();
  /** What to do with the folder that is being chosen */
  const [picking, setPicking] = useState<(folder: string) => void>();
  const [hidden, setHidden] = useState(hiddenSpaces);
  /** The one that is shown now stays, so that a notice can lead to it */
  const spaces = (Object.keys(SPACES) as Space[]).filter((s) => s === space || !hidden.includes(s));
  const [palette, setPalette] = useState<string>();
  const offer = useRef<MenuItem[]>([]);
  const [managed, setManaged] = useState<StoredSession>();
  const [trash, setTrash] = useState(false);
  /** The folder whose files are shown */
  const [files, setFiles] = useState<string>();
  const [activity, setActivity] = useState(false);
  const [opening, setOpening] = useState("");
  /** What is shown of Pi's own matters */
  const [pi, setPi] = useState<Tab>();
  /** A conversation's file that goes to another computer, and a file from one */
  const [leaving, setLeaving] = useState("");
  const [arriving, setArriving] = useState<File>();
  const arrival = useRef<HTMLInputElement>(null);
  const [question, setQuestion] = useState<TrustQuestion>();

  const [terminals, setTerminals] = useState<Terminal[]>([]);
  const [terminal, setTerminal] = useState("");
  const [panel, setPanel] = useState(false);
  const [signedIn, setSignedIn] = useState(0);
  const first = useRef<Record<string, string>>({});

  const attempt = async (work: () => Promise<unknown>) => {
    setProblem("");
    try {
      await work();
    } catch (e) {
      setProblem(message(e));
    }
  };

  const [unseen, setUnseen] = useState<Unseen[]>([]);
  const last = useRef<SessionSummary[]>();
  const refresh = useCallback(async () => {
    if (!viewer) void bridge.unseen().then(setUnseen, () => {});
    try {
      const now = await bridge.sessions(host);
      if (document.hidden && notify.showsItself()) void notify.show(notify.whatIsNew(host, last.current, now));
      last.current = now;
      setList(now);
      setAway("");
    } catch (e) {
      setAway(message(e));
    }
  }, [host, viewer]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (!document.hidden || notify.showsItself()) await refresh();
      if (!stopped) timer = setTimeout(loop, 2000);
    };
    void loop();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [refresh]);

  // The saved ones change when a conversation is opened, closed or named, or
  // a run ends; what a Pi in a terminal does is seen on coming back.
  const saved = list?.map((s) => `${s.sessionFile} ${s.title} ${s.busy}`).join("\n");
  const readHistory = useCallback(() => bridge.history(host, space).then(setHistory, () => {}), [host, space]); // an older daemon has none
  useEffect(() => {
    const load = () => void (document.hidden || readHistory());
    if (saved === undefined || viewer || space === "mate") return;
    load();
    document.addEventListener("visibilitychange", load);
    return () => document.removeEventListener("visibilitychange", load);
  }, [saved, readHistory, space, viewer]);

  // This page came from the version that ran then. Once another runs, it
  // loads again; what was being written is kept (Composer).
  const [reporting, setReporting] = useState(false);
  const [version, setVersion] = useState<bridge.UpdateStatus>();
  const checkVersion = useCallback(async () => {
    const now = await bridge.updateStatus();
    loaded ??= now.version;
    if (loaded !== now.version) location.reload();
    setVersion(now);
  }, []);
  useEffect(() => {
    const look = () => void (document.hidden || checkVersion().catch(() => {}));
    look();
    const timer = setInterval(look, 60_000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [checkVersion]);
  const [updating, setUpdating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [newest, setNewest] = useState(false);
  useEffect(() => {
    if (!newest) return;
    const timer = setTimeout(() => setNewest(false), 10_000); // it was so when asked
    return () => clearTimeout(timer);
  }, [newest]);
  const update = (look = false) =>
    attempt(async () => {
      setNewest(false);
      setUpdating(true);
      let timer: ReturnType<typeof setInterval> | undefined;
      try {
        if (look && !version?.ready) {
          setChecking(true);
          timer = setInterval(() => void checkVersion().catch(() => {}), 1000); // says when it fetches
          const now = await bridge.checkUpdate();
          clearInterval(timer);
          setChecking(false);
          setVersion(now);
          if (!now.ready) return setNewest(!now.newer);
        }
        await bridge.applyUpdate();
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 500));
          await checkVersion().catch(() => {}); // away for a moment
        }
        throw new Error("새 버전이 뜨지 않았습니다. 서버를 다시 켜 보세요");
      } finally {
        clearInterval(timer);
        setChecking(false);
        setUpdating(false);
      }
    });

  const checkHost = useCallback(() => {
    bridge.piStatus(host).then(setStatus, () => setStatus(undefined));
    if (bridge.signIn.viewer) return;
    bridge.hostOutdated(host).then(setOutdated, () => {});
    bridge.terminals(host).then((all) => setTerminals(all.filter((t) => t.kind !== "script")), () => {});
  }, [host]);
  useEffect(checkHost, [checkHost]);

  const select = useCallback((id: string) => {
    sessionStorage.setItem(`${SELECTED}.${host}${space}`, id);
    setSelected(id);
  }, [host, space]);

  // Mate has pages where the others have conversations.
  const mates = space === "mate" && !viewer;
  const { mate, away: mateAway } = useMate(host, mates, select);

  const forget = useCallback((ids: string[]) => {
    setUnseen((all) => all.filter((n) => !ids.includes(n.id)));
    void bridge.seen(ids).catch(() => {});
  }, []);
  /** What a notice is about is before the user */
  const isShown = (n: Unseen) =>
    n.host === host && n.space === space && (n.session ? n.session === selected : space === "mate" ? selected === matePage(n.title) : agent);
  const shown = JSON.stringify(unseen.filter(isShown).map((n) => n.id));
  useEffect(() => {
    const ids = JSON.parse(shown) as string[];
    if (ids.length === 0) return;
    // Not at once: who comes back sees first where it came from.
    let left = SEEN_AFTER;
    const timer = setInterval(() => {
      left = document.hidden || !document.hasFocus() ? SEEN_AFTER : left - 1;
      if (left <= 0) forget(ids);
    }, 1000);
    return () => clearInterval(timer);
  }, [shown, forget]);
  const openNotice = (n: Unseen) => {
    forget([n.id]);
    const byItself = n.space === "agent" && !n.session;
    const to = n.session || (n.space === "mate" ? matePage(n.title) : "");
    if (n.host === host && n.session && everything && !everything.some((s) => s.sessionId === n.session)) {
      if (n.space !== space) return onGo({ host, space: n.space });
      return setProblem("알림이 온 대화는 이미 닫혔습니다. 지난 대화에서 다시 열 수 있습니다");
    }
    if (n.host === host && n.space === space) {
      if (to) select(to);
      if (byItself) setAgent(true);
      return;
    }
    if (to) sessionStorage.setItem(`${SELECTED}.${n.host}${n.space}`, to);
    onGo({ host: n.host, space: n.space, agent: byItself });
  };

  const [notices, setNotices] = useState<notify.State>("none");
  const [tested, setTested] = useState("");
  useEffect(() => void notify.setUp().then(setNotices), []);
  useEffect(
    () =>
      notify.onChosen((there, session) => {
        if (there === host) return select(session);
        sessionStorage.setItem(`${SELECTED}.${there}${space}`, session);
        onGo({ host: there });
      }),
    [select, host, space, onGo],
  );
  const allowNotices = () =>
    attempt(async () => {
      setTested("");
      const now = await notify.allow();
      setNotices(now);
      if (now === "blocked") throw new Error(notify.BLOCKED);
      if (now === "on") setTested(await notify.test());
    });

  /** Asks what to do with a project's own extensions and settings, when nothing was decided yet. */
  const trustFor = async (cwd: string): Promise<{ trust?: "yes" | "no" } | undefined> => {
    const known = await bridge.trust(host, cwd).catch(() => undefined);
    if (known?.effective !== "ask") return {};
    const choice = await new Promise<"always" | "once" | "no" | undefined>((answer) => setQuestion({ cwd, answer }));
    setQuestion(undefined);
    if (choice === "always") await bridge.setTrust(host, cwd, true);
    return choice && (choice === "always" ? {} : { trust: choice === "once" ? "yes" : "no" });
  };

  const open = async (cwd: string, sessionFile?: string, forkFrom?: string) => {
    setPicking(undefined);
    setProblem("");
    // Two Pis must not write to one file.
    const same = sessionFile && list?.find((s) => s.sessionFile === sessionFile && s.state === "running");
    if (same) return select(same.sessionId);
    setOpening(folderName(cwd));
    try {
      const trust = await trustFor(cwd);
      if (!trust) return;
      const session = await bridge.openSession(host, { cwd, sessionFile, forkFrom, space, ...trust });
      select(session.sessionId);
      await refresh();
    } catch (e) {
      setProblem(message(e));
      checkHost();
    } finally {
      setOpening("");
    }
  };

  const restart = async (session: string, cwd: string, sessionFile?: string) => {
    // It may be gone already, with the daemon that had it.
    await bridge.closeSession(host, session).catch(() => {});
    setList((all) => all?.filter((s) => s.sessionId !== session));
    // A conversation that nothing was said in has no file yet.
    const saved = sessionFile && (await bridge.history(host, space)).some((s) => s.path === sessionFile);
    setOpening(folderName(cwd));
    try {
      const trust = await trustFor(cwd);
      const opened = await bridge.openSession(host, { cwd, sessionFile: saved ? sessionFile : undefined, space, ...trust });
      select(opened.sessionId);
      await refresh();
    } finally {
      setOpening("");
    }
  };

  const pick = async (then: (folder: string) => Promise<void> = open) => {
    if (!bridge.pickFolder) return setPicking(() => (folder: string) => void then(folder));
    const choose = bridge.pickFolder;
    await attempt(async () => {
      const folder = await choose();
      if (folder) await then(folder);
    });
  };

  const [closing, setClosing] = useState<SessionSummary>();
  const close = (s: SessionSummary, sure = false) =>
    attempt(async () => {
      // The list can be two seconds old.
      if (!sure && (await bridge.sessions(host)).some((now) => now.sessionId === s.sessionId && now.busy)) return setClosing(s);
      setClosing(undefined);
      await bridge.closeSession(host, s.sessionId);
      if (selected === s.sessionId) select("");
      const its = unseen.filter((n) => n.host === host && n.session === s.sessionId);
      if (its.length) forget(its.map((n) => n.id));
      await refresh();
    });

  const openTerminal = (kind: Terminal["kind"], cwd: string, command = "", args?: string[]) =>
    attempt(async () => {
      holdKeyboard();
      const opened = await bridge.openTerminal(host, { cwd, kind, args, cols: 80, rows: 24 });
      first.current[opened.id] = command;
      setTerminals((all) => [...all, opened]);
      setTerminal(opened.id);
      setPanel(true);
    });

  /** Two Pis must not write to one file: the app's is closed first. */
  const toTerminal = (s: SessionSummary) =>
    attempt(async () => {
      if (outdated) throw new Error("먼저 위의 “다시 시작”을 누르세요. 앱을 업데이트하기 전부터 돌던 데몬은 이것을 하지 못합니다");
      await bridge.closeSession(host, s.sessionId);
      select("");
      await refresh();
      await openTerminal("pi", s.cwd, "", [s.sessionFile!]);
    });

  const install = (kind: "install" | "update", args?: string[]) => {
    setPi(undefined);
    void attempt(async () => {
      if (args && outdated) throw new Error("먼저 위의 “다시 시작”을 누르세요. 앱을 업데이트하기 전부터 돌던 데몬은 이것을 하지 못합니다");
      // On Windows the files of a program that runs can't go.
      if (args) for (const s of await bridge.sessions(host)) await bridge.closeSession(host, s.sessionId);
      await openTerminal(kind, "~", "", args);
    });
  };

  const begin = useRef(props.command);
  useEffect(() => {
    const command = begin.current;
    begin.current = undefined;
    if (command) void openTerminal("shell", "~", command);
    // Once, when this machine is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [reaching, setReaching] = useState(false);
  const reconnect = async () => {
    setReaching(true);
    try {
      await bridge.reconnect(host);
      checkHost();
    } catch {
      // refresh tells why
    }
    await refresh();
    setReaching(false);
  };

  const terminalEnded = (id: string) => {
    setSignedIn((n) => n + 1);
    const kind = terminals.find((t) => t.id === id)?.kind;
    if (kind === "package") setPi("resources");
    if (kind === "pi") void readHistory();
    if (kind !== "install" && kind !== "update") return;
    checkHost();
    void bridge.piStatus(host).then((now) => {
      if (isReady(now)) setPi(kind === "install" && !(status && isReady(status)) ? "login" : "pi");
    }, () => {});
  };

  const closeTerminal = (id: string) =>
    attempt(async () => {
      await bridge.closeTerminal(host, id);
      const left = terminals.filter((t) => t.id !== id);
      setTerminals(left);
      setSignedIn((n) => n + 1);
      if (id === terminal) setTerminal(left.at(-1)?.id ?? "");
      if (left.length === 0) setPanel(false);
    });

  const showTerminals = () => {
    if (terminals.length === 0) return void openTerminal("shell", current?.cwd ?? "~");
    if (!terminals.some((t) => t.id === terminal)) setTerminal(terminals.at(-1)!.id);
    holdKeyboard();
    setPanel(true);
  };
  const hideTerminals = () => {
    setPanel(false);
    setSignedIn((n) => n + 1);
  };

  const restartHost = () =>
    attempt(async () => {
      setOpening("새 버전");
      try {
        await bridge.restartHost(host);
        setTerminals([]);
        setPanel(false);
        await refresh();
        checkHost();
      } finally {
        setOpening("");
      }
    });

  // One that a notice led to can be of the other workspace.
  const its = everything?.find((s) => s.sessionId === selected);
  useEffect(() => {
    if (!its || (its.space ?? "") === space) return;
    sessionStorage.setItem(`${SELECTED}.${host}${space}`, "");
    sessionStorage.setItem(`${SELECTED}.${host}${its.space ?? ""}`, its.sessionId);
    onGo({ host, space: its.space ?? "" });
  }, [its, space, host, onGo]);
  const current = list?.find((s) => s.sessionId === selected);
  const openFiles = new Set(list?.map((s) => s.sessionFile));
  const past = history.filter((s) => !openFiles.has(s.path));
  useEffect(() => {
    if (viewer) return;
    const onKey = (e: KeyboardEvent) => {
      // In a terminal it is the shell's.
      if ((e.target as Element).closest?.(".terminals") || document.querySelector(".veil")) return;
      const step = { ArrowUp: -1, ArrowDown: 1 }[e.code];
      if (step && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && list?.length && !mates) {
        e.preventDefault();
        const at = list.findIndex((s) => s.sessionId === selected);
        return select(list[at < 0 ? 0 : (at + step + list.length) % list.length]!.sessionId);
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== "KeyK") return;
      e.preventDefault();
      setPalette("");
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [viewer, list, selected, select, mates]);
  const asking = (of: Space) => everything?.filter((s) => (s.space ?? "") === of && s.pendingUi > 0).length ?? 0;
  const news = (of: Space) => unseen.filter((n) => n.host === host && n.space === of);
  /** What a workspace's button counts: each conversation once */
  const marks = (of: Space) => {
    const told = news(of);
    const more = of === space ? 0 : (everything?.filter((s) => (s.space ?? "") === of && s.pendingUi > 0 && !told.some((n) => n.session === s.sessionId)).length ?? 0);
    const title = [told.length && `확인하지 않은 알림 ${told.length}개`, of !== space && asking(of) && `답을 기다리는 대화 ${asking(of)}개`].filter(Boolean).join(", ");
    return { count: told.length + more, title };
  };
  const commands = (): Command[] => [
    ...(list ?? []).map((s) => ({ group: "열린 대화", icon: <MessageCircle />, label: s.title || "새 대화", about: s.cwd, run: () => select(s.sessionId) })),
    ...offer.current.map((i) => ({ ...i, group: "이 대화" })),
    ...(mates ? [] : [{ group: "앱", label: "폴더 열기", icon: <FolderPlus />, run: () => void pick() }]),
    { group: "앱", label: "터미널", icon: <SquareTerminal />, run: showTerminals },
    { group: "앱", label: "파일", icon: <Folder />, about: "보고, 고치고, 올리고, 내려받기", run: () => setFiles(current?.cwd ?? "") },
    { group: "앱", label: "활동", icon: <ActivityIcon />, about: "모든 컴퓨터의 열린 대화와 한 일", run: () => setActivity(true) },
    { group: "앱", label: "새 창", icon: <SquareArrowOutUpRight />, run: () => void bridge.newWindow() },
    ...(Object.keys(SPACES) as Space[]).filter((s) => s !== space).map((s) => ({ group: "작업 공간", icon: <LayoutGrid />, label: SPACES[s], run: () => onGo({ host, space: s }) })),
    ...props.hosts.filter((h) => h.id !== host).map((h) => ({ group: "컴퓨터", icon: <Monitor />, label: h.name, run: () => onGo({ host: h.id }) })),
    { group: "앱", label: "컴퓨터 추가와 관리", icon: <MonitorCog />, run: () => setManaging(true) },
    ...(status ? Object.entries(TABS).map(([tab, label]) => ({ group: "Pi 관리", icon: <Blocks />, label, run: () => setPi(tab as Tab) })) : []),
    ...(space === "agent" ? [{ group: "앱", label: "Agent 관리", icon: <Bot />, run: () => setAgent(true) }] : []),
    ...Object.entries(settingsPages()).map(([page, { name, icon }]) => ({ group: "설정", icon, label: name, about: ABOUT[page as SettingsPage], run: () => setSettings(page as SettingsPage) })),
    ...(mates ? [] : [{ group: "앱", label: "휴지통", icon: <Trash2 />, about: "지운 대화 되살리기", run: () => setTrash(true) }]),
    { group: "앱", label: "문제 알리기", icon: <MessageSquareWarning />, run: () => setReporting(true) },
    ...past.map((s) => ({ group: s.archived ? "보관한 대화" : "지난 대화", icon: <HistoryIcon />, label: titleOf(s), about: s.cwd, disabled: s.cwdMissing || !!opening, run: () => void open(s.cwd, s.path) })),
  ];
  const piProblem = status && !isReady(status) && (status.piError || status.node.error || "Pi를 쓸 수 없습니다");

  return (
    <OpenSettings.Provider value={setSettings}>
      <div className={`app${selected ? " open" : ""}${panel ? " with-terminal" : ""}${unseen.length ? " told" : ""}`}>
        <aside className="sidebar">
          <header>
            <img src={mark} alt="" />
            <div className="hosts">
              <strong>Pi Desktop</strong>
              <select aria-label="컴퓨터" title="어느 컴퓨터의 Pi와 이야기할지" value={host} onChange={(e) => onGo({ host: e.target.value })}>
                {props.hosts.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </div>
            {!viewer && (
              <button className="ghost" title="컴퓨터 추가와 관리" aria-label="컴퓨터 추가와 관리" onClick={() => setManaging(true)}>
                <MonitorCog />
              </button>
            )}
            <button className="ghost" title="새 창" aria-label="새 창" onClick={() => void bridge.newWindow()}>
              <SquareArrowOutUpRight />
            </button>
          </header>
          {spaces.length > 1 && <div className="spaces" role="radiogroup" aria-label="작업 공간">
            {spaces.map((s) => (
              <button key={s} role="radio" aria-checked={s === space} onClick={() => onGo({ host, space: s })}>
                {SPACES[s]}
                {marks(s).count > 0 && (
                  <b className="count" title={marks(s).title}>
                    {marks(s).count}
                  </b>
                )}
              </button>
            ))}
          </div>}
          {unseen.length > 0 && (
            <UnseenList
              list={unseen}
              hostName={(id) => (id === host ? undefined : props.hosts.find((h) => h.id === id)?.name)}
              onOpen={openNotice}
              onClear={() => forget(unseen.map((n) => n.id))}
            />
          )}
          {viewer ? (
            <p className="hint">보기 전용으로 들어왔습니다. 열린 대화를 볼 수 있습니다.</p>
          ) : (
            !mates && (
              <button className="primary" onClick={() => void pick()} disabled={!!opening}>
                {opening ? <LoaderCircle className="spin" /> : <FolderPlus />}
                {opening ? `${opening} 여는 중…` : "폴더 열기"}
              </button>
            )
          )}
          {!viewer && (
            <>
              <button className="search" aria-label="무엇이든 찾기" onClick={() => setPalette("")}>
                <Search /> 찾기 <kbd>{MAC ? "⌘K" : "Ctrl K"}</kbd>
              </button>
              <div className="tiles">
                <button onClick={showTerminals}>
                  <SquareTerminal />
                  터미널
                </button>
                <button onClick={() => setFiles(current?.cwd ?? "")}>
                  <Folder />
                  파일
                </button>
                <button title="모든 컴퓨터의 열린 대화와, 이 앱에서 한 일" onClick={() => setActivity(true)}>
                  <ActivityIcon />
                  활동
                </button>
              </div>
            </>
          )}
          <nav aria-label={mates ? "Mate" : "대화 목록"}>
            {mates && <Nav mate={mate} away={mateAway} page={selected} onPage={select} />}
            {!!list?.length && <h2>열린 대화</h2>}
            {list?.map((s) => (
              <div key={s.sessionId} className={`entry${s.sessionId === selected ? " selected" : ""}`}>
                <button onClick={() => select(s.sessionId)} title={s.cwd}>
                  <span className={`dot ${s.state === "exited" ? "ended" : s.pendingUi > 0 ? "asking" : s.busy ? "busy" : ""}`} />
                  <span className="title">{s.title || "새 대화"}</span>
                  <span className="folder">{folderName(s.cwd)}</span>
                </button>
                {!viewer && (
                  <button className="ghost close" title="대화 닫기 (파일은 남습니다)" aria-label="대화 닫기" onClick={() => void close(s)}>
                    <X />
                  </button>
                )}
              </div>
            ))}
            {!list && !away && <p className="hint">{host === "local" ? "불러오는 중…" : "연결하는 중… 처음에는 필요한 프로그램을 보내느라 조금 걸립니다."}</p>}
            {list?.length === 0 && !viewer && !mates && <p className="hint">{space ? "Agent는 파일을 바꾸거나 명령을 실행하기 전에 묻고, 알게 된 것을 기억합니다. " : ""}폴더를 열면 대화가 시작됩니다.</p>}
            {!mates && (
              <History
                list={past}
                disabled={!!opening}
                onOpen={(s) => void open(s.cwd, s.path)}
                onManage={viewer ? undefined : setManaged}
                actions={
                  !viewer &&
                  list && (
                    <>
                      <button
                        className="ghost"
                        title="옮겨 온 대화 열기: 다른 컴퓨터에서 “다른 컴퓨터로 옮기기”로 만든 파일"
                        aria-label="옮겨 온 대화 열기"
                        disabled={!!opening}
                        onClick={() => arrival.current!.click()}
                      >
                        <FileInput />
                      </button>
                      <button className="ghost" title="휴지통" aria-label="휴지통" onClick={() => setTrash(true)}>
                        <Trash2 />
                      </button>
                    </>
                  )
                }
              />
            )}
            <input ref={arrival} type="file" aria-label="옮겨 온 파일" hidden onChange={(e) => (setArriving(e.target.files?.[0]), (e.target.value = ""))} />
          </nav>
          <div className="links">
            {(notices === "ask" || notices === "blocked") && (
              <button onClick={() => void allowNotices()}>
                <Bell /> 작업이 끝나면 알림 받기
              </button>
            )}
            {!viewer && status && (
              <button title="Pi 업데이트와 로그인" onClick={() => setPi("pi")}>
                <Blocks /> Pi 관리
              </button>
            )}
            {!viewer && space === "agent" && status && isReady(status) && (
              <button title="예약, 지식, 스킬, 승인" onClick={() => setAgent(true)}>
                <Bot /> Agent 관리
              </button>
            )}
            <button title="자동 실행, 알림, 화면 모양, 다른 기기에서 접속" onClick={() => setSettings("general")}>
              <SettingsIcon /> 설정
            </button>
          </div>
          {tested && (
            <p className="hint" role="status">
              {tested}
            </p>
          )}
          {(updating || newest) && (
            <p className="hint" role="status">
              {!updating
                ? "지금 앱이 가장 새 버전입니다."
                : !checking
                  ? "새 버전으로 바꾸는 중…"
                  : version?.fetching
                    ? `새 버전(${version.fetching})을 받는 중… 다 받으면 바로 바뀝니다.`
                    : "새 버전을 확인하는 중…"}
            </p>
          )}
          <footer>
            {viewer ? (
              <span>{[status && `Pi ${status.pi?.version ?? "없음"}`, version && `앱 ${version.version}`].filter(Boolean).join(" · ")}</span>
            ) : (
              <span className="versions">
                {status && (
                  <button title={["Pi의 새 버전 확인", status.pi?.cliPath].filter(Boolean).join("\n")} onClick={() => setPi("pi")}>
                    Pi {status.pi?.version ?? "없음"}
                  </button>
                )}
                {version && (
                  <button title="앱의 새 버전을 확인하고, 있으면 바로 바꾸기" disabled={updating} onClick={() => void update(true)}>
                    앱 {version.version}
                  </button>
                )}
              </span>
            )}
          </footer>
        </aside>
        <Edge />
        <main>
          {away && (
            <div className="banner error" role="alert">
              <span className="said">{away}</span>
              <span className="actions">
                {!viewer && here?.ssh && isKeyProblem(away) && <button onClick={() => onGo({ host: "local", command: keyCommand(here.ssh!) })}>이 기기의 키 등록</button>}
                {!viewer && (
                  <button onClick={() => void reconnect()} disabled={reaching}>
                    {reaching ? "연결하는 중…" : "다시 연결"}
                  </button>
                )}
              </span>
            </div>
          )}
          {problem && (
            <div className="banner error" role="alert">
              <span>{problem}</span>
              <button className="ghost" aria-label="지우기" onClick={() => setProblem("")}>
                <X />
              </button>
            </div>
          )}
          {version?.ready && !viewer && (
            <div className="banner">
              <span>새 버전({version.ready})을 받았습니다. 대화는 끊기지 않습니다.{!bridge.isDesktop && " 누르지 않아도, 5분 넘게 화면을 보지 않고 하던 작업이 없으면 스스로 바뀝니다."}</span>
              <button onClick={() => void update()} disabled={updating}>
                {updating ? "업데이트 중…" : "업데이트"}
              </button>
            </div>
          )}
          {version?.newer && !viewer && (
            <div className="banner">
              <span>새 버전({version.newer})이 나왔습니다. 받아서 응용 프로그램 폴더의 것과 바꾸세요. 대화는 그대로 남습니다.</span>
              <button onClick={() => bridge.openUrl(version.page!)}>내려받기</button>
            </div>
          )}
          {outdated && (
            <div className="banner">
              <span>앱이 새 버전이 되었습니다. 켜 둔 대화를 다시 시작해야 새 기능이 모두 됩니다. 대화 내용은 남고, 하던 작업은 멈춥니다.</span>
              <button onClick={() => void restartHost()} disabled={!!opening}>
                다시 시작
              </button>
            </div>
          )}
          {selected && !viewer && piProblem && (
            <div className="banner error" role="alert">
              <span>{piProblem}</span>
              <button onClick={() => setPi("pi")}>Pi 설치</button>
            </div>
          )}
          {!selected && !viewer && status && list && (piProblem || !mates && (list.length === 0 && history.length === 0)) && (
            <Start host={host} status={status} signedIn={signedIn} onInstall={() => install("install")} onRecheck={checkHost} onLogin={() => setPi("login")} />
          )}
          {mates ? (
            selected || !piProblem ? (
              <MatePage mate={mate} page={selected} onBack={() => select("")} />
            ) : null
          ) : selected ? (
            <Chat
              key={selected}
              host={host}
              session={selected}
              summary={current}
              signedIn={signedIn}
              onOpen={open}
              onRestart={restart}
              onLogin={() => setPi("login")}
              onSettings={() => setPi("settings")}
              onPalette={(query = "") => setPalette(query)}
              offer={offer}
              onTerminal={(kind, cwd) => void openTerminal(kind, cwd)}
              terminals={panel}
              onTerminals={panel ? hideTerminals : showTerminals}
              onChanged={() => void refresh()}
              onMove={setLeaving}
              onElsewhere={(file) => void pick((folder) => open(folder, undefined, file))}
              onToTerminal={space ? undefined : () => current?.sessionFile && void toTerminal(current)}
              onFiles={setFiles}
              onBack={() => select("")}
            />
          ) : (
            <div className="empty welcome">
              <img src={mark} alt="" />
              <h2>무엇을 만들어 볼까요?</h2>
              <p>왼쪽에서 대화를 고르거나 폴더를 여세요.</p>
            </div>
          )}
          {panel && (
            <TerminalPanel
              host={host}
              list={terminals}
              selected={terminal}
              first={first.current}
              onSelect={setTerminal}
              onNew={() => void openTerminal("shell", current?.cwd ?? terminals.at(-1)?.cwd ?? "~")}
              onCloseTerminal={(id) => void closeTerminal(id)}
              onEnd={terminalEnded}
              onHide={hideTerminals}
            />
          )}
        </main>
        {picking && <FolderPicker host={host} onPick={picking} onCancel={() => setPicking(undefined)} />}
        {managing && <Hosts hosts={props.hosts} onChanged={props.onHostsChanged} onGo={onGo} onClose={() => setManaging(false)} />}
        {pi && status && (
          <PiPanel
            host={host}
            tab={pi}
            status={status}
            onTab={setPi}
            hosts={props.hosts}
            onInstall={install}
            onPackage={(args, cwd) => {
              setPi(undefined);
              void openTerminal("package", cwd || "~", "", args);
            }}
            onPiScreen={() => {
              setPi(undefined);
              void openTerminal("pi", current?.cwd ?? "~", "/login\r");
            }}
            folders={[...new Set([current, ...(list ?? []), ...history].flatMap((s) => s?.cwd ?? []))].slice(0, 20)}
            onModelsChanged={() => setSignedIn((n) => n + 1)}
            onClose={() => setPi(undefined)}
          />
        )}
        {reporting && (
          <ReportBox
            host={host}
            about={[
              ["앱", `${version?.version ?? "?"} (${bridge.isDesktop ? "창" : "브라우저"})`],
              ["Pi", status?.pi?.version ?? "없음"],
              ["Node", status?.node.version ?? "없음"],
              ["컴퓨터", `${status?.platform ?? "?"}${here?.ssh ? ", SSH로" : ""}`],
              ["보던 곳", `${space === "agent" ? "Agent" : mates ? "Mate" : "Pi"}${selected ? ", 대화" : ""}`],
            ]}
            onClose={() => setReporting(false)}
          />
        )}
        {leaving && <MoveOut host={host} path={leaving} onClose={() => setLeaving("")} />}
        {arriving && (
          <MoveIn
            host={host}
            space={space}
            file={arriving}
            onOpen={(cwd, sessionFile) => {
              setArriving(undefined);
              void open(cwd, sessionFile);
            }}
            onClose={() => setArriving(undefined)}
          />
        )}
        {files !== undefined && (
          <Files
            host={host}
            at={files}
            onOpen={(cwd) => {
              setFiles(undefined);
              void open(cwd);
            }}
            onTerminal={(cwd) => {
              setFiles(undefined);
              void openTerminal("shell", cwd);
            }}
            onClose={() => setFiles(undefined)}
          />
        )}
        {activity && (
          <Activity
            hosts={props.hosts}
            onOpen={(there, s) => {
              setActivity(false);
              const its = s.space ?? "";
              if (there === host && its === space) return select(s.sessionId);
              sessionStorage.setItem(`${SELECTED}.${there}${its}`, s.sessionId);
              onGo({ host: there, space: its });
            }}
            onClose={() => setActivity(false)}
          />
        )}
        {palette !== undefined && <Palette commands={commands()} query={palette} onClose={() => setPalette(undefined)} />}
        {trash && <Trash host={host} onChanged={() => void readHistory()} onClose={() => setTrash(false)} />}
        {managed && (
          <Stored
            host={host}
            session={managed}
            onOpen={() => {
              setManaged(undefined);
              void open(managed.cwd, managed.path);
            }}
            onMove={() => {
              setManaged(undefined);
              setLeaving(managed.path);
            }}
            onDone={() => {
              setManaged(undefined);
              void readHistory();
            }}
            onClose={() => setManaged(undefined)}
          />
        )}
        {agent && <AgentPanel host={host} onClose={() => setAgent(false)} />}
        {settings && (
          <AppSettings
            page={settings}
            onPage={setSettings}
            notices={notices}
            onNotices={setNotices}
            onSpaces={() => setHidden(hiddenSpaces())}
            onReport={() => {
              setSettings(undefined);
              setReporting(true);
            }}
            onClose={() => setSettings(undefined)}
          />
        )}
        {closing && (
          <Modal label="작업 중인 대화를 닫을까요?" onClose={() => setClosing(undefined)}>
            <h2>작업 중인 대화를 닫을까요?</h2>
            <p>
              <b>{closing.title || "새 대화"}</b>에서 하던 작업이 멈춥니다. 지금까지의 대화는 지난 대화에 남습니다.
            </p>
            <div className="actions">
              <button onClick={() => setClosing(undefined)}>계속 두기</button>
              <button className="primary" onClick={() => void close(closing, true)}>
                멈추고 닫기
              </button>
            </div>
          </Modal>
        )}
        {question && (
          <Modal label="이 폴더를 믿을까요?" onClose={() => question.answer(undefined)}>
            <h2>이 폴더를 믿을까요?</h2>
            <p>
              <b>{folderName(question.cwd)}</b> 폴더에 Pi 설정이나 확장이 들어 있습니다. 확장은 이 기기에서 프로그램을 실행할 수 있으니, 직접 만들었거나 아는 곳에서 받은
              폴더만 믿으세요.
            </p>
            <div className="actions">
              <button onClick={() => question.answer("no")}>불러오지 않고 열기</button>
              <button onClick={() => question.answer("once")}>이번만 믿기</button>
              <button className="primary" onClick={() => question.answer("always")}>
                믿고 열기
              </button>
            </div>
          </Modal>
        )}
      </div>
    </OpenSettings.Provider>
  );
}
