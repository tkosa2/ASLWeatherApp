# ASL Weather 🐻

Type a city and **Bruno the bear** signs today's weather in American Sign Language.

- Weather comes from [Open-Meteo](https://open-meteo.com/) (free, no key needed).
- The ASL signing video comes from the [Sign-Speak](https://sign-speak.com/) v1 avatar API (`POST /v1/sign/generations`).
- **Bruno signs it himself.** The app tracks the Sign-Speak signer's body, both hands (21 points each)
  and face with [MediaPipe Holistic](https://ai.google.dev/edge/mediapipe), then replays that motion on a
  3D cartoon bear built with [three.js](https://threejs.org/), with five-finger paws, eyebrows and mouth.
- Bruno is drawn like an animated-film character: soft fur (`public/js/fur.js`), one smooth skin over each arm
  and paw (`public/js/paws.js`), big eyes that stay on the viewer, and film-style light and shadow. His palms are
  lighter than the backs of his paws so palm direction is easy to read. On slower computers he draws less fur, then fewer pixels.
- **Pick who signs:** Bruno the bear, Ziggy the gremlin, Timber the beaver or Pip the chipmunk. They share one rig, so every
  sign, face and outfit works for all of them. Their colors and shapes live in `public/js/characters.js`. The app remembers
  your choice, and links like `/?character=beaver&city=Denver` work too. Everything below about Bruno goes for his friends.
- Rain, snow, clouds or sun appear around Bruno to match the forecast, and he dresses for it: a scarf when it
  feels 45°F (7°C) or colder, sunglasses and a water bottle at 85°F (29°C) or hotter, and an umbrella on a pole
  behind him when it rains (so both paws stay free to sign).
- Before he signs, Bruno acts out the weather (`public/js/actions.js`): when it's cold he holds out his scarf
  and wraps it around his neck, when it rains he pops open an umbrella and twirls it over his head before slinging
  it on his back, and when it's hot he drinks a glass of water and goes "ahh". Then his paws are free to sign. While he
  waits for you to be ready, he keeps repeating them with a few seconds' rest in between.

## Run it

Requires Node.js 18 or newer.

```bash
npm install
cp .env.example .env        # then paste your Sign-Speak key into .env
npm start                   # http://localhost:3000
```

Open `http://localhost:3000/?city=Denver` to jump straight to a city.

## Eye contact

Bruno makes eye contact before he signs, like an ASL signer would: he acts out the weather, puts his paws down and
looks at you for about a second, then signs HELLO.

- **▶ Start** begins the report without a camera.
- **👀 Start when I look** uses your webcam. Bruno starts once you have looked at him for about a second. If you look
  away for about a second he stops and waits, then repeats the sentence you missed when you look back.
- If the **Sign a city** camera is already on, eye contact uses it too.

`public/js/gaze.mjs` estimates where your face and eyes point with MediaPipe Face Landmarker. It runs in the browser,
and the eye contact check doesn't save or send any video. It is a good guess, not exact: glasses, low light or a camera
far from the screen can make it less reliable. The angle limits are at the top of that file, and the timings are at the
top of `public/app.js`.

## Sign a city to Bruno

Press **🤟 Sign a city**, then sign or fingerspell a city (for example *WEATHER SEATTLE*) to your webcam.
The webcam streams straight to Sign-Speak's real-time **IRIS 5** recognition over WebRTC:

- **Continuous mode** shows your words on screen as they lock in, while you are still signing.
- **Sign activity detection** starts and stops recognition by itself, so there's nothing to press between questions.
- When you stop, Bruno looks up the city and signs the weather from his saved signs.

The server only hands the browser a short-lived client secret (`POST /v1/realtime/client_secrets`);
your secret key never leaves the server. Uses `iris.5.glance` with `iris.5.glimpse` for quick interim
captions; set `SIGN_SPEAK_SLR_MODEL=iris.5.view` or `iris.5.gaze` for higher accuracy at more delay.

## After the report

When the report ends, the signer asks a yes/no question, **DIFFERENT CITY YOU WANT?**, with raised eyebrows, then
waits with folded arms. While live signing is on (**🤟 Sign a city** or **🤟 Sign my answer**), you can sign:

- a city, to get its weather
- **AGAIN** or **REPEAT**, to see the same report again (this works during the report too)
- **YES** or **NO**

Without the camera, type a city or press **Sign again**. The camera never connects to Sign-Speak until you press a button.

## ASL, not English

Bruno signs an **ASL gloss**, not the English sentences. `lib/weather-text.js` writes the report in ASL
order and grammar: time and topic first, no "is/the/a", topic before comment. For example:

| English (shown on the card) | ASL gloss (what Bruno signs) |
| --- | --- |
| Hello! Weather for Seattle. | HELLO. fs-SEATTLE WEATHER. |
| Now it is cloudy. | NOW CLOUDY. |
| Temperature is 47 degrees. | TEMPERATURE 47 DEGREES. |
| Today high 49, low 42. | TODAY HIGH 49 LOW 42. |
| Chance of rain is 85 percent. | RAIN CHANCE 85 PERCENT. |
| Bring an umbrella. | UMBRELLA BRING. |

Each gloss word is sent to Sign-Speak on its own, so Sign-Speak signs just that sign and Bruno
performs them in ASL order. The card shows the gloss, with the English underneath.
The gloss rules are a starting point: have a fluent ASL signer review them.

## Bruno's sign library (why repeat reports are fast)

Each gloss word is a small reusable piece: signs ("NOW", "CLOUDY"), numbers ("47") and the city name. Every piece is generated by Sign-Speak **once**, then saved in `cache/signs/`
(the MP4 plus Bruno's motion track as JSON). Later reports reuse saved pieces instantly and only send
new pieces to Sign-Speak, several at a time. Bruno stitches the pieces together, trimming the resting
hands at the start and end of each clip and blending from one sign into the next, and shows a caption
for the piece he is signing.

To skip the wait on first use, open **http://localhost:3000/learn.html** once and press **Start teaching**.
It pre-learns every common phrase and, optionally, the numbers 0–110 (about 159 pieces, which uses
Sign-Speak credits). City names are learned the first time someone asks for that city.

Delete `cache/signs/` to forget everything, or set `SIGN_CACHE_DIR` to keep the library somewhere else.

## How it works

1. The browser calls `GET /api/weather?city=...&units=F|C`.
2. The server finds the city, gets the forecast, and writes a short, plain English script
   (one idea per sentence, which gives the clearest signing). See `lib/weather-text.js`.
3. For each piece the browser calls `POST /api/piece`. If the piece is saved, the server answers at once.
   If not, it starts a Sign-Speak generation job (`Authorization: Bearer` key from `.env`), polls
   `GET /v1/sign/generations/{id}` until it completes, downloads the MP4 from `output.url` and saves it.
4. For a piece that has never been tracked, `public/js/tracker.js` steps through its video at 24 frames
   a second with MediaPipe Holistic, matches each hand to the right wrist, fills short tracking gaps and
   smooths the motion. The track is uploaded with `PUT /api/signs/<key>.json`, so it is only done once.
5. `public/js/bear3d.js` places every arm and finger joint of the bear at the tracked points each frame.
   **Slower** slows Bruno down, and **Show original signer** shows each piece's Sign-Speak video in a
   corner to compare.

The Sign-Speak key only lives on the server. Never put it in `public/` or commit `.env`.

### Settings (`.env`)

| Variable | Default | Meaning |
| --- | --- | --- |
| `SIGN_SPEAK_API_KEY` | (required) | Your Sign-Speak secret key (the account needs credits) |
| `SIGN_SPEAK_AVATAR` | `default-female` | Signer avatar, e.g. `default-female`, `default-male`, `v2-subject-1` |
| `SIGN_SPEAK_MODEL` | `slg.3.md` | Sign generation model |
| `SIGN_CACHE_DIR` | `cache/signs` | Where learned signs are saved |
| `SIGN_SPEAK_SLR_MODEL` | `iris.5.glance` | Live recognition model for "Sign a city" (`iris.5.glance`, `view` or `gaze`) |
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
