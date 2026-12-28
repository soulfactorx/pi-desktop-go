import type { ChatItem } from "./chat-state";

const TURNS = 6;
const LONGEST = 2000;

/** The end of a conversation as text, for the guess at what comes next. */
export function talkOf(items: readonly ChatItem[]): string {
  const said: string[] = [];
  for (const item of items) {
    const text = item.kind === "user" ? item.text : item.kind === "assistant" ? item.blocks.flatMap((b) => (b.type === "text" ? b.text : [])).join("\n") : "";
    if (text.trim()) said.push(`${item.kind === "user" ? "User" : "Agent"}: ${text.trim().slice(-LONGEST)}`);
  }
  return said.slice(-TURNS).join("\n\n");
}
