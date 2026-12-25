import type { Overview } from "./view-types";

/** Something Mate did that the user is called back for. */
export interface Note {
  id: string;
  title: string;
  text: string;
}

/** What was told of already. */
export type Known = Set<string>;

const clip = (text: string, n = 160) => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n)}…` : one;
};

/**
 * Finds what is new since the last look: answers and questions of the
 * conversation, runs that ended, and proposals. At the first look nothing is.
 * What was asked from the phone went to the phone.
 */
export function newNotes(known: Known | undefined, now: Pick<Overview, "chat" | "runs" | "inbox">): { notes: Note[]; known: Known } {
  const next: Known = new Set();
  const notes: Note[] = [];
  const told = new Set<string>(); // runs that something else tells of
  const fresh = (id: string) => {
    next.add(id);
    return known !== undefined && !known.has(id);
  };
  for (const line of now.chat.lines) {
    if (!fresh(`chat ${line.id}`) || line.role !== "mate") continue;
    if (line.runId) told.add(line.runId);
    if (line.source === "telegram") continue;
    if (line.kind === "question") notes.push({ id: line.id, title: "Mate의 질문", text: clip(line.text) });
    if (line.kind === "reply") notes.push({ id: line.id, title: "Mate", text: clip(line.text) });
    if (line.kind === "result") notes.push({ id: line.id, title: "Mate 실행 결과", text: clip(line.text) });
  }
  for (const run of now.runs) {
    if (run.status === "running" || !fresh(`run ${run.id}`) || told.has(run.id)) continue;
    told.add(run.id);
    const ok = run.status === "done";
    notes.push({ id: run.id, title: `임무 ${ok ? "완료" : "실패"}: ${run.dutyName}${run.proposals ? ` · 제안 ${run.proposals}건` : ""}`, text: clip((ok ? run.summary : run.error) ?? "") });
  }
  for (const item of now.inbox) {
    if (!fresh(`item ${item.id}`) || item.status || told.has(item.runId)) continue;
    notes.push({ id: item.id, title: `새 제안: ${clip(item.title, 60)}`, text: clip(item.summary) });
  }
  if (notes.length > 3) notes.splice(2, notes.length, { id: notes[2]!.id, title: `Mate 알림 ${notes.length - 2}건 더`, text: "앱에서 확인하세요" });
  return { notes, known: next };
}
