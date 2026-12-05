/*
  One-off: open a homepage in Playwright's Chromium, scroll it so lazy media
  loads, and record every large image candidate plus header logo candidates.

  Usage (from apps/web):
    npx tsx scripts/demo-brands/collect-homepage-images.ts patagonia https://www.patagonia.com
*/
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

async function main() {
  const [slug, url, channel] = process.argv.slice(2);
  const outputDir = path.join(__dirname, "output");
  mkdirSync(outputDir, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    ...(channel !== undefined ? { channel } : {}),
    args: ["--disable-blink-features=AutomationControlled"],
  });
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    viewport: { width: 1440, height: 900 },
    locale: "en-US",
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
  });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForTimeout(4000);
  for (let index = 0; index < 14; index += 1) {
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(2000);
  await page.screenshot({ path: path.join(outputDir, `${slug}.playwright.jpg`), fullPage: false, quality: 70, type: "jpeg" });
  const evidence = await page.evaluate(() => {
    const images: Array<{ src: string; alt: string; naturalWidth: number; naturalHeight: number; renderedWidth: number; srcset: string }> = [];
    for (const element of Array.from(document.querySelectorAll("img"))) {
      const rect = element.getBoundingClientRect();
      images.push({
        src: element.currentSrc || element.src,
        alt: element.alt,
        naturalWidth: element.naturalWidth,
        naturalHeight: element.naturalHeight,
        renderedWidth: Math.round(rect.width),
        srcset: element.getAttribute("srcset") ?? element.getAttribute("data-srcset") ?? "",
      });
    }
    for (const source of Array.from(document.querySelectorAll("picture source"))) {
      images.push({ src: "", alt: "picture-source", naturalWidth: 0, naturalHeight: 0, renderedWidth: 0, srcset: source.getAttribute("srcset") ?? "" });
    }
    const backgrounds: string[] = [];
    for (const element of Array.from(document.querySelectorAll("*"))) {
      const background = getComputedStyle(element).backgroundImage;
      if (background.includes("url(")) {
        backgrounds.push(background);
      }
    }
    const header = document.querySelector("header") ?? document.body;
    const logoCandidates = Array.from(header.querySelectorAll("a[href='/'] svg, a[href='/'] img, [class*='logo' i] svg, [class*='logo' i] img, svg[class*='logo' i], img[alt*='logo' i]"))
      .slice(0, 6)
      .map((element) => (element.tagName.toLowerCase() === "svg" ? element.outerHTML : (element as HTMLImageElement).currentSrc));
    const headings = Array.from(document.querySelectorAll("h1, h2, h3")).map((element) => element.textContent?.trim()).filter(Boolean).slice(0, 40);
    return { title: document.title, images, backgrounds: Array.from(new Set(backgrounds)).slice(0, 60), logoCandidates, headings };
  });
  writeFileSync(path.join(outputDir, `${slug}.homepage.json`), JSON.stringify(evidence, null, 2));
  console.log(`[${slug}] title="${evidence.title}" imgs=${evidence.images.length} large=${evidence.images.filter((image) => image.naturalWidth >= 800).length} logos=${evidence.logoCandidates.length}`);
  await browser.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
