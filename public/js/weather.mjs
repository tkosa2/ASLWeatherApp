// Asks the server for a weather report. If the server can't reach Open-Meteo itself, it answers with the
// addresses it needs. The browser gets those and asks again with the answers.

const MOST_ROUNDS = 10;

export async function fetchReport(query, get = fetch) {
  const found = {};
  let res = await get(`/api/weather?${query}`);
  let report = await res.json();
  for (let round = 0; !res.ok && report.lookUp && round < MOST_ROUNDS; round++) {
    await Promise.all(report.lookUp.map(async (url) => {
      try {
        const answer = await get(url);
        if (!answer.ok) throw new Error(`Open-Meteo answered ${answer.status}`);
        found[url] = await answer.json();
      } catch (err) {
        console.warn(err);
        throw new Error("Could not reach the weather service. Try again in a moment.");
      }
    }));
    res = await get("/api/weather", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: String(query), found }),
    });
    report = await res.json();
  }
  if (!res.ok) throw new Error(report.error || "Could not get the weather.");
  return report;
}
