// Finds the city someone meant in signed or typed text ("hey, how about San Francisco CA?").
//
// Open-Meteo matches the start of a name, so "San Francisco CA" on its own finds the town of San Francisco
// Cajonos in Mexico. So a state or country at the end is looked up as one, whole names win over longer names
// that only start the same way, and US cities win unless a city elsewhere is far bigger (Paris, London).

const STATES = Object.fromEntries((
  "AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia," +
  "FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine," +
  "MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada," +
  "NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon," +
  "PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia," +
  "WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming").split(",").map((s) => [s.slice(0, 2).toLowerCase(), s.slice(3)]));
const STATE_NAMES = new Map(Object.values(STATES).map((s) => [s.toLowerCase(), s]));
const COUNTRIES = { us: "US", usa: "US", america: "US", "united states": "US", uk: "GB", england: "GB", britain: "GB" };

// Short names people sign for a city. After another city the same letters are a state ("New Orleans, LA").
const SHORT = {
  la: "Los Angeles", nyc: "New York", ny: "New York", sf: "San Francisco", "san fran": "San Francisco", sd: "San Diego",
  dc: "Washington D.C.", philly: "Philadelphia", vegas: "Las Vegas", nola: "New Orleans", kc: "Kansas City", okc: "Oklahoma City",
  slc: "Salt Lake City", stl: "St Louis", atl: "Atlanta", pdx: "Portland", indy: "Indianapolis", cincy: "Cincinnati",
  mpls: "Minneapolis", jax: "Jacksonville",
};
const inFull = (name) => SHORT[fold(name)] || SHORT[fold(name).replace(/ /g, "")] || name;

// A city elsewhere has to have this many times more people than the US one to be the likelier meaning.
const FAR_BIGGER = 20;
const MOST_LOOKUPS = 16;

// Words people sign or type around a city name.
const NOT_CITY = new Set(("hey hi hello how about what whats what's is the in at for of to a an and or today now tomorrow " +
  "tonight please tell me show you i want know like weather forecast temperature there here it its can could do does " +
  "will would going be outside city question wh-q ix pro check um uh so ok okay yes no thanks thank").split(" "));

const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’.]/g, "").replace(/-/g, " ")
  .replace(/^st /, "saint ").replace(/ dc$/, "").replace(/\s+/g, " ").trim();

function likeliest(places) {
  const people = (p) => p.population || 0;
  const biggest = (list) => list.reduce((a, b) => (!a || people(b) > people(a) ? b : a), null);
  const us = biggest(places.filter((p) => p.country_code === "US"));
  const other = biggest(places.filter((p) => p.country_code !== "US"));
  if (!us || !other) return us || other;
  return people(other) > FAR_BIGGER * Math.max(people(us), 1000) ? other : us;
}

// "CA", "C A", "California" or "USA" as a filter for the lookup. Anything else is tried as a region or country name.
function region(words) {
  const text = fold(words.join(" "));
  const state = STATES[text.replace(/ /g, "")] || STATE_NAMES.get(text);
  if (state) return { state };
  return COUNTRIES[text] ? { country: COUNTRIES[text] } : { name: text };
}

// search(name, country) returns Open-Meteo's results: [{ name, admin1, country_code, population, ... }]
async function findCity(text, search) {
  const seen = new Map();
  const lookup = (name, country = "") => {
    const key = `${name}|${country}`.toLowerCase();
    if (!seen.has(key)) seen.set(key, seen.size < MOST_LOOKUPS ? search(name, country) : Promise.resolve([]));
    return seen.get(key);
  };
  // Open-Meteo lists "St Louis" but "Saint Paul", so both spellings are looked up.
  const spellings = (name) => (/^(st|saint) /i.test(name) ? ["St", "Saint"].map((s) => name.replace(/^\S+/, s)) : [name]);
  const both = async (name, country) => (await Promise.all(spellings(name).map((n) => lookup(n, country)))).flat();
  const named = async (name) => (await Promise.all([both(name), both(name, "US")])).flat();
  const longer = (places, name) => places.filter((p) => fold(p.name).startsWith(`${fold(name)} `));
  const exact = (places, name) => places.filter((p) => fold(p.name) === fold(name));

  // Open-Meteo finds nothing for "Seattle.", and Sign-Speak ends its sentences with a period, so periods go.
  const words = text.replace(/\.(?=\p{L}{2})/gu, " ").replace(/\./g, "").replace(/[^\p{L}\p{N}\s'’-]/gu, " ")
    .split(/\s+/).map((w) => w.replace(/^['’-]+|['’-]+$/g, "")).filter(Boolean);
  const isFiller = (w) => NOT_CITY.has(w.toLowerCase().replace(/[.']/g, ""));
  const kept = words.filter((w) => !isFiller(w));

  const whole = async (list) => {
    if (!list.length) return null;
    const name = inFull(list.join(" "));
    // "Washington D.C." is looked up as "Washington", because periods aren't matched.
    return likeliest(exact(await named(name.replace(/ D\.C\.$/, "")), name));
  };
  // The last one to three words as a state or country: "Portland OR", "Paris Texas", "Oaxaca Mexico".
  const withRegion = async (list) => {
    for (let n = 1; n <= Math.min(3, list.length - 1); n++) {
      const city = inFull(list.slice(0, -n).join(" "));
      const r = region(list.slice(-n));
      const places = r.state ? (await both(`${city}, ${r.state}`, "US")).filter((p) => p.admin1 === r.state)
        : r.country ? await both(city, r.country)
        : await both(`${city}, ${r.name}`);
      const place = likeliest(exact(places, city)) || likeliest(longer(places, city));
      if (place) return place;
    }
    return null;
  };

  // Some states look like filler words (OR, IN, ME, OK, HI), so keep one that comes right after the city.
  const last = words.length - 1;
  const stateLast = last > 0 && isFiller(words[last]) && !isFiller(words[last - 1]) && STATES[fold(words[last])];
  let place = (await whole(words)) || (stateLast && (await withRegion([...kept, words[last]]))) || (await whole(kept)) || (await withRegion(kept));
  if (place) return place;

  // A name that goes on after what was signed ("Ho Chi Minh" for Ho Chi Minh City).
  const all = kept.join(" ");
  if (all) place = likeliest(longer(await named(all), all));
  // Then shorter runs of words, longest first.
  for (let n = Math.min(3, kept.length - 1); !place && n >= 1; n--) {
    for (let i = kept.length - n; !place && i >= 0; i--) {
      // Letters after something that wasn't found are a state, not Los Angeles or San Diego.
      if (n === 1 && i > 0 && STATES[fold(kept[i])]) continue;
      place = await whole(kept.slice(i, i + n));
    }
  }
  if (!place && all) place = likeliest(await named(all)); // a name cut short, like "Albuquerq"
  return place;
}

module.exports = { findCity };
