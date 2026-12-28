import { useCallback, useEffect, useState } from "react";
import { follow, type Batch, type SessionState } from "../bridge";
import { addNotice, applyEvent, initialChatState, snapshotState, type ChatState } from "./chat-state";

export interface View {
  chat: ChatState;
  state?: SessionState;
  /** Something came: until then it isn't known whether the chat is empty */
  loaded: boolean;
  /** How often the conversation was begun anew: it may be another one now */
  snapshots: number;
}

export function applyBatch(view: View, batch: Batch): View {
  let { chat, state, loaded, snapshots } = view;
  if (batch.state) state = batch.state;
  if (batch.snapshot) {
    chat = snapshotState(batch.snapshot.messages, batch.snapshot.seq, batch.snapshot.busy);
    loaded = true;
    snapshots++;
  }
  if (batch.events?.length) {
    for (const e of batch.events) chat = applyEvent(chat, e.seq, e.event);
    loaded = true;
  }
  // Pi is gone: whatever it was at, nothing more will come of it.
  if (chat.running && (state?.exit || state?.gone)) {
    chat = {
      ...chat,
      running: false,
      items: chat.items.map((i) =>
        i.kind === "assistant" && !i.done ? { ...i, done: true } : i.kind === "tool" && i.status === "running" ? { ...i, status: "error" as const } : i,
      ),
    };
  }
  return { chat, state, loaded, snapshots };
}

/** A session as it is and goes on. Use a new one for another session (key). */
export function useSession(host: string, session: string) {
  const [view, setView] = useState<View>({ chat: initialChatState, loaded: false, snapshots: 0 });
  useEffect(() => follow(host, session, (batch) => setView((v) => applyBatch(v, batch))), [host, session]);
  const tell = useCallback((text: string, level: "info" | "error" = "error") => setView((v) => ({ ...v, chat: addNotice(v.chat, level, text) })), []);
  return { ...view, tell };
}
