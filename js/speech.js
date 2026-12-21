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

export function getVoices(lang) {
  const list = voices.length ? voices : loadVoices();
  const base = (lang || "en").slice(0, 2);
  return list.filter((v) => v.lang && v.lang.toLowerCase().startsWith(base));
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
    const v = voiceURI && (voices.length ? voices : loadVoices()).find((x) => x.voiceURI === voiceURI);
    if (v) u.voice = v;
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
 */
export function listen({ lang = "en-GB", maxWait = 8000, silenceMs = 1300, onInterim } = {}) {
  return new Promise((resolve) => {
    if (!Recognition) return resolve({ error: "unsupported" });
    const rec = new Recognition();
    rec.lang = lang;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 5;

    let alternatives = [];
    let settled = false;
    let silenceTimer = null;
    const started = Date.now();

    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(silenceTimer);
      clearTimeout(maxTimer);
      active = null;
      try { rec.abort(); } catch {}
      resolve(value);
    };
    const finishWithResult = () => finish(alternatives.length ? { alternatives, ms: Date.now() - started } : { error: "no-speech" });

    const maxTimer = setTimeout(finishWithResult, maxWait);

    rec.onresult = (e) => {
      // Gather the alternatives of the latest result; join multi-part results.
      const parts = [];
      let isFinal = false;
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) isFinal = true;
        parts.push(Array.from(r).map((x) => x.transcript.trim()).filter(Boolean));
      }
      const first = parts.map((p) => p[0] || "").join(" ").trim();
      const extras = parts.length === 1 ? parts[0].slice(1) : [];
      alternatives = [first, ...extras].filter(Boolean);
      onInterim?.(first);
      clearTimeout(silenceTimer);
      if (isFinal) return finishWithResult();
      silenceTimer = setTimeout(finishWithResult, silenceMs);
    };
    rec.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return finishWithResult();
      finish({ error: e.error || "error" });
    };
    rec.onend = () => {
      // Some browsers end before the silence timer; use whatever we have.
      if (!settled) setTimeout(finishWithResult, alternatives.length ? 0 : 50);
    };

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
