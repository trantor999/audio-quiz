import * as sp from "./speech.js";
import * as voice from "./voice.js";
import { P, questionPhrases } from "./phrases.js";
import { checkAnswer, parseCommand } from "./matcher.js";
import { loadIndex, loadSubjects, pickNext, topicsOf } from "./bank.js";
import * as store from "./store.js";

// ---------------------------------------------------------------- settings
const SETTINGS_KEY = "aq.settings.v1";
const defaults = {
  subjects: ["geography"], offTopics: [], length: 0, level: "mixed",
  voice: "rec:george", rate: 1, lang: navigator.language?.startsWith("en-") ? navigator.language : "en-GB", sayTopic: false,
};
let settings = { ...defaults, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") };
// Levels: which question difficulties (1 = best known … 3 = most obscure) each one includes.
const LEVELS = {
  easy: { name: "Easy", d: [1, 1] }, medium: { name: "Medium", d: [1, 2] }, hard: { name: "Hard", d: [2, 3] },
  expert: { name: "Expert", d: [3, 3] }, mixed: { name: "Mixed", d: [1, 3] },
};
if (!LEVELS[settings.level]) settings.level = settings.minDiff === 3 ? "expert" : settings.minDiff === 2 ? "hard" : "mixed";
const inLevel = (q) => { const [lo, hi] = LEVELS[settings.level].d; const d = q.d || 2; return d >= lo && d <= hi; };
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

// ---------------------------------------------------------------- state
let progress = store.load();
let bankIndex = null, bank = { questions: [], names: null };
let runId = 0;              // bumps to cancel whatever is running
let paused = false, resumeFn = null;
let session = null;         // current session
let lastSessionMissed = []; // questions missed in the last finished session
let currentQ = null;

const $ = (id) => document.getElementById(id);
class Cancelled extends Error {}
const guard = (id) => { if (id !== runId) throw new Cancelled(); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- UI helpers
function show(view) {
  for (const v of ["quiz", "stats", "settings"]) $("view-" + v).hidden = v !== view;
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("on", b.dataset.view === view));
  if (view === "stats") renderStats();
  if (view === "settings") renderSettings();
}
document.querySelectorAll(".tab").forEach((b) => (b.onclick = () => show(b.dataset.view)));

function setStatus(text, listening = false) {
  $("status").textContent = text;
  $("status").classList.toggle("listening", listening);
}
function setStage({ topic, question, heard, feedback, fbClass } = {}) {
  if (topic !== undefined) $("topic").textContent = topic;
  if (question !== undefined) $("question").textContent = question;
  if (heard !== undefined) $("heard").textContent = heard;
  if (feedback !== undefined) { $("feedback").textContent = feedback; $("feedback").className = "feedback " + (fbClass || ""); }
}
function setRunning(on) {
  $("controls-idle").hidden = on;
  $("controls-run").hidden = !on;
  $("btn-pause").textContent = "Pause";
}
function renderChips() {
  const t = store.totals(progress);
  $("s-c").textContent = session?.c ?? 0;
  $("s-w").textContent = session?.w ?? 0;
  $("s-streak").textContent = progress.streak.n;
  $("s-total").textContent = `${t.c}/${t.c + t.w}`;
  $("s-level").textContent = LEVELS[settings.level].name;
  const wrongInPool = store.wrongIds(progress).filter((w) => bankById.has(w.id)).length;
  $("wrong-count").textContent = wrongInPool;
  $("btn-redeem-now").hidden = !wrongInPool;
}

// settings.voice is "rec:<id>" for a recorded voice, otherwise a phone voice (or "" for automatic).
const phoneVoice = () => (settings.voice.startsWith("rec:") ? "" : settings.voice);
const voiceOpts = () => ({ lang: settings.lang, rate: settings.rate, voiceURI: phoneVoice() });
const say = (...parts) => voice.say(...parts);
async function applyVoice() {
  voice.setTtsOptions(voiceOpts());
  const rec = settings.voice.startsWith("rec:") ? settings.voice.slice(4) : "";
  return voice.useVoice(rec, voiceOpts());
}

// ---------------------------------------------------------------- bank
let bankById = new Map();
async function loadBank() {
  setStatus("Loading questions…");
  bankIndex = await loadIndex();
  bank = await loadSubjects(bankIndex, settings.subjects);
  bankById = new Map(bank.questions.map((q) => [q.id, q]));
  setStatus(`Ready · ${bank.questions.length.toLocaleString()} questions`);
  renderChips();
}
const pool = () => bank.questions.filter((q) => !settings.offTopics.includes(q.t) && inLevel(q));

// ---------------------------------------------------------------- listening helpers
function takeButton() { const c = buttonCommand; buttonCommand = null; return c; }

async function hear(id, { maxWait = 10000 } = {}) {
  let b = takeButton();
  if (b) return [b];
  await sleep(250); // let the end of the speech clear before the mic opens
  guard(id);
  sp.beep("listen");
  setStatus("Listening…", true);
  const r = await sp.listen({ lang: settings.lang, maxWait, onInterim: (t) => setStage({ heard: `“${t}”` }) });
  setStatus("");
  guard(id);
  b = takeButton();
  if (b) return [b];
  if (r.error === "not-allowed" || r.error === "service-not-allowed") {
    throw Object.assign(new Error("Microphone or speech recognition is blocked. Allow it in Settings › Safari › Microphone (and Siri & Dictation must be on), then tap Start."), { fatal: true });
  }
  if (r.error === "unsupported") {
    throw Object.assign(new Error("This browser has no speech recognition. On iPhone use Safari (iOS 14.5 or later)."), { fatal: true });
  }
  return r.alternatives || [];
}

async function waitIfPaused(id) {
  while (paused) {
    setStatus("Paused – tap Resume");
    await new Promise((r) => (resumeFn = r));
    guard(id);
  }
}

// ---------------------------------------------------------------- one question
// Returns "right" | "wrong" | "stop"
async function ask(id, q, n, { redemption = false } = {}) {
  currentQ = q;
  const label = redemption ? `Redemption ${n} of ${session.list.length}` : `Question ${n}`;
  setStage({ topic: `${label} · ${q.t}`, question: q.q, heard: "", feedback: "" });
  voice.prefetch([P.answer(q)]);
  setStatus("Speaking…");
  await say(redemption ? P.redemptionNo(n) : P.questionNo(n), settings.sayTopic ? P.topic(q.t) : "", P.question(q));
  guard(id);

  let misses = 0;
  for (;;) {
    await waitIfPaused(id);
    const heard = await hear(id);
    if (paused) { await waitIfPaused(id); await say(P.question(q)); continue; }

    if (!heard.length) {
      misses++;
      if (misses === 1) { await say(P.notCaught, P.question(q)); guard(id); continue; }
      return finishAnswer(id, q, false, "", redemption, P.timeUp);
    }
    setStage({ heard: `“${heard[0]}”` });
    const res = checkAnswer(heard, q, bank.names);
    if (res.correct) return finishAnswer(id, q, true, heard[0], redemption);

    const cmd = parseCommand(heard, ["repeat", "skip", "stop", "pause"]);
    if (cmd === "repeat") { await say(P.question(q)); guard(id); continue; }
    if (cmd === "pause") { pause(); continue; }
    if (cmd === "stop") return "stop";
    return finishAnswer(id, q, false, heard[0], redemption, cmd === "skip" ? "" : null);
  }
}

async function finishAnswer(id, q, correct, heardText, redemption, prefix = null) {
  const streak = store.recordAnswer(progress, q, correct, { redemption });
  store.saveLocal(progress);
  scheduleSync();
  if (correct) {
    session.c++;
  } else {
    session.w++;
    if (!session.missed.some((x) => x.id === q.id)) session.missed.push(q);
  }
  renderChips();
  sp.beep(correct ? "right" : "wrong");
  let line;
  if (correct) {
    line = [P.correct, streak > 0 && streak % 5 === 0 ? P.streak(streak) : ""];
    setStage({ feedback: `✓ ${q.a}`, fbClass: "right" });
  } else {
    line = [prefix ? prefix : prefix === "" ? "" : P.no, P.answer(q)];
    setStage({ feedback: `✗ ${q.a}`, fbClass: "wrong" });
  }
  setStatus("Speaking…");
  await say(line);
  guard(id);
  return correct ? "right" : "wrong";
}

// ---------------------------------------------------------------- sessions
function newSession(kind, list = null) {
  session = { id: `${Date.now()}-${store.deviceId()}`, kind, start: Date.now(), c: 0, w: 0, missed: [], list, asked: new Set() };
  renderChips();
}

async function run(kind = "normal", list = null) {
  const id = ++runId;
  paused = false;
  setRunning(true);
  sp.keepAwake(true);
  try {
    if (kind === "normal") await runNormal(id);
    else await runRedemption(id, list);
  } catch (e) {
    if (e instanceof Cancelled) return;
    console.error(e);
    setStatus("Stopped");
    setStage({ feedback: e.message, fbClass: "wrong" });
    if (e.fatal) await say(e.message.split(".")[0]).catch(() => {});
    endUi();
  }
}

function endUi() {
  setRunning(false);
  sp.keepAwake(false);
  renderChips();
}

async function runNormal(id) {
  newSession("normal");
  const available = pool();
  if (!available.length) throw Object.assign(new Error("No questions selected. Check Settings › Questions."), { fatal: true });
  await say(settings.length ? P.hereWeGoN(settings.length) : P.hereWeGo);
  let n = 0;
  for (;;) {
    guard(id);
    await waitIfPaused(id);
    const q = pickNext(available, progress, session.asked);
    if (!q) { await say(P.allDone); break; }
    session.asked.add(q.id);
    voice.prefetch(questionPhrases(q).slice(0, 1));
    const r = await ask(id, q, ++n);
    if (r === "stop") break;
    if (settings.length && n >= settings.length) break;
  }
  await endNormal(id);
}

async function endNormal(id) {
  const s = session;
  s.end = Date.now();
  const total = s.c + s.w;
  lastSessionMissed = s.missed.slice();
  store.addSession(progress, { id: s.id, start: s.start, end: s.end, c: s.c, w: s.w });
  store.saveLocal(progress);
  scheduleSync(0);
  const pct = total ? Math.round((100 * s.c) / total) : 0;
  setStage({ topic: "Session over", question: `You scored ${s.c} out of ${total}${total ? ` (${pct}%)` : ""}.`, heard: "", feedback: "" });
  const line = total ? [P.sessionOver, P.youGot(s.c), P.outOf(total)] : [P.sessionOver];
  if (!lastSessionMissed.length) {
    await say(line, total ? P.noWrong : "");
    return endUi();
  }
  const m = lastSessionMissed.length;
  setStage({ feedback: `Redemption round: ${m} question${m > 1 ? "s" : ""}. Say “yes” to start.` });
  voice.prefetch([P.question(lastSessionMissed[0])]);
  await say(line, P.youMissed(m), P.offer);
  for (let tries = 0; tries < 2; tries++) {
    guard(id);
    const heard = await hear(id, { maxWait: 7000 });
    const cmd = parseCommand(heard, ["yes", "no", "newSession", "stop"]);
    if (cmd === "yes") return runRedemption(id, lastSessionMissed);
    if (cmd === "newSession") return runNormal(id);
    if (cmd === "no" || cmd === "stop") { await say(P.bye); return endUi(); }
    if (tries === 0) await say(P.offerAgain);
  }
  await say(P.leaveIt);
  endUi();
}

async function runRedemption(id, list) {
  newSession("redemption", list.slice());
  await say(P.redemptionRound, P.nQuestions(list.length), P.clearThem);
  let n = 0;
  for (const q of session.list) {
    guard(id);
    await waitIfPaused(id);
    const r = await ask(id, q, ++n, { redemption: true });
    if (r === "stop") break;
  }
  const s = session;
  s.end = Date.now();
  const done = s.c + s.w;
  // Attach the redemption score to the session it belongs to.
  const last = progress.sessions[progress.sessions.length - 1];
  if (last) { last.red = { c: s.c, t: done }; last.end = s.end; }
  progress.updatedAt = Date.now();
  store.saveLocal(progress);
  scheduleSync(0);
  lastSessionMissed = s.missed.slice();
  const remaining = store.wrongIds(progress).length;
  setStage({ topic: "Redemption round over", question: `Redemption score: ${s.c} out of ${done}.`, heard: "",
    feedback: `${remaining} question${remaining === 1 ? "" : "s"} on your wrong list overall.` });
  await say(P.redemptionScore(s.c), P.outOf(done), s.w ? P.stay(s.w) : P.allCleared, P.again);
  const heard = await hear(id, { maxWait: 7000 });
  const cmd = parseCommand(heard, ["newSession", "yes", "stop", "no"]);
  if (cmd === "newSession" || cmd === "yes") return runNormal(id);
  await say(P.bye);
  endUi();
}

// ---------------------------------------------------------------- controls
function pause() {
  paused = true;
  voice.cancel();
  sp.stopListening();
  $("btn-pause").textContent = "Resume";
  setStatus("Paused – tap Resume");
}
function resume() {
  voice.unlock();
  paused = false;
  $("btn-pause").textContent = "Pause";
  resumeFn?.(); resumeFn = null;
}

$("btn-start").onclick = () => { voice.unlock(); run("normal"); };
$("btn-redeem-now").onclick = () => {
  voice.unlock();
  const list = store.wrongIds(progress).filter((w) => bankById.has(w.id))
    .sort((a, b) => b.n - a.n).slice(0, 20).map((w) => bankById.get(w.id));
  run("redemption", list);
};
$("btn-pause").onclick = () => (paused ? resume() : pause());
// Buttons that act during a question are passed in as if they had been spoken.
let buttonCommand = null;
const press = (cmd, { cancelSpeech = false } = {}) => {
  voice.unlock();
  buttonCommand = cmd;
  if (cancelSpeech) voice.cancel();
  sp.stopListening();
};
$("btn-repeat").onclick = () => press("repeat", { cancelSpeech: true });
$("btn-skip").onclick = () => press("skip", { cancelSpeech: true });
$("btn-end").onclick = () => { press("stop", { cancelSpeech: true }); if (paused) resume(); };

// Quiz stops when the app is hidden (screen locked, app switched). Pause cleanly.
document.addEventListener("visibilitychange", () => {
  if (document.hidden && !$("controls-run").hidden && !paused) pause();
  if (!document.hidden && !$("controls-run").hidden) sp.keepAwake(true);
  if (document.hidden) syncNow().catch(() => {});
});

// ---------------------------------------------------------------- sync
let syncTimer = null;
function scheduleSync(delay = 5000) {
  if (!store.syncSettings().token) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow().catch(() => {}), delay);
}
let syncing = null;
async function syncNow() {
  if (!store.syncSettings().token) { renderSyncChip(); return; }
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      const merged = await store.sync(progress);
      progress = store.merge(progress, merged); // keep anything answered while syncing
      store.saveLocal(progress);
      renderSyncChip();
      renderChips();
    } catch (e) {
      renderSyncChip(e.message);
      throw e;
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}
function renderSyncChip(err) {
  const s = store.syncSettings();
  const chip = $("sync-chip");
  chip.classList.remove("ok", "err");
  if (!s.token) { chip.textContent = "☁︎ off"; return; }
  if (err) { chip.textContent = "☁︎ offline"; chip.classList.add("err"); chip.title = err; }
  else { chip.textContent = "☁︎ synced"; chip.classList.add("ok"); chip.title = s.lastSync ? new Date(s.lastSync).toLocaleString() : ""; }
  const st = $("sync-status");
  if (st) st.textContent = err ? `Sync problem: ${err}. Your progress is still saved on this device.` :
    s.lastSync ? `Last synced ${new Date(s.lastSync).toLocaleString()}.` : "";
}

// ---------------------------------------------------------------- stats view
function pct(c, t) { return t ? Math.round((100 * c) / t) + "%" : "–"; }
function renderStats() {
  const t = store.totals(progress);
  const n = t.c + t.w;
  $("k-total").textContent = n.toLocaleString();
  $("k-pct").textContent = pct(t.c, n);
  $("k-streak").textContent = progress.streak.n;
  $("k-best").textContent = progress.best;
  const wrong = store.wrongIds(progress);
  $("k-wrong").textContent = wrong.length;

  const tb = $("topic-table").querySelector("tbody");
  tb.innerHTML = "";
  const rows = Object.entries(t.topics).sort((a, b) => (b[1].c + b[1].w) - (a[1].c + a[1].w));
  for (const [name, v] of rows) {
    const tr = document.createElement("tr");
    for (const cell of [name, v.c, v.w, pct(v.c, v.c + v.w)]) {
      const td = document.createElement("td"); td.textContent = cell; tr.append(td);
    }
    tb.append(tr);
  }
  if (!rows.length) tb.innerHTML = `<tr><td colspan="4" class="muted">No answers yet.</td></tr>`;

  const sb = $("session-table").querySelector("tbody");
  sb.innerHTML = "";
  for (const s of progress.sessions.slice(-15).reverse()) {
    const tr = document.createElement("tr");
    const when = new Date(s.start).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
    for (const cell of [when, `${s.c}/${s.c + s.w}`, s.red ? `${s.red.c}/${s.red.t}` : "–"]) {
      const td = document.createElement("td"); td.textContent = cell; tr.append(td);
    }
    sb.append(tr);
  }
  if (!progress.sessions.length) sb.innerHTML = `<tr><td colspan="3" class="muted">No sessions yet.</td></tr>`;

  const ul = $("wrong-list");
  ul.innerHTML = "";
  for (const w of wrong.sort((a, b) => b.n - a.n).slice(0, 200)) {
    const q = bankById.get(w.id);
    if (!q) continue;
    const li = document.createElement("li");
    li.textContent = `${q.q} — ${q.a}${w.n > 1 ? ` (missed ${w.n}×)` : ""}`;
    ul.append(li);
  }
  if (!ul.children.length) ul.innerHTML = `<li class="muted">Nothing on your wrong list.</li>`;
}

// ---------------------------------------------------------------- settings view
function renderSettings() {
  const subj = $("subject-list");
  subj.innerHTML = "";
  for (const s of bankIndex?.subjects || []) {
    const lab = document.createElement("label");
    lab.className = "row";
    lab.innerHTML = `<span></span><input type="checkbox">`;
    lab.firstChild.textContent = `${s.name}`;
    const cb = lab.lastChild;
    cb.checked = settings.subjects.includes(s.id);
    cb.onchange = async () => {
      settings.subjects = cb.checked ? [...new Set([...settings.subjects, s.id])] : settings.subjects.filter((x) => x !== s.id);
      saveSettings();
      await loadBank();
      renderSettings();
    };
    subj.append(lab);
  }
  const tl = $("topic-list");
  tl.innerHTML = "";
  for (const { t, n } of topicsOf(bank.questions)) {
    const lab = document.createElement("label");
    lab.innerHTML = `<span></span><input type="checkbox">`;
    lab.firstChild.textContent = `${t} (${n})`;
    const cb = lab.lastChild;
    cb.checked = !settings.offTopics.includes(t);
    cb.onchange = () => {
      settings.offTopics = cb.checked ? settings.offTopics.filter((x) => x !== t) : [...settings.offTopics, t];
      saveSettings();
    };
    tl.append(lab);
  }
  $("set-length").value = String(settings.length);
  const lv = $("set-level");
  lv.length = 0;
  const inTopics = bank.questions.filter((q) => !settings.offTopics.includes(q.t));
  for (const [id, L] of Object.entries(LEVELS)) {
    const n = inTopics.filter((q) => (q.d || 2) >= L.d[0] && (q.d || 2) <= L.d[1]).length;
    lv.append(new Option(`${L.name} (${n.toLocaleString()} questions)`, id));
  }
  lv.value = settings.level;
  $("set-rate").value = settings.rate;
  $("rate-val").textContent = settings.rate + "×";
  $("set-lang").value = settings.lang;
  if (!$("set-lang").value) { $("set-lang").value = "en-GB"; }
  $("set-topic").checked = settings.sayTopic;
  const vs = $("set-voice");
  vs.length = 0;
  for (const r of voice.RECORDED_VOICES) vs.append(new Option(r.name, `rec:${r.id}`));
  const best = sp.bestVoice(settings.lang);
  vs.append(new Option(best ? `Phone voice – best installed (${best.name})` : "Phone voice – best installed", ""));
  for (const v of sp.getVoices(settings.lang)) {
    const o = document.createElement("option");
    o.value = v.voiceURI; o.textContent = `${v.name} · ${v.lang} · ${sp.qualityLabel(sp.voiceQuality(v))}`;
    vs.append(o);
  }
  vs.value = settings.voice;
  $("set-token").value = store.syncSettings().token || "";
  renderSyncChip();
}
$("set-length").onchange = (e) => { settings.length = Number(e.target.value); saveSettings(); };
$("set-level").onchange = (e) => { settings.level = e.target.value; saveSettings(); renderChips(); };
$("set-rate").oninput = (e) => { settings.rate = Number(e.target.value); $("rate-val").textContent = settings.rate + "×"; saveSettings(); };
$("set-rate").onchange = () => { voice.unlock(); voice.setTtsOptions(voiceOpts()); say(P.rateSample); };
$("set-lang").onchange = (e) => { settings.lang = e.target.value; settings.voice = ""; saveSettings(); renderSettings(); };
// Voices can arrive a moment after the page loads (iPhone), so refresh the list when they do.
if (sp.support.tts) speechSynthesis.addEventListener?.("voiceschanged", () => { if (!$("view-settings").hidden) renderSettings(); });
$("set-voice").onchange = async (e) => {
  settings.voice = e.target.value; saveSettings(); voice.unlock();
  await applyVoice();
  say(P.voiceSample);
};
$("set-topic").onchange = (e) => { settings.sayTopic = e.target.checked; saveSettings(); };
$("btn-sync").onclick = async () => {
  const token = $("set-token").value.trim();
  store.setSyncSettings({ ...store.syncSettings(), token });
  $("sync-status").textContent = "Syncing…";
  try { await syncNow(); } catch {}
};
$("btn-unsync").onclick = () => {
  store.setSyncSettings({});
  $("set-token").value = "";
  renderSyncChip();
  $("sync-status").textContent = "Disconnected. Progress stays on this device; the online copy is untouched.";
};
$("btn-reset").onclick = () => {
  if (!confirm("Reset all scores and your wrong list on this device?")) return;
  progress = store.emptyProgress();
  store.saveLocal(progress);
  renderChips();
  renderStats();
};

// ---------------------------------------------------------------- start up
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
renderSyncChip();
applyVoice();
loadBank().catch((e) => setStatus("Couldn't load questions: " + e.message));
syncNow().catch(() => {});
