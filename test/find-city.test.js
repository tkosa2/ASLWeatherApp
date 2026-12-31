const test = require("node:test");
const assert = require("node:assert");
const { findCity } = require("../lib/find-city");

// A small copy of how Open-Meteo searches: the typed text matches the start of a name, and text after a
// comma has to be the exact region or country.
const PLACES = [
  ["San Francisco Cajonos", "Oaxaca", "Mexico", "MX", 268], ["San Francisco Coacalco", "México", "Mexico", "MX", 277959],
  ["San Francisco", "California", "United States", "US", 827526], ["San Francisco", "Caraga", "Philippines", "PH", 79718],
  ["Portland", "Oregon", "United States", "US", 652503], ["Portland", "Maine", "United States", "US", 68408],
  ["Paris", "Île-de-France", "France", "FR", 2138551], ["Paris", "Texas", "United States", "US", 24782],
  ["London", "England", "United Kingdom", "GB", 8961989], ["London", "Kentucky", "United States", "US", 8126],
  ["Birmingham", "England", "United Kingdom", "GB", 1144919], ["Birmingham", "Alabama", "United States", "US", 200733],
  ["Oaxaca City", "Oaxaca", "Mexico", "MX", 262566], ["Toronto", "Ontario", "Canada", "CA", 2731571],
  ["Kansas City", "Missouri", "United States", "US", 508090], ["Kansas", "Oklahoma", "United States", "US", 802],
  ["Washington", "Utah", "United States", "US", 27993], ["Washington D.C.", "District of Columbia", "United States", "US", 689545], ["New York", "New York", "United States", "US", 8804190],
  ["Saint Paul", "Minnesota", "United States", "US", 311527], ["Las Vegas", "Nevada", "United States", "US", 641903],
  ["Ho Chi Minh City", "Ho Chi Minh", "Vietnam", "VN", 8993082], ["Athens", "Georgia", "United States", "US", 127315],
].map(([name, admin1, country, country_code, population]) => ({ name, admin1, country, country_code, population }));

const search = async (query, code) => {
  const [name, where] = query.toLowerCase().split(", ");
  return PLACES.filter((p) => p.name.toLowerCase().startsWith(name.replace(/^st\.? /, "saint ")) && (!code || p.country_code === code)
    && (!where || [p.admin1, p.country].some((r) => r.toLowerCase() === where)));
};
const find = async (text) => { const p = await findCity(text, search); return p && `${p.name}, ${p.admin1}`; };

for (const [text, want] of [
  ["San Francisco Ca", "San Francisco, California"], ["San Francisco, CA", "San Francisco, California"],
  ["San Francisco", "San Francisco, California"], ["San Francisco Cajonos", "San Francisco Cajonos, Oaxaca"],
  ["hey how about San Francisco California", "San Francisco, California"], ["San Francisco USA", "San Francisco, California"],
  ["Portland", "Portland, Oregon"], ["Portland ME", "Portland, Maine"], ["Portland Or", "Portland, Oregon"],
  ["Birmingham", "Birmingham, Alabama"], ["Birmingham England", "Birmingham, England"], ["Athens Georgia", "Athens, Georgia"],
  ["Paris", "Paris, Île-de-France"], ["Paris Texas", "Paris, Texas"], ["London", "London, England"], ["London KY", "London, Kentucky"],
  ["Toronto Canada", "Toronto, Ontario"], ["Oaxaca Mexico", "Oaxaca City, Oaxaca"], ["Kansas City", "Kansas City, Missouri"],
  ["Washington DC", "Washington D.C., District of Columbia"], ["New York City", "New York, New York"], ["St. Paul", "Saint Paul, Minnesota"], ["Washington", "Washington D.C., District of Columbia"],
  ["hey, how about Las Vegas?", "Las Vegas, Nevada"], ["Ho Chi Minh", "Ho Chi Minh City, Ho Chi Minh"], ["Narnia", null],
]) test(`"${text}" finds ${want}`, async () => assert.equal(await find(text), want));
