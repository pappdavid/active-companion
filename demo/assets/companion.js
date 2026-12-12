'use strict';
const tabs = [...document.querySelectorAll('.dp-tab')];
document.querySelector('.dp-nav').addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const delta = {j: 1, k: -1, ArrowRight: 1, ArrowLeft: -1}[event.key];
  if (!delta) return;
  event.preventDefault();
  tabs[(tabs.indexOf(event.target) + delta + tabs.length) % tabs.length].focus();
});

// Only the two gutters receive points. The shell stays opaque.
function drawGutters() {
  const field = document.querySelector('.dp-gutters');
  const width = document.documentElement.clientWidth;
  const margin = (width - document.querySelector('.dp-shell').offsetWidth) / 2;
  if (margin < 10) return;
  const ctx = field.getContext('2d');
  if (!ctx) return;
  field.width = width;
  field.height = Math.min(innerHeight, 1000);
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--dp-accent');
  let seed = 41;
  const samplePoint = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < margin * 8; i++) {
    const x = samplePoint() * margin;
    const y = i % 9 ? .5 + (samplePoint() + samplePoint() - 1) * .075 : samplePoint() * .52;
    ctx.globalAlpha = (1 - x / margin) * (.08 + samplePoint() * .4);
    ctx.fillRect(i % 2 ? x : width - x, y * field.height, 1.5, 1.5);
  }
}
drawGutters();
addEventListener('resize', drawGutters);

const byId = id => document.getElementById(id);
const data = JSON.parse(byId('trace-data').textContent);
const cards = byId('cards');
const transcript = byId('transcript');
const empty = byId('empty');
const heading = byId('heading');
const count = byId('count');
const transcriptSources = new Map();

function element(tag, cls, text = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}

function clock(seconds) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)]
    .map(n => String(n).padStart(2, '0')).join(':');
}

function signal(node, state, message) {
  node.className = (node.id === 'status' ? 'dp-badge' : 'dp-status') + ' dp-' + state;
  node.replaceChildren(element('span', 'dp-dot'), message);
}

function recordedResponse(response) {
  const section = element('section', 'recorded');
  section.append(element('h4', 'dp-cap', 'Recorded model response'));
  for (const bullet of [...response.kept, ...response.dropped]) {
    const row = element('div', 'dp-entry');
    const label = element('span', '');
    signal(label, bullet.title ? 'ok' : 'warn', bullet.title ? 'Kept' : 'Dropped');
    row.append(label, element('p', '', bullet.text),
      element('span', 'dp-muted', bullet.title || bullet.reason));
    section.append(row);
  }
  return section;
}

function evidenceCard(card, event) {
  const article = element('article', 'card');
  const head = element('header', 'dp-entry');
  const mode = card.mode === 'llm' ? 'LLM' : 'Retrieval';
  const at = event ? event.speaker + ' · ' + clock(event.start) : '';
  head.append(element('h3', '', card.title));
  if (event) head.append(element('div', 'meta', at));
  const text = event?.utterance || card.trigger_text || card.trigger_excerpt;
  const chars = Array.from(text);
  const excerpt = chars.length > 220
    ? chars.slice(0, 100).join('') + ' … ' + chars.slice(-100).join('') : text;
  head.append(element('p', 'trigger', '“' + excerpt + '”'));
  if (text !== excerpt) {
    const full = element('details', 'full-turn');
    full.append(element('summary', 'dp-cap', 'Read full turn'), element('p', '', text));
    head.append(full);
  }
  head.append(element('div', 'mode', mode + ' · ' + clock(card.at)));
  article.append(head);
  for (const bullet of card.bullets) {
    const row = element('div', 'dp-entry bullet');
    const target = transcriptSources.get(JSON.stringify([bullet.title, bullet.text]));
    const title = bullet.source === 'knowledge' ? 'Knowledge · ' + bullet.title : bullet.title;
    const citation = element(target ? 'a' : 'span', 'source', title);
    if (target) citation.href = '#' + target;
    row.append(citation, element('p', '', bullet.text));
    article.append(row);
  }
  if (card.gap) article.append(element('p', 'dp-entry gap', card.gap));
  if (event?.recorded_model) article.append(recordedResponse(event.recorded_model));
  return article;
}

function liveSession() {
  byId('replay').hidden = true;
  byId('lead').textContent = 'Send a meeting turn to POST /api/utterance to see matching notes and earlier remarks.';
  byId('delivery').textContent = 'Live session · FastAPI / SSE';
  byId('switch').href = './replay';
  byId('switch').textContent = '[scripted replay]';
  heading.textContent = 'Evidence cards';
  empty.hidden = false;
  empty.textContent = 'Waiting for a question or objection.';
  const stream = new EventSource('./events');
  stream.onopen = () => signal(byId('status'), 'ok', 'Listening');
  stream.onerror = () => signal(byId('status'), 'warn', 'Reconnecting');
  stream.addEventListener('card', event => {
    empty.hidden = true;
    cards.prepend(evidenceCard(JSON.parse(event.data)));
    count.textContent = cards.childElementCount + ' received';
  });
}

const labels = {
  pilot_recap: 'Pilot recap',
  sales_negotiation: 'Sales',
  support_escalation: 'Support',
  technical_discussion: 'Technical',
  complex_questions: 'Complex questions',
};
const topics = {
  pricing: 'Pricing', competitor: 'Competitors', contact_lookup: 'Contacts',
  technical_detail: 'API details', objection: 'Objections', next_steps: 'Next steps',
};

function replay() {
  if (data.stream && location.protocol === 'file:') {
    location.replace('./offline.html');
    return;
  }
  if (/^[0-9a-f]{7,40}$/.test(data.build)) {
    byId('build').textContent = data.build.slice(0, 7);
    byId('revision').hidden = false;
  }
  byId('delivery').textContent = data.stream ? 'FastAPI · SSE replay' : 'Offline replay · Saved cards';
  if (!data.stream) {
    byId('runtime').textContent = 'Browser';
    byId('switch').href = './index.html';
    byId('switch').textContent = '[streamed replay]';
    byId('switch').hidden = location.protocol === 'file:';
  }

  const select = byId('scenario');
  const question = byId('question');
  const table = byId('questions');
  const next = byId('next');
  const reset = byId('reset');
  const jump = byId('jump');
  const status = byId('status');
  const earlier = byId('earlier');
  const historyPanel = byId('history');
  const turn = byId('turn');
  let stream;
  let events = [];
  let position = 0;
  let upcoming;

  for (const scenario of data.scenarios) {
    select.add(new Option(labels[scenario.name] || scenario.name, scenario.name));
  }
  select.value = 'sales_negotiation';

  function showQuestions() {
    const prompt = new Option('Jump to a question…', '');
    prompt.disabled = true;
    question.replaceChildren(prompt);
    const body = table.tBodies[0];
    body.replaceChildren();
    events.forEach((event, index) => {
      if (!event.question) return;
      const time = clock(event.start);
      question.add(new Option(time + ' · ' + topics[event.intent] + ' — ' + event.utterance, index + 1));
      const row = body.insertRow();
      row.insertCell().textContent = time;
      const button = element('button', '');
      const title = element('strong', '');
      title.append(topics[event.intent], element('span', '', '[show]'));
      button.append(title, event.utterance);
      button.onclick = () => goTo(index + 1);
      row.insertCell().append(button);
    });
    question.disabled = question.options.length === 1;
  }

  function update() {
    const current = events[position - 1];
    const finished = !stream && events.length > 0 && position === events.length;
    question.value = current?.question ? position : '';
    upcoming = events.findIndex((event, i) => i >= position && event.question);
    jump.hidden = upcoming < 0;
    jump.disabled = upcoming < 0;
    if (upcoming >= 0) {
      const topic = topics[events[upcoming].intent];
      jump.textContent = 'Show ' + (topic.startsWith('API') ? topic : topic.toLowerCase());
    }
    next.disabled = position >= events.length;
    next.hidden = next.disabled;
    byId('actions').hidden = next.hidden && jump.hidden;
    reset.disabled = !!stream;
    reset.hidden = !position && (!!events.length || !!stream);
    next.classList.toggle('dp-primary', jump.hidden && !next.disabled);
    reset.classList.toggle('dp-primary', next.disabled && !stream);
    byId('progress').textContent = events.length ? position + ' / ' + events.length + ' turns' : '';
    table.hidden = !!position || question.disabled;
    turn.hidden = !current || !!current.card;
    if (!turn.hidden) {
      turn.replaceChildren(element('div', 'meta', current.speaker + ' · ' + clock(current.start)),
        element('p', '', current.utterance));
    }
    const cardCount = cards.childElementCount + earlier.childElementCount;
    if (cardCount) {
      heading.textContent = 'Evidence cards';
      count.textContent = cardCount + ' retrieved';
    } else if (position) {
      heading.textContent = 'Current turn';
      count.textContent = 'No evidence yet';
    } else {
      heading.textContent = 'Scripted questions';
      count.textContent = question.disabled ? '' : (question.options.length - 1) + ' available';
    }
    document.querySelector('.conversation').hidden = !position;
    if (stream) signal(status, 'info', 'Receiving conversation…');
    else if (finished) signal(status, 'ok', 'Complete');
    else if (!position) signal(status, 'ok', 'Ready to replay');
    else if (current.card) signal(status, 'ok', topics[current.intent]);
    else signal(status, 'info', 'Listening');
  }

  function clearReplay() {
    if (location.hash.includes('-utterance-') || location.hash === '#result-title') {
      history.replaceState(null, '', location.href.split('#')[0]);
    }
    position = 0;
    transcriptSources.clear();
    transcript.replaceChildren();
    cards.replaceChildren();
    earlier.replaceChildren();
    historyPanel.open = false;
    historyPanel.hidden = true;
    empty.hidden = true;
  }

  function advance() {
    const event = events[position++];
    const label = event.speaker + ' · ' + clock(event.start);
    const row = element('article', 'utterance');
    row.id = select.value + '-utterance-' + position;
    row.tabIndex = -1;
    const head = element('header', '');
    head.append(element('span', '', clock(event.start)), element('b', '', event.speaker),
      element('span', 'signal', topics[event.intent] || 'No intent'));
    row.append(head, element('p', '', event.utterance));
    const back = element('a', 'return', '[back to evidence]');
    back.href = '#result-title';
    row.append(back);
    transcript.append(row);
    if (event.card) {
      if (cards.firstElementChild) {
        earlier.prepend(cards.firstElementChild);
        historyPanel.hidden = false;
        historyPanel.open = false;
      }
      cards.append(evidenceCard(event.card, event));
    }
    transcriptSources.set(JSON.stringify(['Transcript · ' + label, event.utterance]), row.id);
  }

  function goTo(target) {
    clearReplay();
    while (position < target) advance();
    update();
    byId('result-title').focus({preventScroll: true});
    const stacked = matchMedia('(max-width: 999px)').matches;
    byId('result-title').scrollIntoView({block: stacked ? 'start' : 'nearest'});
  }

  function chooseScenario() {
    stream?.close();
    clearReplay();
    events = data.scenarios[select.selectedIndex].events;
    if (!data.stream) {
      showQuestions();
      update();
      return;
    }
    events.length = 0;
    const connection = new EventSource('/api/replay_stream?name=' + encodeURIComponent(select.value));
    stream = connection;
    showQuestions();
    update();
    empty.hidden = false;
    empty.textContent = 'Loading questions from the transcript…';

    function receive(event) {
      if (stream !== connection) return;
      let frame;
      try {
        frame = JSON.parse(event.data);
      } catch {
        finish(true);
        return;
      }
      events.push(frame);
      if (frame.question) showQuestions();
      empty.hidden = true;
      update();
    }
    function finish(failed) {
      if (stream !== connection) return;
      connection.close();
      stream = null;
      if (failed) {
        clearReplay();
        events.length = 0;
      }
      showQuestions();
      update();
      empty.hidden = events.length > 0;
      if (empty.hidden) return;
      signal(status, failed ? 'err' : 'warn', failed ? 'Stream interrupted' : 'No turns received');
      empty.textContent = 'Select Restart to try again or open the offline replay.';
    }
    connection.addEventListener('utterance', receive);
    connection.addEventListener('card', receive);
    connection.addEventListener('done', () => finish(false));
    connection.onerror = () => finish(true);
  }

  byId('results').addEventListener('click', event => {
    const link = event.target.closest('a');
    if (!link) return;
    const row = byId(link.hash.slice(1));
    requestAnimationFrame(() => {
      if (matchMedia('(min-width: 1000px)').matches) {
        byId('results').scrollIntoView({block: 'start'});
      }
      row.scrollIntoView({block: 'nearest'});
    });
  });
  question.onchange = () => goTo(Number(question.value));
  jump.onclick = () => goTo(upcoming + 1);
  next.onclick = () => {
    advance();
    update();
    if (next.disabled) reset.focus();
  };
  reset.onclick = () => {
    if (!events.length) {
      select.focus();
      chooseScenario();
      return;
    }
    clearReplay();
    update();
    jump.focus();
  };
  select.onchange = chooseScenario;
  chooseScenario();
}

if (data.live) liveSession();
else replay();
