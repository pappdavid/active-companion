<h1 align="center">Active Companion</h1>

<p align="center">Python · FastAPI · TF-IDF</p>
<p align="center">
  <a href="https://github.com/pappdavid/active-companion/actions/workflows/checks.yml"><img src="https://github.com/pappdavid/active-companion/actions/workflows/checks.yml/badge.svg?branch=master" alt="Build and test status"></a>
</p>

**[Open live demo ↗](https://active-companion-replay.vercel.app/offline.html?meeting=pilot_recap&turn=4)** · [Local setup](#try-it-locally) · [Retrieval](#how-it-works) · [Evaluation](#scenario-evaluation) · [Portfolio](https://davidpapp.dev/)

A meeting assistant that brings earlier remarks and knowledge notes back into view when a question comes up. Each transcript citation takes you to the speaker and timestamp.

## Six weeks. Which warehouse?

At **01:04** the prospect asks about the pilot. The agreement was made 50 seconds ago, outside the 30-second window used to detect questions. Search can still retrieve the earlier turn.

> Our agreed pilot length is six weeks, with one warehouse taking part.
>
> — Prospect, [00:14](https://active-companion-replay.vercel.app/offline.html?meeting=pilot_recap&turn=4)

| Recorded answer | Citation check |
| --- | --- |
| The agreed pilot length is six weeks. | **Kept** · Cites the prospect at 00:14 |
| The pilot will run in the North warehouse. | **Dropped** · No retrieved source cited |

[![Pilot recap showing the evidence card and the two recorded claims](docs/pilot.png)](https://active-companion-replay.vercel.app/offline.html?meeting=pilot_recap&turn=4)

The replay uses fictional meetings and a saved model response. The filter checks whether a citation names a retrieved source. A person still needs to check whether the source supports the claim. Follow **prospect · 00:14** to do that yourself.

The local server can use a model for complex questions. If the endpoint fails, the evidence card remains available.

## Try it locally

Set up the project with Python 3.12.

```bash
git clone https://github.com/pappdavid/active-companion.git
cd active-companion
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-lock.txt
COMPANION_LLM_DISABLE=1 python -m pytest -q
COMPANION_LLM_DISABLE=1 python tools/eval.py
COMPANION_LLM_DISABLE=1 uvicorn companion.server:app --host 127.0.0.1 --port 8734
```

Open `http://127.0.0.1:8734/ui`. In another terminal, submit a transcript utterance:

```bash
curl -X POST http://127.0.0.1:8734/api/utterance \
  -H 'Content-Type: application/json' \
  -d '{"speaker":"prospect","text":"What does it cost per seat?"}'
```

The live FastAPI UI shares one meeting session across its connections. Choose **Scripted replay** to open the fictional meetings. Each tab loads the latest eight cards and receives new cards as they arrive. **Read full turn** expands long questions. The endpoint accepts up to 4,000 text characters and limits the request body to 64 KiB.

`requirements-lock.txt` pins the tested server/test environment; `requirements-server.txt` and `requirements-dev.txt` list the minimal direct dependency sets. CI runs the deterministic suite, scenario evaluation and replay build without provider access.

## Browser replay

```bash
python tools/build_demo.py
python -m http.server 8735 --bind 127.0.0.1 --directory demo-dist
```

With FastAPI running, open `http://127.0.0.1:8734/`. Choose **Check pilot length** to see which recorded claim cites the earlier six-week agreement. Follow the 00:14 link, then **back to evidence** to return to the same citation.

Select a **Meeting** and a **Question**, then confirm with the filled button. Each question row also opens its answer directly. Choose **Sales → Show pricing** to compare two quotes, or **Support → 00:43** to find the success manager at 00:38. The source count covers distinct titles supporting the current turn. Earlier questions and unrelated remarks stay available under **Other search matches**.

**Next turn** advances once. Holding Enter activates a replay button only once. **Earlier cards** expands one past result at a time. **Restart** clears the meeting. The URL keeps the meeting, turn and selected passage across reloads and mode changes, including when you copy a local file link. The streamed page preloads the saved trace for **Offline replay**. If the stream stops, **Retry** keeps received turns visible and retries a missing saved copy. If the preload fails, **Offline replay** tries the saved page again. Both replay links keep the current turn visible until the other mode is ready. A saved copy or retry must include every scripted turn. Press Escape to cancel a pending switch.

For the saved replay alone, open `http://127.0.0.1:8735/offline.html` on the static server above or open `demo-dist/offline.html` directly. Both pages use the local styles, scripts and fonts in `assets/` and read the portfolio’s saved colour profile.

Serve the entire `demo-dist/` directory at the site root or under `/demos/active-companion/`. The streamed page calls `GET /api/replay_stream?name=<scenario>` on the same origin. Each stream runs a fresh pipeline with the model disabled. Vercel serves the endpoint from `api/replay_stream.py`. The HUD shows the first seven characters of the source commit in `release.json`.

### Browser checks

Run the live server on 8734 and the static server on 8735 as above. In a third terminal, serve the built pages at both paths with the replay endpoint.

```bash
COMPANION_LLM_DISABLE=1 python -c 'from api.replay_stream import app
from fastapi.staticfiles import StaticFiles
import uvicorn
for path in ("/demos/active-companion", "/"):
    app.mount(path, StaticFiles(directory="demo-dist", html=True))
uvicorn.run(app, host="127.0.0.1", port=8736)'
```

With Playwright 1.62.1 and Chromium available, run `node tests/check_release.cjs`. Set `CHROMIUM_PATH` to use an existing browser executable. The callbacks exercise the built pages, live cards, keyboard controls, offline recovery, citation links and narrow screens.

To verify a deployed copy, pass its base URL with a trailing slash to the same command. The hosted check compares the release commit, streams Pilot and Support, and follows both transcript citations at 1280 and 390 px. The workflow’s **hosted** option runs it against the Vercel replay.

## How it works

The server accepts transcript text or transcribes a WAV file. Heuristics classify the last 30 seconds of dialogue. When a question triggers a search, TF-IDF ranks knowledge notes and earlier turns for the evidence card.

| Path | Responsibility |
| --- | --- |
| `companion/context.py`, `intents.py` | Context window and moment detection |
| `companion/knowledge.py`, `cards.py` | Knowledge and transcript indexing, retrieval and snippets |
| `companion/llm.py`, `pipeline.py` | Complexity gate, cited output parsing and fallback |
| `companion/server.py` | Local FastAPI UI, state, utterance API and SSE |
| `scenarios/`, `knowledge/` | Five scripted scenarios and bundled sample knowledge |
| `tools/eval.py`, `tests/` | Scenario evaluation and deterministic tests |
| `demo/`, `tools/build_demo.py` | Static browser replay and build tool |

The baseline uses NumPy TF-IDF and cosine similarity. Installing `sentence-transformers` enables MiniLM embeddings and may download model weights. PDF extraction uses the optional `pypdf` package. WAV transcription uses the optional `faster-whisper` package and model weights.

## Optional model lane

Set `COMPANION_LLM_DISABLE=1` for deterministic retrieval. The model endpoint defaults to `http://127.0.0.1:8787/v1`. Set `COMPANION_LLM_BASE_URL`, `COMPANION_LLM_MODEL` and `COMPANION_LLM_TIMEOUT_S` to configure the service that receives transcript context and retrieved evidence.

Complexity heuristics selectively request a response, with a minimum interval between attempts. Valid bullets must name a retrieved evidence title. Invalid citations, malformed output, timeout or endpoint failure leave retrieval cards in place.

The final Pilot recap card shows a **Recorded model response**. The replay runs the saved response through the same citation filter as the live model lane. It shows the kept bullet with its transcript source and explains why each other bullet was dropped.

## Scenario evaluation

CI requires all **17 expected moments across five scenarios**, including the exact transcript passages cited in Pilot recap and Support. Run `COMPANION_LLM_DISABLE=1 python tools/eval.py --require-all` to evaluate the scenarios locally.

## License

[MIT](LICENSE) · David Papp
