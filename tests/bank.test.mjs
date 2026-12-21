// Whole-bank checks: every question is well formed, and saying its answer is marked right.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { checkAnswer, NameIndex } from "../js/matcher.js";

const index = JSON.parse(readFileSync(new URL("../questions/index.json", import.meta.url)));
const all = [];
for (const s of index.subjects) for (const f of s.files)
  all.push(...JSON.parse(readFileSync(new URL(`../questions/${s.id}/${f}`, import.meta.url))).map((q) => ({ ...q, file: f })));
const names = new NameIndex();
for (const q of all) names.addAll([q.a, ...(q.alt || [])]);

test("questions are well formed with unique ids", () => {
  const ids = new Set();
  for (const q of all) {
    assert.ok(q.id && q.t && q.q && q.a, `incomplete: ${JSON.stringify(q)}`);
    assert.ok(!ids.has(q.id), `duplicate id ${q.id}`);
    ids.add(q.id);
    assert.ok([1, 2, 3].includes(q.d), `bad difficulty ${q.id}`);
  }
});

test("saying the answer (or its first listed option) is marked right", () => {
  const failures = [];
  let worst = 0;
  for (const q of all) {
    const say = q.a.includes(" or ") ? q.a.split(/, | or /)[0] : q.a;
    const t0 = performance.now();
    const r = checkAnswer([say], q, names);
    worst = Math.max(worst, performance.now() - t0);
    if (!r.correct) failures.push(`${q.file}: ${q.q} -> ${say}`);
  }
  console.log(`${all.length} questions, slowest check ${worst.toFixed(0)} ms`);
  assert.deepEqual(failures, []);
});
