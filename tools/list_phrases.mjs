// Lists every phrase the quiz can say, with the key its recording is stored under.
// Output (JSON, one item per line): {"key": "...", "text": "...", "group": "stock" | "<question file>"}
// Stock phrases come first, then questions in the order of questions/index.json.
import { readFileSync } from "node:fs";
import { stockPhrases, questionPhrases, clipKey } from "../js/phrases.js";

const root = new URL("../questions/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", root)));
const seen = new Set();
const out = [];
const add = (text, group) => {
  const key = clipKey(text);
  if (!text || seen.has(key)) return;
  seen.add(key);
  out.push({ key, text: text.replace(/\s+/g, " ").trim(), group });
};
const files = [];
for (const s of index.subjects) for (const f of s.files) files.push([s.id, f]);
const all = files.map(([s, f]) => [f, JSON.parse(readFileSync(new URL(`${s}/${f}`, root)))]);
const topics = [...new Set(all.flatMap(([, qs]) => qs.map((q) => q.t)))];
for (const t of stockPhrases(topics)) add(t, "stock");
for (const [f, qs] of all) for (const q of qs) for (const t of questionPhrases(q)) add(t, f);
for (const o of out) console.log(JSON.stringify(o));
