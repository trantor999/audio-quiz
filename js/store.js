// Progress storage: kept on the device (localStorage) and synced to a private GitHub Gist.
//
// The data is built so that two devices can be merged safely, with nothing lost:
//  - each device keeps its own running totals (dev[deviceId]); the overall total is the sum;
//  - each wrong-list entry carries a timestamp, and the newest change wins;
//  - sessions are merged by id.

const LS_KEY = "aq.progress.v1";
const LS_SYNC = "aq.sync.v1";
const FILE = "audio-quiz-progress.json";
const API = "https://api.github.com";

export function deviceId() {
  let id = localStorage.getItem("aq.device");
  if (!id) {
    id = Math.random().toString(36).slice(2, 10);
    localStorage.setItem("aq.device", id);
  }
  return id;
}

export function emptyProgress() {
  return { v: 1, updatedAt: 0, dev: {}, wrong: {}, seen: {}, sessions: [], best: 0, streak: { n: 0, t: 0 } };
}

export function load() {
  try { return { ...emptyProgress(), ...JSON.parse(localStorage.getItem(LS_KEY) || "{}") }; }
  catch { return emptyProgress(); }
}

export function saveLocal(p) {
  localStorage.setItem(LS_KEY, JSON.stringify(p));
}

function myDev(p) {
  const id = deviceId();
  p.dev[id] ||= { c: 0, w: 0, topics: {} };
  return p.dev[id];
}

// ---- recording answers -------------------------------------------------

export function recordAnswer(p, q, correct, { redemption = false } = {}) {
  const now = Date.now();
  const d = myDev(p);
  d[correct ? "c" : "w"]++;
  const t = (d.topics[q.t] ||= { c: 0, w: 0 });
  t[correct ? "c" : "w"]++;
  p.seen[q.id] = now;
  const w = p.wrong[q.id];
  if (!correct) {
    p.wrong[q.id] = { n: (w && !w.del ? w.n : 0) + 1, t: now };
  } else if (w && !w.del && redemption) {
    p.wrong[q.id] = { n: 0, t: now, del: true }; // redeemed: off the wrong list
  } else if (w && !w.del) {
    // Right outside a redemption round: count down; it drops off once answered right as often as it was missed.
    const n = w.n - 1;
    p.wrong[q.id] = n <= 0 ? { n: 0, t: now, del: true } : { n, t: now };
  }
  p.streak = { n: correct ? p.streak.n + 1 : 0, t: now };
  p.best = Math.max(p.best, p.streak.n);
  p.updatedAt = now;
  return p.streak.n;
}

export function addSession(p, s) {
  p.sessions = p.sessions.filter((x) => x.id !== s.id).concat([s]).slice(-300);
  p.updatedAt = Date.now();
}

// ---- reading totals ----------------------------------------------------

export function totals(p) {
  let c = 0, w = 0;
  const topics = {};
  for (const d of Object.values(p.dev)) {
    c += d.c; w += d.w;
    for (const [k, v] of Object.entries(d.topics)) {
      const t = (topics[k] ||= { c: 0, w: 0 });
      t.c += v.c; t.w += v.w;
    }
  }
  return { c, w, topics };
}

export function wrongIds(p) {
  return Object.entries(p.wrong).filter(([, v]) => !v.del).map(([k, v]) => ({ id: k, ...v }));
}

// ---- merging two copies ------------------------------------------------

export function merge(a, b) {
  const out = emptyProgress();
  for (const src of [a, b]) {
    for (const [id, d] of Object.entries(src.dev || {})) {
      const cur = out.dev[id];
      if (!cur || d.c + d.w > cur.c + cur.w) out.dev[id] = structuredClone(d);
    }
    for (const [id, w] of Object.entries(src.wrong || {})) {
      if (!out.wrong[id] || w.t > out.wrong[id].t) out.wrong[id] = { ...w };
    }
    for (const [id, t] of Object.entries(src.seen || {})) out.seen[id] = Math.max(out.seen[id] || 0, t);
    for (const s of src.sessions || []) {
      const i = out.sessions.findIndex((x) => x.id === s.id);
      if (i < 0) out.sessions.push(s);
      else if ((s.end || 0) > (out.sessions[i].end || 0)) out.sessions[i] = s;
    }
    out.best = Math.max(out.best, src.best || 0);
    if (src.streak && src.streak.t >= out.streak.t) out.streak = { ...src.streak };
    out.updatedAt = Math.max(out.updatedAt, src.updatedAt || 0);
  }
  out.sessions.sort((x, y) => x.start - y.start);
  out.sessions = out.sessions.slice(-300);
  return out;
}

// ---- GitHub Gist sync --------------------------------------------------

export function syncSettings() {
  try { return JSON.parse(localStorage.getItem(LS_SYNC) || "{}"); } catch { return {}; }
}
export function setSyncSettings(s) {
  localStorage.setItem(LS_SYNC, JSON.stringify(s));
}

async function gh(path, token, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!res.ok) {
    const msg = res.status === 401 ? "token not accepted" : res.status === 403 || res.status === 404
      ? "token lacks Gist access" : `GitHub error ${res.status}`;
    throw new Error(msg);
  }
  return res.status === 204 ? null : res.json();
}

async function findOrCreateGist(token, local) {
  for (let page = 1; page <= 10; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`, token);
    const hit = list.find((g) => g.files && g.files[FILE]);
    if (hit) return hit.id;
    if (list.length < 100) break;
  }
  const g = await gh("/gists", token, {
    method: "POST",
    body: JSON.stringify({
      description: "Audio Quiz progress (scores and wrong answers). Managed by the app.",
      public: false,
      files: { [FILE]: { content: JSON.stringify(local) } },
    }),
  });
  return g.id;
}

async function readGist(token, id) {
  const g = await gh(`/gists/${id}`, token);
  const f = g.files[FILE];
  if (!f) return emptyProgress();
  let text = f.content;
  if (f.truncated) text = await (await fetch(f.raw_url)).text();
  try { return { ...emptyProgress(), ...JSON.parse(text) }; } catch { return emptyProgress(); }
}

/**
 * Pull the online copy, merge it with this device's copy, and push the result.
 * Returns the merged progress. Throws with a readable message on failure.
 */
export async function sync(local) {
  const s = syncSettings();
  if (!s.token) throw new Error("sync not set up");
  if (!s.gistId) {
    s.gistId = await findOrCreateGist(s.token, local);
    setSyncSettings(s);
  }
  let remote;
  try {
    remote = await readGist(s.token, s.gistId);
  } catch (e) {
    if (/Gist access|404/.test(e.message)) { // gist deleted: start again
      s.gistId = await findOrCreateGist(s.token, local);
      setSyncSettings(s);
      remote = await readGist(s.token, s.gistId);
    } else throw e;
  }
  const merged = merge(local, remote);
  if (JSON.stringify(merged) !== JSON.stringify(remote)) {
    await gh(`/gists/${s.gistId}`, s.token, {
      method: "PATCH",
      body: JSON.stringify({ files: { [FILE]: { content: JSON.stringify(merged) } } }),
    });
  }
  saveLocal(merged);
  s.lastSync = Date.now();
  setSyncSettings(s);
  return merged;
}
