#!/usr/bin/env node
// Run with Playwright on NODE_PATH: node tests/today-rating.browser.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const types = {'.html':'text/html', '.css':'text/css', '.js':'application/javascript'};
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const file = path.resolve(root, decodeURIComponent(pathname.slice(1)) || 'index.html');
  if (path.relative(root, file).startsWith('..') || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {'Content-Type':types[path.extname(file)] || 'application/octet-stream'});
  fs.createReadStream(file).pipe(res);
});

const battle = (id, created_at, rank, result = 'win') => ({
  id, created_at, rank, result, match_type:'solo', is_bot:false,
});
const fixtures = {
  previous: [battle('old', '2026-11-30T23:20:00Z', 'レート 1370')],
  first: [],
  continuation: [
    battle('later', '2026-12-01T01:00:00Z', 'レート 188', 'loss'),
    battle('before-cutoff', '2026-11-30T23:59:00Z', 'レート 200'),
  ],
  promoted: [
    battle('master', '2026-12-01T00:50:00Z', 'レート 24'),
    battle('class', '2026-12-01T00:10:00Z', 'エキスパート・C1'),
  ],
  unrated: [battle('only-class', '2026-12-01T00:10:00Z', 'エキスパート・C1')],
};

(async () => {
  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const executablePath = process.env.BROWSER_EXECUTABLE;
    browser = await chromium.launch(executablePath
      ? {executablePath}
      : {channel:process.env.BROWSER_CHANNEL || 'msedge'});
    const context = await browser.newContext({timezoneId:'Asia/Tokyo', serviceWorkers:'block'});
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-01T03:00:00Z'));
    await page.addInitScript(rows => {
      if (localStorage.getItem('guest_series')) return;
      localStorage.setItem('guestMode', '1');
      localStorage.setItem('guestHideRegPrompt', '1');
      const series = Object.entries(rows).map(([id, entries]) => {
        localStorage.setItem('guest_battles_' + id, JSON.stringify(
          entries.map(entry => ({...entry, series_id:id}))
        ));
        return {id, name:id, archived:false, created_at:'2026-11-30T00:00:00Z'};
      });
      localStorage.setItem('guest_series', JSON.stringify(series));
    }, fixtures);
    await page.goto(origin);
    const select = page.locator('#seriesSelect');
    const today = page.locator('#todayStat .ts-rate');
    await select.selectOption('previous');
    await page.waitForFunction(() => document.querySelector('#historyList').textContent.includes('1,370'));
    await select.selectOption('first');
    await page.locator('#rankSelect').selectOption('マスター以上');
    const rankRate = page.locator('#rankRate');
    assert.equal(await rankRate.inputValue(), '0', 'new series starts at zero after selecting an older series');
    await rankRate.fill('24');
    await page.locator('.btn-win').click();
    await today.waitFor();
    assert.equal(await today.textContent(), 'レート +24', 'first win counts toward the daily rating change');
    assert.match(await page.locator('#todayStat').textContent(), /1勝 0敗/);
    assert.equal(await page.locator('#rankStats .rank-badge-inline').textContent(), 'マスター');
    assert.equal(await page.locator('#rankStats .rank-num-val.win').textContent(), '1');

    await page.reload();
    await today.waitFor();
    assert.equal(await today.textContent(), 'レート +24', 'saved first win is recalculated after reload');
    await select.selectOption('continuation');
    assert.equal(await today.textContent(), 'レート -12', 'an earlier game-day rating is carried forward');
    await select.selectOption('promoted');
    assert.equal(await today.textContent(), 'レート +24', 'class records before the first rating do not change the baseline');
    await select.selectOption('unrated');
    assert.equal(await today.count(), 0, 'no daily rating label without a rated record');
    console.log('ALL PASS — 9 daily rating checks');
  } catch (error) {
    console.error(error.stack);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})();
