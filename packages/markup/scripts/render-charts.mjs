#!/usr/bin/env node
/*
  Impact charts for the markup PR, as standalone SVG files (no dependencies).

    node packages/markup/scripts/render-charts.mjs <data.json> <out-dir>

  data.json may hold any of:
  - corpus:  [{ name, json, markup }]                  token counts per email
  - request: [{ group, series, tokens }]                 first-call request size
  - billed:  [{ group, series, tokens }]                 billed input tokens per turn
  Each chart is written as <out-dir>/<key>.svg. Screenshot them to PNG with
  any headless browser (the repo's Playwright works).
*/
import fs from "node:fs";
import path from "node:path";

const [dataPath, outDir] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(dataPath, "utf8"));
fs.mkdirSync(outDir, { recursive: true });

const INK = "#1f2328", QUIET = "#59636e", GRID = "#e6e8eb", GREY = "#b6bcc4", ACCENT = "#2f6fde";
const FONT = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K` : String(Math.round(n)));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

function frame({ width, height, title, subtitle, body }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">
<rect width="100%" height="100%" fill="#ffffff"/>
<text x="32" y="40" font-size="20" font-weight="600" fill="${INK}">${esc(title)}</text>
<text x="32" y="66" font-size="14" fill="${QUIET}">${esc(subtitle)}</text>
${body}
</svg>`;
}

function scatter({ rows, title, subtitle, xLabel, yLabel }) {
  const width = 880, height = 560, left = 80, right = 40, top = 100, bottom = 70;
  const maxX = Math.max(...rows.map((r) => r.json)) * 1.05;
  const X = (v) => left + (v / maxX) * (width - left - right);
  const Y = (v) => height - bottom - (v / maxX) * (height - top - bottom);
  const ticks = [0, 2000, 4000, 6000, 8000, 10000, 12000].filter((t) => t <= maxX);
  const total = (k) => rows.reduce((s, r) => s + r[k], 0);
  const share = total("markup") / total("json");
  let body = ticks.map((t) => `<line x1="${left}" x2="${width - right}" y1="${Y(t)}" y2="${Y(t)}" stroke="${GRID}"/><text x="${left - 10}" y="${Y(t) + 4}" font-size="12" text-anchor="end" fill="${QUIET}">${fmt(t)}</text><text x="${X(t)}" y="${height - bottom + 20}" font-size="12" text-anchor="middle" fill="${QUIET}">${fmt(t)}</text>`).join("");
  body += `<line x1="${X(0)}" y1="${Y(0)}" x2="${X(maxX)}" y2="${Y(maxX)}" stroke="${GREY}" stroke-dasharray="5 5"/><text x="${X(maxX * 0.62)}" y="${Y(maxX * 0.62) - 10}" font-size="12" fill="${QUIET}" text-anchor="end">same size as JSON</text>`;
  body += `<line x1="${X(0)}" y1="${Y(0)}" x2="${X(maxX)}" y2="${Y(maxX * share)}" stroke="${ACCENT}" stroke-width="1.5"/><text x="${X(maxX) - 4}" y="${Y(maxX * share) - 10}" font-size="12" fill="${ACCENT}" text-anchor="end">${Math.round(share * 100)}% overall</text>`;
  body += rows.map((r) => `<circle cx="${X(r.json)}" cy="${Y(r.markup)}" r="4" fill="${ACCENT}" fill-opacity="0.55"><title>${esc(r.name)}: ${r.json} → ${r.markup}</title></circle>`).join("");
  body += `<text x="${(left + width - right) / 2}" y="${height - 22}" font-size="13" text-anchor="middle" fill="${INK}">${esc(xLabel)}</text>`;
  body += `<text x="22" y="${(top + height - bottom) / 2}" font-size="13" text-anchor="middle" fill="${INK}" transform="rotate(-90 22 ${(top + height - bottom) / 2})">${esc(yLabel)}</text>`;
  return frame({ width, height, title, subtitle, body });
}

function groupedBars({ rows, title, subtitle, unit }) {
  const groups = [...new Set(rows.map((r) => r.group))];
  const series = [...new Set(rows.map((r) => r.series))];
  const width = 880, left = 210, right = 90, top = 100, barH = 22, gap = 6, groupGap = 22;
  const height = top + groups.length * (series.length * (barH + gap) + groupGap) + 40;
  const max = Math.max(...rows.map((r) => r.tokens));
  const W = (v) => (v / max) * (width - left - right);
  const colorOf = (s, i) => (i === series.length - 1 ? ACCENT : GREY);
  let y = top, body = "";
  for (const group of groups) {
    body += `<text x="${left - 14}" y="${y + (series.length * (barH + gap)) / 2 + 2}" font-size="13" font-weight="600" text-anchor="end" fill="${INK}">${esc(group)}</text>`;
    series.forEach((s, i) => {
      const row = rows.find((r) => r.group === group && r.series === s);
      if (row !== undefined) {
        body += `<rect x="${left}" y="${y}" width="${Math.max(W(row.tokens), 2)}" height="${barH}" rx="3" fill="${colorOf(s, i)}"/>`;
        body += `<text x="${left + Math.max(W(row.tokens), 2) + 8}" y="${y + 15}" font-size="12" fill="${INK}">${fmt(row.tokens)}${i === series.length - 1 && series.length > 1 ? (() => { const base = rows.find((r) => r.group === group && r.series === series[0]); return base ? `  (${Math.round((row.tokens / base.tokens) * 100)}%)` : ""; })() : ""}</text>`;
      }
      y += barH + gap;
    });
    y += groupGap;
  }
  body += series.map((s, i) => `<rect x="${left + i * 200}" y="${height - 30}" width="12" height="12" rx="2" fill="${colorOf(s, i)}"/><text x="${left + i * 200 + 18}" y="${height - 20}" font-size="12" fill="${INK}">${esc(s)}</text>`).join("");
  body += `<text x="${width - right + 80}" y="${height - 20}" font-size="12" text-anchor="end" fill="${QUIET}">${esc(unit)}</text>`;
  return frame({ width, height, title, subtitle, body });
}

if (data.corpus) {
  fs.writeFileSync(path.join(outDir, "corpus.svg"), scatter({
    rows: data.corpus,
    title: data.corpusTitle ?? "Markup carries the same document in about half the tokens",
    subtitle: data.corpusSubtitle ?? `${data.corpus.length} real MIT-licensed emails, each round-tripped losslessly`,
    xLabel: "JSON document tokens",
    yLabel: "Markup tokens",
  }));
}
for (const key of ["request", "billed"]) {
  if (data[key]) {
    fs.writeFileSync(path.join(outDir, `${key}.svg`), groupedBars({
      rows: data[key],
      title: data[`${key}Title`] ?? key,
      subtitle: data[`${key}Subtitle`] ?? "",
      unit: data[`${key}Unit`] ?? "tokens",
    }));
  }
}
console.log("wrote", fs.readdirSync(outDir).join(", "));
