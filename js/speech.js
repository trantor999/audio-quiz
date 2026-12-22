// Text-to-speech and speech recognition wrappers, with workarounds for iPhone Safari.
//
// iPhone quirks handled here:
//  - Speech must first be started from a tap ("unlock"), after which it can run hands-free.
//  - Safari's recognition often never fires a final result or "end", so we stop it ourselves
//    after a short silence following the last thing heard.
//  - speechSynthesis sometimes never fires "end"; a timer based on the text length backs it up.
//  - A fresh recognition object per answer is more reliable on iOS than reusing one.

const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;

export const support = {
  tts: "speechSynthesis" in globalThis,
  stt: !!Recognition,
  wakeLock: "wakeLock" in (globalThis.navigator || {}),
};

let audioCtx = null;
let voices = [];

function loadVoices() {
  if (!support.tts) return [];
  voices = speechSynthesis.getVoices();
  return voices;
}
if (support.tts) {
  loadVoices();
  speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
}

// Novelty and old-style voices that ship with iPhones and Macs and sound robotic.
const ROBOTIC = /\b(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Fred|Junior|Kathy|Ralph|Grandma|Grandpa|Eddy|Flo|Reed|Rocko|Sandy|Shelley)\b/i;

// How natural a voice is likely to sound: higher is better.
export function voiceQuality(v) {
  const id = `${v.voiceURI} ${v.name}`;
  if (ROBOTIC.test(v.name)) return 0;
  if (/premium/i.test(id)) return 4;
  if (/enhanced|neural|natural|online/i.test(id)) return 3;
  if (/google|siri/i.test(id)) return 2;
  if (/compact/i.test(id)) return 1;
  return 1.5;
}
export const qualityLabel = (q) => ({ 0: "robotic", 1: "basic", 1.5: "standard", 2: "good", 3: "enhanced", 4: "premium" })[q] || "";

// English voices, best first.
export function getVoices(lang) {
  const list = voices.length ? voices : loadVoices();
  const base = (lang || "en").slice(0, 2).toLowerCase();
  const want = (lang || "").toLowerCase().replace("_", "-");
  const score = (v) => voiceQuality(v) * 10 + (v.lang.toLowerCase().replace("_", "-") === want ? 2 : 0) + (v.localService ? 0.5 : 0);
  return list.filter((v) => v.lang && v.lang.toLowerCase().startsWith(base)).sort((a, b) => score(b) - score(a));
}

// The best voice available for a language (used when you haven't picked one yourself).
export function bestVoice(lang) {
  return getVoices(lang)[0] || null;
}

// Call from a tap handler. Primes speech output and the sound-effects channel.
export function unlock() {
  try {
    if (support.tts) {
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      speechSynthesis.speak(u);
    }
  } catch {}
  try {
    audioCtx = audioCtx || new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch {}
}

export function beep(kind = "listen") {
  if (!audioCtx) return;
  try {
    if (audioCtx.state === "suspended") audioCtx.resume();
    const tones = { listen: [[880, 0.09]], right: [[660, 0.09], [990, 0.14]], wrong: [[300, 0.22]] }[kind];
    let t = audioCtx.currentTime + 0.01;
    for (const [freq, dur] of tones) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = freq;
      o.type = kind === "wrong" ? "triangle" : "sine";
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(audioCtx.destination);
      o.start(t); o.stop(t + dur + 0.02);
      t += dur;
    }
  } catch {}
}

export function cancelSpeech() {
  if (support.tts) speechSynthesis.cancel();
}

export function speak(text, { lang = "en-GB", rate = 1, voiceURI = "" } = {}) {
  return new Promise((resolve) => {
    if (!support.tts || !text) return resolve();
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = rate;
    const v = (voiceURI && (voices.length ? voices : loadVoices()).find((x) => x.voiceURI === voiceURI)) || bestVoice(lang);
    if (v) { u.voice = v; u.lang = v.lang; }
    let done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(); } };
    // Backup in case "end" never fires: ~75ms per character at normal speed, plus slack.
    const timer = setTimeout(finish, (text.length * 75) / rate + 2500);
    u.onend = finish;
    u.onerror = finish;
    speechSynthesis.speak(u);
    // Safari occasionally leaves the queue paused.
    if (speechSynthesis.paused) speechSynthesis.resume();
  });
}

let active = null;

export function stopListening() {
  if (active) active.abort();
}

/**
 * Listen for one answer.
 * Resolves {alternatives: string[]} or {error: string} ("no-speech", "not-allowed", ...).
 *
 * iPhone Safari marks a result "final" at the slightest pause, often mid-word ("Wreck" for
 * Reykjavík). So we run in continuous mode, ignore "final", and stop only after `silenceMs`
 * of quiet following the last thing heard.
 */
export function listen({ lang = "en-GB", maxWait = 10000, silenceMs = 1700, maxTotal = 15000, onInterim, onEvent } = {}) {
  return new Promise((resolve) => {
    if (!Recognition) return resolve({ error: "unsupported" });
    const rec = new Recognition();
    rec.lang = lang;
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 5;

    let alternatives = [];
    let settled = false;
    let silenceTimer = null;
    const started = Date.now();

    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(silenceTimer);
      clearTimeout(waitTimer);
      clearTimeout(totalTimer);
      active = null;
      try { rec.abort(); } catch {}
      resolve(value);
    };
    const finishWithResult = () => finish(alternatives.length ? { alternatives, ms: Date.now() - started } : { error: "no-speech" });

    // Nothing heard at all within maxWait: give up. Once speech starts, allow up to maxTotal.
    const waitTimer = setTimeout(() => { if (!alternatives.length) finishWithResult(); }, maxWait);
    const totalTimer = setTimeout(finishWithResult, maxTotal);

    rec.onresult = (e) => {
      const parts = [];
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        parts.push({ final: r.isFinal, alts: Array.from(r).map((x) => x.transcript.trim()).filter(Boolean) });
      }
      const joined = parts.map((p) => p.alts[0] || "").join(" ").replace(/\s+/g, " ").trim();
      const last = parts.length ? parts[parts.length - 1] : { alts: [] };
      // Offer several readings: everything joined, the latest segment on its own (Safari sometimes
      // repeats the whole phrase in each segment), and the recogniser's other guesses.
      alternatives = [...new Set([joined, ...last.alts].filter(Boolean))];
      onInterim?.(joined);
      onEvent?.(`result ${parts.map((p) => (p.final ? "F:" : "i:") + JSON.stringify(p.alts[0] || "")).join(" ")}`);
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(finishWithResult, silenceMs);
    };
    rec.onerror = (e) => {
      onEvent?.(`error ${e.error}`);
      if (e.error === "no-speech" || e.error === "aborted") return finishWithResult();
      finish({ error: e.error || "error" });
    };
    rec.onend = () => {
      onEvent?.("end");
      // Safari can end the session itself after a pause. Keep what we have; if we have nothing
      // yet and there's still time, start listening again.
      if (settled) return;
      if (alternatives.length) return finishWithResult();
      if (Date.now() - started < maxWait - 1000) {
        try { rec.start(); onEvent?.("restarted"); return; } catch {}
      }
      finishWithResult();
    };
    rec.onstart = () => onEvent?.(`mic on after ${Date.now() - started} ms`);
    rec.onspeechstart = () => onEvent?.("speech start");

    active = { abort: () => finish({ error: "aborted" }) };
    try {
      rec.start();
    } catch (err) {
      finish({ error: "start-failed: " + err.message });
    }
  });
}

// Keep the screen on while quizzing: on iPhone the quiz pauses when the screen locks.
let wakeLock = null;
export async function keepAwake(on) {
  try {
    if (on && support.wakeLock && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {}
  return !!wakeLock;
}
