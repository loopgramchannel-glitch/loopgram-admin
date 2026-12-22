// k6 load test for the visitor path (rebuild spec Step 14).
// It requests ONLY files on the media address, warms each one first, then measures how many
// answers Cloudflare serves from its cache (cf-cache-status: HIT). It never calls the site,
// the owner Worker or the database.
//
//   k6 run loadtest/media-cache.js
//   k6 run -e VUS=200 -e DURATION=2m -e MIN_HIT=0.98 loadtest/media-cache.js
//
// Settings (all optional): MEDIA_BASE, VUS (10), DURATION (30s), RAMP (5s), MIN_HIT (0.95),
// THINK (0.3 seconds between requests per user), FULL_VIDEO=1 (download whole videos instead
// of the first 512 KB), SUMMARY_FILE (also save the result as JSON).
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate } from "k6/metrics";
import { KINDS, STATES, cacheState, feedTargets, hitRatio, mediaTargets, trimBase } from "./urls.ts";

const MEDIA_BASE = trimBase(__ENV.MEDIA_BASE || "https://media.loopgramchannel.com");
const VUS = Number(__ENV.VUS || 10);
const DURATION = __ENV.DURATION || "30s";
const RAMP = __ENV.RAMP || "5s";
const MIN_HIT = Number(__ENV.MIN_HIT || 0.95);
const THINK = Number(__ENV.THINK || 0.3);
const RANGE = __ENV.FULL_VIDEO === "1" ? null : "bytes=0-524287";

const cacheHit = new Rate("cache_hit");
const hitByKind = Object.fromEntries(KINDS.map((k) => [k, new Rate(`cache_hit_${k}`)]));
const byState = Object.fromEntries(STATES.map((s) => [s, new Counter(`cache_state_${s}`)]));

export const options = {
  discardResponseBodies: true,
  stages: [
    { duration: RAMP, target: VUS },
    { duration: DURATION, target: VUS },
    { duration: RAMP, target: 0 },
  ],
  thresholds: {
    cache_hit: [`rate>=${MIN_HIT}`],
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<1000"],
  },
};

const header = (res, name) => {
  for (const key in res.headers) if (key.toLowerCase() === name) return res.headers[key];
  return "";
};
const params = (target) => ({
  headers: target.kind === "video" && RANGE ? { Range: RANGE } : {},
  tags: { kind: target.kind },
});
function readJson(url) {
  const res = http.get(url, { responseType: "text" });
  if (res.status !== 200) return null;
  try {
    return JSON.parse(res.body);
  } catch (_) {
    return null;
  }
}

export function setup() {
  const manifest = readJson(`${MEDIA_BASE}/feed/latest.json`);
  if (!manifest || typeof manifest.v !== "number")
    throw new Error(`No feed found at ${MEDIA_BASE}/feed/latest.json`);
  const items = [];
  for (const file of ["new.json", "featured.json", "pool/s0.json"]) {
    const list = readJson(`${MEDIA_BASE}/feed/v${manifest.v}/${file}`);
    if (Array.isArray(list)) items.push(...list);
  }
  const targets = [...feedTargets(MEDIA_BASE, manifest.v), ...mediaTargets(MEDIA_BASE, items)];
  // Warm-up: one request per file, and drop any file that does not answer, so the measured
  // part only requests files that exist and are already in the cache.
  const warm = targets.filter((t) => {
    const status = http.get(t.url, params(t)).status;
    return status === 200 || status === 206;
  });
  console.log(`feed v${manifest.v}: ${warm.length} of ${targets.length} files answer and are warmed`);
  if (warm.length === 0) throw new Error("No file on the media address answered.");
  return { targets: warm };
}

export default function (data) {
  const target = data.targets[Math.floor(Math.random() * data.targets.length)];
  const res = http.get(target.url, params(target));
  check(res, { "status is 200 or 206": (r) => r.status === 200 || r.status === 206 });
  const state = cacheState(header(res, "cf-cache-status"));
  cacheHit.add(state === "HIT");
  hitByKind[target.kind].add(state === "HIT");
  byState[state].add(1);
  sleep(THINK);
}

export function handleSummary(data) {
  const m = data.metrics;
  const count = (name) => (m[name] && m[name].values.count) || 0;
  const rate = (name) => (m[name] ? m[name].values.rate : null);
  const pct = (x) => (x === null ? "n/a" : `${(x * 100).toFixed(2)}%`);
  const states = Object.fromEntries(STATES.map((s) => [s, count(`cache_state_${s}`)]));
  const measured = Object.values(states).reduce((a, b) => a + b, 0);
  const ratio = hitRatio(states);
  const dur = m.http_req_duration ? m.http_req_duration.values : {};
  const result = {
    mediaBase: MEDIA_BASE,
    users: VUS,
    duration: DURATION,
    requests: measured,
    requestsPerSecond: m.iterations ? Number(m.iterations.values.rate.toFixed(1)) : 0,
    failedRate: rate("http_req_failed"),
    p95ms: dur["p(95)"] !== undefined ? Math.round(dur["p(95)"]) : null,
    medianMs: dur.med !== undefined ? Math.round(dur.med) : null,
    megabytes: m.data_received ? Math.round(m.data_received.values.count / 1048576) : 0,
    cacheHitRatio: ratio,
    cacheHitByKind: Object.fromEntries(KINDS.map((k) => [k, rate(`cache_hit_${k}`)])),
    cacheStates: states,
    passed: ratio >= MIN_HIT,
  };
  const lines = [
    "",
    `Media cache load test: ${MEDIA_BASE}`,
    `  users ${VUS}, hold ${DURATION}, measured requests ${measured} (${result.requestsPerSecond}/s)`,
    `  failed ${pct(result.failedRate)}, median ${result.medianMs} ms, p95 ${result.p95ms} ms, ${result.megabytes} MB received`,
    `  CACHE-HIT RATIO ${pct(ratio)} (required ${pct(MIN_HIT)}) -> ${result.passed ? "PASS" : "FAIL"}`,
    ...KINDS.map((k) => `    ${k.padEnd(9)} ${pct(result.cacheHitByKind[k])}`),
    `  answers: ${STATES.filter((s) => states[s] > 0).map((s) => `${s} ${states[s]}`).join(", ")}`,
    "",
  ];
  const out = { stdout: lines.join("\n") };
  if (__ENV.SUMMARY_FILE) out[__ENV.SUMMARY_FILE] = JSON.stringify(result, null, 2);
  return out;
}
