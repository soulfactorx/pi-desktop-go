// Stands in for pi-desktop's own bundle (packages/host-agent/dist/host-agent.mjs)
// so that its daemon tests drive the Go daemon: node host-agent.mjs connect.
import { spawn } from "node:child_process";

const env = { ...process.env };
if (env.PI_DESKTOP_HOME) env.PI_DESKTOP_GO_HOME = env.PI_DESKTOP_HOME;
const child = spawn(process.env.PI_DESKTOP_GO_HOST_BIN, process.argv.slice(2), { env, stdio: "inherit" });
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 1));
