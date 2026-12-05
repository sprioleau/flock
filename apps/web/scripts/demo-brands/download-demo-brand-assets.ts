/*
  One-off: download curated homepage images for each demo brand, resize them
  with sharp (max 1600px on the long edge, JPEG quality ~80, under ~400KB) into
  public/demo-brands/<slug>/, and print the final dimensions for the fixtures.

  Usage (from apps/web):
    npx tsx scripts/demo-brands/download-demo-brand-assets.ts [slug...]
    npx tsx scripts/demo-brands/download-demo-brand-assets.ts --preview <dir> patagonia
*/
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadSharp } from "./load-sharp";
import { DEMO_BRAND_ASSET_PLAN } from "./demo-brand-asset-plan";

const sharp = loadSharp();

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const MAX_DIMENSION = 1600;
const MAX_BYTES = 400 * 1024;

async function fetchBytes(url: string): Promise<Buffer> {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "image/avif,image/webp,image/*,*/*" } });
  if (!response.ok) {
    throw new Error(`${response.status} for ${url}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

async function encodeJpeg(bytes: Buffer, background: string): Promise<{ output: Buffer; width: number; height: number }> {
  let quality = 82;
  for (;;) {
    const { data, info } = await sharp(bytes)
      .rotate()
      .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: "inside", withoutEnlargement: true })
      .flatten({ background })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    if (data.byteLength <= MAX_BYTES || quality <= 55) {
      return { output: data, width: info.width, height: info.height };
    }
    quality -= 6;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const previewIndex = args.indexOf("--preview");
  const previewDir = previewIndex >= 0 ? args[previewIndex + 1] : null;
  const slugs = args.filter((arg, index) => !arg.startsWith("--") && (previewIndex < 0 || index !== previewIndex + 1));
  const webRoot = path.resolve(__dirname, "../..");
  const plans = DEMO_BRAND_ASSET_PLAN.filter((plan) => slugs.length === 0 || slugs.includes(plan.slug));
  const report: Record<string, Array<{ file: string; width: number; height: number; bytes: number }>> = {};
  for (const plan of plans) {
    const outputDir = previewDir === null ? path.join(webRoot, "public/demo-brands", plan.slug) : path.join(previewDir, plan.slug);
    mkdirSync(outputDir, { recursive: true });
    report[plan.slug] = [];
    for (const asset of plan.assets) {
      try {
        const bytes = await fetchBytes(asset.url);
        if (asset.file.endsWith(".svg") || asset.file.endsWith(".png") && asset.isPassthrough === true) {
          writeFileSync(path.join(outputDir, asset.file), bytes);
          report[plan.slug].push({ file: asset.file, width: 0, height: 0, bytes: bytes.byteLength });
          continue;
        }
        const { output, width, height } = await encodeJpeg(bytes, asset.background ?? "#ffffff");
        writeFileSync(path.join(outputDir, asset.file), output);
        report[plan.slug].push({ file: asset.file, width, height, bytes: output.byteLength });
      } catch (error) {
        console.error(`[${plan.slug}] ${asset.file} failed: ${(error as Error).message}`);
      }
    }
  }
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
