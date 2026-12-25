import { mkdir } from "node:fs/promises";
import { createInterface } from "node:readline";
import { mateAppApi } from "./app-api";
import { log, Runner } from "./daemon";
import { newNotes, type Known } from "./notes";
import { matePaths } from "./paths";
import { phone } from "./phone";
import { loadState } from "./store";

const LOOK_MS = 3_000;

/**
 * Runs Mate for the host daemon (internal/hostd/mate.go), which starts this
 * when there is something to do and is the only one that talks to it: a line
 * {id, name, args} on stdin calls a function of app-api.ts or phone.ts, and
 * {id, answer} or {id, failed} is what came of it. {note} tells of something
 * to call the user back for. It ends with the daemon, when stdin does.
 */
export async function serve(options: { home: string; kit: string; cliPath: string; tokenFile: string; out: (line: unknown) => void }): Promise<void> {
  const { out } = options;
  const paths = matePaths(options.home);
  await mkdir(paths.runDir, { recursive: true, mode: 0o700 });
  const locatePi = async () => ({ cliPath: options.cliPath, nodePath: process.execPath });
  const runner = new Runner({ paths, kitDir: options.kit, locatePi });
  const telegram = phone(paths, options.tokenFile, (token) => runner.setTelegramToken(token));
  const api = {
    ...mateAppApi({
      paths,
      runnerView: async () => {
        const state = await loadState(paths);
        return {
          alive: true,
          pid: process.pid,
          ...(state.heartbeatAt ? { heartbeatAt: state.heartbeatAt } : {}),
          ...(state.current ? { current: state.current } : {}),
          ...(state.running?.length ? { running: state.running } : {}),
          today: state.today,
          phone: runner.phoneActive,
        };
      },
      wake: () => void runner.tick(),
      locatePi,
      clearSystem: () => runner.clearSystem(),
      retryObservations: () => runner.retryObservations(),
      emergencyStop: (by) => runner.emergencyStop(by),
      telegramRetry: () => runner.telegramRetry(),
    }),
    ...telegram.api,
  } as Record<string, (...args: unknown[]) => Promise<unknown>>;

  process.on("uncaughtException", (error) => void log(paths, `uncaught ${error.stack ?? error}`));
  await runner.start();
  await telegram.start();

  let known: Known | undefined;
  const look = async () => {
    try {
      const seen = newNotes(known, (await api.overview!()) as Parameters<typeof newNotes>[1]);
      known = seen.known;
      for (const note of seen.notes) out({ note });
    } catch (error) {
      await log(paths, `notes error ${(error as Error).message}`);
    }
    setTimeout(() => void look(), LOOK_MS);
  };
  await look();

  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    const { id, name, args } = JSON.parse(line) as { id: number; name: string; args?: unknown[] };
    const call = Object.hasOwn(api, name) ? api[name] : undefined;
    void (async () => {
      if (!call) throw new Error(`모르는 기능입니다: ${name}`);
      return call(...(args ?? []));
    })().then(
      (answer) => out({ id, answer: answer ?? null }),
      (error) => out({ id, failed: error instanceof Error ? error.message : String(error) }),
    );
  });
  lines.on("close", () => {
    // The Pis that run are ended with it, before it goes.
    void runner.stop().finally(() => setTimeout(() => process.exit(0), 300));
  });
  out({ ready: true });
}
