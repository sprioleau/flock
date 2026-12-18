/*
  Runs the e2e suite's own Convex backend on this machine, so browser tests
  never touch the cloud dev deployment (whose free-tier read and egress
  quota they used to burn).

  Why a separate project folder: `npx convex dev` always rewrites the
  `.env.local` beside the package.json it runs from. Running it from the
  repo root would repoint the owner's own `pnpm dev` at this throwaway
  backend. So it runs from `.convex/e2e-project/` (git-ignored), whose
  convex.json points back at the real `convex/` folder, and only that
  folder's `.env.local` is ever written.

  Started by playwright.config.ts as a webServer. It deploys the functions,
  sets the few deployment variables the suite needs, and only then answers
  on READY_PORT, which is the URL Playwright waits on. It keeps watching
  `convex/` afterwards, like `npx convex dev`.

  Run by hand to keep a local backend up between runs:
    node e2e/support/local-convex.mjs
*/
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/*
  FLOCK_LOCAL_CONVEX_PORT moves the backend (two worktrees can each run
  one). The site port is the next port up, the ready port the one below.
*/
const LOCAL_CONVEX_CLOUD_PORT = Number(process.env.FLOCK_LOCAL_CONVEX_PORT ?? 3290);
const LOCAL_CONVEX_SITE_PORT = LOCAL_CONVEX_CLOUD_PORT + 1;
const LOCAL_CONVEX_READY_PORT = LOCAL_CONVEX_CLOUD_PORT - 1;

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const projectDir = join(repoRoot, ".convex", "e2e-project");
const convexCli = join(repoRoot, "node_modules", "convex", "bin", "main.js");

/*
  Deployment variables for the local backend. Generous anonymous credits so
  a long run is not cut off by the 5-credit default; SITE_URL is the e2e
  Next server.
*/
const DEPLOYMENT_ENV = {
  FLOCK_ANONYMOUS_CREDITS_PER_PERIOD: "100000",
  FLOCK_ANONYMOUS_ORIGIN_CREDITS_PER_PERIOD: "100000",
  FLOCK_REQUIRE_AUTH_IDENTITY: "false",
  SITE_URL: `http://localhost:${process.env.FLOCK_E2E_PORT ?? 3100}`,
};

function prepareProjectDir() {
  mkdirSync(projectDir, { recursive: true });
  for (const name of ["package.json", "node_modules"]) {
    const linkPath = join(projectDir, name);
    if (!existsSync(linkPath)) {
      symlinkSync(join("..", "..", name), linkPath);
    }
  }
  writeFileSync(
    join(projectDir, "convex.json"),
    `${JSON.stringify({ functions: "../../convex/" }, null, 2)}\n`,
  );
}

function runConvex(args, options = {}) {
  return spawn(process.execPath, [convexCli, ...args], {
    cwd: projectDir,
    env: { ...process.env, CONVEX_AGENT_MODE: "anonymous" },
    ...options,
  });
}

function setDeploymentEnv() {
  for (const [name, value] of Object.entries(DEPLOYMENT_ENV)) {
    const result = spawnSync(process.execPath, [convexCli, "env", "set", name, value], {
      cwd: projectDir,
      env: { ...process.env, CONVEX_AGENT_MODE: "anonymous" },
      encoding: "utf8",
    });
    if (result.status !== 0) {
      throw new Error(`convex env set ${name} failed: ${result.stderr}`);
    }
  }
}

function main() {
  prepareProjectDir();
  const devProcess = runConvex(
    [
      "dev",
      "--typecheck",
      "disable",
      "--codegen",
      "disable",
      "--tail-logs",
      "disable",
      "--local-cloud-port",
      String(LOCAL_CONVEX_CLOUD_PORT),
      "--local-site-port",
      String(LOCAL_CONVEX_SITE_PORT),
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  let isReady = false;
  function handleOutput(chunk) {
    const text = chunk.toString();
    process.stdout.write(text);
    if (!isReady && text.includes("Convex functions ready")) {
      isReady = true;
      setDeploymentEnv();
      createServer((_request, response) => {
        response.end("ready");
      }).listen(LOCAL_CONVEX_READY_PORT, "127.0.0.1");
      console.log(`[local-convex] ready on http://127.0.0.1:${LOCAL_CONVEX_CLOUD_PORT}`);
    }
  }
  devProcess.stdout.on("data", handleOutput);
  devProcess.stderr.on("data", handleOutput);
  devProcess.on("exit", (code) => process.exit(code ?? 1));
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      devProcess.kill(signal);
    });
  }
}

main();
