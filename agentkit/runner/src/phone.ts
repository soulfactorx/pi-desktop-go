import { randomInt } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import type { MatePaths } from "./paths";
import { TELEGRAM_API_ENV, TelegramApi } from "./remote/telegram-api";
import { resolveProxy } from "./remote/proxy";
import { hostOf, loadRemoteState } from "./remote/telegram-remote";
import { loadConfig, saveConfig } from "./store";

// Sets up the phone (Telegram). Pi Desktop had the bot's token encrypted by
// the system's keychain; phones and servers have none, so it is kept like
// Pi's own keys: in a file that only the user may read, and never in what the
// pages are given.

const PAIRING_MS = 10 * 60_000;

export function phone(paths: MatePaths, tokenFile: string, use: (token: string | undefined) => void) {
  const token = async () => {
    try {
      const saved = JSON.parse(await readFile(tokenFile, "utf8")) as { token?: unknown };
      return typeof saved.token === "string" ? saved.token : undefined;
    } catch {
      return undefined;
    }
  };
  const api = (t: string, telegram: Parameters<typeof resolveProxy>[0]) => new TelegramApi(t, undefined, () => resolveProxy(telegram, process.env, undefined, hostOf(process.env[TELEGRAM_API_ENV])));

  const view = async () => {
    const [{ telegram: t }, state, saved] = await Promise.all([loadConfig(paths), loadRemoteState(paths), token()]);
    const paired = !!state.chatId && state.epoch === t.pairEpoch;
    const waiting = !paired && !!t.pairingCode && !!t.pairingExpires && t.pairingExpires > Date.now();
    return {
      hasToken: !!saved,
      botName: t.botName,
      tokenHint: t.tokenHint,
      paired,
      chatName: paired ? state.chatName : undefined,
      pairingCode: waiting ? t.pairingCode : undefined,
      pairingExpires: waiting ? t.pairingExpires : undefined,
      lastPollAt: state.lastPollAt,
      lastError: state.lastError,
      nextRetryAt: state.nextRetryAt,
      proxy: state.proxy,
    };
  };

  return {
    start: async () => use(await token()),
    api: {
      phoneView: view,
      phoneSetToken: async (given: string) => {
        const t = String(given ?? "").trim();
        if (!/^\d+:[\w-]{20,}$/.test(t)) throw new Error("봇 토큰 형식이 아닙니다 (BotFather가 준 123456789:ABC… 형식)");
        const { telegram } = await loadConfig(paths);
        let me: { username: string };
        try {
          me = await api(t, telegram).call<{ username: string }>("getMe");
        } catch (e) {
          throw new Error(`텔레그램에서 토큰을 확인하지 못했습니다: ${(e as Error).message}`);
        }
        await writeFile(`${tokenFile}.tmp`, JSON.stringify({ token: t }), { mode: 0o600 });
        await rename(`${tokenFile}.tmp`, tokenFile);
        // Another bot begins with no phone; the same one keeps it.
        const same = telegram.botName?.toLowerCase() === me.username.toLowerCase();
        await saveConfig(paths, { telegram: { enabled: true, botName: me.username, tokenHint: t.slice(-4), pairEpoch: telegram.pairEpoch + (same ? 0 : 1) } });
        use(t);
        return view();
      },
      phoneRemove: async () => {
        use(undefined);
        await rm(tokenFile, { force: true });
        const { telegram } = await loadConfig(paths);
        await saveConfig(paths, {
          telegram: { enabled: false, tokenEnc: undefined, botName: undefined, tokenHint: undefined, pairingCode: undefined, pairingExpires: undefined, pairEpoch: telegram.pairEpoch + 1 },
        });
        return view();
      },
      phonePair: async () => {
        await saveConfig(paths, { telegram: { pairingCode: String(randomInt(100_000, 1_000_000)), pairingExpires: Date.now() + PAIRING_MS } });
        return view();
      },
      phoneUnpair: async () => {
        const { telegram } = await loadConfig(paths);
        await saveConfig(paths, { telegram: { pairEpoch: telegram.pairEpoch + 1, pairingCode: undefined, pairingExpires: undefined } });
        return view();
      },
      phoneTest: async () => {
        const [{ telegram }, state, t] = await Promise.all([loadConfig(paths), loadRemoteState(paths), token()]);
        if (!t || !state.chatId || state.epoch !== telegram.pairEpoch) throw new Error("먼저 휴대폰을 연결하세요");
        await api(t, telegram).call("sendMessage", { chat_id: state.chatId, text: "🔔 Pi Desktop Mate 시험 알림입니다. 이 채팅으로 알림이 옵니다." });
      },
    },
  };
}
