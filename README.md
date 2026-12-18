# Bear ASL Weather 🐻

Type a city and **Bruno the bear** signs today's weather in American Sign Language.

- Weather comes from [Open-Meteo](https://open-meteo.com/) (free, no key needed).
- The ASL signing video comes from the [Sign-Speak](https://sign-speak.com/) ASL Production API (`/produce-sign`).
- Bruno shows the signing on the screen on his tummy, wears a hat that matches the weather, and waves while he waits.

## Run it

Requires Node.js 18 or newer. There are no npm dependencies.

```bash
cp .env.example .env        # then paste your Sign-Speak key into .env
npm start                   # http://localhost:3000
```

Open `http://localhost:3000/?city=Denver` to jump straight to a city.

## How it works

1. The browser calls `GET /api/weather?city=...&units=F|C`.
2. The server finds the city, gets the forecast, and writes a short, plain English script
   (one idea per sentence, which gives the clearest signing). See `lib/weather-text.js`.
3. The browser sends that script to `POST /api/sign`. The server calls Sign-Speak with the key from `.env`,
   polls while the video renders, caches it, and streams the MP4 back.

The Sign-Speak key only lives on the server. Never put it in `public/` or commit `.env`.

### Settings (`.env`)

| Variable | Default | Meaning |
| --- | --- | --- |
| `SIGN_SPEAK_API_KEY` | (required) | Your private Sign-Speak key from https://client.sign-speak.com/portal/keys |
| `SIGN_SPEAK_MODEL` | `FEMALE` | Signer model: `FEMALE` or `MALE` |
| `PORT` | `3000` | Port for the web server |

### About the avatar

Sign-Speak's standard production models are realistic human signers. Bruno is the presenter around that
video: the signing plays on his tummy screen. A fully bear-shaped signer would need a custom avatar from
Sign-Speak (they list personalized avatars as a partnership feature).

## Tests

```bash
npm test
```
