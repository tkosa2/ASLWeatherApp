import test from "node:test";
import assert from "node:assert";
import { cityFromSigns, readAnswer } from "../public/js/city-from-signs.mjs";

test("finds the city in recognized signing", () => {
  assert.equal(cityFromSigns("WEATHER SEATTLE?"), "Seattle");
  assert.equal(cityFromSigns("what weather in denver today"), "Denver");
  assert.equal(cityFromSigns("S-E-A-T-T-L-E"), "Seattle");
  assert.equal(cityFromSigns("fs-BOSTON WEATHER"), "Boston");
  assert.equal(cityFromSigns("NEW YORK weather"), "New York");
  assert.equal(cityFromSigns("HELLO"), "");
  assert.equal(cityFromSigns("hey how about las vegas"), "Las Vegas");
});

test("keeps the state that goes with a city", () => {
  for (const t of ["SAN FRANCISCO, CA", "S-A-N F-R-A-N-C-I-S-C-O C-A", "San Francisco, C A", "weather San Francisco, C.A."]) {
    assert.equal(cityFromSigns(t), "San Francisco Ca", t);
  }
  assert.equal(cityFromSigns("WEATHER PORTLAND, OR"), "Portland Or");
  assert.equal(cityFromSigns("what's the weather in Portland"), "Portland");
  assert.equal(cityFromSigns("KANSAS CITY"), "Kansas City");
  assert.equal(cityFromSigns("city Denver"), "Denver");
});

test("AGAIN and REPEAT ask for the same report", () => {
  for (const t of ["AGAIN", "Repeat.", "again please", "Can you repeat that?", "Sign it again.", "one more time", "NO, AGAIN"]) {
    assert.equal(readAnswer(t).kind, "repeat", t);
  }
  assert.equal(readAnswer("don't repeat").kind, "no");
  assert.deepEqual(readAnswer("SEATTLE AGAIN"), { kind: "city", city: "Seattle" });
});

test("answers to \"do you want a different city?\"", () => {
  for (const t of ["YES", "yes I want a different city", "ANOTHER CITY"]) assert.equal(readAnswer(t).kind, "yes", t);
  for (const t of ["NO", "no thank you", "I don't want a different city"]) assert.equal(readAnswer(t).kind, "no", t);
  assert.deepEqual(readAnswer("YES, D-E-N-V-E-R"), { kind: "city", city: "Denver" });
  assert.deepEqual(readAnswer("different city, New York"), { kind: "city", city: "New York" });
  for (const t of ["HELLO", "", "..."]) assert.equal(readAnswer(t).kind, "none", t);
});
