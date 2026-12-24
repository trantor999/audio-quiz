# Audio Quiz

A hands-free quiz for iPhone and AirPods. It reads each question aloud, listens for your spoken answer, tells you whether you were right, and goes straight on to the next one. It starts with world capitals and wider geography, aimed at a UK pub-quiz player, and you can add other subjects.

- **Voice in and out:** the questions are pre-recorded in a natural British voice ("George"), and your answers go through the phone's built-in speech recognition. Nothing calls an AI while you play.
- **Forgiving answers:** it accepts other names (Burma, Myanmar), recogniser spellings ("Wagadugu"), missing words ("Atlantic" for Atlantic Ocean) and filler ("I think it's…"). It still rejects look-alikes such as Niger/Nigeria, Slovenia/Slovakia and Iran/Iraq.
- **Scores:** right and wrong per session, an all-time total, a streak and a best streak, and the percentage right for each topic.
- **Wrong list:** questions you miss come back more often. At the end of a session you get a **redemption round** of that session's misses. Say "yes" to start it. The ones you get right drop off your wrong list.
- **Permanent storage:** progress syncs to a private GitHub Gist, so it survives clearing Safari's data and matches on your phone and laptop.

## Voice commands

| Say | What happens |
|---|---|
| your answer | it's checked ("I think it's Ouagadougou" is fine) |
| "repeat" / "say again" | the question is read again |
| "skip" / "pass" / "don't know" | you hear the answer (counts as wrong) |
| "pause" | pauses until you tap Resume |
| "stop" / "end session" | ends the session and gives your score |
| "yes" / "redemption" | after a session, starts the redemption round |
| "no" | after a session, finishes |
| "new session" | after a session or redemption round, starts again |

If you say nothing, it asks once more and then moves on.

**Keep the screen on.** iPhone pauses web apps when the screen locks. The app asks the phone to keep the screen awake while you play. If it pauses anyway, tap Resume.

---

## Step 1 – Test speech on your iPhone first

Speech recognition is the part most likely to be fiddly on iPhone, so test it before anything else.

1. On the iPhone, check **Settings › General › Keyboard › Enable Dictation** is on. Safari's speech recognition uses Dictation.
2. Connect your AirPods.
3. In Safari, open `https://<your-username>.github.io/<repo-name>/speech-test.html` (the address is set up in Step 3).
4. Tap the buttons in order:
   1. **Test speaking**: you should hear a sentence in your AirPods.
   2. **Test listening**: allow the microphone, then say "Ouagadougou". The log should show what it heard.
   3. **Hands-free loop**: three questions in a row with no taps. This is the important one. It checks that listening restarts by itself after each spoken question.
5. Add the app to your home screen (Step 4), open it from there, and run the test page again from **Settings › Open the speech test page**. Home-screen web apps sometimes behave differently.
6. If anything fails, tap **Copy report** and paste the report to Claude.

## Step 2 – Put the code on GitHub

The code lives in a GitHub repository, which is also its backup. If you don't have a GitHub account yet, create one at github.com (it's free).

## Step 3 – Turn on GitHub Pages (gives the app its web address)

1. On github.com, open the repository.
2. Go to **Settings** (top bar) › **Pages** (left sidebar).
3. Under **Build and deployment** › **Source**, choose **Deploy from a branch**.
4. Under **Branch**, choose **main** and **/ (root)**, then click **Save**.
5. Wait a minute or two, then refresh the page. A box appears at the top: *"Your site is live at https://<your-username>.github.io/<repo-name>/"*. That's the app's address.

Pages is free for public repositories. For a private repository it needs a paid GitHub plan, so keep the repository public. Nothing secret is stored in it: your progress and your token never go into the repository.

## Step 4 – Add it to your iPhone home screen

1. Open the address from Step 3 in **Safari** (not Chrome).
2. Tap the **Share** button (the square with an up-arrow).
3. Scroll down and tap **Add to Home Screen**, then **Add**.
4. Open **Audio Quiz** from the home screen. The first time you tap Start, allow the microphone and speech recognition.

## Step 5 – Turn on permanent storage (sync)

### How it works

Your scores and wrong list are always saved on the device first. With sync on, the app also keeps a copy in a **private GitHub Gist**: a small text file in your GitHub account that only you can see. There's no new service and no extra sign-up, because it uses the GitHub account you already have for hosting. Each device gets the online copy, merges it with its own, and saves the result back:

- it syncs when the app opens, a few seconds after each answer, at the end of each session, and when you switch away from the app;
- each device keeps its own counters and the totals add them up, so answers given on the phone and the laptop are never lost or counted twice;
- for each question on the wrong list, the most recent change wins;
- if you're offline, play carries on and syncs next time there's signal. The ☁︎ chip on the quiz screen shows the state.

To see the file, go to https://gist.github.com while signed in. It's named `audio-quiz-progress.json`.

### Set it up (about 3 minutes)

1. On GitHub, go to **Settings › Developer settings › Personal access tokens › Fine-grained tokens › Generate new token** (direct link: https://github.com/settings/personal-access-tokens/new).
2. Name it `Audio Quiz`. For **Expiration**, pick the longest period you're comfortable with (up to a year, or "No expiration").
3. Under **Permissions › Account permissions**, set **Gists** to **Read and write**. Leave everything else alone. The token can then only read and write your gists, and can't touch your code.
4. Click **Generate token** and copy it. It starts with `github_pat_`.
5. In the app, go to **Settings › Online backup & sync**, paste the token, and tap **Save token & sync now**. The chip should show **☁︎ synced**.
6. On your laptop, open the same web address, paste the **same token** in Settings, and sync. Both devices now share the same scores and wrong list.

If you clear Safari's data, paste the token again and everything comes back. If the token expires, make a new one the same way and paste it in.

The token is kept only in the browser's storage on each device. It never goes into the repository. If you think it has leaked, delete it on the same GitHub page; your Gist and progress stay put.

---

## The question bank

The questions are JSON files in `questions/<subject>/`, listed in `questions/index.json`. The geography bank was built from **Wikidata** by `tools/build_geography.py`, one batch file per question type. It only uses current statements: nothing with an end date, nothing deprecated. It also cross-checks the data:

- a country's capital is kept only if the capital city also lists that country as the place it is "capital of", or lies in that country. Anything else is dropped and logged;
- "which river flows through…" questions need both a well-known city and a well-known river, with at most five cities per country;
- answers with several parts are always listed in the same order (best known first), so the recordings stay matched;
- questions that read the same but have different answers are merged, so either answer is accepted;
- easy giveaways are dropped, such as "Mexico City is the capital of which country?" or "Lake Malawi is in which country?".

`tools/report-geography.md` lists the counts and everything that was dropped, merged or flagged. To rebuild with fresh data, run `python3 tools/build_geography.py --refresh`. Raw query results are cached in `tools/cache/`, which isn't committed.

### Question format

```json
{ "id": "geo-cap-Q142", "t": "World capitals", "q": "What is the capital of France?",
  "a": "Paris", "alt": ["other accepted answers"], "d": 1,
  "say": "optional: how to read the question aloud",
  "sayA": "optional: how to read the answer aloud", "src": "where it came from" }
```

- `id` must be unique and must never change, because your progress is stored against it.
- `t` is the topic, used for the per-topic scores.
- `d` is the difficulty: 1 (easy) to 3 (hard).

## The quizmaster's voice

Safari won't let web apps use the iPhone's best voices (Siri, or downloaded "Premium" voices such as Jamie), so the phone's own voice sounds robotic. Instead, every phrase the quiz says is **pre-recorded** with [Kokoro](https://github.com/thewh1teagle/kokoro-onnx), a free, natural-sounding voice that runs on an ordinary computer:

- `js/phrases.js` holds every sentence the app can say, as short pieces ("You got 7," + "out of 10.").
- `tools/build_audio.py` records each piece into `audio/george/` and lists them in `audio/george/index.json`. It skips anything already recorded, so after adding questions you just run it again: `python3 tools/build_audio.py`.
- The app plays a recording when there is one, and uses the phone's voice for anything that isn't recorded yet.
- A place name pronounced wrongly? Add it to `tools/pronunciations.json`, e.g. `{"Ouagadougou": "Wagadoogoo"}`, then run `python3 tools/build_audio.py --redo Ouagadougou`.

Each clip is about 12 KB. The app fetches one as it's needed and the next in advance, and keeps them for offline use.

### Adding a subject (history, science, …)

1. Make a folder, e.g. `questions/history/`, and add one or more JSON files of questions in the format above. Use ids that start with the subject, e.g. `hist-0001`.
2. Add the subject to `questions/index.json`:

   ```json
   { "id": "history", "name": "History", "files": ["kings-and-queens.json", "wars.json"] }
   ```
3. Run `python3 tools/build_audio.py` to record the new questions in George's voice.
4. Push to GitHub. The subject appears in **Settings › Questions** with its own on/off switch. Each topic gets its own score line.

Put every name you'd accept in `alt`. The checker already handles accents, small misspellings and filler words.

## Developing

No build step: it's plain HTML, CSS and JavaScript modules. To try it on your computer:

```sh
python3 -m http.server 8000      # then open http://localhost:8000
npm test                         # answer-checker and sync tests (Node 20+)
```

Speech recognition needs Safari or Chrome, and the page must be served over `https://` or `localhost`.

| Path | What it is |
|---|---|
| `index.html`, `css/`, `js/app.js` | the app and the quiz flow |
| `js/speech.js` | the phone's voice and speech recognition, with iPhone workarounds |
| `js/voice.js`, `js/phrases.js` | plays George's recordings; every phrase the app says |
| `js/matcher.js` | the forgiving answer checker and voice commands |
| `js/store.js` | progress on the device, plus Gist sync and merging |
| `js/bank.js` | loads questions and picks the next one (misses come back more often) |
| `speech-test.html` | the iPhone speech test page |
| `tools/build_geography.py` | builds the geography bank from Wikidata |
| `tools/build_audio.py`, `tools/list_phrases.mjs` | records every phrase with the Kokoro voice |
