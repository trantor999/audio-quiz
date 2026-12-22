// Every sentence the quiz speaks, in one place.
//
// Each phrase is pre-recorded with a natural voice by tools/build_audio.py, which lists them
// with tools/list_phrases.mjs. Sentences with numbers in them are split into short pieces
// ("You got 7," + "out of 10.") so that a few thousand recordings cover every case.
// Anything not recorded (a new question, a number past the recorded range) is read by the
// phone's own voice instead.

export const MAX_COUNT = 200;    // scores and counts recorded up to this
export const MAX_QUESTION = 300; // "Question N." recorded up to this

export const P = {
  questionNo: (n) => `Question ${n}.`,
  redemptionNo: (n) => `Redemption question ${n}.`,
  topic: (t) => `${t}.`,
  question: (q) => q.say || q.q,
  answer: (q) => `The answer is ${q.sayA || q.a}.`,
  no: "No.",
  timeUp: "Time's up.",
  correct: "Correct!",
  notCaught: "Sorry, I didn't catch that.",
  streak: (n) => `That's ${n} in a row!`,
  hereWeGo: "Here we go. Say stop when you want to finish.",
  hereWeGoN: (n) => `Here we go. ${n} questions.`,
  allDone: "That's every question in your selection.",
  sessionOver: "Session over.",
  youGot: (c) => `You got ${c},`,
  outOf: (t) => `out of ${t}.`,
  noWrong: "No wrong answers, so no redemption round needed.",
  youMissed: (m) => `You missed ${m}.`,
  offer: "Say yes to start the redemption round, or no to finish.",
  offerAgain: "Say yes for the redemption round, or no to finish.",
  bye: "Okay. See you next time.",
  leaveIt: "I'll leave it there. Tap the redemption button whenever you like.",
  redemptionRound: "Redemption round.",
  nQuestions: (n) => (n === 1 ? "1 question." : `${n} questions.`),
  clearThem: "Get them right to clear them from your wrong list.",
  redemptionScore: (c) => `Redemption score: ${c},`,
  stay: (n) => (n === 1 ? "1 stays on your wrong list." : `${n} stay on your wrong list.`),
  allCleared: "All cleared!",
  again: "Say new session to go again, or stop to finish.",
  rateSample: "This is how fast I'll read the questions.",
  voiceSample: "Hello, I'll be your quizmaster.",
  testSpeak: "Hello. If you can hear this in your AirPods, speaking works.",
};

const range = (a, b, step = 1) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);

// Every fixed phrase (not counting the questions themselves), for the recorder.
export function stockPhrases(topics = []) {
  const out = [];
  for (const v of Object.values(P)) if (typeof v === "string") out.push(v);
  for (const n of range(1, MAX_QUESTION)) out.push(P.questionNo(n));
  for (const n of range(1, MAX_COUNT)) {
    out.push(P.redemptionNo(n), P.outOf(n), P.youMissed(n), P.nQuestions(n), P.stay(n));
  }
  for (const n of range(0, MAX_COUNT)) out.push(P.youGot(n), P.redemptionScore(n));
  for (const n of range(5, MAX_QUESTION, 5)) out.push(P.streak(n));
  for (const n of [10, 20, 30, 50]) out.push(P.hereWeGoN(n));
  for (const t of topics) out.push(P.topic(t));
  return out;
}

// Phrases for one question: the question and its answer.
export const questionPhrases = (q) => [P.question(q), P.answer(q)];

// The key a recording is stored under (a 53-bit hash of the exact text, in hex).
export function clipKey(text) {
  const str = String(text).replace(/\s+/g, " ").trim();
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}
