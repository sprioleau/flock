/*
  Builds review/img/*.jpg crops and review/data.js from the reviewer JSON and
  groups.mjs. Run from the repo root: node docs/audit/2026-12-05/review/build/build.mjs
*/
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CAPTURE_NOTES, GROUPS } from "./groups.mjs";

const AUDIT = "docs/audit/2026-12-05";
const REVIEW = path.join(AUDIT, "review");
const IMG = path.join(REVIEW, "img");
mkdirSync(IMG, { recursive: true });

const SEVERITY_RANK = { blocks: 3, broken: 2, inconsistent: 1 };

const findings = readdirSync(REVIEW)
  .filter((file) => file.endsWith(".json"))
  .flatMap((file) => JSON.parse(readFileSync(path.join(REVIEW, file), "utf8")));

function crop(source, x, y, width, height, out, maxWidth = 1100) {
  execFileSync("ffmpeg", [
    "-v", "error", "-y", "-i", path.join(AUDIT, source),
    "-vf", `crop=${width}:${height}:${x}:${y},scale='min(${maxWidth},iw)':-2`,
    "-q:v", "4", path.join(IMG, out),
  ]);
  return `img/${out}`;
}

function scaleOnly(source, out, maxWidth = 1100) {
  execFileSync("ffmpeg", [
    "-v", "error", "-y", "-i", source,
    "-vf", `scale='min(${maxWidth},iw)':-2`, "-q:v", "4", path.join(IMG, out),
  ]);
  return `img/${out}`;
}

function surfaceOf(shot) {
  const clean = shot.replace(/^docs\/audit\/2026-12-05\//, "");
  const [route, rest = ""] = clean.split("/");
  return route === "studio" || route === "jtbd" || route === "agent-chat"
    ? `${route}/${rest.replace(/@.*$/, "").replace(/\.png$/, "")}`
    : route;
}

const groups = GROUPS.map((group) => {
  const members = group.members.map((id) => {
    const finding = findings.find((item) => item.id === id);
    if (finding === undefined) {
      throw new Error(`unknown finding ${id}`);
    }
    return finding;
  });
  const severity = members.reduce(
    (worst, item) => (SEVERITY_RANK[item.severity] > SEVERITY_RANK[worst] ? item.severity : worst),
    "inconsistent",
  );
  const surfaces = [...new Set(members.flatMap((item) => [item.shot, ...(item.also ?? [])]).map(surfaceOf))];
  const before = group.before.map(([source, x, y, width, height], index) =>
    crop(source, x, y, width, height, `${group.id}-before-${index + 1}.jpg`),
  );
  return {
    ...group,
    severity,
    surfaces,
    before,
    findingCount: members.length,
    findings: members.map((item) => ({
      id: item.id,
      severity: item.severity,
      finding: item.finding,
      fix: item.fix,
    })),
  };
});

/*
  Agent presence restyle: the reference frame, today and the prototype.
*/
const scratch = "/private/tmp/claude-502/s/493382044448/scratchpad/ta-frames";
const presence = {
  reference: scaleOnly(path.join(scratch, "ref-presence.png"), "presence-reference.jpg", 1000),
  before: scaleOnly(path.join(AUDIT, "presence/before-canvas.png"), "presence-before.jpg", 900),
  after: scaleOnly(path.join(AUDIT, "presence/after-canvas.png"), "presence-after.jpg", 900),
};

const chat = {
  rateLimit: crop("agent-chat/chat-error-rate-limit.png", 0, 50, 360, 220, "chat-rate-limit.jpg"),
  network: crop("agent-chat/chat-error-network.png", 0, 50, 360, 200, "chat-network.jpg"),
  persona: crop("agent-chat/persona-error-server.png", 700, 20, 320, 220, "chat-persona-error.jpg"),
  settled: crop("agent-chat/04-chat-settled.png", 0, 40, 360, 560, "chat-settled.jpg"),
};

const jtbdLog = JSON.parse(readFileSync(path.join(AUDIT, "jtbd/log.json"), "utf8"));
const profileShots = {
  "solo-founder": scaleOnly(path.join(AUDIT, "jtbd/solo-founder/05-scan.png"), "jtbd-solo.jpg", 720),
  "lifecycle-marketer": scaleOnly(path.join(AUDIT, "jtbd/lifecycle-marketer/08-apply-a-fix.png"), "jtbd-lifecycle.jpg", 720),
  "agency-designer": scaleOnly(path.join(AUDIT, "jtbd/agency-designer/08-save-a-section.png"), "jtbd-agency.jpg", 720),
  reviewer: scaleOnly(path.join(AUDIT, "jtbd/reviewer/02-turn-on-comments.png"), "jtbd-reviewer.jpg", 720),
};
const profiles = [...new Set(jtbdLog.map((step) => step.profile))].map((profile) => {
  const steps = jtbdLog.filter((step) => step.profile === profile);
  return {
    profile,
    shot: profileShots[profile] ?? null,
    steps: steps.map((step) => ({ step: step.step, isOk: step.ok })),
  };
});
for (const profile of profiles) {
  if (profile.shot === null) {
    const first = jtbdLog.find((step) => step.profile === profile.profile && step.ok);
    profile.shot = scaleOnly(path.join(AUDIT, "jtbd", first.file), `jtbd-${profile.profile}.jpg`, 720);
  }
}

const manifest = JSON.parse(readFileSync(path.join(AUDIT, "manifest.json"), "utf8"));
const stats = {
  shots: manifest.length,
  findings: findings.length,
  captureNotes: CAPTURE_NOTES.length,
  groups: groups.length + 1,
  bySeverity: Object.fromEntries(
    ["blocks", "broken", "inconsistent"].map((level) => [level, findings.filter((item) => item.severity === level).length]),
  ),
};

copyFileSync(path.join(AUDIT, "jtbd/friction.md"), path.join(REVIEW, "build/friction.md"));
writeFileSync(
  path.join(REVIEW, "data.js"),
  `window.AUDIT = ${JSON.stringify({ stats, groups, presence, chat, profiles }).replace(/</g, "\\u003c")};\n`,
);
console.log(JSON.stringify(stats));
