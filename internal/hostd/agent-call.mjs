// Calls one of the functions the agent's pages use (agentkit/kit/src/app-api.ts).
// Its data is read and written by the same code as in the extensions.
//   agent-call.mjs <Pi's package folder> <agentkit's folder> <the agent's home> <Pi's program> <name>
// piUsage tells what Pi's own conversations used, which the agent has no part in.
// The arguments come as a JSON array on stdin; the answer is the last line.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [, , pi, kit, home, cliPath, name] = process.argv;
console.log = console.info = console.error;
const out = (line) => process.stdout.write(JSON.stringify(line) + "\n");
try {
  const args = JSON.parse(readFileSync(0, "utf8") || "[]");
  const { createJiti } = createRequire(join(pi, "package.json"))("jiti");
  const load = (file) => createJiti(import.meta.url).import(join(kit, "kit", "src", file));
  if (name === "piUsage") {
    const { rangeBuckets, readSessionUsage, summarizeUsage } = await load("usage.ts");
    const [range] = args;
    out({ answer: summarizeUsage(await readSessionUsage(process.env.PI_DESKTOP_SESSIONS, rangeBuckets(range).from), range), done: true });
    process.exit(0);
  }
  const { appApi } = await load("app-api.ts");
  const api = appApi({ home, dataDir: join(home, "data"), locatePi: async () => ({ cliPath, nodePath: process.execPath }) });
  if (!Object.hasOwn(api, name)) throw new Error(`모르는 기능입니다: ${name}`);
  out({ answer: (await api[name](...args)) ?? null, done: true });
  process.exit(0);
} catch (e) {
  out({ failed: e instanceof Error ? e.message : String(e) });
  process.exit(1);
}
