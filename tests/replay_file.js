// Playwright callback for opening the built pages directly from disk.
async (page, indexFile) => {
  const widths = [1280, 390];
  for (const width of widths) {
    await page.setViewportSize({width, height: 800});
    await page.goto(indexFile);
    await page.locator('#scenario').selectOption('complex_questions');
    for (let i = 0; i < 10; i++) await page.locator('#next').click();
    if (await page.locator('#count').textContent() !== '0 sources') {
      throw new Error('Security question counted as a follow-up agreement');
    }
    await page.locator('#cards .related summary').click();
    const source = page.locator('#cards a.source').filter({hasText: 'prospect · 00:40'});
    const origin = await source.getAttribute('id');
    await source.click();
    await page.locator('.utterance:target:focus').waitFor();
    const shared = page.url();
    const fresh = await page.context().newPage();
    try {
      fresh.setDefaultTimeout(5000);
      await fresh.setViewportSize({width, height: 800});
      await fresh.goto(shared);
      const cited = fresh.locator('.utterance:target:focus');
      await cited.waitFor();
      if (!(await cited.innerText()).includes('security team') ||
          !(await fresh.locator('#cards h3').innerText()).includes('Next Steps') ||
          await fresh.locator('.utterance').count() !== 10) {
        throw new Error('Copied passage lost the triggering turn');
      }
      await cited.locator('.return').click();
      await fresh.locator('#' + origin + ':focus').waitFor();
    } finally {
      await fresh.close();
    }
  }
  return {widths, turn: 10};
}
