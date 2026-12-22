// Loads question banks listed in questions/index.json and picks the next question.
//
// Question format (one JSON array per file):
//   { "id": "geo-cap-Q90", "t": "World capitals", "q": "What is the capital of France?",
//     "a": "Paris", "alt": ["Paree"], "d": 1, "src": "wikidata:Q142 P36" }
//   id  unique and stable (progress is stored against it)
//   t   topic, used for the per-topic scores
//   a   the answer as it is read out; alt = other accepted answers
//   d   difficulty 1 (easy) to 3 (hard)

import { NameIndex } from "./matcher.js";

export async function loadIndex() {
  const res = await fetch("questions/index.json", { cache: "no-cache" });
  return res.json();
}

export async function loadSubjects(index, subjectIds) {
  const questions = [];
  const names = new NameIndex();
  for (const subj of index.subjects.filter((s) => subjectIds.includes(s.id))) {
    const files = await Promise.all(subj.files.map((f) => fetch(`questions/${subj.id}/${f}`).then((r) => r.json())));
    for (const list of files) {
      for (const q of list) {
        q.s = subj.id;
        questions.push(q);
        names.addAll([q.a, ...(q.alt || []), ...(q.names || [])]);
      }
    }
  }
  return { questions, names };
}

export function topicsOf(questions) {
  const m = new Map();
  for (const q of questions) m.set(q.t, (m.get(q.t) || 0) + 1);
  return [...m.entries()].map(([t, n]) => ({ t, n })).sort((a, b) => a.t.localeCompare(b.t));
}

/**
 * Choose the next question.
 *  - About 1 in 3 questions (more if the wrong list is long) comes from your wrong list,
 *    weighted by how many times you've missed each one.
 *  - Otherwise a topic is chosen (bigger topics a little more often), then within it a
 *    question you've never seen, or else the one seen longest ago.
 *  - Nothing repeats within a session.
 */
export function pickNext(pool, progress, askedThisSession, minDifficulty = 1) {
  const byId = new Map(pool.map((q) => [q.id, q]));
  const fresh = pool.filter((q) => !askedThisSession.has(q.id) && (q.d || 2) >= minDifficulty);
  if (!fresh.length) return null;

  const wrong = Object.entries(progress.wrong)
    .filter(([id, w]) => !w.del && byId.has(id) && !askedThisSession.has(id));
  const wrongShare = Math.min(0.5, 0.25 + wrong.length / 400);
  if (wrong.length && Math.random() < wrongShare) {
    const total = wrong.reduce((s, [, w]) => s + w.n, 0);
    let r = Math.random() * total;
    for (const [id, w] of wrong) {
      r -= w.n;
      if (r <= 0) return byId.get(id);
    }
  }

  // Pick a topic first, so big topics don't crowd out small ones (weight = square root of
  // its size), then a question from it: one you haven't seen, else the longest ago.
  const byTopic = new Map();
  for (const q of fresh) (byTopic.get(q.t) || byTopic.set(q.t, []).get(q.t)).push(q);
  const topics = [...byTopic.entries()];
  let r = Math.random() * topics.reduce((sum, [, qs]) => sum + Math.sqrt(qs.length), 0);
  let inTopic = topics[topics.length - 1][1];
  for (const [, qs] of topics) { r -= Math.sqrt(qs.length); if (r <= 0) { inTopic = qs; break; } }

  const unseen = inTopic.filter((q) => !progress.seen[q.id]);
  if (unseen.length) return unseen[Math.floor(Math.random() * unseen.length)];
  // Everything in the topic seen: pick randomly among the oldest 10%.
  const sorted = inTopic.slice().sort((a, b) => progress.seen[a.id] - progress.seen[b.id]);
  const oldest = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 10)));
  return oldest[Math.floor(Math.random() * oldest.length)];
}
