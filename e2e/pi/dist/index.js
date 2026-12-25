// Stands in for what the app uses of Pi's own code: signing in.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.PI_CODING_AGENT_DIR;
const file = join(dir, "auth.json");
const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});
const write = (all) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(all));
};
const list = [
  { id: "plan", name: "구독 서비스", auth: { oauth: { name: "구독 서비스 Pro" } } },
  { id: "keys", name: "열쇠 서비스", auth: { apiKey: { name: "API key", login: true } } },
];

export class ModelRuntime {
  static create = async () => new ModelRuntime();
  getProviders = () => list;
  listCredentials = async () => Object.entries(read()).map(([providerId, { type }]) => ({ providerId, type }));
  checkAuth = async (id) => read()[id] && { source: "stored", type: read()[id].type };
  refresh = async () => {};
  logout = async (id) => {
    const { [id]: _, ...rest } = read();
    write(rest);
  };
  login = async (id, type, { signal, prompt, notify }) => {
    console.log("이 줄은 섞이지 않는다");
    if (type === "api_key") return write({ ...read(), [id]: { type, key: await prompt({ type: "secret", message: "Enter API key" }) } });
    const way = await prompt({ type: "select", message: "How?", options: [{ id: "browser", label: "Browser" }, { id: "device", label: "Device code" }] });
    if (way === "device") {
      notify({ type: "device_code", userCode: "ABCD-1234", verificationUri: "https://example.com/device" });
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("Login cancelled"))));
    }
    notify({ type: "auth_url", url: "https://example.com/login", instructions: "Sign in there" });
    // The browser may come back by itself: then the question is taken away.
    const back = new AbortController();
    const pasted = await prompt({ type: "manual_code", message: "Paste the URL", signal: back.signal });
    notify({ type: "progress", message: "Exchanging" });
    if (!pasted.includes("code=1")) throw new Error("틀린 주소");
    write({ ...read(), [id]: { type, access: pasted } });
  };
}
