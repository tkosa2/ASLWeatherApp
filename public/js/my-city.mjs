// Finds the city the viewer is in, to greet them with its weather. The browser asks for permission first.
// BigDataCloud turns the location into a city name; its free service is meant to be called from the browser.

const LOOKUP = "https://api.bigdatacloud.net/data/reverse-geocode-client";

// About a kilometer: enough for a city and its weather, without giving away an address.
const round = (deg) => Math.round(deg * 100) / 100;

// Resolves to { name, region, country, latitude, longitude }, or null when the location is refused, slow or unknown.
export async function myCity({ geolocation = globalThis.navigator?.geolocation, get = fetch } = {}) {
  if (!geolocation) return null;
  try {
    const { coords } = await new Promise((resolve, reject) => {
      geolocation.getCurrentPosition(resolve, reject, { timeout: 8000, maximumAge: 60 * 60 * 1000 });
    });
    const latitude = round(coords.latitude), longitude = round(coords.longitude);
    const res = await get(`${LOOKUP}?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const place = await res.json();
    const name = place.city || place.locality;
    if (!name) return null;
    const country = /^[A-Z]{2}$/.test(place.countryCode) ? new Intl.DisplayNames(["en"], { type: "region" }).of(place.countryCode) : "";
    return { name, region: place.principalSubdivision || "", country, latitude, longitude };
  } catch (err) {
    console.info("Starting without the viewer's city:", err.message);
    return null;
  }
}
