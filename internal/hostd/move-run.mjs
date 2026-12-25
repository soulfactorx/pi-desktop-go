// Packs a conversation and its folder into a file, and unpacks one
// (agentkit/host-agent/src/session-transfer.ts).
//   move-run.mjs <Pi's package folder> <agentkit's folder>
// What to do comes as JSON on stdin, as a password may be in it; the answer
// is the last line.
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

const [, , pi, kit] = process.argv;
console.log = console.info = console.error;
const out = (line) => process.stdout.write(JSON.stringify(line) + "\n");
try {
  const { what, file, path, password, ...more } = JSON.parse(readFileSync(0, "utf8"));
  const { createJiti } = createRequire(join(pi, "package.json"))("jiti");
  const move = await createJiti(import.meta.url).import(join(kit, "host-agent", "src", "session-transfer.ts"));
  const does = {
    plan: () => move.exportPlan(path),
    pack: async () => {
      const { data, name, summary } = await move.buildExport({ sessionFile: path, content: more.content, fullHistory: more.fullHistory, password });
      await writeFile(file, data, { mode: 0o600 });
      return { size: data.length, name, summary };
    },
    look: () => {
      const data = readFileSync(file);
      try {
        const summary = move.summarize(move.decodeBundle(data, password).manifest, move.isEncryptedBundle(data));
        return { summary, suggested: join(homedir(), summary.folderName) };
      } catch (e) {
        if (e instanceof move.BundlePasswordError) return { locked: true, wrong: !!password };
        throw e;
      }
    },
    unpack: () => move.importBundle(readFileSync(file), { password, targetDir: more.to, agentDir: more.agentDir, sessionDir: more.sessionDir }),
  };
  out({ answer: await does[what](), done: true });
  process.exit(0);
} catch (e) {
  out({ failed: e instanceof Error ? e.message : String(e) });
  process.exit(1);
}
