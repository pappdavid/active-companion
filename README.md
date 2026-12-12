# Active Companion

A transcript-driven meeting assistant by David Papp. It detects useful moments in a sliding conversation window and produces evidence cards from knowledge notes and earlier utterances. Each utterance is indexed with its speaker and start time for future moments. Complex questions can use an optional local model. If the model fails, the retrieval card stays.

[Hosted scripted replay](https://active-companion-replay.vercel.app) · [Portfolio](https://davidpapp.dev) · MIT-licensed, see [LICENSE](LICENSE).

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

The live FastAPI UI shares one meeting session across its connections. Each tab loads the latest eight cards and receives new cards as they arrive.

`requirements-lock.txt` pins the tested server/test environment; `requirements-server.txt` and `requirements-dev.txt` list the minimal direct dependency sets. CI runs the deterministic suite, scenario evaluation and replay build without provider access.

## Browser replay

```bash
python tools/build_demo.py
python -m http.server 8735 --bind 127.0.0.1 --directory demo-dist
```

With FastAPI running, open `http://127.0.0.1:8734/`. Choose **Show pricing** to compare the two Sales quotes, or **Next utterance** to step through the meeting. **Earlier cards** holds previous results. Use **Meeting** and **Question** to jump to any of the 15 scripted questions.

For **Pilot recap** at 01:04, follow **Transcript · prospect · 00:14** to the earlier six-week agreement. For **Support** at 00:43, follow the 00:38 citation to the success manager’s name. **Restart** clears the current transcript and cards, or retries an interrupted stream.

Choose **Offline replay** for the saved cards, or open `http://127.0.0.1:8735/offline.html` on the static server above. You can also open `demo-dist/offline.html` directly. Both pages use the local styles, scripts and fonts in `assets/` and read the portfolio’s saved colour profile.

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

Run `tests/replay_browser.js` and `tests/replay_layout.js` as Playwright callbacks with a Chromium page. They compare the two replays, exercise live cards, check keyboard navigation and retries, and fail on horizontal page overflow or console errors.

## How it works

```text
supplied transcript / optional WAV transcription
  → 30-second sliding window
  → heuristic intent classification
  → local TF-IDF retrieval over knowledge and earlier utterances
  → evidence cards
  → optional local-model escalation, with retrieval fallback
```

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
