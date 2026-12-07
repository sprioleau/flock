/*
  "Lucky Otter" → "LO", "san'quan" → "S". At most two letters, for avatars.
*/
export function initialsFor(name: string): string {
  const words = name.trim().split(/\s+/).filter((word) => word.length > 0);
  return words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}
