import "server-only";
import { access } from "node:fs/promises";

/*
  A picture of a rendered email, for agents that cannot open the editor.

  Separate from the brand scraper's browser (lib/brand-kit-extraction/
  browser-render.ts) on purpose: that one navigates to strangers' websites
  under a URL guard, this one only ever loads HTML Flock rendered itself.
  Sharing a process between them would mean sharing their failure modes.

  Locally it uses the Chrome or Chromium already installed. On Vercel it
  falls back to the same Sparticuz Chromium pack the scraper uses.
*/

const EMAIL_VIEWPORT_WIDTH = {
  desktop: 680,
  mobile: 390,
} as const;
const DEVICE_SCALE_FACTOR = 2;
const MAX_CAPTURE_HEIGHT = 3600;
const JPEG_QUALITY = 78;
const RENDER_TIMEOUT_MS = 20_000;
const CHROMIUM_PACK_URL =
  "https://github.com/Sparticuz/chromium/releases/download/v152.0.0/chromium-v152.0.0-pack.x64.tar";

export type EmailScreenshotWidth = keyof typeof EMAIL_VIEWPORT_WIDTH;

interface ScreenshotPage {
  setViewport(viewport: { width: number; height: number; deviceScaleFactor: number }): Promise<void>;
  setRequestInterception(value: boolean): Promise<void>;
  on(event: "request", listener: (request: ScreenshotRequest) => void): void;
  setContent(html: string, options: { waitUntil: "networkidle2"; timeout: number }): Promise<void>;
  evaluate<Result>(pageFunction: () => Result): Promise<Result>;
  screenshot(options: {
    type: "jpeg";
    quality: number;
    clip: { x: number; y: number; width: number; height: number };
    captureBeyondViewport: boolean;
  }): Promise<Uint8Array | string>;
  close(): Promise<void>;
}

interface ScreenshotRequest {
  url(): string;
  continue(): Promise<void>;
  abort(): Promise<void>;
}

interface ScreenshotBrowser {
  connected: boolean;
  newPage(): Promise<ScreenshotPage>;
  close(): Promise<void>;
}

let warmBrowser: Promise<ScreenshotBrowser> | null = null;

async function findLocalBrowser(): Promise<string | null> {
  const candidates =
    process.platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ]
      : ["/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/usr/bin/chromium"];
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      /*
        Not installed here; try the next location.
      */
    }
  }
  return null;
}

async function launchBrowser(): Promise<ScreenshotBrowser> {
  const puppeteer = await import("puppeteer-core");
  const localPath = await findLocalBrowser();
  if (localPath !== null) {
    return (await puppeteer.launch({
      executablePath: localPath,
      headless: true,
      args: ["--disable-dev-shm-usage", "--disable-gpu", "--no-first-run"],
    })) as unknown as ScreenshotBrowser;
  }
  const chromium = (await import("@sparticuz/chromium-min")).default;
  return (await puppeteer.launch({
    executablePath: await chromium.executablePath(CHROMIUM_PACK_URL),
    args: chromium.args,
    headless: "shell",
  })) as unknown as ScreenshotBrowser;
}

async function getBrowser(): Promise<ScreenshotBrowser> {
  if (warmBrowser !== null) {
    const browser = await warmBrowser.catch(() => null);
    if (browser !== null && browser.connected) {
      return browser;
    }
  }
  warmBrowser = launchBrowser();
  try {
    return await warmBrowser;
  } catch (error) {
    warmBrowser = null;
    throw error;
  }
}

/*
  Only images and fonts over http(s), plus inline data. The HTML is Flock's
  own render, but the image addresses inside it came from users and scraped
  pages, so nothing else gets fetched.
*/
function isAllowedSubresource(url: string): boolean {
  return url.startsWith("https://") || url.startsWith("http://") || url.startsWith("data:") || url === "about:blank";
}

export interface EmailScreenshot {
  base64: string;
  mimeType: "image/jpeg";
  widthPx: number;
  heightPx: number;
  isTruncated: boolean;
}

export async function captureEmailScreenshot({
  html,
  width = "desktop",
}: {
  html: string;
  width?: EmailScreenshotWidth;
}): Promise<EmailScreenshot> {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    const viewportWidth = EMAIL_VIEWPORT_WIDTH[width];
    /*
      A short viewport, so scrollHeight measures the email rather than the
      window: with a tall one, a short email reports the window's height and
      the capture ends in empty canvas.
    */
    await page.setViewport({ width: viewportWidth, height: 100, deviceScaleFactor: DEVICE_SCALE_FACTOR });
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      if (isAllowedSubresource(request.url())) {
        void request.continue().catch(() => undefined);
      } else {
        void request.abort().catch(() => undefined);
      }
    });
    await page
      .setContent(html, { waitUntil: "networkidle2", timeout: RENDER_TIMEOUT_MS })
      .catch(() => undefined);
    const fullHeight = await page.evaluate(() =>
      Math.ceil(Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)),
    );
    const height = Math.min(Math.max(fullHeight, 1), MAX_CAPTURE_HEIGHT);
    const image = await page.screenshot({
      type: "jpeg",
      quality: JPEG_QUALITY,
      clip: { x: 0, y: 0, width: viewportWidth, height },
      captureBeyondViewport: true,
    });
    const base64 = typeof image === "string" ? image : Buffer.from(image).toString("base64");
    return {
      base64,
      mimeType: "image/jpeg",
      widthPx: viewportWidth * DEVICE_SCALE_FACTOR,
      heightPx: height * DEVICE_SCALE_FACTOR,
      isTruncated: fullHeight > MAX_CAPTURE_HEIGHT,
    };
  } finally {
    await page.close().catch(() => undefined);
  }
}
