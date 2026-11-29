import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ASSETS_DIR = path.resolve(__dirname, "../../docs/assets");
const BASE_URL = (process.env.CAPTURE_FRONTEND_URL ?? "http://localhost:5173").replace(/\/+$/, "");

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

async function waitForExplorerLoaded(page, isMobile = false) {
  await page.waitForFunction(() => document.fonts.ready.then(() => true));
  await page.locator('[aria-busy="true"]').waitFor({ state: "detached", timeout: 15_000 }).catch(() => {});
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

async function waitForTrendsChart(page) {
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: 15_000 });
  await dialog.locator('[aria-busy="true"]').waitFor({ state: "detached", timeout: 15_000 }).catch(() => {});
  await dialog.locator('svg[role="img"]').first().waitFor({ state: "visible", timeout: 15_000 });
  await dialog.locator("table tbody tr").first().waitFor({ state: "visible", timeout: 15_000 });
  await page.waitForTimeout(350);
}

function buildGifFromVideo(videoPath, tempDir, gifPath) {
  const palettePath = path.join(tempDir, "_palette.png");
  const widths = [1080, 960, 840];

  for (const width of widths) {
    const vfPalette = `fps=10,scale=${width}:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff`;
    const vfUse = `fps=10,scale=${width}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`;

    execFileSync("ffmpeg", ["-y", "-i", videoPath, "-vf", vfPalette, palettePath], {
      stdio: "ignore",
    });
    execFileSync(
      "ffmpeg",
      ["-y", "-i", videoPath, "-i", palettePath, "-lavfi", vfUse, "-loop", "0", gifPath],
      { stdio: "ignore" },
    );

    const sizeBytes = fs.statSync(gifPath).size;
    if (sizeBytes < 4 * 1024 * 1024) {
      return sizeBytes;
    }
  }

  return fs.statSync(gifPath).size;
}

async function main() {
  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  const browser = await launchBrowser();

  try {
    // 1. Desktop Explorer + Guest Shortlist (1440x900)
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await desktopCtx.newPage();

    await page.goto(
      `${BASE_URL}/?percentile=98.5000000&category=GOPENS&branch=All&division=All&page=1&page_size=10`,
      { waitUntil: "networkidle" },
    );
    await waitForExplorerLoaded(page, false);
    await page.screenshot({ path: path.join(ASSETS_DIR, "explorer-desktop.png") });
    console.log("Captured explorer-desktop.png");

    // 2. Side-by-Side Compare Drawer (1440x900)
    const tableBody = page.locator("section[aria-label='Eligible colleges'] table tbody");
    const compareButtons = tableBody.getByRole("button", { name: "Compare", exact: true });
    await compareButtons.nth(0).click();
    await page.waitForTimeout(200);
    await compareButtons.nth(0).click();
    await page.waitForTimeout(250);
    await page.getByRole("button", { name: /Compare Side-by-Side/i }).click();
    await waitForTrendsChart(page);
    await page.screenshot({ path: path.join(ASSETS_DIR, "compare-drawer.png") });
    console.log("Captured compare-drawer.png");
    await page.getByRole("button", { name: /Close comparison/i }).click();
    await page.waitForTimeout(250);

    // 3. Save 5 distinct colleges as guest (exact "Save" match so Saved #N isn't toggled off)
    for (let i = 0; i < 5; i += 1) {
      await tableBody.getByRole("button", { name: "Save", exact: true }).first().click();
      await page.waitForTimeout(150);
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

    // 4. Trends Drawer (1440x900) on a rich 4-year x 4-round college (WCE Sangli Electrical, 13 nodes)
    const trendsCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const trendsPage = await trendsCtx.newPage();
    await trendsPage.goto(
      `${BASE_URL}/?percentile=98.5000000&category=GOPENS&branch=All&division=All&page=1&page_size=20`,
      { waitUntil: "networkidle" },
    );
    await waitForExplorerLoaded(trendsPage, false);
    await trendsPage
      .locator("section[aria-label='Eligible colleges'] table tbody tr", { hasText: "0600729310" })
      .getByRole("button", { name: "Cutoff History", exact: true })
      .click();
    await waitForTrendsChart(trendsPage);
    await trendsPage.screenshot({ path: path.join(ASSETS_DIR, "trends-drawer.png") });
    console.log("Captured trends-drawer.png");
    await trendsCtx.close();

    // 5. Mobile Explorer (390x844, 2x scale) — scroll cleanly to Results Ledger without clipping FilterBar
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(
      `${BASE_URL}/?percentile=98.5000000&category=GOPENS&branch=All&division=All&page=1&page_size=10`,
      { waitUntil: "networkidle" },
    );
    await waitForExplorerLoaded(mobilePage, true);
    await mobilePage.evaluate(() => {
      const ledger = document.querySelector("section[aria-label='Eligible colleges']");
      if (ledger) {
        const y = ledger.getBoundingClientRect().top + window.scrollY - 68;
        window.scrollTo({ top: Math.max(0, y), behavior: "instant" });
      }
    });
    await mobilePage.waitForTimeout(250);
    await mobilePage.screenshot({ path: path.join(ASSETS_DIR, "explorer-mobile.png") });
    console.log("Captured explorer-mobile.png");
    await mobileCtx.close();

    // 6. Smooth 10 FPS Demo GIF (1280x720) recorded natively via Playwright recordVideo + ffmpeg
    const tempVideoDir = path.join(ASSETS_DIR, "_tmp_video");
    fs.rmSync(tempVideoDir, { recursive: true, force: true });
    fs.mkdirSync(tempVideoDir, { recursive: true });

    const gifCtx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: tempVideoDir, size: { width: 1280, height: 720 } },
    });
    const gPage = await gifCtx.newPage();

    await gPage.goto(
      `${BASE_URL}/?percentile=98.5000000&category=GOPENS&branch=All&division=All&page=1&page_size=10`,
      { waitUntil: "networkidle" },
    );
    await waitForExplorerLoaded(gPage, false);
    await gPage.waitForTimeout(1000);

    // Filter Institute Type -> Autonomous
    await gPage.getByLabel("Institute Type").selectOption("Autonomous");
    await gPage.waitForTimeout(450);
    await gPage.getByRole("button", { name: /Find Colleges/i }).click();
    await waitForExplorerLoaded(gPage, false);
    await gPage.waitForTimeout(1000);

    // Select 2 colleges to compare side-by-side
    const gTableBody = gPage.locator("section[aria-label='Eligible colleges'] table tbody");
    await gTableBody.getByRole("button", { name: "Compare", exact: true }).nth(0).click();
    await gPage.waitForTimeout(450);
    await gTableBody.getByRole("button", { name: "Compare", exact: true }).nth(0).click();
    await gPage.waitForTimeout(600);
    await gPage.getByRole("button", { name: /Compare Side-by-Side/i }).click();
    await waitForTrendsChart(gPage);
    await gPage.waitForTimeout(1800);
    await gPage.getByRole("button", { name: /Close comparison/i }).click();
    await gPage.waitForTimeout(450);

    // Save 3 colleges from Explorer results
    for (let i = 0; i < 3; i += 1) {
      await gTableBody.getByRole("button", { name: "Save", exact: true }).first().click();
      await gPage.waitForTimeout(450);
    }

    // Open My Shortlist & reorder using quick-jump Position #3 -> #1
    await gPage.getByRole("button", { name: /My Shortlist/i }).click();
    await gPage.locator("section[aria-label='My CAP Option Form Shortlist'] ol li").first().waitFor({
      state: "visible",
      timeout: 10_000,
    });
    await gPage.waitForTimeout(900);

    await gPage
      .locator("section[aria-label='My CAP Option Form Shortlist']")
      .getByRole("button", { name: /Preference #3/i })
      .click();
    await gPage.waitForTimeout(400);
    const jumpInput = gPage.locator(
      "section[aria-label='My CAP Option Form Shortlist'] input[type='number']",
    );
    await jumpInput.fill("1");
    await gPage.waitForTimeout(400);
    await gPage
      .locator("section[aria-label='My CAP Option Form Shortlist']")
      .getByRole("button", { name: "Go", exact: true })
      .click();
    await gPage.waitForTimeout(1500);

    const videoFile = await gPage.video().path();
    await gifCtx.close();

    try {
      const gifPath = path.join(ASSETS_DIR, "demo.gif");
      const gifBytes = buildGifFromVideo(videoFile, tempVideoDir, gifPath);
      console.log(`Generated demo.gif (${(gifBytes / (1024 * 1024)).toFixed(2)} MB)`);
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
