import { chromium } from 'playwright-core';
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', error => console.error('PAGE ERROR:', error.message));
  await page.goto('http://127.0.0.1:5174');
  await page.getByRole('button', { name: '进入游戏', exact: true }).click();
  await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
  await page.getByRole('button', { name: /单机.*进入本地大厅/ }).click();
  console.log(await page.locator('button').allTextContents());
} finally { await browser.close(); }
