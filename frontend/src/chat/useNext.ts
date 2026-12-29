import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as bridge from "../bridge";
import { talkOf } from "./next";
import type { ChatItem } from "./chat-state";

const KEY = "pi-desktop.next";
const CHANGED = "pi-desktop.next-changed";

const suggests = () => !!localStorage.getItem(KEY);
export function setSuggests(on: boolean): void {
  if (on) localStorage.setItem(KEY, "1");
  else localStorage.removeItem(KEY);
  dispatchEvent(new Event(CHANGED));
}
/** Whether they are wanted, on this device and in every conversation. The other windows hear of it by "storage". */
export const useSuggests = () => useSyncExternalStore(hear, suggests);
function hear(changed: () => void): () => void {
  addEventListener(CHANGED, changed);
  addEventListener("storage", changed);
  return () => {
    removeEventListener(CHANGED, changed);
    removeEventListener("storage", changed);
  };
}

/** Guesses the user's next words when a run ends, for who turned that on: it asks the model once more. */
export function useNext(props: { host: string; items: readonly ChatItem[]; running: boolean; quiet: boolean; model?: string }) {
  const on = useSuggests();
  const [guess, setGuess] = useState("");
  const now = useRef(props);
  now.current = props;
  const ran = useRef(false);
  const { running } = props;
  useEffect(() => {
    setGuess("");
    if (running) return void (ran.current = true);
    if (!ran.current) return; // opened, not ended just now
    ran.current = false;
    const { host, items, quiet, model } = now.current;
    const last = items.at(-1);
    if (!on || quiet || document.hidden || last?.kind !== "assistant" || last.errorMessage || last.stopReason === "aborted") return;
    let stale = false;
    // It is a help: what goes wrong with it is not worth a word.
    bridge.nextPrompt(host, talkOf(items), model).then(
      (text) => stale || setGuess(text),
      () => {},
    );
    return () => void (stale = true);
  }, [running, on]);
  return { guess, drop: () => setGuess("") };
}
