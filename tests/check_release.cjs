const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {runInThisContext} = require('node:vm');
const {chromium} = require('playwright');

async function main() {
  const base = process.argv[2] || 'http://127.0.0.1:8736/demos/active-companion/';
  const {commit} = require('../demo-dist/release.json');
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH});
  try {
    const files = ['release_browser.js'];
    if (!process.argv[2]) files.push('replay_browser.js', 'replay_layout.js', 'replay_recovery.js', 'replay_file.js', 'replay_switch.js');
    for (const filename of files) {
      const callback = runInThisContext(readFileSync(join(__dirname, filename), 'utf8'), {filename});
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const entry = filename === 'replay_file.js'
        ? pathToFileURL(join(__dirname, '../demo-dist/index.html')).href : base;
      console.log(filename, await callback(page, entry, commit));
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
