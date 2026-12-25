// What only the installed Pi's own code can tell or do: which providers it
// knows, and signing in to them. Run by the daemon (helper.go) with Pi's Node:
//   pi-helper.mjs <Pi's package folder> providers | logout <id> | login <id> <oauth|api_key>
// It writes JSON lines, and while signing in reads the answers the same way.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const [, , pi, what, provider, type] = process.argv;
const out = (line) => process.stdout.write(JSON.stringify(line) + "\n");
console.log = console.info = console.error; // stdout is for our lines alone

async function runtime() {
  const file = ["bundle/index.js", "index.js"].map((f) => join(pi, "dist", f)).find(existsSync);
  const { ModelRuntime } = file ? await import(pathToFileURL(file).href) : {};
  if (!ModelRuntime?.create) throw new Error("이 Pi로는 할 수 없습니다. Pi를 새 버전으로 업데이트하세요");
  return ModelRuntime.create({ allowModelNetwork: what === "login", refreshOnCreate: false });
}

async function providers(models) {
  const stored = new Map((await models.listCredentials()).map((c) => [c.providerId, c.type]));
  const list = await Promise.all(
    models.getProviders().map(async (p) => {
      const auth = await models.checkAuth(p.id).catch(() => undefined);
      return {
        id: p.id,
        name: p.name || p.id,
        account: p.auth.oauth ? p.auth.oauth.name : undefined,
        key: p.auth.apiKey?.login ? p.auth.apiKey.name : undefined,
        stored: stored.get(p.id),
        ready: !!auth,
        source: auth?.source,
      };
    }),
  );
  out({ providers: list });
}

async function login(models) {
  const whole = new AbortController();
  const waiting = new Map();
  let asked = 0;
  createInterface({ input: process.stdin })
    .on("line", (line) => {
      const { id, value } = JSON.parse(line);
      waiting.get(id)?.(value);
    })
    .on("close", () => whole.abort()); // the daemon gave up
  const prompt = ({ signal, ...question }) =>
    new Promise((resolve, reject) => {
      const id = ++asked;
      const settle = (then) => (value) => {
        waiting.delete(id);
        out({ settled: id });
        then(value);
      };
      waiting.set(id, settle(resolve));
      const cancel = settle(() => reject(new Error("Login cancelled")));
      for (const s of [signal, whole.signal]) s?.addEventListener("abort", () => waiting.has(id) && cancel(), { once: true });
      out({ ask: { id, ...question } });
    });
  await models.login(provider, type, { signal: whole.signal, prompt, notify: (event) => out({ tell: event }) });
  // Some providers' lists of models come only to who is signed in.
  await models.refresh({ providers: [provider], signal: AbortSignal.timeout(15_000) }).catch(() => {});
}

try {
  const models = await runtime();
  if (what === "providers") await providers(models);
  else if (what === "logout") await models.logout(provider);
  else await login(models);
  out({ done: true });
  process.exit(0);
} catch (e) {
  out({ failed: e instanceof Error ? e.message : String(e) });
  process.exit(1);
}
