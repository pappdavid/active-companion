# Active Companion

A transcript-driven meeting assistant by David Papp. It detects useful moments in a sliding conversation window and produces evidence cards from knowledge notes and earlier utterances. Each utterance is indexed with its speaker and start time for future moments. Complex questions can use an optional local model. If the model fails, the retrieval card stays.

[Hosted scripted replay](https://active-companion-replay.vercel.app) · [Portfolio](https://davidpapp.dev) · MIT-licensed, see [LICENSE](LICENSE).

## Try it locally

Python 3.12 is the verified runtime. From a clean clone:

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

The FastAPI server is a single-process, shared-session local lab with no authentication. Keep it on loopback. Do not expose its write API to the public Internet or feed confidential meeting material into an unreviewed endpoint.

`requirements-lock.txt` pins the tested server/test environment; `requirements-server.txt` and `requirements-dev.txt` list the minimal direct dependency sets. CI runs the deterministic suite, scenario evaluation and replay build without provider access.

## Browser replay

```bash
python tools/build_demo.py
python -m http.server 8735 --bind 127.0.0.1 --directory demo-dist
```

Open `http://127.0.0.1:8735/offline.html` for the offline replay. Choose a fictional scenario, then step through its utterances or select **Jump to a scripted question** to see its card and the preceding conversation. The final **Pilot recap · Meeting memory** question cites the pilot length at 00:14, even after that passage leaves the intent window. The final **Support · Objections & contacts** question cites the success manager at 00:38. Select a transcript citation to jump to the original utterance. Knowledge bullets name their source notes.

With FastAPI running, open `http://127.0.0.1:8734/` to try the built SSE page. The page reads utterances and cards from `GET /api/replay_stream?name=<scenario>` on its own origin. Each stream runs a fresh pipeline with the model disabled. Vercel serves the built page from `demo-dist/` and the scripted stream from `api/replay_stream.py`. `release.json` identifies the source commit.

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
| `tools/eval.py`, `tests/` | Regression harness and deterministic tests |
| `demo/`, `tools/build_demo.py` | Static browser replay and build tool |

The baseline uses NumPy TF-IDF/cosine. Installing `sentence-transformers` enables the optional MiniLM path and may download model weights; it is not required for the baseline. PDF extraction requires optional `pypdf`. WAV transcription requires optional `faster-whisper` and model weights. No microphone capture is wired into the UI. Optional audio/embedding paths were not revalidated in this release.

## Optional model lane

Keep `COMPANION_LLM_DISABLE=1` for deterministic, provider-free use. Otherwise the default endpoint is `http://127.0.0.1:8787/v1`, with `COMPANION_LLM_BASE_URL`, `COMPANION_LLM_MODEL` and `COMPANION_LLM_TIMEOUT_S` overrides. An externally configured endpoint receives transcript context and retrieved evidence; review its privacy and billing terms first.

Complexity heuristics selectively request a response, with a minimum interval between attempts. Valid bullets must name a retrieved evidence title. Invalid citations, malformed output, timeout or endpoint failure leave retrieval cards in place.

The final Pilot recap card shows a **Recorded model response**. The replay runs the saved response through the same citation filter as the live model lane. It shows the kept bullet with its transcript source and explains why each other bullet was dropped.

## Verification

CI requires all **17 gold moments across five scenarios**, including the exact transcript passages cited in Pilot recap and Support.
