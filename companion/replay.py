"""Replay the same scripted pipeline as a static trace or an event stream."""
import json

from companion import config
from companion.llm import citation_title, filter_answer
from companion.pipeline import CompanionPipeline


def scenario_paths():
    return {path.stem: path for path in sorted(config.SCENARIO_DIR.glob("*.json"))}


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
            response = recorded["response"]
            answer = filter_answer(json.dumps(response), evidence)
            kept = (answer or {}).get("bullets", [])
            event["recorded_model"] = {
                "kept": [{"text": b["text"], "title": citation_title(b["cite"])} for b in kept],
                "dropped": [b["text"] for b in response["bullets"] if b not in kept],
            }
        yield event


def render_demo(data: dict) -> str:
    payload = json.dumps(data, ensure_ascii=True).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return (config.ROOT / "demo" / "index.html").read_text().replace("__TRACE_JSON__", payload)
