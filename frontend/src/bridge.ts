/**
 * The only way from the pages to the program: the App's methods and a
 * session's events, through Wails in the desktop's window and over HTTP in a
 * browser. Nothing else in the UI knows which of the two it runs in.
 */

import { note } from "./report";
import type { SessionBundleSummary, SessionExportPlan, SessionImportResult } from "../../agentkit/host-agent/src/transfer-types";

/** Set in the address of the desktop's windows (main.go). */
export const isDesktop = new URLSearchParams(location.search).has("desktop");

const runtime = isDesktop ? import("@wailsio/runtime") : undefined;

const MODULE = "github.com/soulfactorx/pi-desktop-go/";

async function call<T>(method: string, ...args: unknown[]): Promise<T> {
  try {
    return await ask<T>(method, args);
  } catch (e) {
    note(`${method}: ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
}

async function ask<T>(method: string, args: unknown[]): Promise<T> {
  if (runtime) return native<T>(`${MODULE}internal/app.App.${method}`, args);
  const response = await fetch(`/api/call/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  }).catch(() => undefined);
  if (!response) throw new Error("서버에 연결하지 못했습니다");
  // Signed out, by a new password say: the page asks for it (Gate.tsx).
  if (response.status === 401 && signIn.afar) location.reload();
  const body = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(body?.error ?? `HTTP ${response.status}`);
  return body as T;
}

async function native<T>(name: string, args: unknown[]): Promise<T> {
  const { Call } = await runtime!;
  return (await Call.ByName(name, ...args)) as T;
}

/** How this page was let in: on another device (afar), and only to look (viewer). */
export const signIn = { afar: false, viewer: false };

/** Tells whether this page is let in. The desktop's windows and this machine's browser always are. */
export async function whoAmI(): Promise<boolean> {
  if (isDesktop) return true;
  const response = await fetch("/api/session").catch(() => undefined);
  if (!response?.ok) throw new Error("서버에 연결하지 못했습니다");
  const now = (await response.json()) as { signedIn: boolean; viewer?: boolean; afar?: boolean };
  signIn.afar = !!now.afar;
  signIn.viewer = !!now.viewer;
  return now.signedIn;
}

export async function login(password: string): Promise<void> {
  const response = await fetch("/api/login", { method: "POST", body: JSON.stringify({ password }) }).catch(() => undefined);
  if (!response) throw new Error("서버에 연결하지 못했습니다");
  if (!response.ok) throw new Error((await response.json().catch(() => undefined))?.error ?? `HTTP ${response.status}`);
}

export async function logout(): Promise<void> {
  await fetch("/api/logout", { method: "POST" });
  location.reload();
}

/** How browsers on other devices reach the app (internal/app/access.go). */
export interface Access {
  on: boolean;
  problem?: string;
  addresses: string[];
  fingerprint?: string;
  password: boolean;
  viewer: boolean;
}
export const access = () => call<Access>("Access");
export const setAccess = (on: boolean) => call<void>("SetAccess", on);
export const newPassword = (viewer: boolean) => call<string>("NewPassword", viewer);
export const removeViewer = () => call<void>("RemoveViewer");

/** "" is Pi as it is; agent, Pi with what makes it an agent (agentkit) */
export type Space = "" | "agent" | "mate";

export interface SessionSummary {
  sessionId: string;
  cwd: string;
  state: "running" | "exited";
  sessionFile?: string;
  piVersion: string;
  startedAt: number;
  exitCode?: number;
  pendingUi: number;
  busy: boolean;
  title?: string;
  space?: Space;
  /** Another program wrote to its file since */
  outside?: boolean;
}

export interface PiStatus {
  platform: string;
  pi?: { cliPath: string; packageDir: string; version: string; source: string };
  piError?: string;
  node: { path: string; version?: string; required?: string; ok: boolean; error?: string };
  /** What a terminal of the kind "install" runs, when something is missing */
  install?: string;
  /** Where Pi keeps its own files */
  data: { agentDir: string };
}

/** A service whose models Pi can use (internal/hostd/pi-helper.mjs). */
export interface Provider {
  id: string;
  name: string;
  /** What signing in with an account is called; undefined: there is no such way */
  account?: string;
  /** What its key is called */
  key?: string;
  /** What is kept in Pi's auth.json */
  stored?: "oauth" | "api_key";
  ready: boolean;
  /** Where the key comes from, when it is ready */
  source?: string;
}

export interface ModelName {
  provider: string;
  id: string;
  name?: string;
}

export type ResourceKind = "extensions" | "skills" | "prompts" | "themes";

/** Something Pi loads (internal/hostd/pi-helper.mjs) */
export interface Resource {
  kind: ResourceKind;
  /** Its file; builtin:… for what Pi brings itself */
  path: string;
  /** The folder it is, or its file */
  root: string;
  name: string;
  description?: string;
  enabled: boolean;
  builtin: boolean;
  /** The package it came with */
  package?: string;
}

export interface ResourceList {
  items: Resource[];
  packages: Array<{ source: string; installed: boolean }>;
  /** In a project: what the user's own packages have, and whether the project chose otherwise */
  over?: Array<Pick<Resource, "kind" | "path" | "enabled" | "name"> & { package: string; changed: boolean }>;
}

/** Something that was copied from another machine. The mark is what both were then */
export interface Copy {
  host: string;
  root: string;
  from: string;
  fromRoot: string;
  mark: string;
}

/** Whether the app starts when the user signs in to the machine */
export interface AutoStart {
  supported: boolean;
  on: boolean;
  /** What the user has to do besides */
  note?: string;
}

/** A file or a folder as a whole. The mark is alike for what is alike */
export interface Bundle {
  root: string;
  exists: boolean;
  mark: string;
  files: Array<{ name: string; data?: string; runs?: boolean }>;
}

export interface MarketPackage {
  name: string;
  version: string;
  description?: string;
  publisher?: string;
  updated?: string;
  downloads?: number;
}

export interface MarketDetail {
  name: string;
  version: string;
  license?: string;
  repository?: string;
  readme?: string;
  /** What it says it has; undefined: it doesn't say */
  kinds?: ResourceKind[];
  /** The newest first */
  versions?: string[];
  /** Something of it runs while it is installed */
  scripts?: boolean;
}

/** A file that is edited. The mark tells which text it was, for writing it back */
export interface TextFile {
  path: string;
  exists: boolean;
  text: string;
  mark: string;
  /** Leaves no .bak beside it when it is saved */
  noBackup?: boolean;
}

/** What a sign-in asks (Pi's AuthPrompt) */
export interface LoginQuestion {
  id: number;
  type: "text" | "secret" | "select" | "manual_code";
  message: string;
  placeholder?: string;
  options?: Array<{ id: string; label: string; description?: string }>;
}

/** What a sign-in tells (Pi's AuthEvent) */
export type LoginNews =
  | { type: "info"; message: string; links?: Array<{ url: string; label?: string }> }
  | { type: "progress"; message: string }
  | { type: "auth_url"; url: string; instructions?: string }
  | { type: "device_code"; userCode: string; verificationUri: string };

export interface LoginLine {
  ask?: LoginQuestion;
  /** The question of that id needs no answer any more */
  settled?: number;
  tell?: LoginNews;
  done?: boolean;
  failed?: string;
}

export interface ListDirResult {
  path: string;
  parent?: string;
  home: string;
  dirs: string[];
  truncated: boolean;
}

/** A conversation Pi has saved. */
export interface StoredSession {
  path: string;
  id: string;
  cwd: string;
  name?: string;
  parentSessionPath?: string;
  created: number;
  modified: number;
  messageCount: number;
  firstMessage: string;
  cwdMissing?: boolean;
  /** Put aside by the user */
  archived?: boolean;
}

export interface StoredChange {
  what: "name" | "trash" | "archive" | "unarchive" | "restore" | "erase";
  path?: string;
  /** Of one in the trash */
  id?: string;
  name?: string;
}

/** A conversation that was thrown away. */
/** What to take away: a question and its answer, a question and all after it, or every branch but this one */
export type PruneRemove = { kind: "turn" | "from"; entryId: string } | { kind: "others" };

export interface PruneResult {
  questions: number;
  text?: string;
  /** Missing: the conversation as it was is still among the saved ones */
  trashId?: string;
}

export interface TrashedSession {
  id: string;
  deletedAt: number;
  cwd: string;
  name?: string;
  firstMessage: string;
}

export interface ProjectTrust {
  cwd: string;
  required: boolean;
  effective: "trusted" | "untrusted" | "ask";
}

export interface Terminal {
  id: string;
  cwd: string;
  /** pi is Pi's own screen; install and update do that to Pi, package to what is added to it; script runs one of the user's (Playground.tsx) */
  kind: "shell" | "pi" | "install" | "update" | "package" | "script";
  ended: boolean;
}

export interface TerminalOutput {
  /** base64 */
  data: string | null;
  next: number;
  cut: boolean;
  ended: boolean;
  exitCode: number;
}

/** A question of one of Pi's extensions (Pi's extension_ui_request). */
export interface Dialog {
  id: string;
  method: "select" | "confirm" | "input" | "editor";
  title?: string;
  message?: string;
  options?: string[];
  placeholder?: string;
  prefill?: string;
}

export interface SessionState {
  online: boolean;
  problem?: string;
  session?: SessionSummary;
  writer: "you" | "other" | "none";
  gone: boolean;
  exit?: { exitCode: number | null; signal: string | null; stderrTail: string };
  dialogs: Dialog[];
}

export interface Batch {
  state?: SessionState;
  snapshot?: { seq: number; busy: boolean; messages: unknown[] };
  events?: Array<{ seq: number; at: number; event: unknown }>;
}

/** Pi's answer to a command. */
export interface PiResponse {
  success: boolean;
  error?: string;
  data?: unknown;
}

/** A machine whose Pi can be used: this one, one over SSH, or a Linux inside Windows. */
export interface HostEntry {
  id: string;
  name: string;
  ssh?: SshHost;
}
export interface SshHost {
  name: string;
  target: string;
  port?: number;
}
export const hosts = () => call<HostEntry[]>("Hosts");
export const saveHost = (before: string, host: SshHost) => call<void>("SaveHost", before, host);
export const removeHost = (name: string) => call<void>("RemoveHost", name);
export const reconnect = (host: string) => call<void>("Reconnect", host);

/** The version that runs, and a newer one that waits to be started. */
export interface UpdateStatus {
  version: string;
  /** Fetched, and waits to be started */
  ready?: string;
  /** Being fetched now */
  fetching?: string;
  /** For the user to fetch, from the page */
  newer?: string;
  page?: string;
}
export const updateStatus = () => call<UpdateStatus>("UpdateStatus");
/** Looks for a newer version now, and answers once it is fetched. */
export const checkUpdate = () => call<UpdateStatus>("CheckUpdate");
export const applyUpdate = () => call<void>("ApplyUpdate");
export const hostLog = (host: string) => call<string>("HostLog", host);
export const piStatus = (host: string) => call<PiStatus>("PiStatus", host);
export const piLatest = (host: string) => call<{ version: string }>("PiLatest", host);
export const providers = (host: string) => call<Provider[]>("Providers", host);
export const signOut = (host: string, provider: string) => call<void>("Logout", host, provider);
export const piModels = (host: string) => call<ModelName[]>("PiModels", host);
export const probeModels = (host: string, url: string, key?: string) => call<string[]>("ProbeModels", host, { url, key });
export const readText = (host: string, path: string) => call<TextFile>("ReadText", host, path);
export const writeText = (host: string, file: Pick<TextFile, "path" | "text" | "mark" | "noBackup">) => call<TextFile>("WriteText", host, file);
export const resources = (host: string, cwd: string) => call<ResourceList>("Resources", host, cwd);
export const switchResource = (host: string, r: { cwd: string; kind: ResourceKind | ""; path: string; on: boolean }) => call<void>("SwitchResource", host, r);
export const removeResource = (host: string, path: string) => call<void>("RemoveResource", host, path);
export const readBundle = (host: string, root: string, brief: boolean) => call<Bundle>("ReadBundle", host, { root, brief });
export const writeBundle = (host: string, bundle: Bundle) => call<void>("WriteBundle", host, bundle);
export const copies = (host: string) => call<Copy[]>("Copies", host);
export const copied = (copy: Copy) => call<void>("Copied", copy);
export const backUp = (host: string) => call<{ path: string; bytes: number }>("BackUp", host);
export const autoStart = () => call<AutoStart>("AutoStart");
export const setAutoStart = (on: boolean) => call<void>("SetAutoStart", on);
export const searchPackages = (query: string, from: number) => call<{ total: number; packages: MarketPackage[] }>("SearchPackages", query, from);
export const packageDetail = (name: string) => call<MarketDetail>("PackageDetail", name);
export const startLogin = (host: string, provider: string, type: "oauth" | "api_key") => call<{ id: string }>("StartLogin", host, provider, type);
export const readLogin = (host: string, id: string, after: number) =>
  call<{ said: LoginLine[]; next: number; ended: boolean }>("ReadLogin", host, id, after);
export const answerLogin = (host: string, id: string, question: number, value: string) => call<void>("AnswerLogin", host, id, question, value);
export const cancelLogin = (host: string, id: string) => call<void>("CancelLogin", host, id);
export const sessions = (host: string) => call<SessionSummary[]>("Sessions", host);
export const openSession = (host: string, request: { cwd: string; sessionFile?: string; forkFrom?: string; trust?: string; space: Space }) =>
  call<SessionSummary>("OpenSession", host, request);
export const closeSession = (host: string, session: string) => call<void>("CloseSession", host, session);
export const claimWriter = (host: string, session: string) => call<void>("ClaimWriter", host, session);
export const answer = (host: string, session: string, reply: Record<string, unknown>) =>
  call<void>("Answer", host, session, reply);
export const outsideSeen = (host: string, session: string) => call<void>("OutsideSeen", host, session);
export const pruneSession = (host: string, session: string, remove: PruneRemove) => call<PruneResult>("Prune", host, session, remove);
export const changeStored = (host: string, change: StoredChange) => call<void>("ChangeStored", host, change);
export const trash = (host: string) => call<TrashedSession[]>("Trash", host);
/** A web page of the conversation, for moveOut */
export const exportPage = (host: string, session: string) => call<Outgoing>("ExportPage", host, session);
export const makeDir = (host: string, path: string) => call<ListDirResult>("MakeDir", host, path);
export const listDir = (host: string, path: string) => call<ListDirResult>("ListDir", host, path);

export const notifies = () => call<boolean>("Notifies");
export const hidden = () => call<void>("Hidden");
export const pushKey = () => call<string>("PushKey");
export const pushSubscribe = (subscription: PushSubscriptionJSON) => call<void>("PushSubscribe", subscription);
/** A notice that was not looked into yet (internal/app/unseen.go) */
export interface Unseen {
  id: string;
  host: string;
  space: Space;
  /** "" for what the agent and Mate do by themselves */
  session: string;
  title: string;
  text: string;
  at: number;
}
export const unseen = () => call<Unseen[]>("Unseen");
export const seen = (ids: string[]) => call<void>("Seen", ids);
export const testNotice = () => call<void>("TestNotice");
/** Whether the machine itself shows notices, where it can: the desktop program, or a server with its own */
export const noticesOn = () => call<boolean>("NoticesOn");
export const setNoticesOn = (on: boolean) => call<void>("SetNoticesOn", on);
export const history = (host: string, space: Space) => call<StoredSession[]>("History", host, space);
export interface AgentImported {
  path: string;
  exists: boolean;
  conversations: number;
  knowledge: number;
  skills: number;
  schedules: number;
  rules: number;
  servers: number;
}
export const agentImport = (host: string, look: boolean) => call<AgentImported>("AgentImport", host, look);
export interface MateImported {
  path: string;
  exists: boolean;
  duties: number;
  inbox: number;
  runs: number;
  /** of the conversation */
  lines: number;
  skills: number;
  servers: number;
}
export const mateImport = (host: string, look: boolean) => call<MateImported>("MateImport", host, look);
/** What goes to another computer, and comes from one (Move.tsx) */
export interface MovePacked {
  id: string;
  size: number;
  name: string;
  summary: SessionBundleSummary;
}
type Outgoing = Pick<MovePacked, "id" | "size" | "name">;
export interface MoveLook {
  summary?: SessionBundleSummary;
  /** A folder on that machine to put it in */
  suggested?: string;
  /** It asks for a password; the one given was not it */
  locked?: boolean;
  wrong?: boolean;
}
interface Piece {
  id: string;
  offset: number;
  /** base64 */
  data: string;
}
const PIECE = 1 << 20;
export const movePlan = (host: string, path: string) => call<SessionExportPlan>("MovePlan", host, path);
export const movePack = (host: string, what: { path: string; content: "all" | "text" | "none"; fullHistory: boolean; password: string }) => call<MovePacked>("MovePack", host, what);
export const moveDrop = (host: string, id: string) => call<void>("MoveDrop", host, id);
export const moveLook = (host: string, what: { id: string; password: string }) => call<MoveLook>("MoveLook", host, what);
export const moveUnpack = (host: string, what: { id: string; password: string; to: string; space: Space }) => call<SessionImportResult>("MoveUnpack", host, what);

/** Puts together what comes in pieces. */
async function gather(size: number, read: (offset: number) => Promise<Piece>, tell: (part: number) => void): Promise<Uint8Array<ArrayBuffer>[]> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let offset = 0; offset < size; ) {
    const { data } = await read(offset);
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    if (bytes.length === 0) throw new Error("파일을 받다가 끊겼습니다");
    parts.push(bytes);
    offset += bytes.length;
    tell(offset / size);
  }
  return parts;
}

function download(name: string, parts: Uint8Array<ArrayBuffer>[]): string {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return `브라우저의 다운로드 폴더의 ${name}`;
}

/** Gives the file to the user, and tells where it is. */
export async function moveOut(host: string, file: Outgoing, tell: (part: number) => void): Promise<string> {
  try {
    if (isDesktop) return await call<string>("MoveSave", host, file.id, file.name);
    return download(file.name, await gather(file.size, (offset) => call<Piece>("MoveRead", host, file.id, offset), tell));
  } finally {
    void moveDrop(host, file.id).catch(() => {});
  }
}

/** Sends a file of the user's to a machine. */
export async function moveIn(host: string, file: File, tell: (part: number) => void): Promise<string> {
  const id = await call<string>("MoveBegin", host);
  for (let offset = 0; offset < file.size; offset += PIECE) {
    const bytes = new Uint8Array(await file.slice(offset, offset + PIECE).arrayBuffer());
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    await call<void>("MoveWrite", host, { id, offset, data: btoa(text) } satisfies Piece);
    tell(Math.min(1, (offset + PIECE) / file.size));
  }
  return id;
}

export interface FileEntry {
  name: string;
  path: string;
  dir?: boolean;
  link?: boolean;
  size: number;
  modified: number;
}
export interface FileList {
  path: string;
  parent?: string;
  home: string;
  files: FileEntry[];
  truncated?: boolean;
}
export interface FileChange {
  what: "folder" | "file" | "put" | "name" | "copy" | "move" | "erase";
  paths?: string[];
  to?: string;
  name?: string;
}
export interface FileUsage {
  total: number;
  sizes: Record<string, number>;
  largest: FileEntry[];
  partial?: boolean;
}
export const files = (host: string, path: string) => call<FileList>("Files", host, path);
export const changeFiles = (host: string, change: FileChange) => call<void>("ChangeFiles", host, change);
export const fileUsage = (host: string, path: string) => call<FileUsage>("FileUsage", host, path);
const filePieces = (host: string, file: FileEntry, tell: (part: number) => void) => gather(file.size, (offset) => call<Piece>("ReadFile", host, file.path, offset), tell);
export const readFile = async (host: string, file: FileEntry, type: string) => new Blob(await filePieces(host, file, () => {}), { type });
/** Gives a file of a machine to the user, and tells where it is. */
export const saveFile = async (host: string, file: FileEntry, tell: (part: number) => void) =>
  isDesktop ? call<string>("SaveFile", host, file.path) : download(file.name, await filePieces(host, file, tell));

/** A folder a conversation works in */
export interface Folder {
  git?: {
    root: string;
    branch?: string;
    head?: string;
    subject?: string;
    remote?: string;
    ahead?: number;
    behind?: number;
    changed: number;
    changes: Array<{ state: string; path: string }>;
  };
  /** The AGENTS.md files Pi reads there */
  guides: string[];
  inherited: { own: boolean; sources: Array<{ dir: string; trusted: boolean; names: string[] }> };
  problem?: string;
}
export const folder = (host: string, cwd: string) => call<Folder>("Folder", host, cwd);
export const folderDiff = (host: string, cwd: string, path: string) => call<string>("FolderDiff", host, cwd, path);
export const folderOwn = (host: string, cwd: string, own: boolean) => call<void>("FolderOwn", host, cwd, own);

/** A guess at what the user writes next; empty when there is none */
export const nextPrompt = (host: string, talk: string, model?: string) => call<string>("NextPrompt", host, { talk, model });
/** The files under some folders that changed since it was asked last with the same id */
export const lookAgain = (host: string, id: string, roots: string[]) => call<string[]>("LookAgain", host, { id, roots });

export interface Activity {
  at: number;
  host: string;
  what: string;
  on?: string;
  failed?: string;
}
export const activities = () => call<Activity[]>("Activities");
export const everywhere = () => call<Array<{ host: string; sessions: SessionSummary[] }>>("Everywhere");

export interface GithubRepo {
  owner: string;
  repo: string;
  ref?: string;
  sha: string;
}
export interface GithubItem {
  kind: "skills" | "prompts";
  name: string;
  path: string;
  files: Array<{ name: string; sha: string; size: number; runs?: boolean }>;
}
export interface GithubInstall {
  repo: GithubRepo;
  item: GithubItem;
  root: string;
  replace?: boolean;
}
export interface Imported {
  host: string;
  root: string;
  kind: GithubItem["kind"];
  path: string;
  repo: GithubRepo;
  mark: string;
  files: string;
  at: number;
  missing?: boolean;
  /** Changed here since */
  edited?: boolean;
}
export const githubBrowse = (text: string) => call<GithubRepo & { items: GithubItem[]; truncated?: boolean }>("GithubBrowse", text);
export const githubText = ({ owner, repo, ref, sha }: GithubRepo, name: string) => call<string>("GithubText", { owner, repo, ref, sha }, name);
export const githubImport = (host: string, what: GithubInstall) => call<Imported>("GithubImport", host, what);
export const githubNewer = (item: Imported) => call<GithubInstall | null>("GithubNewer", item);
export const imports = (host: string) => call<Imported[]>("Imports", host);
export const removeImport = (host: string, root: string) => call<void>("RemoveImport", host, root);

/** What is left undefined is taken away: JSON would lose it */
const plain = (args: unknown[]) => JSON.parse(JSON.stringify(args, (_key, value: unknown) => (value === undefined ? null : value))) as unknown[];
export const mate = <T>(host: string, name: string, ...args: unknown[]) => call<T>("MateCall", host, { name, args: plain(args) });
export const agent = <T>(host: string, name: string, ...args: unknown[]) => call<T>("AgentCall", host, { name, args });
export const searchFiles = (host: string, cwd: string, query: string) => call<{ files: string[]; truncated: boolean }>("SearchFiles", host, cwd, query);
export const trust = (host: string, cwd: string) => call<ProjectTrust>("Trust", host, cwd);
export const setTrust = (host: string, cwd: string, trusted: boolean) => call<ProjectTrust>("SetTrust", host, cwd, trusted);
export const hostOutdated = (host: string) => call<boolean>("HostOutdated", host);
export const restartHost = (host: string) => call<void>("RestartHost", host);

export const terminals = (host: string) => call<Terminal[]>("Terminals", host);
export const openTerminal = (host: string, request: { cwd: string; kind: Terminal["kind"]; args?: string[]; cols: number; rows: number }) =>
  call<Terminal>("OpenTerminal", host, request);
export const readTerminal = (host: string, id: string, after: number) => call<TerminalOutput>("ReadTerminal", host, id, after);
export const writeTerminal = (host: string, id: string, data: string) => call<void>("WriteTerminal", host, id, data);
export const resizeTerminal = (host: string, id: string, cols: number, rows: number) => call<void>("ResizeTerminal", host, id, cols, rows);
export const closeTerminal = (host: string, id: string) => call<void>("CloseTerminal", host, id);

/** Gives Pi a command; a refusal of Pi's is an error like any other. */
export async function send(host: string, session: string, command: { type: string } & Record<string, unknown>): Promise<unknown> {
  const response = await call<PiResponse>("Send", host, session, command);
  if (!response.success) throw new Error(response.error || "Pi가 요청을 거절했습니다");
  return response.data;
}

/** The desktop's own folder dialog; undefined in a browser, "" is cancelled. */
export const pickFolder = isDesktop ? () => native<string>("main.Desktop.PickFolder", []) : undefined;

export const newWindow = isDesktop ? () => native<void>("main.Desktop.NewWindow", []) : () => Promise.resolve(void window.open(location.href));

/** Shows a notice of the desktop program's. */
export const testDesktopNotice = () => native<void>("main.Desktop.TestNotice", []);

/** The web view's own developer tools. A browser has its own way to them. */
export const inspect = isDesktop ? () => native<void>("main.Desktop.Inspect", []) : undefined;

/** Opens a web address outside of the app. */
export function openUrl(url: string): void {
  if (isDesktop) void native("main.Desktop.OpenURL", [url]).catch((e) => console.error(e));
  else window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Follows a session: its state and events, from the last one the page has.
 * A connection that breaks is made again from there. after begins with what
 * came after that event, if it is still there. Returns how to stop.
 */
export function follow(host: string, session: string, onBatch: (batch: Batch) => void, after = 0): () => void {
  let last = after;
  let stopped = false;
  let close = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;

  const take = (batch: Batch) => {
    if (stopped) return;
    if (batch.snapshot) last = batch.snapshot.seq;
    if (batch.events?.length) last = batch.events.at(-1)!.seq;
    onBatch(batch);
  };
  const again = () => {
    if (!stopped) timer = setTimeout(open, 500);
  };
  const open = async () => {
    if (runtime) {
      const { JSONStream } = await runtime;
      if (stopped) return;
      const stream = JSONStream("session");
      stream.onopen = () => stream.send({ host, session, after: last });
      stream.onmessage = (e) => take(e.data as Batch);
      stream.onclose = again;
      close = () => stream.close();
      return;
    }
    const source = new EventSource(`/api/stream?${new URLSearchParams({ host, session, after: String(last) })}`);
    source.onmessage = (e) => take(JSON.parse(e.data) as Batch);
    source.onerror = () => {
      // Otherwise the browser would ask again by itself, with the old address.
      source.close();
      again();
    };
    close = () => source.close();
  };
  void open();
  return () => {
    stopped = true;
    clearTimeout(timer);
    close();
  };
}
