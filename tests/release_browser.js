// Playwright callback for either a local build or the hosted release.
async (page, base, expected) => {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const manifest = await page.request.get(new URL('release.json', base).href);
  check(manifest.ok() && (await manifest.json()).commit === expected, 'Unexpected release commit');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const journeys = [
    ['pilot_recap', '4', 'prospect · 00:14', 'six weeks'],
    ['support_escalation', '9', 'support rep · 00:38', 'Priya Patel'],
  ];
  for (const width of [1280, 390]) {
    await page.setViewportSize({width, height: 800});
    for (const mode of ['index.html', 'offline.html']) {
      for (const [meeting, turn, source, passage] of journeys) {
        const streamed = mode === 'index.html';
        const response = streamed ? page.waitForResponse(r => {
          const url = new URL(r.url());
          return url.pathname === '/api/replay_stream' && url.searchParams.get('name') === meeting;
        }) : null;
        const [, stream] = await Promise.all([
          page.goto(new URL(mode + '?meeting=' + meeting, base).href), response,
        ]);
        if (streamed) {
          check(stream.ok() && stream.headers()['content-type'].startsWith('text/event-stream'),
            'Missing meeting stream');
          const frames = await page.request.get(stream.url());
          const body = await frames.text();
          const cards = body.split(/\r?\n\r?\n/).filter(frame => frame.startsWith('event: card'))
            .map(frame => JSON.parse(frame.split('data: ')[1]).card);
          check(cards.some(card => card.bullets.some(b => b.title === 'Transcript · ' + source)) &&
            body.includes('event: done'),
            'Missing streamed citation or end of meeting');
        }
        await page.locator('#status').filter({hasText: 'Ready to replay'}).waitFor();
        check(await page.locator('#build').textContent() === expected.slice(0, 7), 'Wrong HUD build');
        await page.locator('#question').selectOption(turn);
        await page.locator('#jump').click();
        await page.locator('#cards .bullet a').filter({hasText: source}).click();
        const row = page.locator('.utterance:target');
        check((await row.innerText()).includes(passage), 'Citation missed ' + passage);
        if (meeting === 'pilot_recap') {
          const recorded = await page.locator('.recorded').innerText();
          check(recorded.includes('Kept') && recorded.includes('Dropped'), 'Missing recorded decision');
        }
        check(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth),
          'Release overflowed horizontally');
      }
    }
  }
  check(!errors.length, errors.join('\n'));
  return {commit: expected, widths: [1280, 390], journeys: 8, errors};
}
