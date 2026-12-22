// Speaks phrases using pre-recorded clips (audio/<voice>/<key>.mp3) when they exist,
// and the phone's built-in voice otherwise.
//
// iPhone notes: one <audio> element is reused for every clip. It is "unlocked" by playing a
// silent sound during the Start tap, after which it can keep playing hands-free.

import * as sp from "./speech.js";
import { clipKey } from "./phrases.js";

export const RECORDED_VOICES = [{ id: "george", name: "George (recorded, British)" }];

let voiceId = null;   // recorded voice in use, or null for the phone's voice
let clips = new Set(); // keys recorded for that voice
let el = null;
let current = null;   // { stop() } for whatever is playing
let ttsOpts = {};
let generation = 0;   // bumped by cancel(), so a half-spoken list of phrases stops
export const state = { lastError: "" };

// A tiny silent MP3, used to unlock playback on iPhone.
const SILENCE = "data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjYwLjE2LjEwMAAAAAAAAAAAAAAA//NwwAAAAAAAAAAAAEluZm8AAAAPAAAACAAAA/oAR0dHR0dHR0dHR0dHYmJiYmJiYmJiYmJifHx8fHx8fHx8fHx8fJaWlpaWlpaWlpaWlrGxsbGxsbGxsbGxsbHLy8vLy8vLy8vLy8vl5eXl5eXl5eXl5eXl////////////////AAAAAExhdmM2MC4zMQAAAAAAAAAAAAAAACQC1AAAAAAAAAP6yysejgAAAAAAAAAAAAAAAAD/80DEAAAAA0gAAAAATEFNRTMuMTAwVVVVVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/zQsRbAAADSAAAAABVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/zQMSkAAADSAAAAABVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NCxKMAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NAxKQAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/80LEowAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/80DEpAAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/zQsSjAAADSAAAAABVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVQ==";

function audio() {
  if (!el) {
    el = new Audio();
    el.preload = "auto";
    el.setAttribute("playsinline", "");
  }
  return el;
}

/** Choose the voice: a recorded voice id ("george"), or "" for the phone's voice. */
export async function useVoice(id, opts = {}) {
  ttsOpts = opts;
  if (!id) { voiceId = null; clips = new Set(); return 0; }
  try {
    const res = await fetch(`audio/${id}/index.json`, { cache: "no-cache" });
    const keys = res.ok ? await res.json() : [];
    clips = new Set(keys);
    voiceId = id;
  } catch {
    clips = new Set();
    voiceId = id;
  }
  return clips.size;
}
export const setTtsOptions = (opts) => { ttsOpts = opts; };
export const hasClip = (text) => !!voiceId && clips.has(clipKey(text));
export const clipCount = () => clips.size;
const url = (text) => `audio/${voiceId}/${clipKey(text)}.mp3`;

/** Call from a tap: unlocks both recorded playback and the phone's voice. */
export function unlock() {
  sp.unlock();
  const a = audio();
  if (a.dataset.unlocked) return;
  a.src = SILENCE;
  const p = a.play();
  if (p && p.then) p.then(() => { a.dataset.unlocked = "1"; }).catch(() => {});
}

/** Fetch upcoming clips in advance, so they play instantly even on a slow connection. */
export function prefetch(texts) {
  for (const t of texts) if (hasClip(t)) fetch(url(t)).catch(() => {});
}

function playClip(text) {
  return new Promise((resolve) => {
    const a = audio();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      a.onended = a.onerror = null;
      current = null;
      resolve(ok);
    };
    const timer = setTimeout(() => finish(true), 20000);
    current = { stop: () => { a.pause(); finish(true); } };
    a.onended = () => finish(true);
    a.onerror = () => { state.lastError = "clip failed to load"; finish(false); };
    a.src = url(text);
    a.playbackRate = ttsOpts.rate || 1; // the Speed setting applies to recordings too
    a.preservesPitch = true;
    const p = a.play();
    if (p && p.catch) p.catch((e) => { state.lastError = `play blocked: ${e.name}`; finish(false); });
  });
}

/** Say one or more phrases in order. Each uses its recording if there is one. */
export async function say(...texts) {
  const gen = generation;
  for (const text of texts.flat()) {
    if (gen !== generation) return;
    if (!text) continue;
    if (hasClip(text) && (await playClip(text))) continue;
    await sp.speak(text, ttsOpts); // no recording, or it couldn't play: phone's voice
  }
}

export function cancel() {
  generation++;
  current?.stop();
  sp.cancelSpeech();
}
