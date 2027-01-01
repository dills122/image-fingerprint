import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = (process.env.SITE_BASE ?? '/site').replace(/\/?$/, '/');
const url = new URL(base, 'https://playground.test').href;
const browser = await chromium.launch();

try {
  const page = await browser.newPage({ reducedMotion: 'reduce', colorScheme: 'light' });
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', (error) => errors.push(error.message));

  // Load the build under the deployment prefix without a server or network.
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (!request.url().startsWith(url) || request.method() !== 'GET') {
      errors.push(request.url());
      return route.abort();
    }
    const file = request.url().slice(url.length) || 'index.html';
    await route.fulfill({ path: join('dist', file) });
  });
  await page.addInitScript(() => {
    // Check both copy actions without touching the system clipboard.
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value) => { window.copied = value; } },
    });
  });
  await page.goto(url);
  await page.locator('#hero-map span').first().waitFor();
  await page.locator('#result-hash-map span').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('a[href^="#"]')]
    .filter(a => !document.getElementById(a.hash.slice(1))).map(a => a.hash)), []);

  const bitString = (id) => page.locator(`#${id} span`).evaluateAll(cells =>
    cells.map(cell => Number(cell.classList.contains('bit-one'))).join(''));
  const initialBits = await bitString('hero-map');
  assert.equal(initialBits.length, 256);
  assert.equal(await bitString('source-hash-map'), initialBits);
  assert.equal(await bitString('step-map'), initialBits);

  const reveal = page.locator('#reveal');
  await reveal.press('Home');
  assert.equal(await reveal.getAttribute('aria-valuetext'), '0% original image');
  await reveal.press('End');
  assert.equal(await reveal.getAttribute('aria-valuetext'), '100% original image');

  for (const id of ['install', 'api-code']) {
    await page.locator(`[data-copy="${id}"]`).click();
    assert.equal(await page.evaluate(() => window.copied), await page.textContent('#' + id));
  }
  await page.locator('summary').click();
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }

  await page.locator('#tab-reencode').press('ArrowRight');
  assert.equal(await page.inputValue('#strength'), '112');
  await page.locator('#tab-brightness').press('ArrowRight');
  await page.locator('#strength').press('Home');
  assert.equal(await page.textContent('#similarity'), '100%');
  await page.locator('#strength').press('End');
  const result = await bitString('result-hash-map');
  const distance = [...initialBits].filter((bit, i) => bit !== result[i]).length;
  assert.ok(distance > 0);
  assert.equal(await page.textContent('#hash-distance'), `${distance} of 256 bits differ`);
  assert.equal(await page.locator('#result-hash-map .bit-changed').count(), distance);

  for (const name of ['Lightning Bolt', 'Sol Ring', 'Counterspell']) {
    await page.getByRole('button', { name }).click();
    await page.waitForFunction(name => document.querySelector('#file-status').textContent.startsWith(name), name);
    assert.match(await page.textContent('#source-hash'), /^[a-f0-9]{64}$/);
  }
  const file = page.locator('#file-input');
  await file.setInputFiles('public/alpine.webp');
  await page.getByText('alpine.webp', { exact: true }).waitFor();
  assert.equal(await bitString('source-hash-map'), initialBits);
  await page.locator('#theme-toggle').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dusk');
  assert.equal(await bitString('result-hash-map'), result);
  await file.setInputFiles({ name: 'invalid.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('invalid') });
  await page.locator('#file-input[aria-invalid="true"]').waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Reset example' }).click();
  await page.getByText('Alpine peak', { exact: true }).waitFor();
  await page.locator('#hash-controls:not([aria-busy])').waitFor();
  assert.equal(await page.inputValue('#strength'), '65');
  assert.equal(await bitString('source-hash-map'), initialBits);
  assert.equal(await bitString('hero-map'), initialBits);
  assert.deepEqual(errors, []);
  console.log(`Playground passed at ${base}`);
} finally {
  await browser.close();
}
