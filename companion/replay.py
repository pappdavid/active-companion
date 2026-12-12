"""Replay the same scripted pipeline as a static trace or an event stream."""
import json
import re

from companion import config
from companion.llm import citation_title, partition_bullets
from companion.pipeline import CompanionPipeline


def scenario_paths():
    return {path.stem: path for path in sorted(config.SCENARIO_DIR.glob("*.json"))}


def stream_data(build: str) -> dict:
    scenarios = []
    for name, path in scenario_paths().items():
        turns = len(json.loads(path.read_text())["utterances"])
        scenarios.append({"name": name, "turns": turns, "events": []})
    return {"build": build, "stream": True, "scenarios": scenarios}


def group_passages(card):
    """Separate supporting passages from broader search hits in the replay."""
    question = card["trigger_excerpt"].lower()
    intent = card["intent"]

    def supports(bullet):
        text = bullet["text"].lower()
        # Keep earlier questions available as context for the reply.
        if bullet["source"] == "transcript" and "?" in text:
            return False
        if intent == "next_steps":
            topic = r"\b(?:pilot|success manager|contract|quote|sandbox|follow[- ]up|call)\b"
            return not set(re.findall(topic, question)).isdisjoint(re.findall(topic, text))
        if intent == "pricing":
            if "support" in question:
                return "support" in text and bool(re.search(r"\$|dollars?|included|free", text))
            if "enterprise" in question:
                return "enterprise" in text and "seat" in text
            return "seat" in text and "current vendor" not in text
        if intent == "technical_detail":
            return bool(re.search(r"\b(webhooks?|latency|throughput|rest api|events/s)\b", text)
                        and not text.startswith('"') and "expertise" not in text)
        if intent == "competitor":
            return "rivalhq" in text or "reporting" in text
        if intent == "objection":
            if "security" in question:
                return "security" in text
            if re.search(r"cost|expensive|budget|pricing", question):
                return bool(re.search(r"cost|price|pricing|expensive|seat", text))
            return bool(re.search(r"outage|incident|downtime|root cause", text))
        return True

    direct, related = [], []
    for bullet in card["bullets"]:
        (direct if supports(bullet) else related).append(bullet)
    card["bullets"] = direct
    if related:
        card["related"] = related
    if not direct:
        if intent == "pricing" and "included" in question:
            card["gap"] = "No earlier source confirms plan coverage."
        elif intent == "pricing":
            card["gap"] = "No price found in these notes."
        elif intent == "next_steps" and "friday" in question:
            card["gap"] = "No agreement on Friday found."
        elif intent == "next_steps" and "follow up call" in question:
            card["gap"] = "No earlier agreement on a follow-up call found."
        else:
            card["gap"] = "No matching passage found."


def replay_events(scenario):
    pipe = CompanionPipeline(llm=None, use_embeddings=False)
    recorded = scenario.get("recorded_model")
    for utterance in scenario["utterances"]:
        pipe.ingest_utterances([utterance])
        event = pipe.events[-1]
        evidence = event.pop("evidence")
        card = event["card"]
        event["question"] = bool(card and "?" in event["utterance"])
        if event["question"]:
            event["topic"] = utterance.get("topic", card["title"])
        if card:
            group_passages(card)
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
