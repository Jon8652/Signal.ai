const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');

async function check() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('pageerror', err => console.error(err));
    await page.route('**/*', route => route.request().url() === 'http://localhost/'
      ? route.fulfill({ contentType: 'text/html', body: '<style>body{margin:0}#root{display:flex;flex-direction:column;height:100vh}</style><div id="root"></div>' })
      : route.abort());
    await page.goto('http://localhost/');
    await page.addScriptTag({ path: resolve('.android-build/privacy.js') });
    await page.waitForFunction(() => document.body.dataset.result);
    assert.equal(await page.getAttribute('body', 'data-result'), 'pass');
    const accessible = await page.locator('body').ariaSnapshot();
    assert.doesNotMatch(accessible, /\$310\.00|2 shares/);
    console.log('Privacy, visibility and accessibility checks passed.');
  } finally { await browser.close(); }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
