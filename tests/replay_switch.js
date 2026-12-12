// Playwright callback for mode changes while the destination is unavailable.
async (page, base = 'http://127.0.0.1:8736/demos/active-companion/') => {
  const sales = base + 'index.html?meeting=sales_negotiation&turn=3';
  const saved = base + 'offline.html?meeting=sales_negotiation&turn=3';
  const stream = '**/api/replay_stream?*';
  const preload = '**/offline.html';
  const widths = [1280, 390];
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const errors = [];
  const onError = error => errors.push(error.message);
  const card = page.locator('#cards h3').filter({hasText: 'Pricing & Terms'});
  const toggle = page.locator('#switch');
  const message = page.locator('#switch-message[aria-live="polite"]');
  const cut = route => route.fulfill({contentType: 'text/event-stream', body: 'event: card\ndata: null\n\n'});
  // Wait for the intercepted request to finish before changing network state or routes.
  async function pauseRequest(pattern, resume) {
    let release, done;
    const hold = new Promise(resolve => { release = resolve; });
    await page.route(pattern, route => {
      done = hold.then(() => resume(route));
      return done;
    }, {times: 1});
    return async () => {
      release();
      await done;
    };
  }

  page.on('pageerror', onError);
  try {
    for (const width of widths) {
      await page.setViewportSize({width, height: 800});
      const release = await pauseRequest(preload, route => route.abort());
      try {
        await Promise.all([page.waitForRequest(preload), page.goto(sales)]);
        await card.waitFor();
        await page.context().setOffline(true);
        await toggle.click();
        check(page.url() === sales && await card.isVisible(), 'Cold offline switch lost Sales pricing');
        await message.filter({hasText: 'Offline replay unavailable'}).waitFor();
        check(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'Warning overflow');
        check(await page.locator('.utterance').count() === 3, 'Lost the active transcript');
      } finally {
        try {
          await release();
        } finally {
          await page.context().setOffline(false);
        }
      }

      // The recovery link must also stay in the document if both requests fail.
      await page.route(preload, route => route.abort(), {times: 1});
      await page.route(stream, cut, {times: 1});
      await page.goto(sales);
      await page.locator('#fallback').waitFor();
      await page.route('**/offline.html*', route => route.fulfill({status: 503}), {times: 1});
      await page.locator('#fallback').press('Enter');
      await page.locator('#fallback-message[aria-live="polite"]').filter({hasText: 'Offline replay unavailable'}).waitFor();
      check(page.url() === sales && await page.locator('#retry').isEnabled(), 'Lost the stream retry action');
      await page.locator('#fallback').click();
      await card.waitFor();
      check(page.url() === saved, 'Retry failed to open the saved turn');

      // Losing the reverse stream must leave the saved card intact.
      await page.route(stream, cut, {times: 1});
      await toggle.focus();
      await page.keyboard.down('Enter');
      await message.filter({hasText: 'Streamed replay unavailable'}).waitFor();
      await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      check((await message.textContent()).includes('unavailable'), 'Held Enter retried the switch');
      check(page.url() === saved && await card.isVisible(), 'Failed stream replaced the saved replay');
      await toggle.click();
      await page.waitForURL(sales);
      await card.waitFor();

      // A saved page can contain valid frames but end before the active card.
      await page.goto(saved);
      const shortCopy = await page.evaluate(() => {
        const trace = JSON.parse(document.getElementById('trace-data').textContent);
        trace.scenarios.find(s => s.name === 'sales_negotiation').events.length = 2;
        return '<script id="trace-data" type="application/json">' + JSON.stringify(trace) + '</script>';
      });
      await page.route('**/offline.html*', route => route.fulfill({
        contentType: 'text/html', body: shortCopy,
      }), {times: 2});
      await page.goto(sales);
      await page.locator('#progress').filter({hasText: '3 / 9 turns'}).waitFor();
      await toggle.click();
      check(page.url() === sales && await card.isVisible(), 'Short saved copy removed the pricing card');
      await message.filter({hasText: 'Offline replay unavailable'}).waitFor();
      await toggle.click();
      await page.waitForURL(saved);
      check(await card.isVisible() && !await message.textContent(), 'Retry lost the turn or kept a stale warning');
    }
    // Keep an in-flight switch from taking over after cancellation or Restart.
    for (const action of ['Escape', 'Restart', 'Meeting']) {
      await page.goto(saved);
      await card.waitFor();
      const release = await pauseRequest(stream, route => route.continue());
      try {
        await Promise.all([page.waitForRequest(stream), toggle.press('Enter')]);
        await message.filter({hasText: 'Loading streamed replay'}).waitFor();
        check(await card.isVisible() && page.url() === saved, 'Pending switch removed the saved result');
        if (action === 'Escape') await page.keyboard.press('Escape');
        if (action === 'Restart') await page.locator('#reset').click();
        if (action === 'Meeting') await page.locator('#scenario').selectOption('pilot_recap');
      } finally {
        await release();
      }
      check(await message.textContent() === '', 'Stale mode announcement after ' + action);
      const expected = action === 'Escape' ? '3 / 9' : action === 'Restart' ? '0 / 9' : '0 / 4';
      check((await page.locator('#progress').textContent()).includes(expected), 'Unexpected turn after ' + action);
    }
    check(!errors.length, errors.join('\n'));
    return {widths, errors};
  } finally {
    await page.unroute(preload);
    await page.unroute('**/offline.html*');
    await page.unroute(stream);
    page.off('pageerror', onError);
  }
}
