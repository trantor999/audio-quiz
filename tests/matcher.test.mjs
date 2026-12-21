import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer, NameIndex, normalize, parseCommand } from "../js/matcher.js";

const index = new NameIndex();
index.addAll([
  "Niger", "Nigeria", "Slovakia", "Slovenia", "Austria", "Australia", "Iran", "Iraq", "Guinea",
  "Guinea-Bissau", "Equatorial Guinea", "Papua New Guinea", "Republic of the Congo",
  "Democratic Republic of the Congo", "Dominica", "Dominican Republic", "Sudan", "South Sudan",
  "Mali", "Malawi", "Gambia", "Zambia", "Latvia", "Lithuania", "Colombia", "Ouagadougou",
  "Kuala Lumpur", "Paris", "Washington", "Wellington", "Bern", "Berlin", "Ulaanbaatar", "Reykjavík",
  "Côte d'Ivoire", "Saint Kitts and Nevis", "Abuja", "Accra",
]);

const yes = (heard, q) => assert.equal(checkAnswer([].concat(heard), q, index).correct, true, `${heard} should match ${q.a}`);
const no = (heard, q) => assert.equal(checkAnswer([].concat(heard), q, index).correct, false, `${heard} should NOT match ${q.a}`);

test("exact and accented", () => {
  yes("Reykjavik", { a: "Reykjavík" });
  yes("cote d'ivoire", { a: "Côte d'Ivoire", alt: ["Ivory Coast"] });
  yes("Ivory Coast", { a: "Côte d'Ivoire", alt: ["Ivory Coast"] });
});

test("fillers and sentences", () => {
  yes("I think it's Paris", { a: "Paris" });
  yes("is it Kuala Lumpur", { a: "Kuala Lumpur" });
  yes("I'm going to go with Ouagadougou", { a: "Ouagadougou" });
  yes("the answer is Ulan Bator", { a: "Ulaanbaatar", alt: ["Ulan Bator"] });
});

test("near misses and recogniser spellings", () => {
  yes("Wagadugu", { a: "Ouagadougou" });
  yes("Ulan Batur", { a: "Ulaanbaatar" });
  yes("Olan Baar", { a: "Ulaanbaatar", alt: ["Ulan Bator"] }); // heard on a real iPhone
  yes("Kwala Lumpur", { a: "Kuala Lumpur" });
  yes("Reikiavik", { a: "Reykjavík" });
  yes("Tegucigalpa", { a: "Tegucigalpa" });
  yes("Tegusigalpa", { a: "Tegucigalpa" });
  yes("Atlantic", { a: "Atlantic Ocean" });
  yes("Victoria", { a: "Lake Victoria" });
  yes("St Kitts and Nevis", { a: "Saint Kitts and Nevis" });
  yes("Columbia", { a: "Colombia" });
});

test("look-alikes are rejected", () => {
  no("Niger", { a: "Nigeria" });
  no("Nigeria", { a: "Niger" });
  no("Slovenia", { a: "Slovakia" });
  no("Austria", { a: "Australia" });
  no("Iran", { a: "Iraq" });
  no("Guinea", { a: "Guinea-Bissau" });
  no("Democratic Republic of the Congo", { a: "Republic of the Congo" });
  no("South Sudan", { a: "Sudan" });
  no("Malawi", { a: "Mali" });
  no("Zambia", { a: "Gambia", alt: ["The Gambia"] });
  no("Latvia", { a: "Lithuania" });
  no("Berlin", { a: "Bern" });
  no("Washington", { a: "Wellington" });
  no("Dominican Republic", { a: "Dominica" });
  no("Abuja", { a: "Accra" });
  no("", { a: "Paris" });
});

test("numbers", () => {
  assert.equal(normalize("three five three"), "353");
  assert.equal(normalize("plus three hundred and fifty three"), "plus 353");
  yes("three five three", { a: "353" });
  yes("+353", { a: "353" });
  yes("plus 3 5 3", { a: "353" });
  no("three five four", { a: "353" });
});

test("alternatives from recogniser", () => {
  yes(["Wagga doogoo", "Ouagadougou"], { a: "Ouagadougou" });
});

test("commands", () => {
  assert.equal(parseCommand(["Repeat"]), "repeat");
  assert.equal(parseCommand(["I don't know"]), "skip");
  assert.equal(parseCommand(["End session"]), "stop");
  assert.equal(parseCommand(["yes please"], ["yes", "no", "newSession", "stop"]), "yes");
  assert.equal(parseCommand(["redemption round"], ["yes", "no"]), "yes");
  assert.equal(parseCommand(["Paris"]), null);
});
