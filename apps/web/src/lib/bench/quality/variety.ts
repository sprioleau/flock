/*
  The set-level variety report: how often each hero shape and each section
  shape appears across a folder of emails. Not a per-document rule. It puts a
  number on "they all look the same": the share of emails whose hero is the
  most common hero.
*/

export interface VarietyInput {
  name: string;
  heroSignature: string;
  sectionSignatures: string[];
}

export interface VarietyRow {
  signature: string;
  count: number;
  share: number;
}

export interface VarietyReport {
  documents: number;
  heroes: VarietyRow[];
  sections: VarietyRow[];
  distinctHeroes: number;
  distinctSections: number;
  /*
    Share of documents whose hero signature equals the most common one.
  */
  topHeroShare: number;
  topHeroSignature: string | null;
  /*
    Share of documents whose hero holds no image.
  */
  imagelessHeroShare: number;
}

function tally(values: readonly string[]): VarietyRow[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts]
    .map(([signature, count]) => ({
      signature,
      count,
      share: values.length === 0 ? 0 : count / values.length,
    }))
    .sort(
      (a, b) => b.count - a.count || a.signature.localeCompare(b.signature),
    );
}

export function computeVarietyReport(
  inputs: readonly VarietyInput[],
): VarietyReport {
  const heroes = tally(inputs.map((input) => input.heroSignature));
  const sections = tally(
    inputs.flatMap((input) =>
      input.sectionSignatures.filter((key) => key !== "divider"),
    ),
  );
  return {
    documents: inputs.length,
    heroes,
    sections,
    distinctHeroes: heroes.length,
    distinctSections: sections.length,
    topHeroShare: heroes[0]?.share ?? 0,
    topHeroSignature: heroes[0]?.signature ?? null,
    imagelessHeroShare:
      inputs.length === 0
        ? 0
        : inputs.filter((input) => input.heroSignature.includes(".noimg."))
            .length / inputs.length,
  };
}

function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

function table({
  title,
  rows,
  limit,
}: {
  title: string;
  rows: readonly VarietyRow[];
  limit: number;
}): string {
  const body = rows
    .slice(0, limit)
    .map(
      (row) =>
        `| \`${row.signature}\` | ${row.count} | ${percent(row.share)} |`,
    )
    .join("\n");
  const more =
    rows.length > limit
      ? `\n\n${rows.length - limit} rarer shape(s) not shown.`
      : "";
  return `${title}\n\n| Shape | Count | Share |\n| --- | ---: | ---: |\n${body}${more}\n`;
}

export function formatVarietyReport(report: VarietyReport): string {
  if (report.documents === 0) return "";
  return `## Variety across the set

Shape key: columns . image . button . heading . surface (base is the email's own main band color, color any other band, photo a background image, scrim a background image with an overlay).

- Documents: ${report.documents}
- Distinct hero shapes: ${report.distinctHeroes}
- Distinct section shapes: ${report.distinctSections}
- Documents whose hero shape is the most common hero shape: ${percent(report.topHeroShare)}${report.topHeroSignature === null ? "" : ` (\`${report.topHeroSignature}\`)`}
- Documents whose hero holds no image: ${percent(report.imagelessHeroShare)}

${table({ title: "### Hero shapes", rows: report.heroes, limit: 10 })}
${table({ title: "### Section shapes", rows: report.sections, limit: 12 })}`;
}
