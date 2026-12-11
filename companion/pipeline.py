"""Pipeline: utterances -> sliding window -> classify -> retrieve -> card.

Cards are retrieval-composed by default; moments the complexity gate flags
as too intricate for canned bullets are escalated to the grounded LLM lane
(free local endpoint). LLM answers replace the bullets ONLY when they come
back valid and cited; any failure silently keeps the retrieval card.
"""
from companion import config
from companion import llm as llm_lane
from companion.cards import compose_card
from companion.context import SlidingWindow
from companion.intents import IntentClassifier
from companion.knowledge import KnowledgeIndex, TranscriptIndex


class CompanionPipeline:
    def __init__(self, llm="auto", *, use_embeddings=None):
        """llm: "auto" resolves from env/config (default), dict forces a
        specific endpoint config, anything falsy disables escalation."""
        self.index = KnowledgeIndex(use_embeddings=use_embeddings)
        self.index.load_dir()
        self.transcript = TranscriptIndex()
        self.classifier = IntentClassifier(self.index)
        self.window = SlidingWindow()
        self.cards: list[dict] = []
        self.events: list[dict] = []
        self.llm_cfg = llm_lane.llm_config() if llm == "auto" else (llm or None)
        self._last_llm_t = float("-inf")

    def ingest_utterances(self, utts: list[dict]) -> list[dict]:
        """Feed transcript utterances ({speaker,text,start,end}); returns cards.

        Works identically for WAV-transcribed or scenario-JSON utterances.
        """
        for utt in utts:
            speaker, text, start, end = (utt[key] for key in ("speaker", "text", "start", "end"))
            self.window.add(speaker, text, start, end)
            recent = " ".join(u.text for u in self.window.utterances[-config.RECENT_UTTERANCES:])
            intent, _ = self.classifier.classify(self.window.text(), recent)
            card = None
            hits = []
            if intent is not None:
                passages = self.transcript.search(text)
                hits = passages + self.index.search(self.window.text())
                card = compose_card(intent, hits, trigger_excerpt=text)
                card["at"] = round(end, 2)
                if not self._escalate(card, text, hits, end):
                    card.setdefault("mode", "retrieval")
                self.cards.append(card)
            self.transcript.add(speaker, start, text)
            self.events.append({"utterance": text, "speaker": speaker,
                                "start": start, "intent": intent, "card": card,
                                "evidence": [{"title": hit["title"]} for hit in hits]})
        return self.cards

    def _escalate(self, card: dict, trigger_text: str,
                  hits: list[dict], t_now: float) -> bool:
        """Try to upgrade an already-composed card with grounded LLM bullets.

        Returns True if the card was upgraded. Rate-limited by
        LLM_MIN_INTERVAL_S so a rapid-fire conversation cannot spam calls.
        """
        if self.llm_cfg is None:
            return False
        if not llm_lane.needs_llm(trigger_text):
            return False
        if t_now - self._last_llm_t < config.LLM_MIN_INTERVAL_S:
            return False
        self._last_llm_t = t_now
        answer, elapsed = llm_lane.generate_answer(
            self.window.text(), trigger_text, hits, self.llm_cfg)
        card["mode"] = "llm"
        card["llm"] = {"model": self.llm_cfg.get("model"), "latency_s": round(elapsed, 2)}
        if answer is None:
            # degrade silently: retrieval bullets stay, honest marker kept
            card["llm"]["status"] = "failed"
            card["mode"] = "retrieval"
            return False
        card["llm"]["status"] = "ok"
        transcript_titles = {hit["title"] for hit in hits if hit.get("source") == "transcript"}
        card["bullets"] = []
        for b in answer["bullets"]:
            title = llm_lane.citation_title(b["cite"])
            if title in transcript_titles:
                card["bullets"].append({"source": "transcript", "title": title, "text": b["text"]})
            else:
                card["bullets"].append({"source": f"llm:{b['cite']}", "title": b["cite"], "text": b["text"]})
        if answer.get("gap"):
            card["gap"] = answer["gap"]
        return True

    def run_scenario_wav(self, wav_path):
        """Transcribe a WAV and ingest it (requires faster-whisper)."""
        from companion.transcribe import transcribe_wav
        utts = transcribe_wav(wav_path)
        return utts, self.ingest_utterances(utts)
