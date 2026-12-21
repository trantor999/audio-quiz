import assert from "node:assert/strict";
import { test } from "node:test";

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const store = await import("../js/store.js");

test("phone and laptop progress merge without losing answers", () => {
  const q1 = { id: "a", t: "World capitals" }, q2 = { id: "b", t: "Rivers" };
  mem.set("aq.device", "phone");
  const phone = store.emptyProgress();
  store.recordAnswer(phone, q1, false);
  store.recordAnswer(phone, q2, true);
  mem.set("aq.device", "laptop");
  const laptop = store.emptyProgress();
  store.recordAnswer(laptop, q2, false);
  const m = store.merge(phone, laptop);
  const t = store.totals(m);
  assert.deepEqual([t.c, t.w], [1, 2]);
  assert.deepEqual(Object.keys(t.topics).sort(), ["Rivers", "World capitals"]);
  assert.deepEqual(store.wrongIds(m).map((w) => w.id).sort(), ["a", "b"]);
  // Merging again changes nothing.
  assert.deepEqual(store.merge(m, laptop), store.merge(m, m));
});

test("redemption clears a question; a miss keeps it", () => {
  const p = store.emptyProgress(), q = { id: "x", t: "T" }, r = { id: "y", t: "T" };
  store.recordAnswer(p, q, false); store.recordAnswer(p, r, false);
  store.recordAnswer(p, q, true, { redemption: true });
  store.recordAnswer(p, r, false, { redemption: true });
  assert.deepEqual(store.wrongIds(p).map((w) => [w.id, w.n]), [["y", 2]]);
});

test("newest change to a wrong-list entry wins across devices", () => {
  const a = store.emptyProgress(), b = store.emptyProgress();
  a.wrong.x = { n: 2, t: 100 };
  b.wrong.x = { n: 0, t: 200, del: true };
  assert.equal(store.wrongIds(store.merge(a, b)).length, 0);
});
