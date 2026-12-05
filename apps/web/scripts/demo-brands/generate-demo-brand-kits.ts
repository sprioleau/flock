/*
  One-off: run the app's real brand-kit pipeline against brand homepages and
  write each raw BrandKit to scripts/demo-brands/output/<slug>.json.

  Usage (from apps/web):
    npx tsx scripts/demo-brands/generate-demo-brand-kits.ts patagonia=https://www.patagonia.com
*/
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

function loadEnvFile(filePath: string) {
  const contents = readFileSync(filePath, "utf8");
  for (const line of contents.split("\n")) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match === null || process.env[match[1]] !== undefined) {
      continue;
    }
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}

async function main() {
  const webRoot = path.resolve(__dirname, "../..");
  loadEnvFile(path.join(webRoot, ".env.local"));
  const { generateBrandKit } = await import("../../src/lib/brand-kit-extraction/generate-brand-kit");
  const outputDir = path.join(__dirname, "output");
  mkdirSync(outputDir, { recursive: true });
  const targets = process.argv.slice(2).map((arg) => {
    const [slug, url] = arg.split("=");
    return { slug, url };
  });
  for (const { slug, url } of targets) {
    const startedAtMs = Date.now();
    console.log(`[${slug}] generating from ${url}`);
    const result = await generateBrandKit({
      url,
      onProgress: async (step) => {
        console.log(`[${slug}] ${step}`);
      },
    });
    const elapsedSeconds = ((Date.now() - startedAtMs) / 1000).toFixed(1);
    if (!result.isOk) {
      console.log(`[${slug}] FAILED (${result.statusCode}) after ${elapsedSeconds}s: ${result.message}`);
      writeFileSync(path.join(outputDir, `${slug}.error.json`), JSON.stringify(result, null, 2));
      continue;
    }
    const { sourceScreenshot, ...brandKit } = result.brandKit;
    if (sourceScreenshot !== undefined) {
      const base64 = sourceScreenshot.dataUrl.replace(/^data:image\/jpeg;base64,/, "");
      writeFileSync(path.join(outputDir, `${slug}.screenshot.jpg`), Buffer.from(base64, "base64"));
    }
    writeFileSync(path.join(outputDir, `${slug}.json`), JSON.stringify(brandKit, null, 2));
    console.log(`[${slug}] ok after ${elapsedSeconds}s: ${brandKit.name}, ${brandKit.sourceImages?.length ?? 0} images, logo=${brandKit.logoUrl ?? "none"}`);
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
