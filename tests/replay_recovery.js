// Playwright callback for navigation, stream interruptions and the in-memory replay.
async page => {
  const base = 'http://127.0.0.1:8736/demos/active-companion/';
  const sales = base + '?meeting=sales_negotiation';
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const status = text => page.locator('#status').filter({hasText: text}).waitFor();
  const select = page.locator('#scenario');
  const prompt = page.locator('#question');
  const errors = [];
  async function holdEnter(id) {
    await page.locator(id).focus();
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
  }
  const onError = error => errors.push(error.message);
  page.on('pageerror', onError);
  const stream = '**/api/replay_stream?*';
  const widths = [1280, 390];
  try {
    for (const width of widths) {
      await page.setViewportSize({width, height: 800});
      await page.goto(sales);
      await status('Ready');
      await page.evaluate(() => document.fonts.ready);
      const button = await page.locator('#next').boundingBox();
      for (let i = 1; i <= 4; i++) {
        await page.mouse.click(button.x + 2, button.y + 20);
        check(await page.locator('.utterance').count() === i, 'Fixed tap skipped a turn');
        check(await page.evaluate(() => scrollY === 0), 'Stepping scrolled the page');
      }
      await page.locator('#reset').click();
      await holdEnter('#next');
      check(await page.locator('.utterance').count() === 1, 'Held Enter advanced twice');
      await holdEnter('#reset');
      check(await page.locator('.utterance').count() === 0, 'Held Enter played a question after Restart');
      check(await page.locator('#jump:focus').count() === 1, 'Restart lost the first question');
      await prompt.press('ArrowDown');
      await prompt.press('ArrowDown');
      check(await prompt.inputValue() === '9' && await page.locator('#question:focus').count(),
        'Arrow navigation lost focus or failed to reach the final question');
      check(await page.locator('.utterance').count() === 0, 'Pending choice changed the meeting');
      await prompt.press('Tab');
      await page.keyboard.press('Enter');
      await status('Complete');
      await page.goto(sales + '&turn=8');
      await page.locator('#progress').filter({hasText: '8 / 9 turns'}).waitFor();
      await holdEnter('#next');
      check(await page.locator('.utterance').count() === 9, 'Held Enter restarted the finished meeting');

      await select.selectOption('support_escalation');
      await status('Ready');
      await page.locator('#jump').click();
      check((await page.locator('#cards').innerText()).includes('No price found'), 'Missing support price gap');
      check(!await page.locator('.related .bullet').first().isVisible(), 'Related note shown as direct evidence');
      await page.locator('#next').click();
      check(await page.locator('#count').textContent() === '0 sources', 'Question counted as plan coverage');
      check((await page.locator('#cards .gap').innerText()).includes('plan coverage'), 'Missing coverage gap');
      await prompt.selectOption('9');
      await page.locator('#jump').click();
      await page.locator('#history > summary').click();
      await page.locator('.past > summary').filter({hasText: '00:14'}).click();
      await page.locator('.past[open] .related summary').click();
      const original = page.locator('.past[open] a.source').first();
      await original.click();
      await page.locator('.utterance:target .return').click();
      await page.locator('.past[open] a.source:focus').waitFor();
      check(await original.evaluate(el => el === document.activeElement &&
        el.getBoundingClientRect().top < innerHeight - 56), 'Missed earlier source');

      await page.goto(base);
      await status('Ready');
      check(await page.locator('#claims li').count() === 2, 'Missing recorded claims');
      await page.getByRole('button', {name: 'Check pilot length'}).click();
      await page.locator('#switch').click();
      await status('Complete');
      await page.goBack();
      await status('Complete');
      check(await select.inputValue() === 'pilot_recap' && await page.locator('.utterance').count() === 4,
        'Back restored the wrong meeting or turn');
      await page.goForward();
      await status('Complete');
      for (const mode of ['offline.html', 'index.html']) {
        await page.goto(base + mode + '?meeting=pilot_recap&turn=4');
        await page.locator('.recorded a').click();
        const url = page.url();
        await page.reload();
        await page.locator('.utterance:target:focus').waitFor();
        const fresh = await page.context().newPage();
        try {
          await fresh.goto(url);
          await fresh.locator('.utterance:target:focus').waitFor({timeout: 5000});
          check((await fresh.locator('.utterance:target').innerText()).includes('six weeks') &&
            await fresh.locator('.recorded').isVisible(), 'Shared citation lost its answer');
        } finally {
          await fresh.close();
        }
      }

      // Lose the first preload and the stream together. The saved URL still works.
      const savedPage = '**/offline.html';
      const interrupt = route => route.fulfill({
        contentType: 'text/event-stream', body: 'event: card\ndata: null\n\n',
      });
      await page.route(stream, interrupt, {times: 3});
      for (const retry of [false, true]) {
        await page.route(savedPage, route => route.abort(), {times: 1});
        await page.goto(sales + '&turn=3');
        await status('Stream interrupted');
        check(await page.locator('#switch').isVisible() && await page.locator('#fallback').isVisible(),
          'A failed preload hid the saved replay');
        if (retry) {
          const loaded = page.waitForResponse(r => r.url() === base + 'offline.html' && r.ok());
          await page.locator('#retry').click();
          await loaded;
          await status('Stream interrupted');
          await page.context().setOffline(true);
        }
        try {
          await page.locator('#fallback').click();
          await page.locator('#progress').filter({hasText: '3 / 9 turns'}).waitFor();
          check((await page.locator('#cards h3').innerText()).includes('Pricing'),
            'Saved replay lost the requested Sales turn');
        } finally {
          await page.context().setOffline(false);
        }
      }

      // Fail a fresh stream with the network disconnected. No navigation can fetch a fallback.
      await page.goto(sales);
      await status('Ready');
      await page.locator('#switch').waitFor();
      await page.context().setOffline(true);
      try {
        await select.selectOption('pilot_recap');
        await status('Stream interrupted');
        await page.locator('#fallback').click();
        await status('Ready');
        await page.locator('#jump').click();
        check(await page.locator('.recorded').isVisible(), 'Offline failed to recover Pilot');
      } finally {
        await page.context().setOffline(false);
      }
    }

    const frames = await page.evaluate(async () => {
      const response = await fetch('/api/replay_stream?name=sales_negotiation');
      return (await response.text()).trim().split(/\r?\n\r?\n/);
    });
    const partial = frames.slice(0, 3).join('\n\n') + '\n\nevent: card\ndata: null\n\n';
    await page.route(stream, route => route.fulfill({contentType: 'text/event-stream', body: partial}), {times: 1});
    await page.goto(sales + '&turn=3');
    await status('Partial replay');
    check(await page.locator('.utterance').count() === 3 && await page.locator('#cards h3').isVisible(),
      'Interruption removed the current turn');
    const earlyEnd = frames.slice(0, 3).join('\n\n') + '\n\nevent: done\ndata: {}\n\n';
    await page.route(stream, route => route.fulfill({contentType: 'text/event-stream', body: earlyEnd}), {times: 1});
    await page.locator('#retry').click();
    await page.locator('#problem').filter({hasText: 'stream stopped early'}).or(
      page.locator('#status').filter({hasText: 'Complete'})).waitFor();
    check(await page.locator('#retry').isEnabled() && await page.locator('#retry').isVisible(),
      'Short retry marked a partial meeting complete');
    await page.locator('#retry').click();
    await page.locator('#progress').filter({hasText: '3 / 9 turns'}).waitFor();
    check(await page.locator('#count').textContent() === '2 sources', 'Retry lost the price sources');
    check(!errors.length, errors.join('\n'));
    return {widths, errors};
  } finally {
    await page.unroute(stream);
    page.off('pageerror', onError);
  }
}
