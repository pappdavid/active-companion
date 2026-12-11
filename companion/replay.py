"""Replay the same scripted pipeline as a static trace or an event stream."""
import json

from companion import config
from companion.llm import citation_title, partition_bullets
from companion.pipeline import CompanionPipeline


def scenario_paths():
    return {path.stem: path for path in sorted(config.SCENARIO_DIR.glob("*.json"))}


def stream_data(build: str) -> dict:
    return {"build": build, "stream": True,
            "scenarios": [{"name": name, "events": []} for name in scenario_paths()]}


def replay_events(scenario):
    pipe = CompanionPipeline(llm=None, use_embeddings=False)
    recorded = scenario.get("recorded_model")
    for utterance in scenario["utterances"]:
        pipe.ingest_utterances([utterance])
        event = pipe.events[-1]
        evidence = event.pop("evidence")
        card = event["card"]
        event["question"] = bool(card and "?" in event["utterance"])
        if recorded and card and card["at"] == recorded["at"]:
            titles = {hit["title"].strip() for hit in evidence}
            kept, dropped = partition_bullets(recorded["response"]["bullets"], titles)
            event["recorded_model"] = {
                "kept": [{"text": b["text"], "title": citation_title(b["cite"])} for b in kept],
                "dropped": dropped,
            }
        yield event


def render_demo(data: dict) -> str:
    payload = json.dumps(data, ensure_ascii=True).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return (config.ROOT / "demo" / "index.html").read_text().replace("__TRACE_JSON__", payload)
