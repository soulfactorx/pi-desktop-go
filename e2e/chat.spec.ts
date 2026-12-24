import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
let home: string;
let port: number;
let server: ChildProcess | undefined;

/** Starts cmd/devserver (built by `npm test`), with a daemon of its own. */
async function start() {
  server = spawn(join(root, "e2e", ".bin", "devserver"), ["-port", String(port), "-dist", join(root, "frontend", "dist")], {
    env: { ...process.env, PI_DESKTOP_GO_HOME: home, PI_DESKTOP_PI_CLI: join(root, "e2e", "fake-pi.mjs"), PI_DESKTOP_IDLE_SHUTDOWN_MS: "3000" },
    stdio: "inherit",
  });
  await expect.poll(() => fetch(`http://127.0.0.1:${port}/`).then((r) => r.status, () => 0)).toBe(200);
}

async function stop() {
  const ended = new Promise((r) => server!.once("exit", r));
  server!.kill();
  await ended;
}

test.beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "pdg-"));
  port = await new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
  await start();
});

test.afterEach(async () => {
  await fetch(`http://127.0.0.1:${port}/api/call/Sessions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '["local"]' })
    .then((r) => r.json())
    .then((list: Array<{ sessionId: string }>) =>
      Promise.all(list.map((s) => fetch(`http://127.0.0.1:${port}/api/call/CloseSession`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(["local", s.sessionId]) }))),
    );
  await stop();
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

const log = (page: Page) => page.getByRole("log");
const url = () => `http://127.0.0.1:${port}/`;

async function openFolder(page: Page) {
  await page.goto(url());
  await page.getByRole("button", { name: "폴더 열기" }).click();
  await page.getByLabel("폴더 경로").fill(home);
  await page.getByRole("button", { name: "이동" }).click();
  await page.getByRole("button", { name: "이 폴더 열기" }).click();
  await expect(page.getByLabel("메시지", { exact: true })).toBeEnabled();
}

async function say(page: Page, text: string) {
  const box = page.getByLabel("메시지", { exact: true });
  await expect(box).toBeEditable();
  await box.fill(text);
  await box.press("Enter");
}

const counted = Array.from({ length: 60 }, (_, i) => `n${i}`).join(" ");

test("물으면 답이 오고, Shift+Enter는 줄을 바꾼다", async ({ page }) => {
  await openFolder(page);
  const box = page.getByLabel("메시지", { exact: true });
  await box.fill("안녕");
  await box.press("Shift+Enter");
  await box.pressSequentially("Pi");
  await box.press("Enter");
  await expect(log(page)).toContainText("메아리: 안녕 Pi");
  await expect(box).toHaveValue("");
  await expect(page.getByRole("navigation")).toContainText("안녕 Pi");
});

test("두 창이 같은 답을 빠짐없이 보이고, 다시 열어도 이어진다", async ({ page, context }) => {
  await openFolder(page);
  await say(page, "세기");
  await expect(log(page)).toContainText("n5");

  // A second window that opens in the middle of the answer.
  const second = await context.newPage();
  await second.goto(url());
  await second.getByRole("navigation").getByRole("button", { name: /세기/ }).click();
  await expect(log(second)).toContainText("n0 n1 n2");

  await page.reload();
  await expect(log(page)).toContainText("n0 n1 n2");
  for (const p of [page, second]) {
    await expect(log(p)).toContainText(counted);
    await expect(log(p).locator(".assistant")).toHaveCount(1);
    await expect(log(p).locator(".user")).toHaveCount(1);
  }
});

test("앱을 끄고 켜도 진행 중이던 답이 이어진다", async ({ page }) => {
  await openFolder(page);
  await say(page, "세기");
  await expect(log(page)).toContainText("n5");
  await stop();
  await start();
  await expect(log(page)).toContainText(counted);
  await expect(log(page).locator(".assistant")).toHaveCount(1);
  await say(page, "또");
  await expect(log(page)).toContainText("메아리: 또");
});

test("답 속의 HTML과 그림은 불러오지 않는다", async ({ page }) => {
  await openFolder(page);
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await say(page, "HTML");
  await expect(log(page).locator("strong")).toHaveText("굵게");
  await expect(log(page)).toContainText("<img src=");
  await expect(log(page).locator("img")).toHaveCount(0);
  await expect(log(page).getByRole("link")).toHaveCount(1);
  expect(asked.filter((u) => u.includes("example.com") || u.endsWith("/api/call/Version"))).toEqual([]);
  await expect(page).toHaveTitle("Pi Desktop");
});

test("확장의 질문에 답하고, 답을 중지한다", async ({ page }) => {
  await openFolder(page);
  await say(page, "질문");
  await page.getByRole("button", { name: "오른쪽" }).click();
  await expect(log(page)).toContainText("고른 것: 오른쪽");
  await expect(page.getByRole("group", { name: "어느 쪽?" })).toHaveCount(0);

  await say(page, "세기");
  await expect(log(page)).toContainText("n3");
  await page.getByRole("button", { name: "중지" }).click();
  await expect(log(page)).toContainText("중지했습니다.");
  await expect(log(page)).not.toContainText("n59");
});

test("Pi가 죽으면 이유를 보이고 다시 열 수 있다", async ({ page }) => {
  await openFolder(page);
  await say(page, "죽어");
  await expect(page.getByText("fake-pi: 일부러 끝냄")).toBeVisible();
  await page.getByRole("button", { name: "이어서 다시 열기" }).click();
  await say(page, "살았니");
  await expect(log(page)).toContainText("메아리: 살았니");
});

test("휴대폰에서는 목록과 대화를 하나씩 보이고, 엔터는 줄을 바꾼다", async ({ browser }) => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const page = await phone.newPage();
  await openFolder(page);
  await expect(page.getByRole("button", { name: "폴더 열기" })).toBeHidden();
  const box = page.getByLabel("메시지", { exact: true });
  await box.fill("하나");
  await box.press("Enter");
  await box.pressSequentially("둘");
  await expect(box).toHaveValue("하나\n둘");
  await page.getByRole("button", { name: "보내기" }).tap();
  await expect(log(page)).toContainText("메아리: 하나 둘");
  await page.getByRole("button", { name: "대화 목록" }).tap();
  await expect(page.getByRole("button", { name: "폴더 열기" })).toBeVisible();
  await expect(log(page)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await phone.close();
});
