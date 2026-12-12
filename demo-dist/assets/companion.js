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
  node.className = 'dp-status dp-' + state;
  node.replaceChildren(element('span', 'dp-dot'), message);
}

function citation(title, target, id) {
  const link = element(target ? 'a' : 'span', 'source', title);
  if (target) {
    link.id = id;
    link.href = '#' + target;
  }
  return link;
}

function recordedResponse(response, sources, prefix) {
  const section = element('section', 'recorded');
  section.append(element('h4', 'dp-cap', 'Recorded model response'));
  for (const [i, bullet] of [...response.kept, ...response.dropped].entries()) {
    const row = element('div', 'dp-entry');
    const label = element('span', '');
    signal(label, bullet.title ? 'ok' : 'warn', bullet.title ? 'Kept' : 'Dropped');
    row.append(label, element('p', '', bullet.text),
      bullet.title ? citation(bullet.title, sources.get(bullet.title), prefix + '-kept-' + i)
        : element('span', 'dp-muted', bullet.reason));
    section.append(row);
  }
  return section;
}

function evidenceCard(card, event, prefix) {
  const article = element('article', 'card');
  const head = element('header', 'dp-entry');
  const mode = card.mode === 'llm' ? 'Model answer at ' : 'Notes found at ';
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
  if (card.bullets.length) head.append(element('div', 'mode', mode + clock(card.at)));
  article.append(head);
  const sources = new Map();
  function addBullets(container, bullets) {
    for (const [i, bullet] of bullets.entries()) {
      const row = element('div', 'dp-entry bullet');
      const target = transcriptSources.get(JSON.stringify([bullet.title, bullet.text]));
      if (target) sources.set(bullet.title, target);
      const title = bullet.source === 'knowledge' ? 'Knowledge · ' + bullet.title : bullet.title;
      const id = prefix + (container === article ? '-source-' : '-related-') + i;
      row.append(citation(title, target, id), element('p', '', bullet.text));
      container.append(row);
    }
  }
  addBullets(article, card.bullets);
  if (card.gap) article.append(element('p', 'dp-entry gap', card.gap));
  if (card.related?.length) {
    const related = element('details', 'related');
    related.append(element('summary', 'dp-cap', 'Other search matches (' + card.related.length + ')'));
    addBullets(related, card.related);
    article.append(related);
  }
  if (event?.recorded_model) article.append(recordedResponse(event.recorded_model, sources, prefix));
  return article;
}

function liveSession() {
  byId('replay').hidden = true;
  byId('lead').textContent = 'Send a meeting turn to POST /api/utterance to see matching notes and earlier remarks.';
  byId('delivery').textContent = 'Live session · FastAPI / SSE';
  byId('switch').hidden = false;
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
