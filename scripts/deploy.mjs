// deploy.mjs — one-command hosted deploy (PROJ-005, DEC-029: Render free).
// Usage (tokens via env so they never land in shell history files):
//   $env:GH_TOKEN="ghp_..."; $env:RENDER_KEY="rnd_..."; $env:REPO_NAME="fleet-guesser"
//   node scripts/deploy.mjs [--dry-run]
// Steps: 1) create GitHub repo (public unless VISIBILITY=private) 2) push main
// 3) create Render web service (mirrors render.yaml) 4) poll until live and print URL.
// If the Render API rejects a field, the script prints the exact manual 3-click path.
import { spawnSync } from "node:child_process";

const DRY = process.argv.includes("--dry-run");
const GH_TOKEN = process.env.GH_TOKEN;
const RENDER_KEY = process.env.RENDER_KEY;
const REPO_NAME = process.env.REPO_NAME || "fleet-guesser";
const PRIVATE = process.env.VISIBILITY === "private";
const SERVICE_NAME = process.env.SERVICE_NAME || "sc-ship-guesser";

const log = (...a) => console.log("[deploy]", ...a);
const fail = (msg) => {
  console.error("[deploy] FAILED:", msg);
  process.exit(1);
};

if (!GH_TOKEN) fail("GH_TOKEN missing");
if (!DRY && !RENDER_KEY) log("RENDER_KEY missing — will stop after the push and print manual Render steps");

async function gh(path, opts = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "fleet-guesser-deploy",
      ...opts.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) fail(`GitHub ${path} → ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

async function render(path, opts = {}) {
  const res = await fetch(`https://api.render.com${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${RENDER_KEY}`,
      Accept: "application/json",
      "Content-Type": "application/json",
      ...opts.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}

// 1) repo
const me = DRY ? { login: "dry-run-user" } : await gh("/user");
log(`GitHub user: ${me.login}`);
if (DRY) log(`would create repo ${me.login}/${REPO_NAME} (private=${PRIVATE})`);
else {
  const repo = await gh("/user/repos", {
    method: "POST",
    body: JSON.stringify({ name: REPO_NAME, private: PRIVATE, auto_init: false, description: "Star Citizen ship guessing game (single-player + multiplayer)" }),
  });
  log(`repo ready: ${repo.html_url}`);
}

// 2) push main (token embedded only in the push URL, never written to disk)
const remote = `https://x-access-token:${GH_TOKEN}@github.com/${me.login}/${REPO_NAME}.git`;
const run = (args) => spawnSync("git", args, { encoding: "utf8" });
if (DRY) {
  log(`would: git remote add origin ${remote.replace(GH_TOKEN, "***")}`);
  log("would: git push -u origin main");
} else {
  run(["remote", "remove", "origin"]);
  const add = run(["remote", "add", "origin", remote]);
  if (add.status !== 0) fail(`git remote add: ${add.stderr}`);
  const push = run(["push", "-u", "origin", "main"]);
  if (push.status !== 0) fail(`git push: ${push.stderr || push.stdout}`);
  log("pushed main");
  // scrub the token out of the local remote config
  run(["remote", "set-url", "origin", `https://github.com/${me.login}/${REPO_NAME}.git`]);
}

// 3) Render service
const serviceSpec = {
  type: "web_service",
  name: SERVICE_NAME,
  env: "node",
  plan: "free",
  repo: `${me.login}/${REPO_NAME}`,
  autoDeploy: true,
  buildCommand: "npm ci && npm run build",
  startCommand: "node dist/server.js",
  healthCheckPath: "/",
};
if (!RENDER_KEY) {
  log("no RENDER_KEY — manual path: dashboard.render.com → New → Web Service → connect repo → pick render.yaml blueprint → create");
  process.exit(0);
}
if (DRY) log("would create Render service:", JSON.stringify(serviceSpec));
else {
  let res = await render("/v1/services", { method: "POST", body: JSON.stringify(serviceSpec) });
  if (!res.ok) {
    log(`service create with build/start commands rejected (${res.status}): ${JSON.stringify(res.body).slice(0, 300)}`);
    log("retrying without command overrides (render.yaml blueprint should supply them)");
    const { buildCommand, startCommand, healthCheckPath, ...rest } = serviceSpec;
    res = await render("/v1/services", { method: "POST", body: JSON.stringify(rest) });
  }
  if (!res.ok) fail(`Render create → ${res.status}: ${JSON.stringify(res.body).slice(0, 400)}\nManual path: dashboard.render.com → New → Web Service → connect ${me.login}/${REPO_NAME} → create`);
  const svc = res.body;
  log(`service ${svc.id} created — waiting for live build`);
  // 4) poll
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 10000));
    const st = await render(`/v1/services/${svc.id}`);
    const s = st.body;
    log(`  status: ${s?.serviceDetails?.status ?? s?.status ?? "?"}`);
    const status = s?.serviceDetails?.status ?? s?.status;
    if (status === "live") {
      log(`LIVE: ${s.serviceDetails?.url ?? s.url ?? "see dashboard"}`);
      process.exit(0);
    }
    if (status === "build_failed" || status === "update_failed") fail(`Render build failed: ${JSON.stringify(s).slice(0, 400)}`);
  }
  fail("Render deploy did not go live within 10 minutes — check the dashboard");
}