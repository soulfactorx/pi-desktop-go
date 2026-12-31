import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createServer as createWebServer } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
let home: string;
let port: number;
let server: ChildProcess | undefined;

/** Starts cmd/devserver (built by `npm test`), with a daemon of its own. */
async function start(more: Record<string, string> = {}) {
  server = spawn(join(root, "e2e", ".bin", "devserver"), ["-port", String(port), "-dist", join(root, "frontend", "dist")], {
    env: { ...process.env, PATH: `${join(home, "bin")}:${process.env.PATH}`, PI_DESKTOP_GO_HOME: home, PI_CODING_AGENT_DIR: join(home, "agent"), PI_CODING_AGENT_SESSION_DIR: "", PI_DESKTOP_PI_CLI: join(root, "e2e", "pi", "cli.mjs"), PI_DESKTOP_IDLE_SHUTDOWN_MS: "3000", ...more },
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
  await sessions()
    .then((list) =>
      Promise.all(list.map((s) => fetch(`http://127.0.0.1:${port}/api/call/CloseSession`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(["local", s.sessionId]) }))),
    );
  await stop();
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

const sessions = (): Promise<Array<{ sessionId: string }>> =>
  fetch(`http://127.0.0.1:${port}/api/call/Sessions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '["local"]' }).then((r) => r.json());

const log = (page: Page) => page.getByRole("log");
const url = () => `http://127.0.0.1:${port}/`;

async function pickFolder(page: Page) {
  await page.getByRole("button", { name: "폴더 열기" }).click();
  await expect(page.getByLabel("폴더 경로")).not.toHaveValue("");
  await page.getByLabel("폴더 경로").fill(home);
  await page.getByRole("button", { name: "이 폴더 열기" }).click();
}

async function openFolder(page: Page) {
  await page.goto(url());
  await pickFolder(page);
  await expect(page.getByLabel("메시지", { exact: true })).toBeEnabled();
}

async function say(page: Page, text: string) {
  const box = page.getByLabel("메시지", { exact: true });
  await expect(box).toBeEditable();
  await box.fill(text);
  await box.press("Enter");
}

/** Closing asks first while Pi is at work, which it still is a moment after the last word. */
const settled = (page: Page) => expect(page.getByText("작업 중…")).toHaveCount(0);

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

test("질문과 답마다 시각이 나오고, 지난 날의 것은 날짜로 보인다", async ({ page }) => {
  await openFolder(page);
  await say(page, "안녕");
  await expect(log(page)).toContainText("메아리: 안녕");
  const times = [log(page).locator(".user time"), log(page).locator(".assistant time")];
  for (const time of times) await expect(time).toHaveText(/^오늘 (오전|오후) \d+:\d\d$/);
  await settled(page);

  // The same conversation, two years on.
  await page.clock.setFixedTime(new Date(Date.now() + 2 * 366 * 86_400_000));
  await page.reload();
  for (const time of times) await expect(time).toHaveText(/^\d{4}년 \d+월 \d+일 (오전|오후) \d+:\d\d$/);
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

const nav = (page: Page) => page.getByRole("navigation");
const menu = async (page: Page, item: string) => {
  await page.getByRole("button", { name: "대화 메뉴" }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

/** The app's own settings, at one of their pages */
const settings = async (page: Page, tab: string) => {
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await page.getByRole("tab", { name: tab }).click();
  return page.getByRole("dialog", { name: "설정" });
};

test("닫은 대화를 지난 대화에서 다시 열고, 이름을 바꾼다", async ({ page }) => {
  await openFolder(page);
  await say(page, "첫 질문");
  await expect(log(page)).toContainText("메아리: 첫 질문");
  await menu(page, "이름 바꾸기");
  await page.getByLabel("대화 이름", { exact: true }).last().fill("새 이름");
  await page.getByRole("button", { name: "확인" }).click();
  await expect(nav(page).getByRole("button", { name: /새 이름/ })).toBeVisible();
  await settled(page);
  await page.getByRole("button", { name: "대화 닫기" }).click();
  const stored = page.getByRole("region", { name: "지난 대화" }).getByRole("button", { name: /새 이름/ });
  await stored.click();
  await expect(log(page)).toContainText("메아리: 첫 질문");
  await expect(stored).toHaveCount(0); // it is among the open ones now
  await expect(page.locator(".chat header")).toContainText("새 이름");
});

test("대화에서 찾고, 고른 글을 묻고, 코드와 답을 복사하고, HTML로 저장한다", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  await openFolder(page);
  await page.getByLabel("메시지", { exact: true }).fill("보기\n\n```js\nconst a = 1;\n```");
  await page.getByRole("button", { name: "보내기" }).click();
  await expect(log(page).locator(".hljs-keyword")).toHaveText("const");
  await log(page).getByTitle("이 코드 복사").click();
  await expect.poll(copied).toBe("const a = 1;");
  await log(page).getByTitle("이 답 복사").click();
  await expect.poll(copied).toContain("메아리: 보기");
  await say(page, "/copy");
  await expect(page.getByLabel("메시지", { exact: true })).toHaveValue("");

  await page.keyboard.press("Control+f");
  await page.getByLabel("찾을 말").fill("CONST A");
  await expect(page.getByRole("search")).toContainText("1/2");
  await page.getByLabel("찾을 말").press("Enter");
  await expect(page.getByRole("search")).toContainText("2/2");
  await page.getByTitle("대소문자 구분").click();
  await expect(page.getByRole("search")).toContainText("없음");
  await page.getByLabel("찾을 말").press("Escape");

  await log(page).locator(".assistant p").first().selectText();
  await page.getByRole("button", { name: "이 부분 묻기" }).click();
  await expect(page.getByLabel("메시지", { exact: true })).toHaveValue("> 메아리: 보기\n\n");

  const saved = page.waitForEvent("download");
  await menu(page, "HTML로 저장");
  expect(readFileSync(await (await saved).path(), "utf8")).toContain("<!doctype html>");
  await menu(page, "대화 정보");
  await expect(page.getByRole("dialog", { name: "대화 정보" })).toContainText("1k / 200k");
});

test("오류로 끝난 질문을 다시 쓰고, 실행한 명령을 멈춘다", async ({ page }) => {
  await openFolder(page);
  await say(page, "오류");
  await expect(page.getByText("곧 다시 시도합니다 (1/3).")).toBeVisible();
  await page.getByRole("button", { name: "다시 쓰기" }).click();
  await expect(page.getByLabel("메시지", { exact: true })).toHaveValue("오류");
  await say(page, "!sleep 100");
  await page.getByRole("button", { name: "멈춤" }).click();
  await expect(page.getByText("실행 중…")).toHaveCount(0);
});

test("지난 대화의 이름을 바꾸고, 보관하고, 버렸다가 되살린다", async ({ page }) => {
  await openFolder(page);
  await say(page, "첫 질문");
  await expect(log(page)).toContainText("메아리: 첫 질문");
  await settled(page);
  await page.getByRole("button", { name: "대화 닫기" }).click();
  const past = page.getByRole("region", { name: "지난 대화" });
  const manage = () => page.getByRole("button", { name: "지난 대화 관리" }).click();
  await manage();
  await page.getByLabel("이름", { exact: true }).fill("중요한 것");
  await page.getByRole("button", { name: "이름 바꾸기" }).click();
  await expect(past.getByText("중요한 것")).toBeVisible();
  await manage();
  await page.getByRole("button", { name: "보관하기" }).click();
  await expect(past.getByText("중요한 것")).toHaveCount(0);
  await page.getByRole("button", { name: "보관한 대화 1개" }).click();
  await manage();
  await page.getByRole("button", { name: "휴지통으로 옮기기" }).click();
  await expect(past.getByText("중요한 것")).toHaveCount(0);
  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  await page.getByRole("button", { name: "되살리기" }).click();
  await expect(page.getByText("비어 있습니다.")).toBeVisible();
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  await past.getByText("중요한 것").click();
  await expect(log(page)).toContainText("메아리: 첫 질문");
});

test("다른 프로그램이 대화에 이어 쓰면 알리고 다시 읽는다", async ({ page }) => {
  await openFolder(page);
  await say(page, "여기서");
  await expect(log(page)).toContainText("메아리: 여기서");
  await page.waitForTimeout(3500);
  const all = join(home, "agent", "sessions");
  const [folder] = readdirSync(all);
  const [file] = readdirSync(join(all, folder!));
  appendFileSync(join(all, folder!, file!), JSON.stringify({ type: "message", id: "x", message: { role: "user", content: "터미널에서" } }) + "\n");
  await expect(page.getByText("다른 프로그램이 이 대화에 이어 썼습니다", { exact: false })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "보내기" })).toBeDisabled();
  await page.getByRole("button", { name: "다시 읽기" }).click();
  await expect(log(page)).toContainText("터미널에서");
  await expect(page.getByLabel("메시지", { exact: true })).toBeEnabled();
});

test("무엇이든 찾아 하고, 화면 모양을 바꾸고, 새 폴더를 만든다", async ({ page }) => {
  await page.goto(url());
  await expect(page.getByRole("button", { name: "Pi 관리" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByLabel("찾을 것").fill("모양");
  await page.getByLabel("찾을 것").press("Enter");
  await page.getByRole("radio", { name: "어둡게" }).click();
  await page.getByRole("radio", { name: /터미널/ }).click();
  await page.getByRole("tab", { name: "일반" }).click();
  await page.getByRole("checkbox", { name: "Mate" }).uncheck();
  await expect(page.getByRole("radiogroup", { name: "작업 공간" }).getByRole("radio")).toHaveText(["Pi", "Agent"]);
  const background = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  expect(await background()).toBe("rgb(12, 18, 14)");
  await page.reload();
  await expect.poll(background).toBe("rgb(12, 18, 14)");

  await page.getByRole("button", { name: "폴더 열기" }).click();
  await expect(page.getByLabel("폴더 경로")).not.toHaveValue("");
  await page.getByLabel("폴더 경로").fill(home);
  await page.getByRole("button", { name: "이동" }).click();
  await expect(page.getByRole("button", { name: "run", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "새 폴더" }).click();
  await page.getByLabel("새 폴더 이름").fill("새 일");
  await page.getByRole("button", { name: "만들기", exact: true }).click();
  await expect(page.getByLabel("폴더 경로")).toHaveValue(join(home, "새 일"));
  await page.getByRole("button", { name: "이 폴더 열기" }).click();
  await expect(page.locator(".chat header")).toContainText("새 일");
});

test("모델과 생각 수준을 고르고, 사용량을 보인다", async ({ page }) => {
  await openFolder(page);
  await expect(page.getByRole("button", { name: "컨텍스트" })).toContainText("12% / 200k");
  await expect(page.getByText("$0.500")).toBeVisible();
  await page.getByLabel("생각 수준").selectOption({ label: "생각 높음" });
  await say(page, "/model");
  await page.getByLabel("모델 찾기").fill("둘");
  await page.getByLabel("모델 찾기").press("Enter");
  await expect(page.getByRole("button", { name: "모델 고르기" })).toContainText("모델 둘");
  await expect(page.getByLabel("생각 수준")).toHaveValue("high");
});

test("무엇이 컨텍스트를 차지하는지 보고, 남길 것을 적어 요약한다", async ({ page }) => {
  mkdirSync(join(home, "agent"), { recursive: true });
  writeFileSync(join(home, "agent", "settings.json"), JSON.stringify({ compaction: { reserveTokens: 50000 } }));
  await openFolder(page);
  await say(page, "가".repeat(400));
  await expect(log(page)).toContainText("메아리: 가");
  await settled(page);
  await page.getByRole("button", { name: "컨텍스트" }).click();
  const box = page.getByRole("dialog", { name: "컨텍스트" });
  await expect(box.getByRole("row", { name: "질문" })).toContainText("300");
  await expect(box.getByRole("row", { name: "남은 자리" })).toContainText("199k");
  await expect(box).toContainText("150k 토큰(75.0%)을 넘으면");
  await box.getByLabel("컨텍스트가 거의 차면").uncheck();
  await page.keyboard.press("Escape");
  await say(page, "/context");
  await expect(box.getByLabel("컨텍스트가 거의 차면")).not.toBeChecked();
  await box.getByLabel("요약에 꼭 남길 것").fill("바꾼 파일");
  await box.getByRole("button", { name: "지금 요약하기" }).click();
  await expect(box).toHaveCount(0);
  await expect(log(page)).toContainText("요약했습니다: 바꾼 파일");
});

test("지난 대화를 열어도 무엇이 컨텍스트를 차지하는지 본다", async ({ page }) => {
  await openFolder(page);
  await say(page, "가".repeat(400));
  await expect(log(page)).toContainText("메아리: 가");
  await settled(page);
  await page.getByRole("button", { name: "대화 닫기" }).first().click();
  await page.getByRole("region", { name: "지난 대화" }).getByRole("button", { name: /가가가/ }).click();
  await page.getByRole("button", { name: "컨텍스트" }).click();
  await expect(page.getByRole("dialog", { name: "컨텍스트" }).getByRole("row", { name: "질문" })).toContainText("300");
});

test("모델 목록이 늦게 와도, 그 전에 누른 Enter가 모델을 고른다", async ({ page }) => {
  await openFolder(page);
  const picked = page.getByRole("button", { name: "모델 고르기" });
  await expect(picked).toContainText("모델 하나");
  // The first answers are late: the models, and a state from before the choice.
  const late = new Map([["get_available_models", 1000], ["get_state", 3000]]);
  let stale: Promise<void> | undefined;
  await page.route("**/api/call/**", async (route) => {
    const type = [...late.keys()].find((t) => route.request().postData()?.includes(t));
    if (!type) return route.continue();
    const wait = late.get(type)!;
    late.delete(type);
    const response = await route.fetch();
    const answer = new Promise((done) => setTimeout(done, wait)).then(() => route.fulfill({ response }));
    if (type === "get_state") stale = answer;
    await answer;
  });
  await say(page, "/model");
  await page.getByLabel("모델 찾기").fill("둘");
  await page.getByLabel("모델 찾기").press("Enter");
  await expect(picked).toContainText("모델 둘");
  await expect.poll(() => stale !== undefined).toBe(true);
  await stale;
  await page.waitForTimeout(200);
  await expect(picked).toContainText("모델 둘");
});

test("Agent 작업 공간의 대화는 따로 있고, 실행하기 전에 묻는다", async ({ page }) => {
  await openFolder(page);
  await say(page, "하나");
  await expect(nav(page).getByRole("button", { name: /하나/ })).toBeVisible();
  await page.getByRole("radio", { name: "Agent" }).click();
  await expect(nav(page).getByRole("button", { name: /하나/ })).toHaveCount(0);
  await openFolder(page);
  await say(page, "승인");
  const asked = page.getByRole("group", { name: "승인 요청" });
  await expect(asked).toContainText("npm test");
  await asked.getByRole("button", { name: "항상 허용" }).click();
  await expect(log(page)).toContainText("답: 항상 허용: npm test*, agent");
  await page.getByRole("radio", { name: "Pi", exact: true }).click();
  await expect(log(page)).toContainText("메아리: 하나");
  await page.reload();
  await page.getByRole("radio", { name: "Agent" }).click();
  await expect(log(page)).toContainText("답: 항상 허용");
});

// Mate itself is tried with a real Pi in scripts/termux/test.sh; here only its pages.
test("Mate의 인박스를 처리하고, 비상 정지하고 푼다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const asked: [string, unknown[]][] = [];
  const now = {
    chat: { lines: [], pending: 0 },
    config: { paused: false },
    duties: [],
    inbox: [{ id: "i1", dutyId: "d", dutyName: "아침 정리", runId: "r", createdAt: 1, title: "볼 것", summary: "요약", severity: "info" }],
    runs: [],
    runner: { alive: true },
    lock: undefined as unknown,
  };
  await page.route("**/api/call/MateCall", async (route) => {
    const [, { name, args }] = route.request().postDataJSON();
    if (name !== "overview") asked.push([name, args]);
    if (name === "setInbox") now.inbox = [];
    if (name === "emergencyStop") now.lock = { at: 1, by: "app" };
    if (name === "emergencyUnlock") now.lock = undefined;
    await route.fulfill({ json: name === "overview" ? now : null });
  });
  await page.goto(url());
  await page.getByRole("radio", { name: "Mate" }).click();
  await nav(page).getByRole("button", { name: /인박스/ }).click();
  await expect(page.getByRole("article")).toContainText("볼 것");
  await page.getByRole("article").getByRole("button", { name: "확인함" }).click();
  await expect(page.getByRole("article")).toHaveCount(0);
  await page.getByRole("button", { name: "목록으로" }).click();
  await page.getByRole("button", { name: "비상 정지" }).click();
  await nav(page).getByRole("button", { name: /대화/ }).click();
  await page.getByLabel("확인 글").fill("잠금 해제");
  await page.getByRole("button", { name: "잠금 풀기" }).click();
  await expect(page.getByLabel("Mate에게 할 말")).toBeVisible();
  expect(asked.map(([name]) => name).slice(-2)).toEqual(["emergencyStop", "emergencyUnlock"]);
});

test("앞의 질문부터 다시 하고, 새 대화로 나눈다", async ({ page, context }) => {
  await openFolder(page);
  for (const text of ["하나", "둘"]) {
    await say(page, text);
    await expect(log(page)).toContainText(`메아리: ${text}`);
  }
  const second = await context.newPage();
  await second.goto(url());
  await nav(second).getByRole("button", { name: /하나/ }).click();
  await expect(log(second)).toContainText("메아리: 둘");

  await menu(page, "대화의 갈래");
  const tree = page.getByRole("dialog", { name: "대화의 갈래" });
  await tree.getByRole("button", { name: "둘", exact: true }).click();
  await tree.getByRole("button", { name: "이 질문부터 다시" }).click();
  await expect(page.getByLabel("메시지", { exact: true })).toHaveValue("둘");
  for (const p of [page, second]) {
    await expect(log(p)).not.toContainText("메아리: 둘");
    await expect(log(p)).toContainText("메아리: 하나");
  }
  await say(page, "셋");
  await expect(log(second)).toContainText("메아리: 셋");

  await say(page, "/tree");
  await tree.getByRole("button", { name: "셋", exact: true }).click();
  await tree.getByRole("button", { name: "여기서 새 대화로 나누기" }).click();
  await expect(log(page)).not.toContainText("메아리: 셋");
  await expect(page.getByRole("region", { name: "지난 대화" })).toContainText("하나"); // the one left
});

test("질문과 답을 지우고, 갈래를 남기지 않고 다시 묻는다", async ({ page }) => {
  await openFolder(page);
  for (const text of ["하나", "둘", "셋"]) {
    await say(page, text);
    await expect(log(page)).toContainText(`메아리: ${text}`);
  }
  await settled(page);
  const tree = page.getByRole("dialog", { name: "대화의 갈래" });
  await page.locator(".user", { hasText: "둘" }).hover();
  await page.locator(".user", { hasText: "둘" }).getByRole("button", { name: "질문 지우기·다시 묻기" }).click();
  await expect(tree.getByRole("button", { name: "둘", exact: true })).toHaveAttribute("aria-pressed", "true");
  await tree.getByRole("button", { name: "이 질문과 답만 지우기" }).click();
  await tree.getByRole("button", { name: "질문과 답 지우기" }).click();
  await expect(log(page)).toContainText("지우기 전의 대화는 휴지통에 있습니다");
  await expect(log(page)).not.toContainText("메아리: 둘");
  await expect(log(page)).toContainText("메아리: 셋");

  await say(page, "/tree");
  await tree.getByRole("button", { name: "셋", exact: true }).click();
  await tree.getByRole("button", { name: "이 질문부터 모두 지우고 다시 묻기" }).click();
  await tree.getByRole("button", { name: "여기부터 모두 지우기" }).click();
  await expect(page.getByLabel("메시지", { exact: true })).toHaveValue("셋");
  await say(page, "넷");
  await expect(log(page)).toContainText("메아리: 넷");
  await expect(log(page)).not.toContainText("메아리: 셋");
  expect(readdirSync(join(home, "session-trash")).filter((f) => f.endsWith(".jsonl"))).toHaveLength(2);
});

test("오른쪽 단추로 대화에서 찾는다", async ({ page }) => {
  await openFolder(page);
  await say(page, "안녕");
  await expect(log(page)).toContainText("메아리: 안녕");
  await page.locator(".assistant").getByText("메아리: 안녕").click({ button: "right" });
  await page.getByRole("menuitem", { name: "대화에서 찾기" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByLabel("찾을 말")).toBeFocused();
});

test("파일과 명령을 골라 넣고, 이미지를 보낸다", async ({ page }) => {
  mkdirSync(join(home, "src"));
  writeFileSync(join(home, "src", "한글 문서.md"), "");
  await openFolder(page);
  const box = page.getByLabel("메시지", { exact: true });
  await box.pressSequentially("읽어 @한글");
  await expect(page.getByRole("option", { name: "src/한글 문서.md" })).toBeVisible();
  await box.press("Enter");
  await expect(box).toHaveValue('읽어 "src/한글 문서.md" ');
  await box.fill("");
  await box.pressSequentially("/그림");
  await page.getByRole("option", { name: /skill:그림/ }).click();
  await expect(box).toHaveValue("/skill:그림 ");
  await expect(page.getByRole("listbox", { name: "명령" })).toHaveCount(0);

  await box.fill("이게 뭐야");
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  await page.getByRole("main").locator('input[type="file"]').setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(page.getByRole("button", { name: "이미지 1 빼기" })).toBeVisible();
  await box.press("Enter");
  await expect(log(page)).toContainText("메아리: 이게 뭐야 (이미지 1장)");
  await expect(log(page).getByAltText("보낸 이미지")).toBeVisible();
  await expect(page.getByRole("button", { name: "이미지 1 빼기" })).toHaveCount(0);
  await box.press("ArrowUp");
  await expect(box).toHaveValue("이게 뭐야");
});

test("Pi가 보낸 것을 보고, 문제를 가려서 알린다", async ({ page, context }) => {
  await context.route("https://github.com/**", (route) => route.fulfill({ body: "ok" }));
  await openFolder(page);
  await page.getByLabel("메시지", { exact: true }).fill("안녕");
  await page.getByLabel("메시지", { exact: true }).press("Enter");
  await expect(log(page)).toContainText("메아리: 안녕");
  await page.getByRole("button", { name: "대화 메뉴" }).click();
  await page.getByRole("menuitem", { name: /Pi가 보낸 것/ }).click();
  const events = page.getByRole("dialog", { name: "Pi가 보낸 것" });
  // What was sent before the box was opened is there too.
  await events.getByText("message_end", { exact: true }).first().click();
  await expect(events.locator("pre")).toContainText('"type": "message_end"');
  await events.getByRole("button", { name: /^message_end/ }).click();
  await expect(events.locator("pre")).toHaveCount(0);
  await events.getByRole("button", { name: "닫기" }).click();

  await (await settings(page, "일반")).getByRole("button", { name: "문제 알리기" }).click();
  await page.getByLabel("한 줄로").fill("안 됩니다");
  await page.getByLabel(/무엇을 했고/).fill("token=abcdef12345 을 넣었어요");
  await page.getByLabel(/프로그램 기록/).check();
  await page.getByRole("button", { name: "보낼 글 보기" }).click();
  const text = page.getByLabel("보낼 글");
  await expect(text).toHaveValue(/데몬 시작/);
  await expect(text).not.toHaveValue(/abcdef12345/);
  await text.fill("고친 글");
  const [github] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "GitHub에서 열기" }).click()]);
  await github.waitForURL(/github\.com/);
  const to = new URL(github.url());
  expect(to.pathname).toBe("/soulfactorx/pi-desktop-go/issues/new");
  expect(to.searchParams.get("title")).toBe("[버그] 안 됩니다");
  expect(to.searchParams.get("body")).toBe("고친 글");
});

test("Pi 확장이 든 폴더는 먼저 묻는다", async ({ page }) => {
  mkdirSync(join(home, ".pi", "extensions"), { recursive: true });
  await page.goto(url());
  await pickFolder(page);
  const dialog = page.getByRole("dialog", { name: "이 폴더를 믿을까요?" });
  await dialog.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "폴더 열기" })).toBeEnabled();
  await expect(log(page)).toHaveCount(0);
  await pickFolder(page);
  await dialog.getByRole("button", { name: "믿고 열기" }).click();
  await expect(page.getByLabel("메시지", { exact: true })).toBeEnabled();
});

test("터미널은 화면을 새로 고쳐도 이어진다", async ({ page }) => {
  test.skip(process.platform === "win32");
  await openFolder(page);
  await menu(page, "이 폴더에서 터미널");
  const screen = page.locator(".xterm-rows");
  await expect(screen).toBeVisible();
  await page.keyboard.type("echo a$((40+2))b 한글; pwd\n");
  await expect(screen).toContainText("a42b 한글");
  await expect(screen).toContainText(home);
  await page.reload();
  await page.getByRole("button", { name: "터미널", exact: true }).click();
  await expect(screen).toContainText("a42b 한글");
  await page.getByRole("tab").first().click();
  await page.locator(".screen").click();
  await page.keyboard.type("exit\n");
  await expect(screen).toContainText("끝났습니다");
  await page.getByRole("button", { name: "터미널 닫기" }).click();
  await expect(page.locator(".terminals")).toHaveCount(0);
});

test("작업 중인 대화는 묻고 닫는다", async ({ page }) => {
  await openFolder(page);
  await say(page, "세기");
  await expect(log(page)).toContainText("n2");
  await nav(page).getByRole("button", { name: "대화 닫기" }).click();
  await page.getByRole("button", { name: "계속 두기" }).click();
  await expect(log(page)).toContainText("n59");
  await nav(page).getByRole("button", { name: "대화 닫기" }).click();
  await expect(log(page)).toHaveCount(0);
});

test("푸시가 없는 브라우저에서는 화면이 스스로 알린다", async ({ page }) => {
  // The tests' browser shows no notices: note what it is told to show.
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
    const shown: string[] = [];
    Object.assign(window, { shown });
    ServiceWorkerRegistration.prototype.showNotification = async (title, options) => void shown.push(`${title}: ${options?.body}`);
  });
  await openFolder(page);
  await say(page, "세기");
  await expect(log(page)).toContainText("n2");
  await page.evaluate(() => Object.defineProperty(document, "hidden", { get: () => true }));
  await expect.poll(() => page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toEqual(["세기: 작업을 마쳤습니다"]);
});

test("보지 않는 동안 온 알림이 Pi, Agent, Mate 중 어디에 왔는지 보이고, 누르면 그곳이 열린다", async ({ page }) => {
  const list = page.getByRole("region", { name: "확인하지 않은 알림" });
  const space = (name: string) => page.getByRole("radio", { name });
  await openFolder(page);
  await say(page, "하나");
  await expect(log(page)).toContainText("메아리: 하나");
  await expect(list).toHaveCount(0);
  await space("Agent").click();
  await openFolder(page);
  await say(page, "세기");
  await expect(log(page)).toContainText("n2");
  await page.goto("about:blank"); // nobody looks when it ends
  const file = join(home, "unseen.json");
  await expect.poll(() => existsSync(file) && readFileSync(file, "utf8"), { timeout: 20_000 }).toContain("작업을 마쳤습니다");
  // Mate has no Pi here to do something with.
  const kept = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify([...kept, { id: "m", of: "m", host: "local", space: "mate", session: "", title: "새 제안: 정리", text: "임무", at: Date.now() }]));

  await page.goto(url());
  await space("Pi").click();
  await expect(list.getByRole("button", { name: /^Agent 세기/ })).toBeVisible();
  await expect(space("Agent")).toHaveText("Agent1");
  await expect(space("Mate")).toHaveText("Mate1");
  await expect(space("Pi")).toHaveText("Pi");
  await list.getByRole("button", { name: /^Mate 새 제안: 정리/ }).click();
  await expect(space("Mate")).toBeChecked();
  await expect(space("Mate")).toHaveText("Mate");
  await expect(nav(page).getByRole("button", { name: "인박스" })).toHaveAttribute("aria-current", "page");
  // Also when the conversation is opened in another way, once it was looked at.
  await space("Agent").click();
  await expect(log(page)).toContainText(counted);
  await expect(list).toBeVisible();
  await expect(list).toHaveCount(0);
  await expect.poll(() => readFileSync(file, "utf8")).toBe("[]");
});

test("알림을 켜면 서버가 푸시로 보내고, 누르면 그 대화가 열린다", async ({ page, context }) => {
  // The tests' browser allows no notices and has no push service: a
  // subscription as one would give it.
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
    PushManager.prototype.subscribe = async (o) => {
      const key = o!.applicationServerKey as Uint8Array;
      const keys = { auth: "MDEyMzQ1Njc4OWFiY2RlZg", p256dh: btoa(String.fromCharCode(...key)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_") };
      return { toJSON: () => ({ endpoint: "https://127.0.0.1:1/x", expirationTime: null, keys }) } as unknown as PushSubscription;
    };
  });
  const registered = context.waitForEvent("serviceworker");
  await openFolder(page);
  await say(page, "첫째");
  await expect(log(page)).toContainText("메아리: 첫째");
  await expect(() => expect(JSON.parse(readFileSync(join(home, "push.json"), "utf8")).subscriptions).toHaveLength(1)).toPass({ timeout: 5000 });
  const box = await settings(page, "알림");
  await box.getByRole("button", { name: "알림 시험" }).click();
  await expect(box.getByRole("alert")).toContainText("127.0.0.1:1"); // it was sent there, where nobody is
  // Turned off, it stays so when the page is loaded again.
  const wanted = box.getByRole("checkbox", { name: /알림 받기/ });
  await wanted.click();
  await expect(wanted).not.toBeChecked();
  await page.reload();
  await settings(page, "알림");
  await expect(wanted).not.toBeChecked();
  await expect(box.getByRole("button", { name: "알림 시험" })).toHaveCount(0);
  await wanted.click();
  await expect(wanted).toBeChecked();
  await box.getByRole("button", { name: "닫기" }).click();
  const first = (await sessions())[0]!.sessionId;

  const worker = await registered;
  await worker.evaluate(() => {
    const me = globalThis as unknown as { shown: string[]; registration: ServiceWorkerRegistration };
    me.shown = [];
    me.registration.showNotification = async (title, options) => void me.shown.push(`${title}: ${options?.body}`);
  });
  const cdp = await context.newCDPSession(page);
  const versions = new Promise<string>((found) => cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => e.registrations[0] && found(e.registrations[0].registrationId)));
  await cdp.send("ServiceWorker.enable");
  const data = JSON.stringify({ title: "첫째", text: "작업을 마쳤습니다", session: first });
  await cdp.send("ServiceWorker.deliverPushMessage", { origin: url().slice(0, -1), registrationId: await versions, data });
  await expect.poll(() => worker.evaluate(() => (globalThis as unknown as { shown: string[] }).shown)).toEqual(["첫째: 작업을 마쳤습니다"]);

  // Pressed while another conversation is shown.
  await openFolder(page);
  await expect(log(page)).not.toContainText("메아리: 첫째");
  await worker.evaluate((session) => {
    dispatchEvent(Object.assign(new Event("notificationclick"), { notification: { data: { host: "local", session }, close() {} }, waitUntil: (p: Promise<unknown>) => void p.catch(() => {}) }));
  }, first);
  await expect(log(page)).toContainText("메아리: 첫째");
});

test("새 버전을 누르면 바뀌고, 화면이 쓰던 글을 두고 새로 열린다", async ({ page }) => {
  let status: Record<string, string> = { version: "0.1.1", ready: "0.1.2" };
  await page.route("**/api/call/UpdateStatus", (route) => route.fulfill({ json: status }));
  await page.route("**/api/call/ApplyUpdate", (route) => {
    status = { version: "0.1.2" };
    return route.fulfill({ json: null });
  });
  await openFolder(page);
  await expect(page.locator("footer")).toContainText("앱 0.1.1");
  await page.getByLabel("메시지", { exact: true }).fill("쓰던 글");
  await page.getByRole("button", { name: "업데이트" }).click();
  await expect(page.locator("footer")).toContainText("앱 0.1.2");
  await expect(page.getByRole("button", { name: "업데이트" })).toHaveCount(0);
  await expect(page.getByLabel("메시지", { exact: true })).toHaveValue("쓰던 글");
});

test("버전을 누르면 새 버전을 찾아 받고 바로 바뀐다", async ({ page }) => {
  let status: Record<string, string> = { version: "0.1.1" };
  let answer = () => {};
  await page.route("**/api/call/UpdateStatus", (route) => route.fulfill({ json: status }));
  await page.route("**/api/call/CheckUpdate", async (route) => {
    await new Promise<void>((r) => (answer = r));
    await route.fulfill({ json: status });
  });
  await page.route("**/api/call/ApplyUpdate", (route) => {
    status = { version: "0.1.2" };
    return route.fulfill({ json: null });
  });
  await page.goto(url());
  const button = page.getByRole("button", { name: "앱 0.1.1" });
  const said = page.locator(".sidebar").getByRole("status");
  await button.click();
  await expect(said).toContainText("확인하는 중");
  await expect(button).toBeDisabled();
  answer();
  await expect(said).toContainText("가장 새 버전입니다");

  await button.click();
  status = { version: "0.1.1", fetching: "0.1.2" };
  await expect(said).toContainText("새 버전(0.1.2)을 받는 중");
  status = { version: "0.1.1", ready: "0.1.2" };
  answer();
  await expect(page.getByRole("button", { name: "앱 0.1.2" })).toBeEnabled();

  // This server is no release, and says so.
  await page.unroute("**/api/call/CheckUpdate");
  await page.getByRole("button", { name: "앱 0.1.2" }).click();
  await expect(page.getByRole("alert")).toContainText("스스로 업데이트하지 않습니다");
});

test("Pi가 없는 컴퓨터에서 화면만으로 설치하고, 로그인하고, 업데이트한다", async ({ page }) => {
  test.skip(process.platform === "win32");
  // The installer is Pi's own; what brings it is a stand-in.
  mkdirSync(join(home, "bin"));
  writeFileSync(join(home, "bin", "curl"), `#!/bin/sh\necho 'cp -r "${join(root, "e2e", "pi")}" "${join(home, "pi")}" && echo installed'\n`, { mode: 0o755 });
  const registry = createWebServer((_, answer) => answer.end('{"version":"1.1.0"}')).listen(0, "127.0.0.1");
  await once(registry, "listening");
  await stop();
  await start({ PI_DESKTOP_PI_CLI: join(home, "pi", "cli.mjs"), npm_config_registry: `http://127.0.0.1:${(registry.address() as AddressInfo).port}` });
  await page.goto(url());
  const guide = page.getByRole("region", { name: "시작하기" });
  await expect(guide).toContainText("pi.dev/install.sh");
  await guide.getByRole("button", { name: "Pi 설치" }).click();
  await expect(page.locator(".xterm-rows")).toContainText("installed");

  // Installed: signing in is next.
  const panel = page.getByRole("dialog", { name: "Pi 관리" });
  await panel.getByRole("region", { name: "구독 계정" }).getByRole("button", { name: "계정으로 로그인" }).click();
  await panel.getByRole("button", { name: "Device code" }).click();
  await expect(panel).toContainText("ABCD-1234");
  await panel.getByRole("button", { name: "취소" }).click();
  await panel.getByRole("button", { name: "계정으로 로그인" }).click();
  await panel.getByRole("button", { name: "Browser" }).click();
  await expect(panel).toContainText("https://example.com/login");
  await panel.getByLabel("Paste the URL").fill("http://localhost:1455/?code=1");
  await panel.getByRole("button", { name: "확인" }).click();
  await expect(panel.getByRole("region", { name: "지금 쓸 수 있음" })).toContainText("계정으로 로그인됨");
  await panel.getByRole("button", { name: "API 키" }).click();
  await expect(panel.getByLabel("Enter API key")).toHaveAttribute("type", "password");
  await panel.getByLabel("Enter API key").fill("sk-1");
  await panel.getByLabel("Enter API key").press("Enter");
  await expect(panel).toContainText("API 키 저장됨");
  await panel.getByRole("button", { name: "로그아웃" }).click();
  await expect(panel).not.toContainText("계정으로 로그인됨");
  expect(JSON.parse(readFileSync(join(home, "agent", "auth.json"), "utf8"))).toEqual({ keys: { type: "api_key", key: "sk-1" } });

  await panel.getByRole("tab", { name: "Pi" }).click();
  await panel.getByRole("button", { name: "Pi 업데이트" }).click();
  await expect(panel).toContainText("지금 버전이 가장 새것입니다");
  await panel.getByRole("button", { name: "백업" }).click();
  await expect(panel.getByRole("status")).toContainText("pi-agent-");
  // This Pi isn't npm's: it is left alone.
  await panel.getByRole("button", { name: "Pi 제거" }).click();
  await panel.getByRole("button", { name: "정말 제거" }).click();
  await expect(page.getByRole("alert")).toContainText("npm으로 설치한 Pi가 아니어서");
  await page.waitForTimeout(2500); // it stays until it was read
  await page.getByRole("alert").getByRole("button", { name: "지우기" }).click();
  await expect(page.locator("footer")).toContainText("Pi 1.1.0");
  await expect(guide).toHaveCount(0);
  await pickFolder(page);
  await say(page, "첫 대화");
  await expect(log(page)).toContainText("메아리: 첫 대화");
  registry.close();
});

test("내 서버와 설정을 고치고, 파일의 다른 것은 그대로 둔다", async ({ page }) => {
  const own = createWebServer((q, answer) => answer.writeHead(q.headers.authorization === "Bearer sk-own" ? 200 : 401).end('{"data":[{"id":"big"},{"id":"small"}]}')).listen(0, "127.0.0.1");
  await once(own, "listening");
  mkdirSync(join(home, "agent"));
  const file = (name: string) => join(home, "agent", name);
  const read = (name: string) => JSON.parse(readFileSync(file(name), "utf8"));
  writeFileSync(file("settings.json"), '{"theme":"dark","retry":{"maxRetries":2}}');
  await openFolder(page);
  await page.getByRole("button", { name: "Pi 관리" }).click();
  const panel = page.getByRole("dialog", { name: "Pi 관리" });

  await panel.getByRole("tab", { name: "내 모델" }).click();
  await panel.getByRole("button", { name: "그 밖의 OpenAI 호환 서버" }).click();
  await panel.getByLabel("이름", { exact: true }).fill("mine");
  await panel.getByLabel("주소").fill(`http://127.0.0.1:${(own.address() as AddressInfo).port}/v1/`);
  await panel.getByLabel("API 키").fill("sk-own");
  await panel.getByRole("button", { name: "서버에서 모델 불러오기" }).click();
  await expect(panel.getByRole("status")).toContainText("2개");
  await panel.getByRole("button", { name: "빼기" }).last().click();
  await panel.getByRole("button", { name: "저장" }).click();
  await expect(panel).toContainText("모델 1개");
  expect(read("models.json").providers.mine).toMatchObject({ api: "openai-completions", apiKey: "sk-own", models: [{ id: "big" }] });
  await panel.getByRole("button", { name: "고치기", exact: true }).click();
  await expect(panel.getByLabel("API 키")).toHaveValue(""); // it isn't shown again
  await panel.getByRole("button", { name: "취소" }).click();

  await panel.getByRole("tab", { name: "설정" }).click();
  await panel.getByLabel("일시적인 오류에 다시 시도하기").selectOption("끔");
  await expect.poll(() => read("settings.json")).toEqual({ theme: "dark", retry: { maxRetries: 2, enabled: false } });
  await expect(panel.getByLabel("다시 시도하는 횟수")).toHaveValue("2");
  await panel.getByLabel("다시 시도하는 횟수").fill("");
  await panel.getByLabel("다시 시도하는 횟수").press("Enter");
  await expect.poll(() => read("settings.json")).toEqual({ theme: "dark", retry: { enabled: false } });
  await panel.getByLabel("어디의 설정").selectOption(home);
  await panel.getByLabel("처음에 쓸 모델").selectOption("two");
  await expect.poll(() => existsSync(join(home, ".pi", "settings.json")) && JSON.parse(readFileSync(join(home, ".pi", "settings.json"), "utf8"))).toEqual({ defaultModel: "two", defaultProvider: "fake" });

  await panel.getByRole("button", { name: "파일 고치기" }).click();
  await panel.getByLabel("파일 내용").fill("{");
  await panel.getByRole("button", { name: "저장" }).click();
  await expect(panel.getByRole("alert")).toContainText("문법");
  await panel.getByLabel("파일 내용").fill('{"defaultModel":"one"}');
  await panel.getByRole("button", { name: "저장" }).click();
  await expect(panel.getByLabel("처음에 쓸 모델")).toContainText("one");
  own.close();
});

test("스킬을 만들고 끄고 지우고, 패키지를 찾아 설치한다", async ({ page }) => {
  const npm = createWebServer((q, answer) => {
    const search = { total: 1, objects: [{ package: { name: "pi-nice", version: "1.0.0", description: "좋은 도구", date: "2026-01-01T00:00:00Z", publisher: { username: "kim" } }, downloads: { monthly: 1234 } }] };
    const detail = { readme: "# 설명서", "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": { license: "MIT", pi: { extensions: ["./x.ts"] }, scripts: { postinstall: "x" } } } };
    answer.end(JSON.stringify(q.url!.startsWith("/-/v1/search") ? search : detail));
  }).listen(0, "127.0.0.1");
  await once(npm, "listening");
  await stop();
  await start({ npm_config_registry: `http://127.0.0.1:${(npm.address() as AddressInfo).port}` });
  await page.goto(url());
  await page.getByRole("button", { name: "Pi 관리" }).click();
  const panel = page.getByRole("dialog", { name: "Pi 관리" });
  await panel.getByRole("tab", { name: "확장·스킬" }).click();
  await panel.getByRole("button", { name: "새 스킬 만들기" }).click();
  await page.keyboard.press("Escape");
  await panel.getByRole("button", { name: "새 스킬 만들기" }).click();
  const naming = page.getByRole("dialog", { name: "이름" });
  await naming.getByRole("textbox").fill("review");
  await naming.getByRole("button", { name: "확인" }).click();
  await expect(panel.getByLabel("파일 내용")).toHaveValue(/name: review/);
  await panel.getByLabel("파일 내용").fill("---\nname: review\ndescription: 코드를 봅니다\n---\n");
  await panel.getByRole("button", { name: "저장" }).click();
  const skills = panel.getByRole("region", { name: "스킬" });
  await expect(skills).toContainText("코드를 봅니다");
  const file = join(home, "agent", "settings.json");
  const settings = () => existsSync(file) && JSON.parse(readFileSync(file, "utf8"));
  await skills.getByRole("checkbox").uncheck();
  await expect.poll(settings).toEqual({ skills: ["-skills/review/SKILL.md"] });
  await expect(skills.getByRole("checkbox")).not.toBeChecked();
  await skills.getByRole("button", { name: "지우기" }).click();
  await skills.getByRole("button", { name: "정말 지우기" }).click();
  await expect(skills.getByRole("checkbox")).toHaveCount(0);

  await panel.getByRole("tab", { name: "둘러보기" }).click();
  await panel.getByRole("button", { name: /pi-nice/ }).click();
  await expect(panel).toContainText("설명서");
  await expect(panel).toContainText("설치할 때 실행되는 스크립트도");
  await panel.getByRole("button", { name: "설치" }).click();
  await expect(panel.getByRole("region", { name: "패키지" })).toContainText("npm:pi-nice");
  expect(settings().packages).toEqual(["npm:pi-nice"]);
  npm.close();
});

test("파일을 올리고, 고치고, 옮기고, 지운다", async ({ page }) => {
  const work = join(home, "work");
  mkdirSync(join(work, "old"), { recursive: true });
  writeFileSync(join(work, "tsconfig.json"), "// 주석\n{}\n");
  await page.goto(url());
  await page.getByRole("button", { name: "파일", exact: true }).click();
  const box = page.getByRole("dialog", { name: "파일" });
  await expect(box.getByLabel("폴더 경로")).not.toHaveValue("");
  await box.getByLabel("폴더 경로").fill(work);
  await box.getByRole("button", { name: "이동" }).click();
  await expect(box.getByRole("listitem")).toHaveCount(2);

  await box.getByLabel("올릴 파일").setInputFiles({ name: "메모.txt", mimeType: "text/plain", buffer: Buffer.from("하나") });
  await expect(box.getByRole("status")).toContainText("1개를 올렸습니다");
  await box.getByRole("button", { name: /^메모\.txt(?! 메뉴)/ }).click();
  await page.getByLabel("파일 내용").fill("둘");
  await page.getByRole("button", { name: "저장" }).click();
  await expect.poll(() => readFileSync(join(work, "메모.txt"), "utf8")).toBe("둘");
  expect(existsSync(join(work, "메모.txt.bak"))).toBe(false);

  const dot = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  writeFileSync(join(work, "점.png"), Buffer.from(dot, "base64"));
  await box.getByRole("button", { name: "이동" }).click();
  await box.getByRole("button", { name: /^점\.png(?! 메뉴)/ }).click();
  await expect.poll(() => page.getByRole("img", { name: "점.png" }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1);
  await page.getByRole("dialog", { name: "점.png" }).getByRole("button", { name: "닫기" }).click();

  await box.getByLabel("메모.txt 고르기").check();
  await box.getByRole("button", { name: "옮기기" }).click();
  await box.getByRole("button", { name: /old/ }).first().click();
  await box.getByRole("button", { name: "여기에 두기" }).click();
  await expect(box.getByRole("listitem")).toContainText("메모.txt");
  expect(existsSync(join(work, "old", "메모.txt"))).toBe(true);

  await box.getByRole("button", { name: "메모.txt 메뉴" }).click();
  await box.getByRole("menuitem", { name: "지우기" }).click();
  await page.getByRole("dialog", { name: "지우기" }).getByRole("button", { name: "지우기" }).click();
  await expect(box).toContainText("빈 폴더입니다");
  expect(existsSync(join(work, "tsconfig.json"))).toBe(true);
  await box.getByRole("button", { name: "닫기" }).click();

  await page.getByRole("button", { name: "활동" }).click();
  await expect(page.getByRole("region", { name: "한 일" })).toContainText("파일 지우기");
});

test("작업 폴더의 git과 지침을 보인다", async ({ page }) => {
  const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: home });
  writeFileSync(join(home, "AGENTS.md"), "하나\n");
  git("init", "-q", "-b", "main");
  git("add", "AGENTS.md");
  git("commit", "-qm", "처음");
  writeFileSync(join(home, "AGENTS.md"), "둘\n");
  await openFolder(page);
  await page.getByRole("button", { name: "대화 메뉴" }).click();
  await page.getByRole("menuitem", { name: "작업 폴더" }).click();
  const box = page.getByRole("dialog", { name: "작업 폴더" });
  await expect(box.getByRole("region", { name: "git" })).toContainText("main");
  await box.getByRole("button", { name: /^AGENTS.md/ }).click();
  await expect(box.locator(".diff .added")).toHaveText(/둘/);
  await expect(box.getByRole("region", { name: "Pi가 읽는 지침" })).toContainText(join(home, "AGENTS.md"));
});

test("SDK로 코드를 돌리고, 글 파일을 붙이고, 확장을 저장하면 다시 읽는다", async ({ page }) => {
  await openFolder(page);
  await page.getByRole("button", { name: "Pi 관리" }).click();
  await page.getByRole("tab", { name: "SDK 실험" }).click();
  await page.getByLabel("코드").fill("console.log('답은', 6 * 7, typeof pi)");
  await page.getByRole("button", { name: "실행", exact: true }).click();
  await expect(page.locator(".xterm-rows")).toContainText("답은 42 object");
  await expect(page.getByRole("button", { name: "실행", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "닫기", exact: true }).click();

  // The conversation that is open hears of it.
  const general = await settings(page, "일반");
  await general.getByRole("checkbox", { name: /다음 말 제안/ }).check();
  await general.getByRole("button", { name: "닫기" }).click();
  await page.locator(".composer input[type=file]").setInputFiles({ name: "a.md", mimeType: "text/markdown", buffer: Buffer.from("붙인 글") });
  const box = page.getByLabel("메시지", { exact: true });
  await expect(box).toHaveValue(/a\.md:\n```\n붙인 글\n```/);
  await say(page, "고쳐줘");
  await page.getByRole("button", { name: "테스트도 돌려줘" }).click();
  await expect(box).toHaveValue("테스트도 돌려줘");

  await menu(page, "확장 개발 모드 켜기");
  await page.waitForTimeout(3000);
  mkdirSync(join(home, ".pi", "extensions"), { recursive: true });
  writeFileSync(join(home, ".pi", "extensions", "hey.ts"), "export default () => {}\n");
  await expect(log(page)).toContainText("메아리: /desktop:reload");
});

test("대화를 다른 폴더와 터미널의 Pi에서 이어 간다", async ({ page }) => {
  const there = join(home, "there");
  mkdirSync(there);
  await openFolder(page);
  await say(page, "옮길 말");
  await settled(page);

  await menu(page, "다른 폴더에서 이어 가기");
  await expect(page.getByLabel("폴더 경로")).not.toHaveValue("");
  await page.getByLabel("폴더 경로").fill(there);
  await page.getByRole("button", { name: "이 폴더 열기" }).click();
  await expect(page.locator(".chat .path")).toHaveText(there);
  await expect(log(page)).toContainText("옮길 말");

  await page.keyboard.press("Alt+ArrowDown");
  await expect(page.locator(".chat .path")).not.toHaveText(there);
  await page.keyboard.press("F2");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");

  const edge = page.getByRole("separator", { name: "목록 너비" });
  await edge.focus();
  await page.keyboard.press("ArrowRight");
  await expect(edge).toHaveAttribute("aria-valuenow", "284");

  await page.locator(".entry", { hasText: "there" }).getByRole("button").first().click();
  await expect(page.locator(".chat .path")).toHaveText(there);
  await say(page, "더 할 말");
  await settled(page);
  await menu(page, "터미널의 Pi로 이어 가기");
  await expect(page.locator(".terminals")).toContainText("이어진 대화");
  await expect(page.locator(".entry", { hasText: "there" }).getByLabel("대화 닫기")).toHaveCount(0);
});

test("SSH로 다른 컴퓨터의 Pi를 쓰고, 연결이 끊겨도 빠짐없이 이어진다", async ({ page }) => {
  test.skip(process.platform === "win32");
  // The other computer is another home on this one, and this its ssh.
  const far = mkdtempSync(join(tmpdir(), "far-"));
  mkdirSync(join(home, "bin"));
  writeFileSync(
    join(home, "bin", "ssh"),
    `#!/bin/sh
for last; do :; done
[ -e ${far}/key ] || { echo "me@pc: Permission denied (publickey)." >&2; exit 255; }
[ -e ${far}/down ] && { echo "ssh: connect to host pc port 22: Connection refused" >&2; exit 255; }
unset PI_DESKTOP_GO_HOME
HOME=${far} PI_CODING_AGENT_DIR=${far}/agent exec sh -c "$last"
`,
    { mode: 0o755 },
  );
  writeFileSync(join(home, "bin", "ssh-copy-id"), `#!/bin/sh\necho registered "$@"; touch ${far}/key\n`, { mode: 0o755 });

  await openFolder(page);
  await say(page, "여기 이야기");
  await page.getByRole("button", { name: "컴퓨터 추가와 관리" }).click();
  await page.getByLabel("접속할 곳").fill("-oProxyCommand=x");
  await page.getByRole("button", { name: "추가하고 연결" }).click();
  await expect(page.getByRole("dialog")).toContainText("user@192.168.0.10처럼");
  await page.getByLabel("접속할 곳").fill("me@pc");
  await page.getByLabel("이름 (선택)").fill("집 PC");
  await page.getByRole("button", { name: "추가하고 연결" }).click();

  // It has no key of this machine yet.
  await expect(page.getByRole("alert")).toContainText("키로 로그인할 수 없습니다");
  await page.getByRole("button", { name: "이 기기의 키 등록" }).click();
  await expect(page.locator(".xterm-rows")).toContainText("registered me@pc");
  await expect(nav(page)).toContainText("여기 이야기");
  await page.getByLabel("컴퓨터", { exact: true }).selectOption("집 PC");
  await expect(nav(page)).not.toContainText("여기 이야기");
  await expect(async () => {
    const again = page.getByRole("button", { name: "다시 연결" });
    if (await again.isVisible()) await again.click({ timeout: 1000 });
    await expect(page.getByText("폴더를 열면 대화가 시작됩니다")).toBeVisible({ timeout: 3000 });
  }).toPass();

  await page.getByRole("button", { name: "폴더 열기" }).click();
  await expect(page.getByLabel("폴더 경로")).not.toHaveValue("");
  await page.getByLabel("폴더 경로").fill(far);
  await page.getByRole("button", { name: "이 폴더 열기" }).click();
  await say(page, "세기");
  await expect(log(page)).toContainText("n2");
  // The line breaks in the middle of an answer, which goes on over there.
  writeFileSync(join(far, "down"), "");
  spawnSync("pkill", ["-f", `${far}/.*pi-desktop-host connect`]);
  await expect(page.getByRole("alert")).toContainText("닿지 못했습니다");
  await page.waitForTimeout(1000);
  rmSync(join(far, "down"));
  await page.getByRole("button", { name: "다시 연결" }).click();
  await expect(log(page)).toContainText(counted, { timeout: 15_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);

  // The terminal is over there too.
  await menu(page, "이 폴더에서 터미널");
  await expect(page.locator(".xterm-rows")).toContainText(/[$#]/);
  await page.keyboard.type("echo at-$HOME\n");
  await expect(page.locator(".xterm-rows")).toContainText(`at-${far}`);
  await page.getByRole("button", { name: "터미널 닫기" }).click();
  await nav(page).getByRole("button", { name: "대화 닫기" }).click();

  // What this machine has of Pi's is copied there, but for its keys.
  const [mine, theirs] = [join(home, "agent"), join(far, "agent")];
  mkdirSync(join(mine, "skills", "review"), { recursive: true });
  writeFileSync(join(mine, "skills", "review", "SKILL.md"), "검토");
  writeFileSync(join(mine, "settings.json"), '{"theme":"dark"}');
  writeFileSync(join(mine, "models.json"), '{"providers":{"own":{"baseUrl":"http://x","apiKey":"sk-secret"}}}');
  await page.getByRole("button", { name: "Pi 관리" }).click();
  const panel = page.getByRole("dialog", { name: "Pi 관리" });
  await panel.getByRole("tab", { name: "복사" }).click();
  await panel.getByLabel("방향").selectOption("여기로 가져오기");
  await expect(panel.getByRole("checkbox")).toHaveCount(3);
  await panel.getByRole("button", { name: "모두 고르기" }).click();
  await panel.getByRole("button", { name: "3가지 복사" }).click();
  await expect(panel).toContainText("모두 같습니다");
  expect(readFileSync(join(theirs, "skills", "review", "SKILL.md"), "utf8")).toBe("검토");
  expect(JSON.parse(readFileSync(join(theirs, "settings.json"), "utf8"))).toEqual({ theme: "dark" });
  writeFileSync(join(theirs, "skills", "review", "SKILL.md"), "고친 검토");
  await panel.getByRole("tab", { name: "확장·스킬" }).click();
  await expect(panel.getByRole("region", { name: "스킬" })).toContainText("이 기기에서 복사함 · 여기서 고침");
  expect(JSON.parse(readFileSync(join(theirs, "models.json"), "utf8"))).toEqual({ providers: { own: { baseUrl: "http://x" } } });
  await panel.getByRole("button", { name: "닫기" }).click();
  await page.getByRole("button", { name: "컴퓨터 추가와 관리" }).click();
  await page.getByRole("button", { name: "집 PC 빼기" }).click();
  await expect(nav(page)).toContainText("여기 이야기");
  spawnSync("pkill", ["-f", `${far}/.*pi-desktop-host`]);
  rmSync(far, { recursive: true, force: true, maxRetries: 5 });
});

test("다른 기기의 브라우저는 비밀번호로 들어오고, 보기 전용은 보기만 한다", async ({ page, browser }) => {
  await openFolder(page);
  await say(page, "여기 이야기");
  await settings(page, "다른 기기에서 접속");
  const box = page.getByRole("dialog");
  await box.getByRole("button", { name: "접속 켜기" }).click();
  const made = box.getByRole("status").locator("code");
  const password = await made.innerText();
  await expect(box).toContainText(/https:\/\/[\d.]+:\d+/);
  const { port: open } = JSON.parse(readFileSync(join(home, "access.json"), "utf8")) as { port: number };

  const visit = async () => {
    const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
    await page.goto(`https://127.0.0.1:${open}/`);
    return page;
  };
  const enter = async (page: Page, password: string) => {
    await page.getByLabel("비밀번호").fill(password);
    await page.getByRole("button", { name: "들어가기" }).click();
  };
  const other = await visit();
  await enter(other, "wrong");
  await expect(other.getByRole("alert")).toContainText("비밀번호가 다릅니다");
  await enter(other, password);
  await nav(other).getByText("여기 이야기").click();
  await say(other, "세기");
  await expect(log(page)).toContainText(counted, { timeout: 15_000 });
  await expect(log(other)).toContainText(counted);
  await expect((await settings(other, "일반")).getByRole("button", { name: "로그아웃" })).toBeVisible();
  await expect(other.getByRole("tab", { name: "다른 기기에서 접속" })).toHaveCount(0);
  await other.keyboard.press("Escape");

  await box.getByRole("button", { name: "보기 전용 비밀번호 만들기" }).click();
  await expect(made).not.toHaveText(password);
  const viewer = await visit();
  await enter(viewer, await made.innerText());
  await nav(viewer).getByText("여기 이야기").click();
  await expect(log(viewer)).toContainText(counted);
  await expect(viewer.getByRole("button", { name: "폴더 열기" })).toHaveCount(0);
  await expect(viewer.getByLabel("메시지", { exact: true })).toHaveCount(0);
  await expect(viewer.getByRole("alert")).toHaveCount(0);

  // The server starts again: they stay in. A new password: they don't.
  await stop();
  await start();
  await expect(async () => {
    await say(other, "또");
    await expect(log(other)).toContainText("또", { timeout: 1000 });
  }).toPass();
  await page.reload();
  await settings(page, "다른 기기에서 접속");
  await box.getByRole("button", { name: "비밀번호 새로 만들기", exact: true }).click();
  await expect(other.getByLabel("비밀번호")).toBeVisible();
  await expect(nav(viewer)).toContainText("여기 이야기");
  await box.getByRole("button", { name: "접속 끄기" }).click();
  await expect(box.getByRole("button", { name: "접속 켜기" })).toBeVisible();
  await expect(fetch(`http://127.0.0.1:${open}/`)).rejects.toThrow();
  await other.context().close();
  await viewer.context().close();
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
  await expect(page.getByRole("button", { name: "대화 닫기" })).toHaveCSS("opacity", "1");
  await expect(log(page)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

  await nav(page).getByRole("button", { name: /하나 둘/ }).tap();
  await menu(page, "이 폴더에서 터미널");
  // Written straight into it, as a phone's keyboard does: Hangul is composed.
  const typing = page.getByLabel("터미널 입력");
  await expect(typing).toBeFocused();
  const screen = page.locator(".xterm-rows");
  const keyboard = await phone.newCDPSession(page);
  const compose = async (...steps: string[]) => {
    for (const text of steps) await keyboard.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    await keyboard.send("Input.insertText", { text: steps.at(-1)! });
  };
  await expect(screen).toContainText(/[$#]/);
  await expect(screen.locator(".xterm-cursor-block")).toBeVisible();
  await compose("e", "ech", "echo");
  await expect(screen).toHaveText(/^[^$#]*[$#] echo\s*$/); // that alone, and no line before it
  await page.keyboard.insertText(" b$((40+2))x");
  await page.keyboard.press("Backspace");
  await compose("ㅎ", "하", "한");
  await compose("ㄱ", "그", "글");
  await page.keyboard.press("Enter");
  await expect(screen).toContainText("b42한글");
  await page.keyboard.insertText("q");
  await page.keyboard.press("Backspace");
  await page.keyboard.insertText("sleep 100\n");
  await page.getByRole("button", { name: "^C" }).tap();
  await expect(typing).toBeFocused(); // the keyboard stays
  await page.keyboard.insertText("sleep 100\n");
  await page.getByRole("button", { name: "Ctrl", exact: true }).tap();
  await page.keyboard.insertText("c");
  await page.locator(".screen").tap();
  await page.keyboard.insertText("echo c$((40+2))\n");
  await expect(screen).toContainText("c42");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await page.getByRole("button", { name: "터미널 숨기기" }).tap();
  await expect(page.getByLabel("메시지", { exact: true })).toBeVisible();
  await phone.close();
});
