"""FastAPI generative UI: /ui page, /events SSE stream, /api/state."""
import asyncio
import json
from typing import Annotated

from fastapi import FastAPI, Header, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sse_starlette.sse import EventSourceResponse
from pydantic import BaseModel, ConfigDict, Field

from companion import config
from companion.pipeline import CompanionPipeline
from companion.replay import render_demo, stream_data
from companion.replay_api import router, scripted_events

# Leave room for escaped Unicode in a 4,000-character turn.
MAX_BODY_BYTES = 64 * 1024


class LimitUtteranceBody:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http' or scope['method'] != 'POST':
            return await self.app(scope, receive, send)
        remaining = MAX_BODY_BYTES

        async def limited_receive():
            nonlocal remaining
            message = await receive()
            remaining -= len(message.get('body', b''))
            if remaining < 0:
                raise HTTPException(413, 'Meeting turn exceeds 64 KiB.')
            return message

        await self.app(scope, limited_receive, send)


app = FastAPI(title="Active Companion")
app.add_middleware(LimitUtteranceBody)
app.include_router(router)
app.get("/api/replay/{name}/events")(scripted_events)

_pipe = CompanionPipeline()
_t = [0.0]   # synthetic meeting clock; each utterance advances it
_state = {"cards": [], "latest": None}
_cards_changed = asyncio.Condition()
_ingest_lock = asyncio.Lock()


@app.exception_handler(RequestValidationError)
async def invalid_request(request, error):
    return JSONResponse(status_code=422, content={'detail': error.errors()[0]['msg']})


class Utterance(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    text: str = Field(min_length=1, max_length=4000, strict=True)
    speaker: str = Field(default="prospect", min_length=1, max_length=80, strict=True)


@app.get("/api/state")
def state():
    return _state


@app.post("/api/utterance")
async def utterance(payload: Utterance):
    """Push one utterance {speaker,text}; broadcasts a card when one fires.

    Runs the full pipeline (classify -> retrieve -> optional LLM escalation),
    off the event loop so a slow LLM call never stalls the SSE stream.
    """
    async with _ingest_lock:
        text = payload.text
        start = _t[0]
        end = start + max(1.5, len(text) / 15.0)
        _t[0] = end
        before = len(_pipe.cards)
        await asyncio.to_thread(
            _pipe.ingest_utterances,
            [{"speaker": payload.speaker, "text": text, "start": start, "end": end}])
        card = _pipe.cards[-1] if len(_pipe.cards) > before else None
        if card is not None:
            if card['trigger_excerpt'] != text:
                card['trigger_text'] = text
            async with _cards_changed:
                _state["cards"].append(card)
                _state["latest"] = card
                _cards_changed.notify_all()
    return {"intent": card.get("intent") if card else None, "card": card}


@app.get("/events")
async def events(last_event_id: Annotated[int | None, Header(ge=0)] = None):
    cards = _state["cards"]
    if last_event_id is None or last_event_id > len(cards):
        cursor = max(0, len(cards) - 8)
    else:
        cursor = last_event_id

    async def gen():
        nonlocal cursor
        while True:
            async with _cards_changed:
                await _cards_changed.wait_for(lambda: cursor < len(cards))
                card = cards[cursor]
                cursor += 1
            yield {"event": "card", "id": str(cursor), "data": json.dumps(card)}

    return EventSourceResponse(gen())


@app.get("/", response_class=HTMLResponse)
def built_replay():
    page = config.ROOT / "demo-dist" / "index.html"
    if page.is_file():
        return FileResponse(page, media_type="text/html")
    return replay()


@app.get("/replay", response_class=HTMLResponse)
def replay():
    return render_demo(stream_data("FastAPI SSE"))


@app.get("/ui", response_class=HTMLResponse)
def ui():
    return render_demo({"live": True})


@app.get("/offline.html")
def offline():
    return FileResponse(config.ROOT / "demo-dist" / "offline.html")


app.get("/index.html")(built_replay)
app.mount("/assets", StaticFiles(directory=config.ROOT / "demo" / "assets"))
