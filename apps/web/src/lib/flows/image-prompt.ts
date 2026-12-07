/*
  The image model's safety check flags most results whose prompt names a
  real brand (it tends to paint the trademark in). The brand's look still
  arrives through its style notes and palette; only the name is dropped.
*/
export function withoutBrandName({ prompt, brandName }: { prompt: string; brandName: string | null }): string {
  const name = brandName?.trim() ?? "";
  if (name.length < 2) {
    return prompt;
  }
  const pattern = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  return prompt.replace(pattern, "the brand");
}

/*
  Email images carry no baked-in text: headlines and offers stay live in
  the email itself, and the image model garbles lettering anyway.
*/
export const NO_TEXT_IN_IMAGE_LINE =
  "Do not render any text, words, letters, numbers, captions, signs or logos anywhere in the image.";

export function withNoTextInImage(prompt: string): string {
  return `${prompt.trim()}\n\n${NO_TEXT_IN_IMAGE_LINE}`;
}
