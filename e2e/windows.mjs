// Tries the released program on Windows: its window opens, finds the
// Pi that npm installed and talks with it, and an older one becomes the new one.
//   node windows.mjs <version> <folder with older and release>
import { execFileSync, spawn } from "node:child_process";
import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { chromium } from "@playwright/test";

const [version, dir] = process.argv.slice(2);
const screens = resolve(dir, "screens");
const home = mkdtempSync(join(tmpdir(), "pdg 한글 "));
const program = join(home, "pi-desktop.exe");
mkdirSync(screens, { recursive: true });
mkdirSync(join(home, "work"));
cpSync(join(dir, "older", "pi-desktop.exe"), program);

// The model that Pi asks (scripts/termux/mock-llm.mjs)
mkdirSync(join(home, "agent"));
writeFileSync(join(home, "agent", "models.json"), '{"providers":{"mock":{"baseUrl":"http://127.0.0.1:18080/v1","api":"openai-completions","apiKey":"x","models":[{"id":"m"}]}}}');
writeFileSync(join(home, "agent", "settings.json"), '{"defaultProvider":"mock","defaultModel":"m"}');
spawn(process.execPath, ["scripts/termux/mock-llm.mjs"], { stdio: "ignore" });

const files = createServer((q, r) => createReadStream(join(dir, "release", basename(q.url))).on("error", () => r.writeHead(404).end()).pipe(r));
await new Promise((ok) => files.listen(18082, "127.0.0.1", ok));

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function until(what, test) {
  for (let i = 0; i < 90; i++) {
    const got = await Promise.resolve().then(test).catch(() => undefined);
    if (got) return console.log("ok:", what), got;
    await wait(1000);
  }
  throw new Error(`not so: ${what}`);
}
/** What is on the screen, frame of the window and all */
const shell = (command) => execFileSync("powershell", ["-NoProfile", "-Command", command], { encoding: "utf8" });
function screen(name) {
  const file = join(screens, name);
  // In the log too, small, for who can't fetch the artifact.
  console.log(`screen ${name}`, shell(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $s=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $s.Width,$s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${file}'); $w=[int]($s.Width*0.7); $h=[int]($s.Height*0.7); $m=New-Object IO.MemoryStream; (New-Object Drawing.Bitmap $b,$w,$h).Save($m,[Drawing.Imaging.ImageFormat]::Jpeg); [Convert]::ToBase64String($m.ToArray())`).trim());
}
/** What the taskbar's icons are called: of one in the tray it is the tooltip. In base64, for the Korean in it. */
const taskbar = () =>
  Buffer.from(
    shell(`Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
      $A=[Windows.Automation.AutomationElement]; $bar=$A::RootElement.FindFirst('Children',(New-Object Windows.Automation.PropertyCondition($A::ClassNameProperty,'Shell_TrayWnd')))
      $names=@($bar.FindAll('Descendants',[Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name }) -join "\n"
      [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($names))`).trim(),
    "base64",
  ).toString();
const running = () => execFileSync("tasklist", ["/FI", "IMAGENAME eq pi-desktop.exe", "/FO", "CSV", "/NH"], { encoding: "utf8" });

const log = [];
const app = spawn(program, {
  env: {
    ...process.env,
    PI_DESKTOP_GO_HOME: join(home, "data"),
    PI_CODING_AGENT_DIR: join(home, "agent"),
    PI_DESKTOP_GO_RELEASES: "http://127.0.0.1:18082",
    PI_DESKTOP_GO_BROWSER_ARGS: "--remote-debugging-port=9222",
  },
});
for (const out of [app.stdout, app.stderr]) out.on("data", (b) => log.push(String(b)));

/** The window's page */
async function page() {
  const browser = await until("the window has its page", () => chromium.connectOverCDP("http://127.0.0.1:9222"));
  const p = await until("which is ours", () => browser.contexts().flatMap((c) => c.pages()).find((q) => q.url().includes("desktop=1")));
  p.setDefaultTimeout(30_000);
  return p;
}

try {
  let p = await page();
  await p.getByRole("button", { name: "폴더 열기" }).click();
  // Windows' own dialog, which has the focus: into the folder, and it
  await wait(4000);
  screen("folder.png");
  shell(`Set-Clipboard '${join(home, "work")}'; Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep 1; [Windows.Forms.SendKeys]::SendWait('{ENTER}'); Start-Sleep 2; [Windows.Forms.SendKeys]::SendWait('{ENTER}')`);
  await wait(3000);
  screen("picked.png");
  await p.getByLabel("메시지", { exact: true }).fill("안녕");
  await p.getByLabel("메시지", { exact: true }).press("Enter");
  await p.getByRole("log").getByText("휴대폰에서 답합니다").first().waitFor();
  console.log("ok: it talks with Pi");
  // Its icon in the tray is to be seen, not among those that Windows hides.
  shell("Get-ChildItem 'HKCU:\\Control Panel\\NotifyIconSettings' | Where-Object { $_.GetValue('ExecutablePath') -like '*pi-desktop.exe' } | ForEach-Object { Set-ItemProperty -LiteralPath $_.PSPath -Name IsPromoted -Value 1 -Type DWord }");
  // Nobody looks at the window when work ends: Windows shows a notice.
  shell("(New-Object -ComObject Shell.Application).MinimizeAll()");
  await wait(2000);
  await p.getByLabel("메시지", { exact: true }).fill("실행해: sleep 8");
  await p.getByLabel("메시지", { exact: true }).press("Enter");
  await p.getByRole("log").getByText("휴대폰에서 답합니다").nth(1).waitFor();
  await wait(4000);
  screen("notice.png");
  const UNSEEN = "확인하지 않은 알림이 있습니다";
  await until("the tray tells of it", () => taskbar().includes(UNSEEN)).catch((e) => {
    console.log(taskbar(), log.join(""));
    console.log(shell(`Add-Type -Name U -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);'
      $h=[W.U]::GetForegroundWindow(); "in front: $h, minimized: $([W.U]::IsIconic($h)), ours: $((Get-Process -Id ${app.pid}).MainWindowHandle)"`));
    throw e;
  });
  console.log(
    "notice:",
    shell(`$ErrorActionPreference='Continue'; [void][Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]
      $n=[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Pi Desktop'); "setting $($n.Setting)"
      try { "kept $(@([Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory('Pi Desktop')).Count)" } catch { "$_" }
      Get-ChildItem HKCU:\\Software\\Classes\\AppUserModelId -ErrorAction SilentlyContinue | Out-String
      Get-Service WpnService,WpnUserService* | Out-String`),
    log.join(""),
  );
  shell("(New-Object -ComObject Shell.Application).UndoMinimizeALL()");
  await wait(2000);
  shell(`(New-Object -ComObject WScript.Shell).AppActivate(${app.pid})`);
  await until("and no more once the window is looked at", () => !taskbar().includes(UNSEEN));
  screen("seen.png");
  await p.getByRole("button", { name: "업데이트", exact: true }).waitFor({ timeout: 60_000 });
  screen("before.png");
  await p.getByRole("button", { name: "업데이트", exact: true }).click();
  await until("the older one has ended", () => app.exitCode !== null || !running().includes(`"${app.pid}"`));
  p = await page();
  await p.getByText(`앱 ${version}`).waitFor();
  // The daemon kept the conversation through the update.
  await p.getByRole("navigation").getByText("안녕").first().click();
  await p.getByRole("log").getByText("휴대폰에서 답합니다").first().waitFor();
  screen("after.png");
  // It can start by itself when the user signs in.
  // In base64, because PowerShell writes Korean in the console's own code page.
  const kept = () =>
    Buffer.from(
      shell("[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string](Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run).'io.github.soulfactorx.pi-desktop-go'))").trim(),
      "base64",
    ).toString();
  await p.getByRole("button", { name: "설정", exact: true }).click();
  // The runner's temporary folder has a short name (RUNNER~1), and the app writes the long one.
  const long = realpathSync.native(program);
  const starts = p.getByRole("checkbox", { name: "기기를 켜면 앱도 켜기" });
  await starts.click();
  await until("it is among what Windows starts", () => kept() === `"${long}" -hidden`).catch(async (e) => {
    console.log(`it is ${kept()}, asked for ${long}, the box is ${await starts.isChecked()}, ${await p.getByRole("alert").allInnerTexts()}`);
    throw e;
  });
  await starts.click();
  await until("and no more", () => kept() === "");
  // Its notices: one to try them, and none once they are turned off.
  await p.getByRole("tab", { name: "알림" }).click();
  await p.getByRole("button", { name: "알림 시험" }).click();
  await p.getByText("시험 알림을 보냈습니다").waitFor();
  screen("settings.png");
  await p.getByRole("checkbox", { name: /알림 받기/ }).click();
  await until("notices are off", () => readFileSync(join(home, "data", "notices.json"), "utf8") === '{"off":true}');
  console.log("all ok");
} catch (e) {
  screen("failed.png");
  console.log(running(), log.join(""));
  const agent = join(home, "data", "run", "agentd.log");
  if (existsSync(agent)) console.log(readFileSync(agent, "utf8"));
  console.error(e);
  process.exitCode = 1;
} finally {
  try {
    execFileSync("taskkill", ["/F", "/IM", "pi-desktop.exe"]);
  } catch {
    // it isn't running
  }
  process.exit();
}
