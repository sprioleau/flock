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
