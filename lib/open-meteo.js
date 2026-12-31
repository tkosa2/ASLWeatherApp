// Gets JSON from Open-Meteo for one weather request.
//
// Some hosts can't always reach Open-Meteo (from Azure, connections to it have timed out). The viewer's browser
// usually can, so when a lookup can't connect, the request ends with the list of addresses it still needs
// (err.lookUp). The browser gets those and sends the request again with the answers (found).

const TIMEOUT_MS = 4000;
const PAUSE_MS = 10 * 60 * 1000; // after a failure, leave that host to the browser for a while instead of waiting again
const pausedUntil = new Map(); // host -> time

function openMeteo(found = {}) {
  const needed = new Set();
  const running = [];

  async function ask(url) {
    if (Object.hasOwn(found, url)) return found[url];
    const { host } = new URL(url);
    if ((pausedUntil.get(host) || 0) > Date.now()) { needed.add(url); throw unreachable(); }
    let res, data;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      data = await res.json();
    } catch (err) {
      console.warn(`Could not reach ${host} (${(err.cause && err.cause.code) || err.name}). Asking the browser to look instead.`);
      pausedUntil.set(host, Date.now() + PAUSE_MS);
      needed.add(url);
      throw unreachable();
    }
    if (!res.ok) throw Object.assign(new Error(`Weather lookup failed (${res.status})`), { status: 502 });
    return data;
  }

  return {
    get(url) {
      const answer = ask(String(url));
      running.push(answer);
      return answer;
    },
    // Runs work() and, if it couldn't connect, adds every address that was being looked up to the error.
    async run(work) {
      try {
        return await work();
      } catch (err) {
        await Promise.allSettled(running);
        if (needed.size) throw Object.assign(unreachable(), { lookUp: [...needed] });
        throw err;
      }
    },
  };
}

const unreachable = () => Object.assign(new Error("Could not reach the weather service. Try again in a moment."), { status: 503 });

module.exports = { openMeteo, resume: () => pausedUntil.clear() };
