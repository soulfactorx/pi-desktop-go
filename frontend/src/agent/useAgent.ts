import { useCallback, useMemo, useState } from "react";
import * as bridge from "../bridge";
import { message } from "../text";

export type Call = <T>(name: string, ...args: unknown[]) => Promise<T>;

/** Calls the agent's functions on one machine, or Mate's, and keeps what went wrong. */
export function useAgent(host: string, of: "agent" | "mate" = "agent") {
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const call = useCallback(<T,>(name: string, ...args: unknown[]) => bridge[of]<T>(host, name, ...args), [host, of]);
  /** Answers whether it went well. */
  const run = useCallback(async (work: () => Promise<unknown>) => {
    setProblem("");
    setBusy(true);
    try {
      await work();
      return true;
    } catch (e) {
      setProblem(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return useMemo(() => ({ call: call as Call, run, problem, busy }), [call, run, problem, busy]);
}

export const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
