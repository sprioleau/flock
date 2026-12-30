import { z } from "zod";

/*
  "Use in email" crosses from the Content Studio to the editor by leaving
  the chosen image in this tab's session storage. The editor takes it once
  the draft is open, so a reload or a shared link never inserts it again.
*/

const STORAGE_KEY = "flock:pending-image-insert";
const MAX_AGE_MS = 2 * 60 * 1000;

const pendingImageSchema = z.object({ url: z.string().min(1), name: z.string(), alt: z.string().optional(), leftAtMs: z.number() });

export type PendingImage = Omit<z.infer<typeof pendingImageSchema>, "leftAtMs">;

export function leavePendingImage(image: PendingImage, nowMs: number = Date.now()): void {
  window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...image, leftAtMs: nowMs }));
}

export function takePendingImage(nowMs: number = Date.now()): PendingImage | null {
  const raw = window.sessionStorage.getItem(STORAGE_KEY);
  if (raw === null) {
    return null;
  }
  window.sessionStorage.removeItem(STORAGE_KEY);
  try {
    const parsed = pendingImageSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || nowMs - parsed.data.leftAtMs > MAX_AGE_MS) {
      return null;
    }
    const { url, name, alt } = parsed.data;
    return { url, name, ...(alt === undefined ? {} : { alt }) };
  } catch {
    return null;
  }
}
