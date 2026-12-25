// Runs Mate (agentkit/runner/src/serve.ts) with Pi's Node.
//   mate-run.mjs <Pi's package folder> <agentkit's folder> <Mate's home> <Pi's program> <the file with the bot's token>
import { createRequire } from "node:module";
import { join } from "node:path";

const [, , pi, kit, home, cliPath, tokenFile] = process.argv;
console.log = console.info = console.error; // stdout is for the daemon
process.env.PI_DESKTOP_PI_PACKAGE = join(pi, "package.json");
const out = (line) => process.stdout.write(JSON.stringify(line) + "\n");
try {
  const { createJiti } = createRequire(join(pi, "package.json"))("jiti");
  const { serve } = await createJiti(import.meta.url).import(join(kit, "runner", "src", "serve.ts"));
  await serve({ home, kit: join(kit, "mate"), cliPath, tokenFile, out });
} catch (e) {
  out({ failed: e instanceof Error ? e.message : String(e) });
  process.exit(1);
}
