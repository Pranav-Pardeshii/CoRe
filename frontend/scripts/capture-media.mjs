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
  await dialog.locator("svg.recharts-surface").first().waitFor({ state: "visible", timeout: 15_000 });
  await dialog.locator("table tbody tr").first().waitFor({ state: "visible", timeout: 15_000 });
  // Wait for Recharts default 1500ms line-draw animation to finish so all round dots render cleanly
  await page.waitForTimeout(1900);
}

function buildGifFromFrames(frames, tempDir, gifPath) {
  const concatFile = path.join(tempDir, "frames.txt");
  const lines = [];
  for (const frame of frames) {
    const safePath = frame.path.replace(/\\/g, "/");
    lines.push(`file '${safePath}'`);
    lines.push(`duration ${frame.duration}`);
  }
  // ffmpeg concat demuxer requires repeating the last file without duration
  const lastPath = frames[frames.length - 1].path.replace(/\\/g, "/");
  lines.push(`file '${lastPath}'`);
  fs.writeFileSync(concatFile, lines.join("\n"), "utf8");

  const palettePath = path.join(tempDir, "_palette.png");
  const widths = [1280, 1080, 960];

  for (const width of widths) {
    const vfPalette = `scale=${width}:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff`;
    const vfUse = `scale=${width}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`;

    execFileSync(
      "ffmpeg",
      ["-y", "-f", "concat", "-safe", "0", "-i", concatFile, "-vf", vfPalette, palettePath],
      { stdio: "ignore" },
    );
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatFile,
        "-i",
        palettePath,
        "-lavfi",
        vfUse,
        "-loop",
        "0",
        gifPath,
      ],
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

    // 2. Save 5 distinct colleges as guest (exact "Save" match so Saved #N isn't toggled off)
    const tableBody = page.locator("section[aria-label='Eligible colleges'] table tbody");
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

    // 3. Trends Drawer (1440x900) on a rich 4-year x 4-round college (WCE Sangli Electrical, 13 nodes)
    const trendsCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const trendsPage = await trendsCtx.newPage();
    await trendsPage.goto(
      `${BASE_URL}/?percentile=98.5000000&category=GOPENS&branch=All&division=All&page=1&page_size=10`,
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

    // 4. Mobile Explorer (390x844, 2x scale) — scroll cleanly to Results Ledger without clipping FilterBar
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

    // 5. Demo GIF (1280x720) from crisp step keyframes via system ffmpeg
    const tempFramesDir = path.join(ASSETS_DIR, "_tmp_frames");
    fs.rmSync(tempFramesDir, { recursive: true, force: true });
    fs.mkdirSync(tempFramesDir, { recursive: true });

    const gifCtx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const gPage = await gifCtx.newPage();
    const frames = [];
    let frameIdx = 0;

    async function snap(durationSec) {
      frameIdx += 1;
      const framePath = path.join(tempFramesDir, `frame-${String(frameIdx).padStart(2, "0")}.png`);
      await gPage.screenshot({ path: framePath });
      frames.push({ path: framePath, duration: durationSec });
    }

    await gPage.goto(
      `${BASE_URL}/?percentile=98.5000000&category=GOPENS&branch=All&division=All&page=1&page_size=10`,
      { waitUntil: "networkidle" },
    );
    await waitForExplorerLoaded(gPage, false);
    await snap(1.6);

    // Filter Seat Category -> EWS
    await gPage.getByRole("button", { name: /Seat Category/i }).click();
    await gPage.waitForTimeout(200);
    await gPage.getByPlaceholder("Search code (GOPENS, LOBCH) or name…").fill("EWS");
    await gPage.waitForTimeout(250);
    await snap(1.0);
    await gPage.getByRole("option", { name: /EWS/i }).first().click();
    await gPage.getByRole("button", { name: /Find Colleges/i }).click();
    await waitForExplorerLoaded(gPage, false);
    await snap(1.4);

    // Switch back to GOPENS & open Cutoff History on rich 4-year x 4-round WCE Sangli Electrical (0600729310)
    await gPage.goto(
      `${BASE_URL}/?percentile=98.5000000&category=GOPENS&branch=All&division=All&page=1&page_size=10`,
      { waitUntil: "networkidle" },
    );
    await waitForExplorerLoaded(gPage, false);
    await gPage
      .locator("section[aria-label='Eligible colleges'] table tbody tr", { hasText: "0600729310" })
      .getByRole("button", { name: "Cutoff History", exact: true })
      .click();
    await waitForTrendsChart(gPage);
    await snap(2.2);

    await gPage.getByRole("dialog").getByRole("button", { name: /Close/i }).click();
    await gPage.waitForTimeout(250);

    // Save 3 colleges from Explorer results

    const gTableBody = gPage.locator("section[aria-label='Eligible colleges'] table tbody");
    for (let i = 0; i < 3; i += 1) {
      await gTableBody.getByRole("button", { name: "Save", exact: true }).first().click();
      await gPage.waitForTimeout(200);
      await snap(0.7);
    }

    // Open My Shortlist & reorder
    await gPage.getByRole("button", { name: /My Shortlist/i }).click();
    await gPage.locator("section[aria-label='My CAP Option Form Shortlist'] ol li").first().waitFor({
      state: "visible",
      timeout: 10_000,
    });
    await gPage.waitForTimeout(250);
    await snap(1.4);

    const moveUpBtns = gPage.locator(
      "section[aria-label='My CAP Option Form Shortlist'] button[aria-label$='up']",
    );
    if ((await moveUpBtns.count()) > 1) {
      await moveUpBtns.nth(1).click();
      await gPage.waitForTimeout(300);
      await snap(2.0);
    }

    await gifCtx.close();

    try {
      const gifPath = path.join(ASSETS_DIR, "demo.gif");
      const gifBytes = buildGifFromFrames(frames, tempFramesDir, gifPath);
      console.log(`Generated demo.gif (${(gifBytes / (1024 * 1024)).toFixed(2)} MB)`);
    } finally {
      fs.rmSync(tempFramesDir, { recursive: true, force: true });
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
