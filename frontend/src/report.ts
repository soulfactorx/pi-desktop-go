/**
 * Makes a GitHub issue of a problem or a wish. The issue is public, so what
 * looks secret or personal is taken out first, by pi-desktop's own rules
 * (its shared/report.ts), and the user sees all of the text before it goes.
 */

const REPO = "soulfactorx/pi-desktop-go";
/** Browsers and GitHub take somewhat longer addresses than this */
const MAX_URL = 7000;

interface Rule {
  re: RegExp;
  to: string | ((...m: string[]) => string);
}

const RULES: Rule[] = [
  // What looks like a key. Before the named values: the whole of it goes.
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, to: "<개인 키 숨김>" },
  { re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g, to: "<API 키 숨김>" },
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, to: "<GitHub 토큰 숨김>" },
  { re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, to: "<GitHub 토큰 숨김>" },
  { re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, to: "<Slack 토큰 숨김>" },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, to: "<AWS 키 숨김>" },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/g, to: "<Google 키 숨김>" },
  { re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, to: "<JWT 숨김>" },
  { re: /\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{12,}/gi, to: (_m, word) => `${word} <숨김>` },
  // Values with a name that says so: api_key=…, "password": "…", Authorization: …
  {
    re: /((?:api[_-]?key|apikey|access[_-]?key|secret|token|password|passwd|pwd|authorization|cookie|session[_-]?id|client[_-]?secret)["']?\s*[:=]\s*["']?)([^\s"',;&}]{4,})/gi,
    to: (_m, name) => `${name}<숨김>`,
  },
  // user:password@ in an address
  { re: /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, to: (_m, scheme) => `${scheme}<계정 숨김>@` },
  // Mail addresses
  { re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, to: "<메일 숨김>" },
  // The user's name in the home folder's path
  { re: /([A-Za-z]:[\\/]+Users[\\/]+)([^\\/\s"'<>]+)/gi, to: (_m, head, name) => (/^(Public|Default|<사용자>)$/i.test(name) ? `${head}${name}` : `${head}<사용자>`) },
  { re: /(\/(?:home|Users)\/)([^/\s"'<>]+)/g, to: (_m, head, name) => (name === "<사용자>" ? `${head}${name}` : `${head}<사용자>`) },
  // IPv4 addresses, but for the machine's own ones, which tell nothing about anybody
  {
    re: /\b(?:\d{1,3}\.){3}\d{1,3}\b(?!\.\d)/g,
    to: (m) => (m === "127.0.0.1" || m === "0.0.0.0" || m.split(".").some((n) => Number(n) > 255) ? m : "<IP 숨김>"),
  },
  // Long random values may be keys. Paths, with more than one /, stay.
  { re: /\b[0-9a-f]{40,}\b/gi, to: "<긴 값 숨김>" },
  {
    re: /[A-Za-z0-9+/_-]{32,}={0,2}/g,
    to: (m) => ((m.match(/\//g)?.length ?? 0) <= 1 && /\d/.test(m) && /[a-z]/.test(m) && /[A-Z]/.test(m) ? "<긴 값 숨김>" : m),
  },
];

/** Takes out what looks secret or personal. */
export function redact(text: string): string {
  return RULES.reduce((t, r) => t.replace(r.re, r.to as string), text);
}

export interface Trouble {
  at: number;
  text: string;
}
const troubles: Trouble[] = [];

/** Keeps the latest things that went wrong on this page, for a report. */
export function note(text: string): void {
  troubles.push({ at: Date.now(), text });
  if (troubles.length > 20) troubles.shift();
}
export const noted = (): readonly Trouble[] => troubles;

export interface Report {
  kind: "bug" | "idea";
  title: string;
  text: string;
  /** Name and value */
  about: Array<[string, string]>;
  troubles: readonly Trouble[];
  log: string;
}

/** Text that itself has ``` stays inside of its block. */
function block(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}
const folded = (title: string, text: string) => `<details><summary>${title}</summary>\n\n${block(text)}\n\n</details>`;

export function issue(r: Report): { title: string; body: string } {
  const bug = r.kind === "bug";
  const parts = [`## ${bug ? "무엇이 문제인가요" : "무엇을 바라나요"}\n\n${r.text.trim() || "(설명 없음)"}`];
  parts.push(`## 환경\n\n${r.about.map(([name, value]) => `- ${name}: ${value}`).join("\n")}`);
  if (r.troubles.length) parts.push(folded("화면의 최근 오류", r.troubles.map((t) => `${new Date(t.at).toISOString()} ${t.text.slice(0, 600)}`).join("\n")));
  if (r.log.trim()) parts.push(folded("프로그램 기록", r.log.trim()));
  return { title: redact(`[${bug ? "버그" : "개선"}] ${r.title.trim()}`).slice(0, 200), body: redact(parts.join("\n\n")) };
}

/** Where GitHub asks to create it. Without the body if that is too long for an address. */
export function issueUrl(kind: Report["kind"], title: string, body: string): { url: string; whole: boolean } {
  const make = (b: string) => `https://github.com/${REPO}/issues/new?${new URLSearchParams({ title, labels: kind === "bug" ? "bug" : "enhancement", body: b })}`;
  const url = make(body);
  return url.length <= MAX_URL ? { url, whole: true } : { url: make("(앱에서 복사한 본문을 여기에 붙여 넣으세요)"), whole: false };
}
