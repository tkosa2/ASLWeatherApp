# ASL Weather 🐻

Sign or type a city and **Bruno the bear** signs today's weather in American Sign Language.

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

## Talking with the avatar

Press **Turn on camera** once. After that there is nothing to press, and the camera comes on by itself on later visits.

1. Look at Bruno and sign or fingerspell a city (for example *WEATHER SEATTLE*). He puts his paws down and watches you.
   Your words appear under your camera while you sign, then the finished text.
2. He acts out the weather, looks back at you, and signs the report. Turn away for about two seconds and he waits, then
   repeats the sentence you missed.
3. He asks **DIFFERENT CITY YOU WANT?** and waits with folded arms. Sign another city, **AGAIN** / **REPEAT**, **YES** or **NO**.

Cities in the US come first when a name is used in several places, unless a city elsewhere is far bigger (PARIS is Paris,
France). Add the state or country to pick another one: *PARIS TEXAS*, *PORTLAND ME*, *BIRMINGHAM ENGLAND*. Short names
work too: *LA*, *NYC*, *SF*, *DC*, *PHILLY*. After a city the letters are the state (*NEW ORLEANS LA*). See `lib/find-city.js`.

You can sign to him at any time, also in the middle of a report. If he can't use what you signed, he goes back to where he was.

When the app opens, the browser asks for your location, and Bruno starts with the weather in your city. A rough location
(about a kilometer) goes to BigDataCloud for the city name and to Open-Meteo for the weather. If you say no, or it takes too long, he starts
with Los Angeles. A link with `?city=` skips this, and it can be turned off in settings.

While he signs, a caption over him shows each sentence in English (turn it off in settings).

The screen shows only your camera, your caption, the avatar with his caption, and the weather report. Everything else is behind the gear:
who signs, typing a city (for use without a camera), units, speed, camera on/off, ASL gloss and English, and the original signer.
Tapping the avatar starts a waiting report without eye contact.

### What happens to the video

- `public/js/gaze.mjs` (is your head turned to the screen) and `public/js/signing.mjs` (are your hands up and moving) run in the browser with
  MediaPipe. They don't save or send video.
- When you face the screen and start signing, `public/js/listener.js` sends that stretch to Sign-Speak's real-time
  **IRIS 5** recognition, and stops when your hands have been down for
  about a second, or held still for three. Where you look never stops it, so you can read your caption while you sign. In between, the connection only carries a blank picture.
- Signing is noticed a moment after it starts, so the browser keeps the last second or so in memory and sends the video
  slightly late, from just before your hands came up. That way the first sign isn't cut off.
- Any raised, moving hand while you face the screen counts as signing, so fixing your hair can send a few seconds too.
- Sign-Speak bills recognition for the seconds that are read. Its own sign activity detection is billed for every connected
  minute, so the app doesn't use it.
- The connection opens when you look at the screen, and closes after a minute without anyone looking or when the tab is hidden.

These are good guesses, not exact: glasses, low light or sitting far away can make them less reliable. The limits are at the
top of `gaze.mjs` and `signing.mjs`.

The server only hands the browser a short-lived client secret (`POST /v1/realtime/client_secrets`); your secret key never
leaves the server. Set `SIGN_SPEAK_SLR_MODEL=iris.5.view` or `iris.5.gaze` for higher accuracy at more delay.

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
performs them in ASL order. Turn on the gloss and English in settings to see them on the card.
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
   In settings, **Slower** slows Bruno down, and **Show the original Sign-Speak signer** shows each piece's Sign-Speak video in a
   corner to compare.

The Sign-Speak key only lives on the server. Never put it in `public/` or commit `.env`.

### Settings (`.env`)

| Variable | Default | Meaning |
| --- | --- | --- |
| `SIGN_SPEAK_API_KEY` | (required) | Your Sign-Speak secret key (the account needs credits) |
| `SIGN_SPEAK_AVATAR` | `default-female` | Signer avatar, e.g. `default-female`, `default-male`, `v2-subject-1` |
| `SIGN_SPEAK_MODEL` | `slg.3.md` | Sign generation model |
| `SIGN_CACHE_DIR` | `cache/signs` | Where learned signs are saved |
| `SIGN_SPEAK_SLR_MODEL` | `iris.5.glance` | Live recognition model for your signing (`iris.5.glance`, `view` or `gaze`) |
| `PORT` | `3000` | Port for the web server |

### About the avatar

Sign-Speak's API returns a video of a human signer, not animation data. Bruno copies that signer's motion,
so his signing is as good as the tracking: clear handshapes and movement usually come through well, but fast
or overlapping hands can be rough. Use **Show the original Sign-Speak signer** to check. The tracking model (about 14 MB)
downloads from Google's servers the first time.

## Put it on Azure

`azure/azuredeploy.json` creates a small Linux web app (Node.js 24) and the plan it runs on. It does not contain
the app's code or your Sign-Speak key.

1. In the [Azure portal](https://portal.azure.com/#create/Microsoft.Template), open **Deploy a custom template**,
   choose **Build your own template in the editor**, press **Load file**, pick `azure/azuredeploy.json` and press **Save**.
2. Create a new resource group, paste your Sign-Speak key, choose a plan size, then **Review + create** and **Create**.
3. Open the new web app, go to **Deployment Center**, choose **GitHub**, this repository and `main`, keep
   **User-assigned identity**, and press **Save**. Azure adds a workflow file to `main` that deploys every push.

Learned signs are saved in `/home/data/signs`, outside the code folder, so they survive restarts. The library starts
empty on Azure. The site is public: anyone with the link can use your Sign-Speak credits. To stop paying for the B1
plan, delete the resource group; stopping the web app is not enough.

### If Azure says you have no App Service quota

Load `azure/container-app.json` in step 1 instead. It uses Azure Container Apps, which has a separate quota, and puts the
app online by itself, so skip Deployment Center. The app's address is under **Outputs** when the deployment finishes.
The container downloads `main` from GitHub (so the repository must stay public) each time it starts. To pick up new
code, restart the app's active revision. Learned signs are kept in an Azure Files share.

## Tests

```bash
npm test
```
