import { createRequire } from "node:module";

/*
  sharp is not a direct dependency of the web app; Next ships it, so resolve
  it through Next's own package. Only the calls these scripts make are typed.
*/
interface SharpPipeline {
  rotate(): SharpPipeline;
  resize(options: { width: number; height: number; fit: "inside"; withoutEnlargement: boolean }): SharpPipeline;
  flatten(options: { background: string }): SharpPipeline;
  jpeg(options: { quality: number; mozjpeg: boolean }): SharpPipeline;
  toBuffer(options: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number } }>;
  metadata(): Promise<{ width: number; height: number }>;
}

export type SharpFactory = (input: Buffer | string) => SharpPipeline;

export function loadSharp(): SharpFactory {
  const requireFromHere = createRequire(__filename);
  return requireFromHere(
    requireFromHere.resolve("sharp", { paths: [requireFromHere.resolve("next/package.json")] }),
  ) as SharpFactory;
}
