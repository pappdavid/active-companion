'use strict';

const hasText = value => typeof value === 'string' && value.trim().length > 0;
const timestamp = value => Number.isFinite(value) && value >= 0;
const listOf = (items, valid) => Array.isArray(items) && items.every(valid);

function validFrame(type, frame) {
  if (!frame || !timestamp(frame.start) || !hasText(frame.utterance) ||
      !hasText(frame.speaker) || typeof frame.question !== 'boolean') return false;
  const {card, intent, recorded_model: recording} = frame;
  if (type === 'utterance') return card === null && intent === null && !frame.question && !recording;
  const passage = item => hasText(item?.title) && hasText(item.text) &&
    ['knowledge', 'transcript'].includes(item.source);
  if (!hasText(intent) || !Object.hasOwn(topics, intent) || card?.intent !== intent ||
      !hasText(card.title) || !timestamp(card.at) || !hasText(card.trigger_excerpt) ||
      !listOf(card.bullets, passage) || (card.related !== undefined && !listOf(card.related, passage)) ||
      (card.gap !== undefined && !hasText(card.gap)) ||
      (frame.topic !== undefined && !hasText(frame.topic))) return false;
  return !recording || (listOf(recording.kept, b => hasText(b?.text) && hasText(b.title)) &&
    listOf(recording.dropped, b => hasText(b?.text) && hasText(b.reason)));
}

function replay() {
  const localFile = location.protocol === 'file:';
  if (localFile && data.stream) {
    location.replace('./offline.html' + location.search + location.hash);
    return;
  }
  if (/^[0-9a-f]{7,40}$/.test(data.build)) {
    byId('build').textContent = data.build.slice(0, 7);
    byId('revision').hidden = false;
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
  const changeMode = byId('switch');
  const fallback = byId('fallback');
  const retry = byId('retry');
  const notice = byId('notice');
  const title = byId('result-title');
  const scenarios = data.scenarios;
  const lead = byId('lead').textContent;
  for (const {name} of scenarios) select.add(new Option(labels[name] || name, name));

  let saved = data.stream ? null : scenarios;
  let meeting, offline, stream, failure;
  let events = [];
  let position = 0;
  let requested = 0;
  let pending = 0;

  // Keep the saved trace in memory so switching modes needs no second navigation.
  async function preload(url = './offline.html', signal) {
    try {
      const response = await fetch(url, {cache: 'no-store', signal});
      if (!response.ok) return;
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      const trace = JSON.parse(doc.getElementById('trace-data').textContent);
      if (trace.stream || (data.build !== 'FastAPI SSE' && trace.build !== data.build)) return;
      if (!scenarios.every(({name, turns}) => {
        const sample = trace.scenarios.find(s => s.name === name);
        return sample?.events.length === turns && sample.events.every(e => validFrame(e.card ? 'card' : 'utterance', e));
      })) return;
      if (!signal?.aborted) saved = trace.scenarios;
    } catch {
      // The current stream is independent of the saved page.
    }
  }

  function delivery() {
    byId('runtime').textContent = offline ? 'Browser' : 'Python';
    byId('delivery').textContent = offline ? 'Offline replay' : 'Streamed replay';
    changeMode.textContent = offline ? '[streamed replay]' : '[offline replay]';
    changeMode.hidden = localFile;
    fallback.hidden = localFile;
    const url = new URL(offline ? './index.html' : './offline.html', location.href);
    url.search = location.search;
    url.hash = location.hash;
    changeMode.href = fallback.href = url.href;
  }

  function remember(clearHash = false, origin = null) {
    const url = new URL(location.href);
    url.searchParams.set('meeting', meeting);
    url.searchParams.set('turn', requested || position);
    if (clearHash) {
      url.searchParams.delete('from');
      url.hash = '';
    }
    if (origin) url.searchParams.set('from', origin);
    history.replaceState(null, '', url);
    delivery();
  }

  function showQuestions() {
    const prompt = new Option('Choose a question…', '');
    prompt.disabled = true;
    question.replaceChildren(prompt);
    const body = table.tBodies[0];
    body.replaceChildren();
    events.forEach((event, index) => {
      if (!event.question) return;
      const time = clock(event.start);
      const topic = event.topic || topics[event.intent];
      question.add(new Option(time + ' · ' + topic, index + 1));
      const row = body.insertRow();
      row.insertCell().textContent = time;
      const button = element('button', '');
      const label = element('strong', '');
      label.append(topic, element('span', '', '[show]'));
      button.append(label, event.utterance);
      button.onclick = () => move(index + 1, true);
      row.insertCell().append(button);
    });
    const claims = byId('claims');
    const recording = events.find(e => e.recorded_model)?.recorded_model;
    claims.hidden = !!position || !recording;
    if (!claims.hidden) {
      const list = claims.querySelector('ol');
      list.replaceChildren();
      for (const bullet of [...recording.kept, ...recording.dropped]) {
        const row = element('li', '');
        row.append(element('span', '', String(list.childElementCount + 1).padStart(2, '0')),
          element('span', '', bullet.text));
        list.append(row);
      }
    }
    if (!pending) pending = events.findIndex((e, i) => i >= position && e.question) + 1;
    question.value = pending || '';
    question.disabled = question.options.length === 1;
  }

  function actions() {
    const finished = !stream && !failure && position === events.length;
    const chosen = events[pending - 1];
    const restart = !chosen && !!position && (finished || (!!failure && position === events.length));
    jump.hidden = restart || (!chosen && !!position);
    jump.disabled = !chosen;
    const topic = chosen?.topic || topics[chosen?.intent];
    const shortActions = {
      'Pilot length': 'Check pilot length', 'RivalHQ': 'Show RivalHQ',
      'Success manager': 'Show manager', 'Security contact': 'Show contact',
      'Enterprise price': 'Show price',
    };
    jump.textContent = shortActions[topic] || (topic ? 'Show ' + topic.toLowerCase() : 'Show question');
    next.disabled = position >= events.length;
    next.hidden = finished || (!!failure && next.disabled);
    byId('actions').hidden = !!failure && !events.length;
    next.classList.toggle('dp-primary', !chosen && !next.disabled);
    reset.classList.toggle('dp-primary', restart);
    reset.hidden = !position || (finished && !!chosen);
    const parent = byId(restart ? 'actions' : 'state');
    if (reset.parentElement !== parent) parent.append(reset);
  }

  function update() {
    const current = events[position - 1];
    const card = current?.card;
    const received = events.length;
    const complete = !stream && !failure;
    select.value = meeting;
    actions();
    byId('progress').textContent = complete ? position + ' / ' + received + ' turns'
      : received ? received + (received === 1 ? ' turn' : ' turns') + ' received' : '';
    notice.hidden = !failure;
    if (failure) {
      signal(status, received ? 'warn' : 'err', failure);
      byId('problem').textContent = stream ? 'Retrying the stream…'
        : received ? 'Partial replay. The stream stopped early.' : failure + '.';
      byId('problem').classList.toggle('partial', !!received);
      retry.textContent = received ? 'Retry' : 'Restart';
      retry.disabled = !!stream;
    } else if (stream) signal(status, 'info', 'Receiving turns…');
    else if (position === received) signal(status, 'ok', 'Complete');
    else if (!position) signal(status, 'ok', 'Ready to replay');
    else if (card) signal(status, card.bullets.length ? 'ok' : 'warn', card.bullets.length ? topics[card.intent] : 'No direct match');
    else signal(status, 'info', 'No match this turn');

    table.hidden = !!position || question.disabled;
    empty.hidden = !!position || !question.disabled || !!failure;
    empty.textContent = stream ? 'Waiting for the first question…' : 'Use Next turn to read the meeting.';
    byId('context').hidden = !position;
    byId('location').textContent = labels[meeting] + ' · Turn ' + position;
    if (card) {
      heading.textContent = 'Evidence';
      const n = new Set(card.bullets.map(b => b.title)).size;
      count.textContent = n + (n === 1 ? ' source' : ' sources');
    } else if (position) {
      heading.textContent = 'Current turn';
      count.textContent = 'No match this turn';
    } else {
      heading.textContent = 'Scripted questions';
      count.textContent = question.disabled ? '' : (question.options.length - 1) + ' available';
    }
  }

  function showTurn(target) {
    position = target;
    pending = 0;
    transcriptSources.clear();
    transcript.replaceChildren();
    cards.replaceChildren();
    earlier.replaceChildren();
    historyPanel.open = false;
    document.querySelector('.conversation').hidden = !target;
    turn.hidden = true;
    events.slice(0, target).forEach((event, i) => {
      const time = clock(event.start);
      const row = element('article', 'utterance');
      row.id = meeting + '-utterance-' + (i + 1);
      row.tabIndex = -1;
      const head = element('header', '');
      head.append(element('span', '', time), element('b', '', event.speaker));
      if (event.intent) head.append(element('span', 'signal', topics[event.intent]));
      const back = element('a', 'return', '[back to evidence]');
      back.href = '#result-title';
      row.append(head, element('p', '', event.utterance), back);
      transcript.append(row);

      if (event.card) {
        const article = evidenceCard(event.card, event, meeting + '-' + (i + 1));
        if (i + 1 === target) cards.append(article);
        else {
          const past = element('details', 'past');
          past.name = 'past';
          const summary = element('summary', '');
          const line = element('span', '');
          line.append(element('span', 'dp-muted', time), element('span', '', event.speaker),
            element('b', '', event.topic || topics[event.intent]));
          summary.append(line);
          past.append(summary, article);
          earlier.prepend(past);
        }
      } else if (i + 1 === target) {
        turn.hidden = false;
        turn.replaceChildren(element('div', 'meta', event.speaker + ' · ' + time),
          element('p', '', event.utterance));
      }
      const source = 'Transcript · ' + event.speaker + ' · ' + time;
      transcriptSources.set(JSON.stringify([source, event.utterance]), row.id);
    });
    const total = earlier.childElementCount;
    historyPanel.hidden = !total;
    historyPanel.querySelector('summary').textContent = total + ' earlier card' + (total === 1 ? '' : 's');
    showQuestions();
    update();
  }

  function move(target, focusResult = false) {
    if (select.value !== meeting || target > events.length) return;
    cancelSwitch();
    requested = 0;
    showTurn(target);
    remember(true);
    if (focusResult) {
      title.focus({preventScroll: true});
      title.scrollIntoView({block: matchMedia('(max-width: 999px)').matches ? 'start' : 'nearest'});
    } else if (!target) {
      (jump.disabled ? select : jump).focus();
    } else if (next.disabled) reset.focus({preventScroll: true});
  }

  function focusFragment() {
    const target = byId(location.hash.slice(1));
    if (!target || !target.matches('.utterance, a.source')) return;
    if (target.contains(document.activeElement) && document.activeElement.matches('.return')) return;
    // Chromium can resolve the initial fragment before its streamed row exists.
    if (!target.matches(':target')) {
      const url = new URL(location.href);
      history.replaceState(history.state, '', url.href.split('#')[0]);
      location.replace(url.href);
    }
    const origin = byId(new URL(location.href).searchParams.get('from'));
    const link = target.matches('a.source') ? target
      : origin?.matches('a.source') && origin.hash === location.hash ? origin
        : [...document.querySelectorAll('a.source')].find(a => a.hash === location.hash);
    if (!link) return;
    for (let parent = link.parentElement; parent; parent = parent.parentElement) {
      if (parent.matches('details')) parent.open = true;
    }
    const row = byId(link.hash.slice(1));
    row.querySelector('.return').href = '#' + link.id;
    target.focus({preventScroll: true});
    if (target === row && !link.closest('.past') && matchMedia('(min-width: 1000px)').matches) {
      byId('results').scrollIntoView({block: 'start'});
      row.scrollIntoView({block: 'nearest'});
    } else target.scrollIntoView({block: 'center'});
  }

  function restoreTurn() {
    // Older passage links have a speaker turn but no triggering turn.
    const passage = location.hash.match(/-utterance-(\d+)$/);
    if (!requested && passage) {
      const row = events[Number(passage[1]) - 1];
      if (row) {
        const source = 'Transcript · ' + row.speaker + ' · ' + clock(row.start);
        const mentions = b => b.title === source;
        requested = events.findIndex(e => e.card?.bullets.some(mentions)) + 1;
        if (!requested) requested = events.findIndex(e => e.card?.related?.some(mentions)) + 1;
      }
    }
    const target = Math.min(requested, events.length);
    requested = 0;
    showTurn(target);
    remember();
    requestAnimationFrame(focusFragment);
  }

  function openStream(onFrame, onEnd) {
    const connection = new EventSource('/api/replay_stream?name=' + encodeURIComponent(meeting));
    let closed = false;
    function close() {
      closed = true;
      connection.close();
    }
    function finish(failed) {
      if (closed) return;
      close();
      onEnd(failed);
    }
    function receive(event) {
      if (closed) return;
      let frame;
      try {
        frame = JSON.parse(event.data);
      } catch {
        finish(true);
        return;
      }
      if (!validFrame(event.type, frame)) return finish(true);
      onFrame(frame);
    }
    connection.addEventListener('utterance', receive);
    connection.addEventListener('card', receive);
    connection.addEventListener('done', () => finish(false));
    connection.onerror = () => finish(true);
    return {close};
  }

  function connect(retrying = false) {
    stream?.close();
    const scenario = scenarios.find(s => s.name === meeting);
    const expected = scenario.turns ?? scenario.events.length;
    stream = openStream(receive, finish);
    const buffer = retrying ? [] : events;
    update();

    function finish(failed) {
      stream = null;
      if (failed || buffer.length !== expected) {
        failure = events.length ? 'Partial replay' : failed ? 'Stream interrupted' : 'No turns received';
        update();
        return;
      }
      failure = '';
      if (retrying || requested || (!position && location.hash.includes('-utterance-'))) {
        requested ||= position;
        events = buffer;
        restoreTurn();
        if (retrying) (position ? title : select).focus();
      } else update();
    }

    function receive(frame) {
      buffer.push(frame);
      if (retrying) return;
      if (requested === events.length) restoreTurn();
      else {
        if (frame.question) showQuestions();
        update();
      }
    }
  }

  function load(name, target, savedMode) {
    cancelSwitch();
    stream?.close();
    stream = null;
    failure = '';
    meeting = name;
    byId('lead').textContent = name === 'pilot_recap'
      ? 'Which claim in the recorded answer can you verify in this fictional meeting?' : lead;
    offline = savedMode;
    requested = target;
    events = offline ? saved.find(s => s.name === meeting).events : [];
    if (offline) restoreTurn();
    else {
      showTurn(0);
      remember();
      connect();
    }
  }

  function restore() {
    const params = new URL(location.href).searchParams;
    const cited = location.hash.slice(1).split('-utterance-')[0];
    const query = params.get('meeting');
    const name = scenarios.find(s => s.name === query || labels[s.name]?.toLowerCase() === query)?.name
      || scenarios.find(s => s.name === cited)?.name || 'pilot_recap';
    const raw = params.get('turn');
    const target = Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : 0;
    const savedMode = location.pathname.endsWith('/offline.html');
    if (name !== meeting || offline !== savedMode || target !== (requested || position)) {
      load(name, target, savedMode);
    } else {
      select.value = meeting;
      question.value = pending || '';
      delivery();
      requestAnimationFrame(focusFragment);
    }
  }

  // Leave the active meeting and its history entry intact until the destination is ready.
  let switching;
  function cancelSwitch() {
    switching?.abort();
    switching = null;
    byId('switch-message').textContent = '';
    byId('fallback-message').textContent = '';
  }

  function switchMode(event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (switching) return;
    cancelSwitch();
    const message = byId(event.currentTarget.id + '-message');
    const controller = new AbortController();
    switching = controller;
    const mode = offline ? 'Streamed' : 'Offline';

    function finish(available, replacement) {
      if (controller.signal.aborted) return;
      switching = null;
      if (!available) {
        message.textContent = mode + ' replay unavailable. Try again when connected.';
        return;
      }
      cancelSwitch();
      history.pushState(null, '', changeMode.href);
      if (replacement) {
        offline = false;
        requested = position;
        events = replacement;
        restoreTurn();
      } else {
        restore();
      }
      select.focus();
    }

    if (!offline && saved) return finish(true);
    if (!navigator.onLine) return finish(false);
    message.textContent = 'Loading ' + mode.toLowerCase() + ' replay…';
    if (offline) {
      const frames = [];
      const source = openStream(frame => frames.push(frame), failed => {
        finish(!failed && frames.length === events.length, frames);
      });
      controller.signal.addEventListener('abort', source.close, {once: true});
    } else {
      preload(changeMode.href, controller.signal).then(() => finish(!!saved));
    }
  }

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && switching) cancelSwitch();
    // A turn can move focus from Next to Restart or from Restart to a question.
    if (event.key === 'Enter' && event.repeat && event.target.matches('#meeting button, #switch, #fallback')) {
      event.preventDefault();
    }
  });
  changeMode.onclick = fallback.onclick = switchMode;
  retry.onclick = () => {
    cancelSwitch();
    if (!saved) preload();
    connect(true);
  };
  question.onchange = () => {
    pending = Number(question.value);
    actions();
  };
  jump.onclick = () => move(pending, true);
  next.onclick = () => move(position + 1);
  reset.onclick = () => move(0);
  select.onchange = () => {
    const url = new URL(location.href);
    url.hash = '';
    url.searchParams.delete('from');
    history.replaceState(null, '', url);
    load(select.value, 0, offline);
  };
  byId('results').addEventListener('click', event => {
    const link = event.target.closest('a.source');
    if (!link) return;
    remember(false, link.id);
    byId(link.hash.slice(1)).querySelector('.return').href = '#' + link.id;
    requestAnimationFrame(focusFragment);
  });
  window.addEventListener('popstate', restore);
  window.addEventListener('pageshow', () => setTimeout(restore, 0));
  if (!saved) preload();
  restore();
}

if (data.live) liveSession();
else replay();
