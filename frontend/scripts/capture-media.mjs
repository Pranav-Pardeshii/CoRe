import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ASSETS_DIR = path.resolve(__dirname, "../../docs/assets");
const BASE_URL = (process.env.CAPTURE_FRONTEND_URL ?? "http://localhost:5173").replace(/\/+$/, "");

const SMART_QUERY_TEXT = "96.5 percentile, OBC male from Pune, CS or IT";
const SMART_QUERY_MOCK = {
  parsed: {
    percentile: 96.5,
    categories: ["GOBCS", "GOBCH"],
    branches: ["Computer Engineering", "Information Technology"],
    division: "Pune Division",
    level: null,
    institute_type: null,
    search: null,
    sort_by: "max_cutoff_desc",
  },
  clarifications: ["Showing both Home University (GOBCH) and State Level (GOBCS) OBC seats."],
  source: "ai",
  raw_matched_fields: ["percentile", "categories", "branches", "division"],
};

async function launchBrowser() {
  const attempts = [
    { headless: true },
    { headless: true, channel: "chrome" },
    { headless: true, channel: "msedge" },
  ];
  let lastErr;
  for (const opts of attempts) {
    try {
      return await chromium.launch(opts);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function mockSmartSearch(page) {
  // Intercept /ai/parse-query so media capture does not consume live Groq daily quota.
  await page.route("**/ai/parse-query", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(SMART_QUERY_MOCK),
    });
  });
}

async function waitForExplorerLoaded(page, isMobile = false) {
  await page.waitForFunction(() => document.fonts.ready.then(() => true));
  await page
    .locator('[aria-busy="true"]')
    .waitFor({ state: "detached", timeout: 15_000 })
    .catch(() => {});
  await page
    .getByText("Updating…", { exact: true })
    .waitFor({ state: "detached", timeout: 15_000 })
    .catch(() => {});
  if (isMobile) {
    await page.locator("section[aria-label='Eligible colleges'] article").first().waitFor({
      state: "visible",
      timeout: 15_000,
    });
  } else {
    await page.locator("section[aria-label='Eligible colleges'] tbody tr").first().waitFor({
      state: "visible",
      timeout: 15_000,
    });
  }
  await page.waitForTimeout(350);
}

async function runSmartSearch(page, isMobile = false) {
  const input = page.getByRole("textbox", { name: /Smart Search/i });
  await input.fill(SMART_QUERY_TEXT);
  const responsePromise = page.waitForResponse(
    (res) =>
      res.url().includes("/recommender/") &&
      res.url().includes("division=Pune") &&
      res.status() === 200,
    { timeout: 15_000 },
  );
  await page.getByRole("button", { name: /^Search$/i }).click();
  await responsePromise;
  await page.getByText(/Showing both Home University \(GOBCH\) and State Level \(GOBCS\)/i).waitFor({
    state: "visible",
    timeout: 15_000,
  });
  await waitForExplorerLoaded(page, isMobile);
}

async function waitForTrendsChart(page) {
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: 15_000 });
  await dialog
    .locator('[aria-busy="true"]')
    .waitFor({ state: "detached", timeout: 15_000 })
    .catch(() => {});
  await dialog.locator('svg[role="img"]').first().waitFor({ state: "visible", timeout: 15_000 });
  await dialog.locator("table tbody tr").first().waitFor({ state: "visible", timeout: 15_000 });
  await page.waitForTimeout(350);
}

function buildGifFromVideo(videoPath, tempDir, gifPath, trimStartSeconds = 0) {
  const palettePath = path.join(tempDir, "_palette.png");
  const trimPrefix =
    trimStartSeconds > 0 ? `trim=start=${trimStartSeconds.toFixed(2)},` : "";
  const attempts = [
    { width: 960, fps: 10, colors: 96, speedFactor: 0.65 },
    { width: 880, fps: 10, colors: 80, speedFactor: 0.6 },
    { width: 800, fps: 9, colors: 64, speedFactor: 0.55 },
  ];

  for (const { width, fps, colors, speedFactor } of attempts) {
    const chain = `${trimPrefix}setpts=${speedFactor}*(PTS-STARTPTS),fps=${fps},scale=${width}:-1:flags=lanczos`;
    const vfPalette = `${chain},palettegen=max_colors=${colors}:stats_mode=diff`;
    const vfUse = `${chain}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`;

    execFileSync("ffmpeg", ["-y", "-i", videoPath, "-vf", vfPalette, palettePath], {
      stdio: "ignore",
    });
    execFileSync(
      "ffmpeg",
      ["-y", "-i", videoPath, "-i", palettePath, "-lavfi", vfUse, "-loop", "0", gifPath],
      { stdio: "ignore" },
    );

    const sizeBytes = fs.statSync(gifPath).size;
    if (sizeBytes < 3.0 * 1024 * 1024) {
      return sizeBytes;
    }
  }

  return fs.statSync(gifPath).size;
}

async function main() {
  const onlyGif = process.env.ONLY_GIF === "1";
  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  const browser = await launchBrowser();

  try {
    if (!onlyGif) {
      // 1. Desktop Explorer (1440x900) — unified Smart Search card + decoded chips + rows above fold
      const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await desktopCtx.newPage();
      await mockSmartSearch(page);

      await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
      await waitForExplorerLoaded(page, false);
      await runSmartSearch(page);
      await page.screenshot({ path: path.join(ASSETS_DIR, "explorer-desktop.png") });
      console.log("Captured explorer-desktop.png");

      // 2. Expanded Filters Panel (1440x900) — Edit filters + open Seat Category multi-select
      await page.getByRole("button", { name: /Edit filters/i }).click();
      await page.waitForTimeout(200);
      await page.getByRole("button", { name: /Seat Category/i }).click();
      await page.getByRole("listbox", { name: /Seat Category/i }).waitFor({ state: "visible" });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(ASSETS_DIR, "explorer-filters.png") });
      console.log("Captured explorer-filters.png");

      // Close dropdown and collapse Edit filters
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      await page.getByRole("button", { name: /Edit filters/i }).click();
      await page.waitForTimeout(200);

      // 3. Cutoff History Trends Drawer (1440x900) — MMCOE Pune CS (GOBCS: 3 yrs SL, Safe margin)
      const tableBody = page.locator("section[aria-label='Eligible colleges'] table tbody");
      const mmcoeRow = tableBody.locator("tr", { hasText: "0615624510" });
      await mmcoeRow.waitFor({ state: "visible", timeout: 15_000 });
      await mmcoeRow.getByRole("button", { name: "Cutoff History", exact: true }).click();
      await waitForTrendsChart(page);
      await page.screenshot({ path: path.join(ASSETS_DIR, "trends-drawer.png") });
      console.log("Captured trends-drawer.png");
      await page.getByRole("button", { name: /Close cutoff history/i }).click();
      await page.waitForTimeout(250);

      // 4. Side-by-Side Compare Drawer (1440x900) — 3 overlapping Pune CS colleges
      for (const code of ["0682224510", "0675424510", "0615624510"]) {
        const row = tableBody.locator("tr", { hasText: code });
        await row.getByRole("button", { name: "Compare", exact: true }).click();
        await page.waitForTimeout(150);
      }
      await page.getByRole("button", { name: /Compare Side-by-Side/i }).click();
      await waitForTrendsChart(page);
      await page.screenshot({ path: path.join(ASSETS_DIR, "compare-drawer.png") });
      console.log("Captured compare-drawer.png");
      await page.getByRole("button", { name: /Close comparison/i }).click();
      await page.waitForTimeout(250);

      // 5. Populated Guest Option Form Shortlist (1440x900)
      for (let i = 0; i < 5; i += 1) {
        await tableBody.getByRole("button", { name: "Save", exact: true }).first().click();
        await page.waitForTimeout(120);
      }
      await page.getByRole("button", { name: /My Shortlist/i }).click();
      await page.locator("section[aria-label='My CAP Option Form Shortlist'] ol li").first().waitFor({
        state: "visible",
        timeout: 10_000,
      });
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(ASSETS_DIR, "shortlist-desktop.png") });
      console.log("Captured shortlist-desktop.png");
      await desktopCtx.close();

      // 6. Mobile Explorer (390x844, 2x DPR)
      const mobileCtx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
      });
      const mobilePage = await mobileCtx.newPage();
      await mockSmartSearch(mobilePage);
      await mobilePage.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
      await waitForExplorerLoaded(mobilePage, true);
      await runSmartSearch(mobilePage, true);
      await mobilePage.waitForTimeout(250);
      await mobilePage.screenshot({ path: path.join(ASSETS_DIR, "explorer-mobile.png") });
      console.log("Captured explorer-mobile.png");
      await mobileCtx.close();
    }

    // 7. Compact Demo GIF (1280x720) — starts cleanly on loaded Explorer (blank start trimmed via ffmpeg -ss)
    const tempVideoDir = path.join(ASSETS_DIR, "_tmp_video");
    fs.rmSync(tempVideoDir, { recursive: true, force: true });
    fs.mkdirSync(tempVideoDir, { recursive: true });

    const gifCtx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: tempVideoDir, size: { width: 1280, height: 720 } },
    });
    const recordStartMs = Date.now();
    const gPage = await gifCtx.newPage();
    await mockSmartSearch(gPage);

    await gPage.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
    await waitForExplorerLoaded(gPage, false);
    const trimStartSeconds = Math.max(0, (Date.now() - recordStartMs) / 1000);
    await gPage.waitForTimeout(450);

    // Run Smart Search
    await gPage.getByRole("textbox", { name: /Smart Search/i }).fill(SMART_QUERY_TEXT);
    await gPage.waitForTimeout(300);
    const gResponsePromise = gPage.waitForResponse(
      (res) =>
        res.url().includes("/recommender/") &&
        res.url().includes("division=Pune") &&
        res.status() === 200,
      { timeout: 15_000 },
    );
    await gPage.getByRole("button", { name: /^Search$/i }).click();
    await gResponsePromise;
    await gPage
      .getByText(/Showing both Home University \(GOBCH\) and State Level \(GOBCS\)/i)
      .waitFor({ state: "visible", timeout: 15_000 });
    await waitForExplorerLoaded(gPage, false);
    await gPage.waitForTimeout(900);

    // Open Cutoff History drawer on MMCOE (0615624510) and switch Category tab GOBCS -> GOBCH
    const gTableBody = gPage.locator("section[aria-label='Eligible colleges'] table tbody");
    const gMmcoeRow = gTableBody.locator("tr", { hasText: "0615624510" });
    await gMmcoeRow.getByRole("button", { name: "Cutoff History", exact: true }).click();
    await waitForTrendsChart(gPage);
    await gPage.waitForTimeout(1050);

    await gPage.getByRole("tab", { name: /GOBCH · OBC Home Univ\./i }).click();
    await waitForTrendsChart(gPage);
    await gPage.waitForTimeout(950);

    await gPage.getByRole("button", { name: /Close cutoff history/i }).click();
    await gPage.waitForTimeout(250);

    // Save 3 choices and open My Shortlist
    for (let i = 0; i < 3; i += 1) {
      await gTableBody.getByRole("button", { name: "Save", exact: true }).first().click();
      await gPage.waitForTimeout(200);
    }
    await gPage.getByRole("button", { name: /My Shortlist/i }).click();
    await gPage.locator("section[aria-label='My CAP Option Form Shortlist'] ol li").first().waitFor({
      state: "visible",
      timeout: 10_000,
    });
    await gPage.waitForTimeout(1000);

    const videoFile = await gPage.video().path();
    await gifCtx.close();

    try {
      const gifPath = path.join(ASSETS_DIR, "demo.gif");
      const gifBytes = buildGifFromVideo(videoFile, tempVideoDir, gifPath, trimStartSeconds);
      console.log(
        `Generated demo.gif (${(gifBytes / (1024 * 1024)).toFixed(2)} MB, trimmed ${trimStartSeconds.toFixed(2)}s)`,
      );
    } finally {
      fs.rmSync(tempVideoDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(path.join(ASSETS_DIR, "_tmp_video"), { recursive: true, force: true });
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
