import { useCallback, useMemo, useState } from "react";
import * as bridge from "../bridge";
import { message } from "../text";

export type Call = <T>(name: string, ...args: unknown[]) => Promise<T>;

/** Calls agentkit's functions on one machine, and keeps what went wrong. */
export function useAgent(host: string) {
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const call = useCallback(<T,>(name: string, ...args: unknown[]) => bridge.agent<T>(host, name, ...args), [host]);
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
