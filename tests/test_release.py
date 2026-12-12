"""HTTP, evidence card and replay tests."""
import asyncio
import json
import os
os.environ['COMPANION_LLM_DISABLE'] = '1'
from fastapi.testclient import TestClient
from companion.server import app
from tools.artifacts import render_card_html


def embedded_trace(html):
    payload = html.split('<script id="trace-data" type="application/json">', 1)[1]
    return json.loads(payload.split('</script>', 1)[0])


def test_http_rejects_malformed_utterances_without_mutating_state():
    client = TestClient(app)
    before = client.get('/api/state').json()
    for body in [{'text': 42}, {'text': ''}, {'text': 'x' * 4001}, {'text': 'hello', 'speaker': 42}]:
        assert client.post('/api/utterance', json=body).status_code == 422
    assert client.get('/api/state').json() == before


def test_http_cards_cite_previously_submitted_utterances(monkeypatch):
    from companion import server
    from companion.pipeline import CompanionPipeline

    monkeypatch.setattr(server, '_pipe', CompanionPipeline(llm=None, use_embeddings=False))
    monkeypatch.setattr(server, '_state', {'cards': [], 'latest': None})
    monkeypatch.setattr(server, '_t', [0.0])
    monkeypatch.setattr(server, '_cards_changed', asyncio.Condition())
    with TestClient(app) as client:
        passage = 'Our agreed pilot length is six weeks.'
        first = client.post('/api/utterance', json={'text': passage, 'speaker': 'Dana'})
        assert first.json()['card'] is None
        reply = client.post('/api/utterance', json={'text': 'Before next steps, what pilot length did we agree on?'})
        card = reply.json()['card']
        assert {'source': 'transcript', 'title': 'Transcript · Dana · 00:00', 'text': passage} in card['bullets']
        assert client.get('/api/state').json()['latest'] == card


def test_live_stream_shares_cards_and_resumes_after_the_last_event(monkeypatch):
    from companion import server
    from companion.pipeline import CompanionPipeline

    monkeypatch.setattr(server, '_pipe', CompanionPipeline(llm=None, use_embeddings=False))
    monkeypatch.setattr(server, '_state', {'cards': [], 'latest': None})
    monkeypatch.setattr(server, '_t', [0.0])
    monkeypatch.setattr(server, '_cards_changed', asyncio.Condition())
    monkeypatch.setattr(server, '_ingest_lock', asyncio.Lock())

    async def run():
        async def submit(text):
            return (await server.utterance(server.Utterance(text=text)))['card']

        def frame(number, card):
            return {'event': 'card', 'id': str(number), 'data': json.dumps(card)}

        streams = [(await server.events()).body_iterator for _ in range(2)]
        pricing = await submit('What does it cost per seat?')
        for stream in streams:
            assert await asyncio.wait_for(anext(stream), 1) == frame(1, pricing)

        pending = [asyncio.create_task(anext(stream)) for stream in streams]
        steps = await submit('What are the next steps? Can you send us the contract by Friday?')
        assert await asyncio.wait_for(asyncio.gather(*pending), 1) == [frame(2, steps)] * 2
        for stream in streams:
            await stream.aclose()

        resumed = (await server.events(last_event_id=1)).body_iterator
        assert await asyncio.wait_for(anext(resumed), 1) == frame(2, steps)
        await resumed.aclose()

        fresh = (await server.events()).body_iterator
        assert await asyncio.wait_for(anext(fresh), 1) == frame(1, pricing)
        assert await asyncio.wait_for(anext(fresh), 1) == frame(2, steps)
        await fresh.aclose()

    asyncio.run(run())


def test_card_artifacts_escape_transcript_and_evidence():
    attack = '<img src=x onerror=alert(1)>'
    result = render_card_html({'title': attack, 'accent': 'blue', 'mode': 'retrieval',
        'trigger_excerpt': attack, 'gap': attack,
        'bullets': [{'text': attack, 'title': attack}]})
    assert attack not in result
    assert '&lt;img' in result


def test_replay_build_captures_cards_with_the_model_disabled(monkeypatch):
    from companion import llm
    def denied(*args, **kwargs):
        raise AssertionError('public replay must never call inference')
    monkeypatch.setattr(llm, 'generate_answer', denied)
    from tools.build_demo import demo_data, render_demo
    data = demo_data('test-build')
    assert data['build'] == 'test-build'
    assert len(data['scenarios']) == 5
    sales = next(s for s in data['scenarios'] if s['name'] == 'sales_negotiation')
    assert sales['events'][2]['card']['intent'] == 'pricing'
    reply = sales['events'][3]['card']
    assert {b['source'] for b in reply['bullets']} == {'knowledge'}
    assert any(b['source'] == 'transcript' and b['text'] == sales['events'][2]['utterance']
               for b in reply['related'])
    pilot = next(s for s in data['scenarios'] if s['name'] == 'pilot_recap')
    assert pilot['gold'][0]['evidence'] in pilot['events'][-1]['card']['bullets']
    assert all(e['card']['mode'] == 'retrieval' for s in data['scenarios'] for e in s['events'] if e['card'])
    data['scenarios'][0]['events'][0]['utterance'] = '</script><img src=x onerror=alert(1)>'
    html = render_demo(data)
    assert '</script><img' not in html
    assert embedded_trace(html) == data


def test_sales_replay_shows_conflicting_pricing_sources_then_next_steps():
    from tools.build_demo import demo_data

    sales = next(s for s in demo_data('sales')['scenarios'] if s['name'] == 'sales_negotiation')
    pricing = sales['events'][2]['card']
    assert pricing['intent'] == 'pricing'
    assert any('$29/seat' in b['text'] and b['title'] == 'ACME Corp — discovery notes'
               for b in pricing['bullets'])
    assert any('forty dollars per seat' in b['text'] and b['title'] == 'Pricing agreed with similar accounts'
               for b in pricing['bullets'])
    assert sales['events'][-1]['card']['intent'] == 'next_steps'


def test_recorded_model_response_keeps_the_cited_transcript_bullet(monkeypatch):
    from companion import config, llm
    from companion.replay import replay_events

    def denied(*args, **kwargs):
        raise AssertionError('recorded responses must never call inference')

    monkeypatch.setattr(llm, 'chat', denied)
    scenario = json.loads((config.SCENARIO_DIR / 'pilot_recap.json').read_text())
    response = scenario['recorded_model']['response']
    response['bullets'][0]['text'] += '  '
    response['bullets'].append({'text': 'The pilot includes weekend staffing.', 'cite': 'Unretrieved note'})
    recorded, = [e['recorded_model'] for e in replay_events(scenario) if 'recorded_model' in e]
    assert recorded == {
        'kept': [{'text': 'The agreed pilot length is six weeks.',
                  'title': 'Transcript · prospect · 00:14'}],
        'dropped': [
            {'text': 'The pilot will run in the North warehouse.', 'reason': 'No retrieved source cited'},
            {'text': 'The pilot includes weekend staffing.', 'reason': 'No retrieved source cited'},
        ],
    }


def test_replay_question_picker_targets_cards_at_the_question_utterance():
    from tools.build_demo import demo_data

    data = demo_data('questions')
    pilot = next(s for s in data['scenarios'] if s['name'] == 'pilot_recap')
    assert [i for i, event in enumerate(pilot['events'], 1) if event['question']] == [4]
    question = pilot['events'][3]
    assert question['card']['trigger_excerpt'] == question['utterance']
    sales = next(s for s in data['scenarios'] if s['name'] == 'sales_negotiation')
    assert [i for i, event in enumerate(sales['events'], 1) if event['question']] == [3, 5, 9]
    support = next(s for s in data['scenarios'] if s['name'] == 'support_escalation')
    earlier, follow_up = support['events'][-2:]
    assert follow_up['question']
    assert {'source': 'transcript', 'title': 'Transcript · support rep · 00:38',
            'text': earlier['utterance']} in follow_up['card']['bullets']


def test_scripted_sse_matches_static_replay_without_touching_live_state(monkeypatch):
    from api.replay_stream import app as hosted_app
    from companion import llm
    from tools.build_demo import demo_data

    def denied(*args, **kwargs):
        raise AssertionError('scripted streaming must never call inference')

    monkeypatch.setattr(llm, 'generate_answer', denied)
    expected = demo_data('sse')['scenarios']
    with TestClient(app) as client, TestClient(hosted_app) as hosted:
        before = client.get('/api/state').json()
        page = client.get('/replay')
        assert page.status_code == 200
        assert embedded_trace(page.text) == {
            'build': 'FastAPI SSE', 'stream': True,
            'scenarios': [{'name': s['name'], 'turns': len(s['events']), 'events': []} for s in expected],
        }
        assert client.get('/api/replay/unknown/events').status_code == 404
        assert hosted.get('/api/replay_stream', params={'name': 'unknown'}).status_code == 404
        assert hosted.get('/api/state').status_code == 404
        for scenario in expected:
            response = client.get(f"/api/replay/{scenario['name']}/events")
            streamed = hosted.get('/api/replay_stream', params={'name': scenario['name']})
            assert streamed.headers['content-type'].startswith('text/event-stream')
            assert streamed.text == response.text
            assert response.headers['content-type'].startswith('text/event-stream')
            frames = response.text.replace('\r\n', '\n').strip().split('\n\n')
            assert frames[-1].startswith('event: done')
            for frame, event in zip(frames[:-1], scenario['events'], strict=True):
                kind = 'card' if event['card'] else 'utterance'
                header, payload = frame.split('\n', 1)
                assert header == f'event: {kind}'
                assert json.loads(payload.removeprefix('data: ')) == event
        assert client.get('/api/state').json() == before


def test_demo_build_writes_an_sse_landing_page_and_offline_replay(tmp_path, monkeypatch):
    from companion import config
    from tools.build_demo import build_demo, demo_data

    deployment = json.loads((config.ROOT / 'vercel.json').read_text())
    output = tmp_path / deployment['outputDirectory']
    assert 'api/replay_stream.py' in deployment['functions']
    build_demo(output, 'test-build')
    monkeypatch.setattr(config, 'ROOT', tmp_path)
    with TestClient(app) as client:
        landing = client.get('/')
        assert landing.text == (output / 'index.html').read_text()
    trace = demo_data('test-build')
    assert embedded_trace(landing.text) == {
        'build': 'test-build', 'stream': True,
        'scenarios': [{'name': s['name'], 'turns': len(s['events']), 'events': []} for s in trace['scenarios']],
    }
    assert embedded_trace((output / 'offline.html').read_text()) == trace


def test_model_cannot_cite_an_unknown_evidence_title(monkeypatch):
    from companion import llm
    monkeypatch.setattr(llm, 'chat', lambda *args: '{"bullets":[{"text":"Weekend staffing is included.", "cite":"[Not in evidence]"}],"gap":null}')
    result, _ = llm.generate_answer('context', 'question', [{'title': 'Known source', 'text': 'Actual source'}], {})
    assert result is None


def test_model_keeps_only_bullets_citing_retrieved_titles(monkeypatch):
    from companion import llm
    unsupported = {'text': 'Invented citation', 'cite': 'Another source'}
    supported = {'text': 'Supported citation', 'cite': '[Known source]'}
    response = json.dumps({'bullets': [unsupported] * 4 + [supported], 'gap': None})
    monkeypatch.setattr(llm, 'chat', lambda *args: response)
    result, _ = llm.generate_answer('context', 'question', [{'title': 'Known source', 'text': 'Actual source'}], {})
    assert result['bullets'] == [supported]


def test_pricing_card_prioritizes_answer_snippets_over_headings_and_contacts():
    from companion.cards import compose_card
    card = compose_card('pricing', [{'title':'Sample guide', 'text':'## A lengthy sample pricing guide heading\n- Contact: Dana Reyes, VP Operations.\n- Pricing anchor: we offer $29 per seat each month.'}], 'What is the pricing per seat?')
    assert '$29' in card['bullets'][0]['text']
    assert all(not b['text'].startswith(('#', '- ')) for b in card['bullets'])
    assert all('Contact:' not in b['text'] for b in card['bullets'])


def test_wrapped_source_prose_stays_a_complete_snippet():
    from companion.cards import compose_card
    card = compose_card('pricing', [{'title':'Pricing', 'text':'For teams around twenty seats we typically quote forty dollars per seat per\nmonth with a fifteen percent discount on annual commitments.'}], 'What is the pricing per seat?')
    assert 'per month' in card['bullets'][0]['text']


def test_next_steps_declares_gap_without_an_explicit_plan():
    from companion.cards import compose_card
    card = compose_card('next_steps', [{'title':'Account', 'text':'Current vendor: RivalHQ, contract renews in March; paying $42 per seat.'}], 'What are the next steps? Send a contract by Friday.')
    assert card['bullets'] == []
    assert card['gap']


def test_replay_assets_travel_with_both_pages(tmp_path):
    from companion import config
    from tools.build_demo import build_demo

    directory = tmp_path / 'demos' / 'active-companion'
    build_demo(directory, 'abc1234')
    for page in ['index.html', 'offline.html']:
        html = (directory / page).read_text()
        for asset in ['dp-demo.css', 'companion.css', 'companion.js', 'replay.js']:
            assert f'"./assets/{asset}"' in html
    assets = config.ROOT / 'demo' / 'assets'
    with TestClient(app) as client:
        for path in assets.rglob('*'):
            if path.is_file():
                relative = path.relative_to(assets)
                assert (directory / 'assets' / relative).read_bytes() == path.read_bytes()
                assert client.get(f'/assets/{relative}').content == path.read_bytes()
        assert client.get('/index.html').content == client.get('/').content
        assert embedded_trace(client.get('/offline.html').text)['scenarios']
        assert embedded_trace(client.get('/ui').text) == {'live': True}


def test_long_turns_keep_the_text_and_reject_large_bodies_without_echo(monkeypatch):
    from companion import server
    from companion.pipeline import CompanionPipeline

    monkeypatch.setattr(server, '_pipe', CompanionPipeline(llm=None, use_embeddings=False))
    monkeypatch.setattr(server, '_state', {'cards': [], 'latest': None})
    monkeypatch.setattr(server, '_t', [0.0])
    monkeypatch.setattr(server, '_cards_changed', asyncio.Condition())
    monkeypatch.setattr(server, '_ingest_lock', asyncio.Lock())
    with TestClient(app) as client:
        for size, code in [(4001, 422), (1048576, 413)]:
            response = client.post('/api/utterance', json={'text': 'x' * size})
            assert response.status_code == code
            assert len(response.content) < 200
        assert client.get('/api/state').json()['cards'] == []
        text = 'What is the price per seat for ' + 'x' * 3900 + '?'
        card = client.post('/api/utterance', json={'text': text}).json()['card']
        assert card['trigger_text'] == text
        assert card['trigger_excerpt'] == text[-220:]


def test_scripted_evidence_groups_related_hits_and_names_missing_answers():
    from tools.build_demo import demo_data

    samples = {s['name']: s['events'] for s in demo_data('topics')['scenarios']}
    for events in samples.values():
        topics = [e['topic'] for e in events if e['question']]
        assert len(topics) == len(set(topics))
    price = samples['support_escalation'][4]['card']
    assert price['gap'] == 'No price found in these notes.'
    assert not price['bullets'] and len(price['related']) == 3
    webhook = samples['technical_discussion'][0]['card']
    assert webhook['bullets'][0]['text'].startswith('Webhooks:')
    assert any('Austin' in b['text'] for b in webhook['related'])
    assert samples['sales_negotiation'][-1]['card']['gap'] == 'No agreement on Friday found.'


def test_replay_keeps_questions_and_unrelated_remarks_out_of_supporting_sources():
    from tools.build_demo import demo_data

    samples = {s['name']: s['events'] for s in demo_data('answers')['scenarios']}
    for meeting, turn, source, subject in [
        ('support_escalation', 6, 5, 'plan coverage'),
        ('complex_questions', 10, 6, 'follow-up call'),
    ]:
        events = samples[meeting]
        card = events[turn - 1]['card']
        assert card['bullets'] == []
        assert subject in card['gap']
        assert any(b['source'] == 'transcript' and b['text'] == events[source - 1]['utterance']
                   for b in card['related'])

    for meeting in ('pilot_recap', 'support_escalation'):
        assert samples[meeting][-1]['card']['bullets'][0]['source'] == 'transcript'
