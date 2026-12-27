import type { GraphicProduct } from "./layout";

/*
  A plain app window that stands in for the product until there is one, so
  every layout shows what it does from the start. It is never baked: saving
  needs a real product or the words-only layout.
*/
const WINDOW = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="860" viewBox="0 0 1200 860"><rect width="1200" height="860" fill="#f7f7f8"/><rect width="1200" height="64" fill="#ffffff"/><circle cx="40" cy="32" r="9" fill="#d9d9de"/><circle cx="68" cy="32" r="9" fill="#d9d9de"/><circle cx="96" cy="32" r="9" fill="#d9d9de"/><rect x="40" y="108" width="240" height="712" rx="16" fill="#ebebee"/><rect x="320" y="108" width="840" height="320" rx="16" fill="#dedee3"/><rect x="320" y="468" width="400" height="352" rx="16" fill="#ebebee"/><rect x="760" y="468" width="400" height="352" rx="16" fill="#ebebee"/></svg>`;

export const PLACEHOLDER_PRODUCT: GraphicProduct = {
  url: `data:image/svg+xml,${encodeURIComponent(WINDOW)}`,
  width: 1200,
  height: 860,
  isCutout: false,
  crop: { x: 0, y: 0, width: 1, height: 1 },
};
