import test from "node:test";
import assert from "node:assert";
import { cityFromSigns } from "../public/js/city-from-signs.mjs";

test("finds the city in recognized signing", () => {
  assert.equal(cityFromSigns("WEATHER SEATTLE?"), "Seattle");
  assert.equal(cityFromSigns("what weather in denver today"), "Denver");
  assert.equal(cityFromSigns("S-E-A-T-T-L-E"), "Seattle");
  assert.equal(cityFromSigns("fs-BOSTON WEATHER"), "Boston");
  assert.equal(cityFromSigns("NEW YORK weather"), "New York");
  assert.equal(cityFromSigns("HELLO"), "");
  assert.equal(cityFromSigns("hey how about las vegas"), "Las Vegas");
});
