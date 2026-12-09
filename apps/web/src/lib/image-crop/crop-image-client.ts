import type { CropFractions, ProxyCropPreset } from "./geometry";

/*
  The one client path for saving a crop: POST /api/library/crop-image
  returns the URL the email should show, either a signed image proxy URL
  that crops on request or a baked copy in the library.
*/

export type RequestImageCropResult = { isOk: true; url: string } | { isOk: false; message: string };

const GENERIC_FAILURE_MESSAGE = "We couldn't save that crop. Please try again.";

export async function requestImageCrop({
  sessionId,
  url,
  crop,
  preset = null,
  fetchImpl = fetch,
}: {
  sessionId: string;
  url: string;
  crop: CropFractions;
  preset?: ProxyCropPreset | null;
  fetchImpl?: typeof fetch;
}): Promise<RequestImageCropResult> {
  try {
    const response = await fetchImpl("/api/library/crop-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, url, crop, ...(preset === null ? {} : { preset }) }),
    });
    const payload = (await response.json().catch(() => null)) as
      | { isOk: true; url: string }
      | { isOk: false; message?: string }
      | null;
    if (payload === null || !payload.isOk) {
      return { isOk: false, message: payload?.message ?? GENERIC_FAILURE_MESSAGE };
    }
    return { isOk: true, url: payload.url };
  } catch {
    return { isOk: false, message: GENERIC_FAILURE_MESSAGE };
  }
}

/*
  The image's natural size as the browser shows it (EXIF orientation
  applied). Loading an <img> needs no CORS, unlike reading its pixels.
*/
export function loadImageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      if (image.naturalWidth === 0 || image.naturalHeight === 0) {
        reject(new Error("Image has no size"));
        return;
      }
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => reject(new Error("Image failed to load"));
    image.src = url;
  });
}

/*
  Only images on the web can be cropped: the server fetches the original.
*/
export function getIsCroppableSrc(src: string): boolean {
  try {
    const protocol = new URL(src).protocol;
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}
