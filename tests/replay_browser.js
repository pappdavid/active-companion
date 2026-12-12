// Playwright callback for the live page on 8734, offline replay on 8735 and SSE replay on 8736.
async (page) => {
  const errors = [];
  const streams = [];
  const results = [];
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const onError = error => errors.push(error.message);
  const onConsole = message => {
    if (message.type() === 'error') errors.push(message.text());
  };
  const onResponse = response => {
    if (response.url().includes('/api/replay_stream?')) streams.push(response);
  };
  page.on('pageerror', onError);
  page.on('console', onConsole);
  page.on('response', onResponse);
  try {
    for (const width of [1280, 390]) {
      await page.setViewportSize({width, height: 900});
      const traces = [];
      for (const url of ['http://127.0.0.1:8736/', 'http://127.0.0.1:8735/offline.html']) {
        await page.goto(url + '?meeting=sales_negotiation');
        const scenario = page.getByRole('combobox', {name: 'Meeting'});
        const question = page.getByRole('combobox', {name: 'Question'});
        const ready = page.getByRole('status').filter({hasText: /ready to replay/i});
        const restart = page.getByRole('button', {name: 'Restart'});
        await ready.waitFor();
        const step = page.getByRole('button', {name: 'Next turn'});
        for (let turn = 1; turn <= 9; turn++) {
          await step.click();
          check(await page.locator('.utterance').count() === turn, 'Step skipped a turn');
          const latest = page.locator('#cards');
          if (turn < 3) {
            check(await latest.innerText() === '', 'Sales opened with a card');
            check(await page.locator('#turn p').innerText() === await page.locator('.utterance p').last().innerText(),
              'Current turn differs from the transcript');
          }
          if (turn === 3) {
            check((await latest.innerText()).includes('Pricing & Terms'), 'Pricing missing at 00:07');
            for (const [source, price] of [['ACME Corp', '$29/seat'], ['similar accounts', 'forty dollars']]) {
              const bullet = latest.locator('.bullet').filter({hasText: price});
              check((await bullet.locator('.source').innerText()).includes(source), 'Price under the wrong source');
            }
          }
        }
        check((await page.locator('#cards h3').innerText()).includes('Next Steps'), 'Missing final Sales card');
        check((await page.locator('#status').textContent()) === 'Complete', 'Missing completion status');
        check(await page.locator('#count').textContent() === '0 sources', 'Empty card counted history');
        check((await page.locator('#cards').innerText()).includes('No agreement on Friday'), 'Missing agreement gap');
        await page.locator('#history > summary').click();
        check(await page.locator('#earlier .past').count() === 6, 'Earlier evidence missing');
        check(await page.locator('#earlier .card:visible').count() === 0, 'History opened every card');
        await page.locator('.past > summary').first().click();
        await page.locator('.past > summary').nth(1).click();
        check(await page.locator('#earlier .card:visible').count() === 1, 'Expected one expanded card');
        await restart.click();
        check(await page.locator('.card, .utterance').count() === 0, 'Restart left history behind');

        const trace = [];
        for (const name of await scenario.locator('option').evaluateAll(options => options.map(o => o.value))) {
          if (await scenario.inputValue() === name && !(await ready.isVisible())) await restart.click();
          await scenario.selectOption(name);
          await ready.waitFor();
          check(await question.locator('option').first().evaluate(option => option.disabled), 'The picker prompt can clear a question without moving the replay');
          const questions = await question.locator('option').evaluateAll(options => options.slice(1).map(o => Number(o.value)));
          await question.press('Home');
          await question.press('ArrowUp');
          check(Number(await question.inputValue()) === questions[0], 'Prompt replaced the first question');
          for (const position of questions) {
            await question.selectOption(String(position));
            await page.locator('#jump').click();
            const utterances = page.locator('#transcript .utterance');
            const card = page.locator('#cards .card').first();
            check(await utterances.count() === position, 'Question jump landed on a different utterance');
            const excerpt = (await utterances.last().locator('p').innerText()).slice(-220);
            check((await card.locator('.trigger').innerText()).includes(excerpt), 'Card triggered by a different utterance');
            check(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'Replay overflowed horizontally');
            trace.push(await card.innerText());
          }
        }
        for (const [name, title, passage] of [
          ['pilot_recap', 'Transcript · prospect · 00:14', 'six weeks'],
          ['support_escalation', 'Transcript · support rep · 00:38', 'Priya Patel'],
        ]) {
          if (await scenario.inputValue() === name && !(await ready.isVisible())) await restart.click();
          await scenario.selectOption(name);
          await ready.waitFor();
          await question.selectOption({index: await question.locator('option').count() - 1});
          await page.locator('#jump').click();
          if (width === 390) {
            check(await page.locator('#cards').evaluate(cards => cards.scrollHeight === cards.clientHeight),
              'Evidence cards require a second vertical scroll on mobile');
          }
          if (name === 'pilot_recap') {
            const recorded = page.locator('.recorded');
            const kept = await recorded.locator('.dp-entry').first().textContent();
            const dropped = await recorded.locator('.dp-entry').last().textContent();
            check(kept.includes('Kept') && kept.includes('six weeks') && kept.includes(title), 'Missing kept citation');
            check(dropped.includes('Dropped') && dropped.includes('North warehouse') &&
              dropped.includes('No retrieved source cited'), 'Missing reason for dropping the location');
          }
          await page.getByRole('link', {name: title, exact: true}).first().click();
          check((await page.locator('.utterance:target').innerText()).includes(passage), 'Citation linked to a different passage');
          await restart.click();
          check(await page.locator('#transcript .utterance, #cards .card').count() === 0, 'Restart left the previous answer visible');
          check(!(new URL(page.url()).hash), 'Restart left the previous citation in the address');
        }
        traces.push(trace);
      }
      check(traces[0].length > 1 && JSON.stringify(traces[0]) === JSON.stringify(traces[1]), 'SSE and offline question cards differ');

      const live = 'http://127.0.0.1:8734';
      await page.goto(live + '/ui');
      const longWord = 'Z'.repeat(3954) + Date.now();
      const submitted = await page.request.post(live + '/api/utterance', {
        data: {text: 'What is the price per seat for ' + longWord + '?'},
      });
      check(submitted.ok(), 'The live page could not accept an utterance');
      const liveCard = page.locator('#cards .card').filter({hasText: longWord.slice(-64)});
      await liveCard.waitFor();
      const quote = await liveCard.locator('.trigger').innerText();
      check(quote.includes('price per seat') && quote.includes('…') && quote.includes(longWord.slice(-64)),
        'Long turn omitted the beginning, ellipsis or end');
      await liveCard.locator('summary').click();
      check((await liveCard.locator('.full-turn p').innerText()).includes(longWord), 'Full turn clipped');
      check(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'Live evidence overflowed horizontally');
      await page.reload();
      await liveCard.waitFor();
      check(await liveCard.count() === 1, 'Reloading duplicated a live card');
      const replayLink = page.getByRole('link', {name: /scripted replay/i});
      await replayLink.waitFor();
      if (width === 390) await replayLink.click();
      else await replayLink.press('Enter');
      await page.locator('#status').filter({hasText: /ready to replay/i}).waitFor();
      check(new URL(page.url()).pathname === '/replay', 'Live view did not open the scripted replay');
      results.push({width, questions: traces[0].length});
    }
    check(streams.length > 0 && streams.every(r => r.ok() && r.headers()['content-type'].startsWith('text/event-stream')),
      'Expected successful SSE responses');
    check(errors.length === 0, errors.join('\n'));
    return {results, streams: streams.length, errors};
  } finally {
    page.off('pageerror', onError);
    page.off('console', onConsole);
    page.off('response', onResponse);
  }
}
