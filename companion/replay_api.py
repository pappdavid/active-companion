"""HTTP event stream for fictional meeting replays."""
import json

from fastapi import APIRouter, HTTPException
from sse_starlette.sse import EventSourceResponse

from companion.replay import replay_events, scenario_paths

router = APIRouter()


@router.get("/api/replay_stream")
def scripted_events(name: str):
    path = scenario_paths().get(name)
    if path is None:
        raise HTTPException(status_code=404, detail="Unknown scripted conversation")
    scenario = json.loads(path.read_text())

    def stream():
        for event in replay_events(scenario):
            yield {"event": "card" if event["card"] else "utterance", "data": json.dumps(event)}
        yield {"event": "done", "data": ""}

    return EventSourceResponse(stream())
