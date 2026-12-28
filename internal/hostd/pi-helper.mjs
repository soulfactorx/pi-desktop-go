// What only the installed Pi's own code can tell or do: which providers it
// knows, signing in to them, and what it loads for a folder. Run by the daemon (helper.go) with Pi's Node:
//   pi-helper.mjs <Pi's package folder> providers | models | logout <id> | login <id> <oauth|api_key>
//     | above <folder> <JSON list of folders over it, the nearest first>
//     | resources <folder, or "" for the user's own> | switch <folder> <kind> <path> <on|off|follow>
// It writes JSON lines, and while signing in reads the answers the same way.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const [, , pi, what, ...args] = process.argv;
const [provider, type] = args;
const out = (line) => process.stdout.write(JSON.stringify(line) + "\n");
console.log = console.info = console.error; // stdout is for our lines alone

async function load(...names) {
  const file = ["bundle/index.js", "index.js"].map((f) => join(pi, "dist", f)).find(existsSync);
  const all = file ? await import(pathToFileURL(file).href) : {};
  if (names.some((name) => !all[name])) throw new Error("이 Pi로는 할 수 없습니다. Pi를 새 버전으로 업데이트하세요");
  return all;
}

async function runtime() {
  const { ModelRuntime } = await load("ModelRuntime");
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
  out({ answer: list });
}

const KINDS = ["extensions", "skills", "prompts", "themes"];
const BUILTIN = ["mcp", "llama.cpp", "codemode", "tool-search"];

/** Pi's settings and packages for a folder, or for the user alone. Nothing of a project's runs. */
async function packagesOf(cwd) {
  const { SettingsManager, DefaultPackageManager, getAgentDir } = await load("SettingsManager", "DefaultPackageManager", "getAgentDir");
  const agentDir = getAgentDir();
  const settings = SettingsManager.create(cwd || agentDir, agentDir, { projectTrusted: !!cwd });
  const manager = new DefaultPackageManager({ cwd: cwd || agentDir, agentDir, settingsManager: settings, builtinExtensions: BUILTIN });
  return { settings, manager, found: await manager.resolve(async () => "skip") };
}

/** What a skill or a prompt says of itself, between its first two lines of --- */
function about(path) {
  try {
    const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(path, "utf8"))?.[1] ?? "";
    const of = (key) => new RegExp(`^${key}:[ \\t]*(?:[>|][+-]?[ \\t]*\\r?\\n[ \\t]+)?(.+)$`, "m").exec(head)?.[1].trim().replace(/^(["'])(.*)\1$/, "$2");
    return { name: of("name"), description: of("description") };
  } catch {
    return {};
  }
}

async function resources(cwd) {
  const { settings, manager, found } = await packagesOf(cwd);
  const scope = cwd ? "project" : "user";
  const laid = new Set(cwd ? (settings.getProjectSettings().packages ?? []).filter((p) => p.autoload === false).map((p) => p.source) : []);
  const items = KINDS.flatMap((kind) =>
    found[kind]
      .filter(({ metadata: m }) => m.scope === scope && !(m.origin === "package" && laid.has(m.source)))
      .map(({ path, enabled, metadata: m }) => {
        const builtin = m.source === "builtin";
        const said = builtin || kind === "extensions" || kind === "themes" ? {} : about(path);
        const file = basename(path);
        // An extension's index.ts and a skill's SKILL.md are called by their folder.
        const whole = file === "SKILL.md" || /^index\.[jt]s$/.test(file);
        const name = builtin ? path.slice("builtin:".length) : ((kind === "skills" && said.name) || basename(whole ? dirname(path) : path, whole ? "" : extname(path)));
        return { kind, path, enabled, name, description: said.description, builtin, root: whole ? dirname(path) : path, package: m.origin === "package" ? m.source : undefined };
      }),
  );
  const all = manager.listConfiguredPackages();
  const packages = all.filter((p) => p.scope === scope && !laid.has(p.source));
  // In a project the user's own packages can be chosen from otherwise. One
  // whose path is from the user's settings on would not be found from here.
  const over = cwd
    ? KINDS.flatMap((kind) =>
        found[kind]
          .filter(({ metadata: m }) => m.origin === "package" && !m.source.startsWith(".") && !packages.some((p) => p.source === m.source))
          .map(({ path, enabled, metadata: m }) => ({ kind, path, enabled, name: nameOf(path), package: m.source, changed: laid.has(m.source) })),
      )
    : [];
  out({ answer: { items, packages: packages.map((p) => ({ source: p.source, installed: !!p.installedPath })), over } });
}

const nameOf = (path) => {
  const file = basename(path);
  const whole = file.toLowerCase() === "skill.md" || /^index\.[a-z]+$/.test(file);
  return basename(whole ? dirname(path) : path, whole ? "" : extname(path));
};

/** What the folders over one have that it hasn't itself, as arguments for Pi. */
async function above(cwd, dirs) {
  const FLAGS = { skills: "--skill", prompts: "--prompt-template", extensions: "-e" };
  const own = async (dir) => {
    const { found } = await packagesOf(dir);
    const inside = (path) => !relative(join(dir, ".pi"), path).startsWith("..");
    return Object.keys(FLAGS).flatMap((kind) =>
      found[kind]
        // Pi itself reads .agents/skills up to the repository's top.
        .filter(({ path, enabled, metadata: m }) => enabled && m.scope === "project" && (m.origin === "package" || inside(path)))
        .map(({ path }) => ({ kind, path, name: nameOf(path) })),
    );
  };
  const taken = new Set((await own(cwd)).map((r) => `${r.kind} ${r.name}`));
  const args = [];
  const names = {};
  for (const dir of dirs) {
    names[dir] = [];
    for (const r of await own(dir)) {
      if (taken.has(`${r.kind} ${r.name}`)) continue;
      taken.add(`${r.kind} ${r.name}`);
      args.push(FLAGS[r.kind], r.path);
      names[dir].push(r.name);
    }
  }
  out({ answer: { args, names } });
}

/** Turns one thing on or off, as `pi config` does: with +path or -path in the settings. */
async function switchOne(cwd, kind, path, on) {
  const { settings, found } = await packagesOf(cwd);
  if (on === "follow") {
    // The project has no choice of its own any more; path is the package.
    settings.setProjectPackages((settings.getProjectSettings().packages ?? []).filter((p) => p.autoload !== false || p.source !== path));
    return settle(settings);
  }
  const scope = cwd ? "project" : "user";
  const item = found[kind]?.find((r) => r.path === path && (r.metadata.scope === scope || (cwd && r.metadata.origin === "package")));
  if (!item) throw new Error("이제 없는 것입니다. 목록을 다시 여세요");
  const { metadata: m } = item;
  const pattern = m.source === "builtin" ? path : relative(m.baseDir ?? dirname(path), path);
  const with_ = (list = []) => [...list.filter((p) => p.replace(/^[!+-]/, "") !== pattern), (on === "on" ? "+" : "-") + pattern];
  const now = cwd ? settings.getProjectSettings() : settings.getGlobalSettings();
  if (m.origin === "package") {
    const own = now.packages ?? [];
    // One of the user's packages: what is noted here goes over the user's choice.
    const has = own.some((p) => (typeof p === "string" ? p : p.source) === m.source);
    const packages = (has ? own : [...own, { source: m.source, autoload: false }]).map((p) => {
      const one = typeof p === "string" ? { source: p } : p;
      return one.source === m.source ? { ...one, [kind]: with_(one[kind]) } : p;
    });
    if (cwd) settings.setProjectPackages(packages);
    else settings.setPackages(packages);
  } else {
    const set = { extensions: "ExtensionPaths", skills: "SkillPaths", prompts: "PromptTemplatePaths", themes: "ThemePaths" }[kind];
    settings[(cwd ? "setProject" : "set") + set](with_(now[kind]));
  }
  await settle(settings);
}

async function settle(settings) {
  await settings.flush();
  const [error] = settings.drainErrors?.() ?? [];
  if (error) throw error.error ?? error;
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
  const models = ["resources", "switch", "above"].includes(what) ? undefined : await runtime();
  if (what === "resources") await resources(args[0]);
  else if (what === "switch") await switchOne(...args);
  else if (what === "above") await above(args[0], JSON.parse(args[1]));
  else if (what === "providers") await providers(models);
  else if (what === "models") out({ answer: (await models.getAvailable()).map(({ provider, id, name }) => ({ provider, id, name })) });
  else if (what === "logout") await models.logout(provider);
  else await login(models);
  out({ done: true });
  process.exit(0);
} catch (e) {
  out({ failed: e instanceof Error ? e.message : String(e) });
  process.exit(1);
}
