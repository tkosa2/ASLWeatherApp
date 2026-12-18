# Bear ASL Weather 🐻

Type a city and **Bruno the bear** signs today's weather in American Sign Language.

- Weather comes from [Open-Meteo](https://open-meteo.com/) (free, no key needed).
- The ASL signing video comes from the [Sign-Speak](https://sign-speak.com/) v1 avatar API (`POST /v1/sign/generations`).
- **Bruno signs it himself.** The app tracks the Sign-Speak signer's body, both hands (21 points each)
  and face with [MediaPipe Holistic](https://ai.google.dev/edge/mediapipe), then replays that motion on a
  3D cartoon bear built with [three.js](https://threejs.org/), with five-finger paws, eyebrows and mouth.
- Rain, snow, clouds or sun appear around Bruno to match the forecast.

## Run it

Requires Node.js 18 or newer.

```bash
npm install
cp .env.example .env        # then paste your Sign-Speak key into .env
npm start                   # http://localhost:3000
```

Open `http://localhost:3000/?city=Denver` to jump straight to a city.

## How it works

1. The browser calls `GET /api/weather?city=...&units=F|C`.
2. The server finds the city, gets the forecast, and writes a short, plain English script
   (one idea per sentence, which gives the clearest signing). See `lib/weather-text.js`.
3. The browser sends that script to `POST /api/sign`. The server starts a Sign-Speak generation job
   (`Authorization: Bearer` key from `.env`), polls `GET /v1/sign/generations/{id}` until it completes,
   downloads the MP4 from `output.url`, caches it, and streams it back.
4. In the browser, `public/js/tracker.js` steps through the video at 24 frames a second with MediaPipe Holistic,
   matches each hand to the right wrist, fills short tracking gaps and smooths the motion.
5. `public/js/bear3d.js` places every arm and finger joint of the bear at the tracked points each frame.
   The hidden video is the clock, so **Slower** slows Bruno down, and **Show original signer** shows the
   Sign-Speak video in a corner to compare.

The Sign-Speak key only lives on the server. Never put it in `public/` or commit `.env`.

### Settings (`.env`)

| Variable | Default | Meaning |
| --- | --- | --- |
| `SIGN_SPEAK_API_KEY` | (required) | Your Sign-Speak secret key (the account needs credits) |
| `SIGN_SPEAK_AVATAR` | `default-female` | Signer avatar, e.g. `default-female`, `default-male`, `v2-subject-1` |
| `SIGN_SPEAK_MODEL` | `slg.3.md` | Sign generation model |
| `PORT` | `3000` | Port for the web server |

### About the avatar

Sign-Speak's API returns a video of a human signer, not animation data. Bruno copies that signer's motion,
so his signing is as good as the tracking: clear handshapes and movement usually come through well, but fast
or overlapping hands can be rough. Use **Show original signer** to check. The tracking model (about 14 MB)
downloads from Google's servers the first time.

## Tests

```bash
npm test
```
