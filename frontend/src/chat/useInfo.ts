import { useCallback, useEffect, useRef, useState } from "react";
import { send } from "../bridge";

/** What is used of Pi's Model object */
export interface Model {
  id: string;
  name?: string;
  provider: string;
  /** What it takes in: text, image */
  input?: string[];
  rank?: number;
}

/** One of Pi's get_commands: an extension's command, a prompt template or a skill */
export interface PiCommand {
  name: string;
  description?: string;
  source: string;
}

export interface Info {
  loaded: boolean;
  model?: Model;
  thinking?: string;
  levels: string[];
  cost?: number;
  context?: { tokens: number | null; contextWindow: number; percent: number | null };
  commands: PiCommand[];
}

/**
 * The session's model, usage and commands. Pi tells of no change of the
 * model, so this is asked again when `again` changes: when a run ends, say.
 */
export function useInfo(host: string, session: string, again: unknown) {
  const [info, setInfo] = useState<Info>({ loaded: false, levels: [], commands: [] });
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    // An answer asked for earlier can arrive later; it must not undo a newer one.
    const mine = ++latest.current;
    const ask = <T,>(type: string) => send(host, session, { type }) as Promise<T>;
    try {
      const [state, levels, stats, commands] = await Promise.all([
        ask<{ model?: Model; thinkingLevel?: string }>("get_state"),
        ask<{ levels?: string[] }>("get_available_thinking_levels"),
        ask<{ cost?: number; contextUsage?: Info["context"] }>("get_session_stats"),
        ask<{ commands?: PiCommand[] }>("get_commands"),
      ]);
      if (mine !== latest.current) return;
      setInfo({
        loaded: true,
        model: state.model,
        thinking: state.thinkingLevel,
        levels: levels.levels ?? [],
        cost: stats.cost,
        context: stats.contextUsage,
        commands: commands.commands ?? [],
      });
    } catch {
      // Pi has ended, or the connection is down: the chat tells of that.
    }
  }, [host, session]);
  useEffect(() => void refresh(), [refresh, again]);

  /** Has Pi read the sign-ins and models.json again; a Pi started by an older app can't. */
  const rereadModels = useCallback(async () => {
    const { commands } = (await send(host, session, { type: "get_commands" })) as { commands?: PiCommand[] };
    if (commands?.some((c) => c.name === "desktop:models")) await send(host, session, { type: "prompt", message: "/desktop:models" });
    await refresh();
  }, [host, session, refresh]);

  return { info, refresh, rereadModels };
}
