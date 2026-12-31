import type { DutyDraft, DutyView } from "../../../agentkit/runner/src/view-types";
import type { RunRecord, RunStatus, Trigger } from "../../../agentkit/runner/src/types";

export const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

export const PROFILES: Record<DutyDraft["profile"], [name: string, hint: string]> = {
  observe: ["보고", "읽기만 하고, 돌 때마다 결과를 인박스에 남깁니다"],
  propose: ["제안", "읽기만 하고, 알릴 것이 있을 때만 인박스에 남깁니다"],
  act: ["고치기", "따로 둔 작업 공간에서 고칩니다. 인박스에서 적용을 눌러야 내 폴더에 들어옵니다"],
};

export const STATUS: Record<RunStatus, string> = { running: "하는 중", done: "끝남", failed: "실패", timeout: "시간 초과", budget: "비용 상한" };
export const REASON: Record<RunRecord["reason"], string> = { manual: "직접 실행", schedule: "시간표", change: "변화", observe: "관찰" };

const days = (list?: number[]) => (list?.length && list.length < 7 ? list.map((d) => WEEKDAYS[d]).join("·") : "");

export function describeTrigger(t: Trigger): string {
  switch (t.kind) {
    case "manual":
      return "직접 실행할 때만";
    case "interval": {
      const every = t.minutes % 60 === 0 ? `${t.minutes / 60}시간마다` : `${t.minutes}분마다`;
      return [days(t.weekdays), t.from && `${t.from}~${t.to}`, every].filter(Boolean).join(" ");
    }
    case "daily":
      return `${days(t.weekdays) || "매일"} ${t.time}`;
    case "git":
      return "새 커밋이 생기면";
    case "files":
      return "파일이 바뀌면";
    case "poll":
      return `"${t.command}" 결과가 바뀌면 (${t.minutes}분마다 확인)`;
    case "session":
      return "이 폴더의 Pi 대화가 끝나면";
  }
}

export const TRIGGERS: Record<Trigger["kind"], { label: string; hint: string; start: Trigger }> = {
  manual: { label: "직접 실행할 때만", hint: "“지금 실행”을 누를 때만 돕니다.", start: { kind: "manual" } },
  daily: {
    label: "정한 시각",
    hint: "앱을 닫아도 돕니다. 기기가 꺼져 있던 동안 놓친 것은 켜진 뒤 한 번만 합니다.",
    start: { kind: "daily", time: "09:00", weekdays: [1, 2, 3, 4, 5] },
  },
  interval: { label: "일정한 간격", hint: "앱을 닫아도 돕니다. 시간대를 정하면 그 안에서만 돕니다.", start: { kind: "interval", minutes: 60 } },
  git: { label: "새 커밋이나 브랜치", hint: "지금 있는 커밋은 기준으로만 삼습니다.", start: { kind: "git", cooldownMinutes: 15 } },
  files: { label: "파일 변화", hint: "저장이 잠잠해진 뒤 한 번 돕니다. .git, node_modules와 빌드 결과는 빼고 봅니다.", start: { kind: "files", quietSeconds: 60, cooldownMinutes: 15 } },
  poll: {
    label: "명령 결과의 변화",
    hint: "읽기만 하는 명령 하나를 정한 간격마다 돌려 결과가 바뀌면 돕니다.",
    start: { kind: "poll", command: "gh run list --limit 5", minutes: 30 },
  },
  session: { label: "Pi 대화가 끝나면", hint: "이 폴더에서 하던 Pi 대화가 몇 분 조용하면 돕니다. 관찰에서 활동 관찰을 켜야 합니다.", start: { kind: "session", cooldownMinutes: 15 } },
};

export function nextRun(duty: DutyView, now: number, paused: boolean): string {
  if (!duty.enabled) return "꺼짐";
  if (duty.running) return duty.queued ? "하는 중, 한 번 더 기다림" : "하는 중";
  if (duty.queued) return "차례를 기다림";
  if (duty.trigger.kind === "manual") return "";
  if (paused) return "쉬는 중";
  const soon = duty.nextRunAt !== undefined && duty.nextRunAt <= now;
  if (duty.pendingChange) return `${duty.pendingChange.cause} · ${soon || !duty.nextRunAt ? "곧 실행" : `${at(duty.nextRunAt, now)} 실행`}`;
  if (duty.nextRunAt === undefined) return "지켜보는 중";
  return soon ? "곧 실행" : `다음 ${at(duty.nextRunAt, now)}`;
}

/** A time to come, or one that a day tells enough of. */
export function at(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const apart = Math.round((day(ms) - day(now)) / 86_400_000);
  if (apart === 0) return `오늘 ${time}`;
  if (apart === 1) return `내일 ${time}`;
  if (apart === -1) return `어제 ${time}`;
  const year = d.getFullYear() === new Date(now).getFullYear() ? "" : `${d.getFullYear()}년 `;
  return `${year}${d.getMonth() + 1}월 ${d.getDate()}일 ${time}`;
}

export function lasted(run: Pick<RunRecord, "startedAt" | "endedAt">): string {
  if (!run.endedAt) return "";
  const seconds = Math.max(0, Math.round((run.endedAt - run.startedAt) / 1000));
  return seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분 ${seconds % 60}초`;
}

export const dollars = (n?: number) => (n ? (n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`) : "");

/** What was allowed: a command, a tool of an MCP server, or one of a package. */
export function describeGrant(name: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  return mcp ? `${mcp[1]}의 ${mcp[2]}` : name.replace(/^ext__/, "");
}

/** The user's own duties; what the conversation or the phone had done once is only in the records. */
export const ownDuties = <T extends { id: string }>(duties: T[]): T[] => duties.filter((d) => !/^(phone|chat|delegated)-/.test(d.id));

/** Whether a folder is another one or in it, on Windows too. */
export function isInside(folder: string, base: string): boolean {
  const plain = (p: string) => {
    const s = p.replace(/\\/g, "/").replace(/\/+$/, "");
    return /^[a-z]:/i.test(s) ? s.toLowerCase() : s;
  };
  return plain(folder) === plain(base) || plain(folder).startsWith(`${plain(base)}/`);
}

export const TEMPLATES: Array<Omit<DutyDraft, "cwd">> = [
  {
    name: "아침 브리핑",
    enabled: true,
    profile: "observe",
    trigger: { kind: "daily", time: "09:00", weekdays: [1, 2, 3, 4, 5] },
    prompt: "이 저장소의 상태를 살펴 오늘 할 일을 정리하라. git status와 최근 커밋, 열린 PR과 CI 상태(gh pr list, gh run list)를 확인하고 주의할 것과 이어서 할 일을 세 줄 이내로 요약하라.",
  },
  {
    name: "CI 확인",
    enabled: true,
    profile: "propose",
    trigger: { kind: "interval", minutes: 60 },
    prompt: "gh run list --limit 5와 gh pr checks로 최근 CI를 확인하라. 실패한 것이 있으면 gh run view --log-failed로 원인을 찾아 고칠 방법을 제안하라. 모두 통과했으면 아무것도 남기지 마라.",
  },
  {
    name: "의존성 점검",
    enabled: true,
    profile: "propose",
    trigger: { kind: "daily", time: "10:00", weekdays: [1] },
    prompt: "npm outdated와 npm audit로 오래되었거나 취약한 의존성을 확인하고, 올릴 만한 것과 이유를 제안하라.",
  },
];
