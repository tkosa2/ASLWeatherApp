import test from "node:test";
import assert from "node:assert";
import { startCity, DEFAULT_CITY } from "../public/js/my-city.mjs";

const at = (latitude, longitude) => ({ getCurrentPosition: (ok) => ok({ coords: { latitude, longitude } }) });
const answer = (body, ok = true) => async () => ({ ok, json: async () => body });

test("finds the city and sends only a rough location", async () => {
  let asked;
  const get = async (url) => { asked = url; return { ok: true, json: async () => ({ city: "Tacoma", principalSubdivision: "Washington", countryCode: "US" }) }; };
  assert.deepEqual(await startCity({ geolocation: at(47.252876, -122.444291), get }),
    { name: "Tacoma", region: "Washington", country: "United States", latitude: 47.25, longitude: -122.44 });
  assert.match(asked, /latitude=47\.25&longitude=-122\.44&/);
});

test("starts with Los Angeles when the location is refused, missing or can't be named", async () => {
  const refuse = { getCurrentPosition: (ok, no) => no(new Error("User denied Geolocation")) };
  assert.equal(await startCity({ geolocation: refuse, get: () => assert.fail("nothing should be sent") }), DEFAULT_CITY);
  assert.equal(await startCity({ geolocation: null }), DEFAULT_CITY);
  assert.equal(await startCity({ geolocation: at(0, 0), get: answer({ city: "", locality: "" }) }), DEFAULT_CITY);
  assert.equal(await startCity({ geolocation: at(47, -122), get: answer({}, false) }), DEFAULT_CITY);
  assert.equal(await startCity({ geolocation: at(47, -122), get: async () => { throw new Error("offline"); } }), DEFAULT_CITY);
  // The viewer never answers the browser's question
  assert.equal(await startCity({ geolocation: { getCurrentPosition() {} }, wait: 20 }), DEFAULT_CITY);
  assert.equal(DEFAULT_CITY.name, "Los Angeles");
});
