// Forgiving answer checker for spoken answers.
// Works in the browser and in Node (for tests). No dependencies.
//
// How it decides:
//  1. Normalise everything (accents, case, punctuation, "St"/"Saint", filler words like "I think it's").
//  2. Exact match against the answer or any accepted alternative -> correct.
//  3. Otherwise a fuzzy match (edit distance + a rough "sounds like" key), with stricter
//     thresholds for short names so "Iran" never passes for "Iraq".
//  4. A distractor guard: if what you said matches a *different* known place better
//     (e.g. "Niger" when the answer is "Nigeria", "Slovenia" for "Slovakia"), it is wrong.

const FILLER_PREFIXES = [
  "i think it is", "i think its", "i think", "i believe its", "i believe",
  "is it", "it is", "its", "the answer is", "answer is", "answer", "maybe", "perhaps",
  "probably", "um", "uh", "er", "erm", "hmm", "ok", "okay", "so", "thats", "that is",
  "would it be", "could it be", "is that", "id say", "i would say", "i guess", "my answer is",
];

// Words that are often left off a place name: "Atlantic" for "Atlantic Ocean", "Victoria" for "Lake Victoria".
const OPTIONAL_WORDS = new Set([
  "the", "city", "of", "republic", "state", "province", "river", "lake", "mount", "mountain",
  "mountains", "island", "islands", "isle", "desert", "ocean", "national", "park", "town",
  "kingdom", "federal", "federation", "region", "prefecture", "territory", "county", "district",
  "department", "canton", "oblast", "krai", "voivodeship", "governorate", "autonomous", "community",
]);

const WORD_SUBS = {
  st: "saint", ste: "sainte", mt: "mount", ft: "fort", pt: "port", "&": "and",
  usa: "united states", us: "united states", uk: "united kingdom", uae: "united arab emirates",
  drc: "democratic republic of the congo",
};

const NUM_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

export function stripAccents(s) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/ß/g, "ss").replace(/[æ]/g, "ae").replace(/[ø]/g, "o").replace(/[ł]/g, "l")
    .replace(/[đð]/g, "d").replace(/[þ]/g, "th").replace(/[ı]/g, "i");
}

// Turn spoken numbers into digits: "three five three" -> "353", "two hundred and twelve" -> "212".
export function wordsToDigits(text) {
  const toks = text.split(" ");
  const out = [];
  let i = 0;
  while (i < toks.length) {
    if (!(toks[i] in NUM_WORDS) && toks[i] !== "hundred" && toks[i] !== "thousand" && !/^\d+$/.test(toks[i])) {
      out.push(toks[i]); i++; continue;
    }
    // Collect a run of number tokens.
    const run = [];
    while (i < toks.length && (toks[i] in NUM_WORDS || /^\d+$/.test(toks[i]) ||
           toks[i] === "hundred" || toks[i] === "thousand" || (toks[i] === "and" && run.length))) {
      run.push(toks[i]); i++;
    }
    while (run.length && run[run.length - 1] === "and") { run.pop(); i--; }
    const isWord = (t) => t in NUM_WORDS;
    if (run.includes("hundred") || run.includes("thousand") || run.some((t) => isWord(t) && NUM_WORDS[t] >= 10)) {
      // Spoken as a cardinal number.
      let total = 0, cur = 0;
      for (const t of run) {
        if (t === "and") continue;
        if (/^\d+$/.test(t)) cur += Number(t);
        else if (t === "hundred") cur = (cur || 1) * 100;
        else if (t === "thousand") { total += (cur || 1) * 1000; cur = 0; }
        else cur += NUM_WORDS[t];
      }
      out.push(String(total + cur));
    } else {
      // Spoken digit by digit.
      out.push(run.filter((t) => t !== "and").map((t) => (/^\d+$/.test(t) ? t : String(NUM_WORDS[t]))).join(""));
    }
  }
  return out.join(" ");
}

export function normalize(text) {
  let s = stripAccents(String(text || "").toLowerCase());
  s = s.replace(/&/g, " and ").replace(/['’`]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  s = s.split(" ").map((w) => WORD_SUBS[w] ?? w).join(" ");
  s = wordsToDigits(s);
  // Join digit groups "3 5 3" -> "353".
  s = s.replace(/\b(\d+)(?: (?=\d))/g, "$1");
  return s.replace(/\s+/g, " ").trim();
}

export function stripFillers(s) {
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of FILLER_PREFIXES) {
      if (s === f) return s;
      if (s.startsWith(f + " ")) { s = s.slice(f.length + 1); changed = true; }
    }
  }
  // Trailing hedges.
  s = s.replace(/ (i think|maybe|perhaps|probably|is it|right|please)$/g, "");
  return s.trim();
}

function core(s) {
  const words = s.split(" ").filter((w) => !OPTIONAL_WORDS.has(w));
  return words.length ? words.join(" ") : s;
}

const compact = (s) => s.replace(/ /g, "");

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

export function ratio(a, b) {
  const m = Math.max(a.length, b.length);
  return m ? 1 - levenshtein(a, b) / m : 1;
}

// A rough "sounds like" key that is tolerant of how speech recognisers spell foreign names.
export function soundKey(s) {
  let k = compact(s);
  const rules = [
    [/ph/g, "f"], [/gh/g, "g"], [/kh/g, "k"], [/th/g, "t"], [/sch/g, "s"], [/sh/g, "s"], [/ch/g, "c"],
    [/tz/g, "s"], [/dj/g, "j"], [/dzh?/g, "j"], [/dge/g, "j"], [/ck/g, "k"], [/q/g, "k"], [/x/g, "ks"],
    [/c(?=[eiy])/g, "s"], [/c/g, "k"], [/z/g, "s"], [/w/g, "v"], [/y/g, "i"], [/j/g, "y"],
    [/(?<=[^aeiou])h/g, ""], [/^h/, ""], [/[aeiou]+/g, "a"], [/(.)\1+/g, "$1"],
  ];
  for (const [re, rep] of rules) k = k.replace(re, rep);
  return k;
}

function threshold(len) {
  if (len <= 4) return 1.01; // short names: exact (after normalising) or sound-alike only
  if (len <= 7) return 0.8;
  return 0.78;
}

// Per-string forms used for matching, cached because the same names are compared again and again.
const formCache = new Map();
function forms(s) {
  let f = formCache.get(s);
  if (!f) {
    const c = compact(s), cc = compact(core(s));
    f = { s, c, cc, kc: soundKey(c), kcc: soundKey(cc) };
    if (formCache.size > 50000) formCache.clear();
    formCache.set(s, f);
  }
  return f;
}

// Score how well a spoken phrase matches one accepted answer, 0..1.
function scorePair(spoken, answer) {
  if (!spoken || !answer) return 0;
  if (spoken === answer) return 1;
  const S = forms(spoken), A = forms(answer);
  if (S.c === A.c) return 1;
  if (S.cc === A.cc || S.cc === A.c || S.c === A.cc) return 0.99;
  let best = 0;
  for (const [x, y, kx, ky] of [[S.c, A.c, S.kc, A.kc], [S.cc, A.cc, S.kcc, A.kcc]]) {
    if (!x || !y) continue;
    const len = Math.min(x.length, y.length);
    const lenGap = Math.abs(x.length - y.length) / Math.max(x.length, y.length);
    const keyGap = Math.abs(kx.length - ky.length) / Math.max(kx.length, ky.length, 1);
    if (lenGap > 0.3 && keyGap > 0.25) continue; // too different in length to match either way
    if (lenGap <= 0.25) {
      const r = ratio(x, y);
      if (r >= threshold(len)) best = Math.max(best, r);
    }
    // Sound-alike: only trusted when the key is reasonably long.
    if (ky.length >= 3 && keyGap <= 0.25) {
      if (kx === ky) best = Math.max(best, 0.9);
      else if (len >= 6) {
        // Longer names get a little more slack: recognisers mangle foreign names.
        const kr = ratio(kx, ky);
        const need = ky.length >= 7 ? 0.77 : 0.84;
        if (kr >= need) best = Math.max(best, 0.79 + (kr - need) * 0.5);
      }
    }
  }
  return best;
}

function bestScore(spoken, answers) {
  let best = 0, which = null;
  for (const a of answers) {
    const s = scorePair(spoken, a);
    if (s > best) { best = s; which = a; if (s === 1) break; }
  }
  return { score: best, which };
}

// Build an index of every place name in the question bank, used to catch near-miss distractors.
export class NameIndex {
  constructor() { this.names = new Set(); }
  addAll(list) { for (const n of list) { const x = normalize(n); if (x) this.names.add(x); } }
}

function phrases(spoken) {
  const toks = spoken.split(" ").filter(Boolean);
  const out = [];
  for (let n = Math.min(5, toks.length); n >= 1; n--) {
    for (let i = 0; i + n <= toks.length; i++) out.push(toks.slice(i, i + n).join(" "));
  }
  return out;
}

/**
 * Check spoken alternatives against a question.
 * @param {string[]} heard - transcripts from speech recognition (best first)
 * @param {{a:string, alt?:string[]}} question
 * @param {NameIndex} [index] - all names in the bank, for the distractor guard
 * @returns {{correct:boolean, score:number, heard:string, matched:string|null}}
 */
export function checkAnswer(heard, question, index) {
  const accepted = [question.a, ...(question.alt || [])].map(normalize).filter(Boolean);
  const acceptedSet = new Set(accepted);
  const distractors = index ? [...index.names].filter((n) => !acceptedSet.has(n)) : [];
  let result = { correct: false, score: 0, heard: heard[0] || "", matched: null };

  for (const raw of heard) {
    const spoken = stripFillers(normalize(raw));
    if (!spoken) continue;
    // Whole utterance first.
    const whole = bestScore(spoken, accepted);
    if (whole.score === 1) return { correct: true, score: 1, heard: raw, matched: whole.which };
    const dWhole = distractors.length ? bestScore(spoken, distractors) : { score: 0 };
    if (whole.score > 0 && whole.score > dWhole.score) {
      if (whole.score > result.score) result = { correct: true, score: whole.score, heard: raw, matched: whole.which };
      continue;
    }
    if (dWhole.score >= 0.99) continue; // clearly said a different place
    // Then look for the answer inside a longer sentence ("I'm going to go with Ouagadougou").
    for (const p of phrases(spoken)) {
      if (p === spoken) continue;
      const m = bestScore(p, accepted);
      if (!m.score) continue;
      const d = distractors.length ? bestScore(p, distractors) : { score: 0 };
      if (m.score > d.score && m.score > result.score) {
        result = { correct: true, score: m.score, heard: raw, matched: m.which };
      }
    }
  }
  return result;
}

// Voice commands understood while the quiz is listening for an answer.
const COMMANDS = {
  repeat: ["repeat", "say again", "say that again", "again", "pardon", "what", "sorry", "repeat the question", "come again"],
  skip: ["skip", "pass", "next", "i dont know", "dont know", "no idea", "dunno", "give up", "i give up", "no clue", "not sure", "next question"],
  stop: ["stop", "end", "end session", "finish", "finished", "stop quiz", "end quiz", "thats enough", "quit", "done", "im done", "stop session"],
  pause: ["pause", "hold on", "wait", "pause quiz"],
  yes: ["yes", "yeah", "yep", "yup", "sure", "go", "ok", "okay", "start", "go on", "lets go", "do it", "please", "yes please",
        "redemption", "redeem", "redemption round", "start redemption", "start the redemption round", "start redemption round"],
  no: ["no", "nope", "no thanks", "not now", "skip it", "skip redemption"],
  newSession: ["new session", "new quiz", "another session", "start again", "play again", "again please", "new round", "keep going", "carry on", "continue"],
};

export function parseCommand(heard, allowed = Object.keys(COMMANDS)) {
  for (const raw of heard) {
    const s = normalize(raw).replace(/ please$/, "").replace(/^(ok|okay) (?=.)/, "");
    for (const cmd of allowed) {
      const list = COMMANDS[cmd] || [];
      if (list.includes(s)) return cmd;
    }
  }
  return null;
}
