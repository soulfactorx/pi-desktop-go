import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: { viewport: { width: 1100, height: 720 }, locale: "ko-KR", screenshot: "only-on-failure" },
});
