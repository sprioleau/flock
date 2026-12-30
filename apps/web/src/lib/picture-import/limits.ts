/*
  What the import dialog and the server both check.
*/
export const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
export const MIN_PICTURE_WIDTH = 320;
/*
  Height over width. A 600 px wide email can be 12,000 px tall.
*/
export const MAX_PICTURE_SIDE_RATIO = 20;

export function isPictureFile(file: Pick<File, "name" | "type">): boolean {
  return file.type === "image/png" || file.type === "image/jpeg" || /\.(png|jpe?g)$/i.test(file.name);
}
