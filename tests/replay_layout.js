// Playwright callback for the built replay mounted at /demos/active-companion/ on 8736.
async page => {
  const base = 'http://127.0.0.1:8736/demos/active-companion/';
  const errors = [];
  const onConsole = message => {
    if (message.type() === 'error') errors.push(message.text());
  };
  const onError = error => errors.push(error.message);
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const fits = async state => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(overflow === 0, state + ' exceeds the viewport by ' + overflow + 'px');
    check(!errors.length, errors.join('\n'));
  };
  const ready = () => page.locator('#status').filter({hasText: /ready to replay/i}).waitFor();
  const stream = '**/api/replay_stream?*';
  page.on('console', onConsole);
  page.on('pageerror', onError);
  try {
    await page.emulateMedia({reducedMotion: 'reduce'});
    for (const width of [390, 360, 1280]) {
      await page.setViewportSize({width, height: 800});
      await page.goto(base + 'index.html?meeting=sales');
      await ready();
      await page.evaluate(() => document.fonts.ready);
      check(await page.evaluate(() => [...document.fonts].some(font =>
        font.family.includes('JetBrains Mono') && font.status === 'loaded')), 'Missing local font');
      await fits('Sales');
      await page.locator('.dp-tab').first().press('j');
      check(await page.locator('.dp-tab[aria-current]:focus').count() === 1, 'J missed Projects');
      await page.getByRole('button', {name: 'Show pricing'}).press('Enter');
      check(await page.locator('#result-title:focus').count() === 1, 'Missing result focus');
      check(await page.locator('#cards h3').textContent() === 'Pricing & Terms', 'Wrong first card');
      await fits('Pricing');
      await page.locator('#reset').click();
      await page.locator('#scenario').selectOption('pilot_recap');
      await ready();
      await page.locator('#questions button').press('Enter');
      await page.locator('.recorded a').press('Enter');
      await page.locator('.utterance:target:focus').waitFor();
      await fits('Pilot citation');
      await page.locator('.utterance:target .return').press('Enter');
      await page.locator('.recorded a:focus').waitFor();
      await page.locator('#switch').click();
      await page.locator('#status').filter({hasText: 'Complete'}).waitFor();
      check(page.url().startsWith(base + 'offline.html?meeting=pilot_recap&turn=4'), 'Offline lost Pilot');
      await fits('Offline');
    }

    await page.setViewportSize({width: 390, height: 800});
    // Hold Sales open until a second selection has received its own questions.
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route(stream, async route => {
      await pending;
      await route.fulfill({contentType: 'text/event-stream', body: 'event: done\ndata: {}\n\n'});
    }, {times: 1});
    try {
      await page.goto(base + '?meeting=sales');
      await page.locator('#status').filter({hasText: 'Receiving'}).waitFor();
      await fits('Loading');
      await page.locator('#scenario').selectOption('pilot_recap');
      await ready();
    } finally {
      release();
    }
    await page.locator('#jump').click();
    check((await page.locator('#cards').innerText()).includes('six weeks'), 'Previous stream replaced Pilot');

    // A stream with no turns and a malformed frame exercise the two retry states.
    for (const [body, state] of [['event: done\ndata: {}\n\n', 'No turns received'],
      ['event: card\ndata: invalid\n\n', 'Stream interrupted'],
      ...[null, {}, {speaker: 'A', start: 0, utterance: '?', question: true, intent: 'unknown',
        card: {intent: 'unknown'}}].map(value =>
        ['event: ' + (value?.card ? 'card' : 'utterance') + '\ndata: ' + JSON.stringify(value) +
          '\n\nevent: done\ndata: {}\n\n', 'Stream interrupted'])]) {
      await page.route(stream, route => route.fulfill({contentType: 'text/event-stream', body}), {times: 1});
      await page.goto(base + '?meeting=sales');
      await page.locator('#status').filter({hasText: state}).waitFor();
      await fits(state);
      await page.locator('#retry').click();
      await ready();
      check(await page.locator('#questions button').count() === 3, 'Retry failed to restore Sales');
      await fits('Retry');
    }
    return {widths: [390, 360, 1280], errors};
  } finally {
    await page.unroute(stream);
    await page.emulateMedia({reducedMotion: 'no-preference'});
    page.off('console', onConsole);
    page.off('pageerror', onError);
  }
}
