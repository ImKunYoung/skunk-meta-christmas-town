import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createCityServer } from '../server/index.js';

const evidence = new URL('../evidence/', import.meta.url);
await mkdir(evidence, { recursive: true });
const path = name => new URL(name + '.jpg', evidence);
const timeout = 28_000;
const errors = [];
let service;
let browser;
let origin;

async function serve(port = 0) {
  service = createCityServer();
  service.http.listen(port, '127.0.0.1');
  await once(service.http, 'listening');
  origin = `http://127.0.0.1:${service.http.address().port}`;
}

async function visit(width = 1440, height = 900) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await Promise.all([
    ...['ciudad.glb', 'draco_decoder'].map(resource =>
      page.waitForResponse(r => r.url().includes(resource) && r.ok(), { timeout })),
    page.goto(origin, { waitUntil: 'domcontentloaded' }),
  ]);
  await page.waitForFunction(() => !document.querySelector('#join-button').disabled, null, { timeout });
  return { page, context };
}

async function join(page, name) {
  await page.getByLabel('Your visitor name').fill(name);
  await page.getByRole('button', { name: 'Cross the bridge' }).click();
  await page.locator('#hud').waitFor({ state: 'visible', timeout });
}

function query(page, selector, pattern) {
  return page.waitForFunction(([selector, value]) => document.querySelector(selector).textContent === value,
    [selector, pattern], { timeout, polling: 130 });
}

function visibleName(page, name) {
  return page.locator('.avatar-name:not([hidden])').filter({ hasText: name });
}

async function send(page, line) {
  await page.getByRole('textbox', { name: 'Message' }).fill(line);
  await page.getByRole('button', { name: 'Send message' }).click();
}

async function shot(page, name) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // The screenshot comes from the rendered page, not from the Blender viewport.
  const bytes = await page.screenshot({ type: 'jpeg', quality: 91 });
  await writeFile(path(name), bytes);
}

async function runTo(page, key, attr, target, decreasing = false) {
  await page.keyboard.down('Shift');
  await page.keyboard.down(key);
  try {
    await page.waitForFunction(([attr, value, decreasing]) => {
      const current = Number(document.querySelector('#map-marker').getAttribute(attr));
      return decreasing ? current <= value : current >= value;
    }, [attr, target, decreasing], { timeout, polling: 105 });
  } catch (cause) {
    const at = await page.locator('#map-marker').getAttribute(attr);
    const area = await page.locator('#location').textContent();
    throw new Error(`${key}: ${attr} stalled at ${at}, aiming for ${target} in ${area}`, { cause });
  } finally {
    await page.keyboard.up(key);
    await page.keyboard.up('Shift');
  }
}

async function noStorage({ page, context }) {
  assert.deepEqual(await context.cookies(), []);
  assert.deepEqual(await page.evaluate(async () => [localStorage.length, sessionStorage.length,
    (await indexedDB.databases()).length, (await caches.keys()).length]), [0, 0, 0, 0]);
}

try {
  await serve();
  const port = service.http.address().port;
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', args: [
    '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ] });
  const a = await visit();
  await shot(a.page, '01-arrival-vista');
  await join(a.page, 'Sol');
  const b = await visit(1040, 720);
  await join(b.page, 'Luna');
  await Promise.all([query(a.page, '#presence-count', '2'), query(b.page, '#presence-count', '2'),
    visibleName(a.page, 'Luna').waitFor({ timeout }), visibleName(b.page, 'Sol').waitFor({ timeout })]);
  const before = await visibleName(a.page, 'Luna').boundingBox();
  await runTo(b.page, 'ArrowUp', 'cy', 93, true);
  await a.page.waitForFunction(([x0, y0]) => {
    const label = [...document.querySelectorAll('.avatar-name:not([hidden])')].find(el => el.textContent === 'Luna');
    if (!label) return false;
    const { x, y } = label.getBoundingClientRect();
    return Math.hypot(x - x0, y - y0) > 10;
  }, [before.x, before.y], { timeout, polling: 130 });
  console.log('Two isolated Chrome contexts: both live avatars visible; Sol saw Luna move.');

  const literal = '<b>Viva la luz</b>';
  await send(a.page, literal);
  await b.page.locator('#chat-log').getByText(literal, { exact: false }).waitFor({ timeout });
  assert.equal(await b.page.locator('#chat-log b').count(), 0);
  await send(b.page, 'Meet me at the ofrenda.');
  await a.page.locator('#chat-log').getByText('Meet me at the ofrenda.', { exact: false }).waitFor({ timeout });
  await noStorage(a);
  await noStorage(b);
  await shot(a.page, '02-marigold-bridge-multiplayer');
  console.log('Two-way live chat, literal HTML as text; no cookies, local/session storage, IndexedDB, or Cache Storage.');

  await b.page.getByRole('button', { name: 'Leave' }).click();
  await query(a.page, '#presence-count', '1');
  await visibleName(a.page, 'Luna').waitFor({ state: 'detached', timeout });
  assert.equal(await b.page.locator('#chat-log li').count(), 0);
  await join(b.page, 'Luna');
  await query(a.page, '#presence-count', '2');
  assert.equal(await b.page.locator('#chat-log li').count(), 0);
  await b.context.close();
  await query(a.page, '#presence-count', '1');
  await visibleName(a.page, 'Luna').waitFor({ state: 'detached', timeout });
  const c = await visit(1040, 720);
  await join(c.page, 'Luna');
  await query(a.page, '#presence-count', '2');
  assert.equal(await c.page.locator('#chat-log li').count(), 0);
  await noStorage(c);
  await c.context.close();
  console.log('Leave button and abrupt browser closure both cleared the avatar; both rejoins started with empty chat.');

  await a.page.mouse.click(757, 419);
  await runTo(a.page, 'ArrowUp', 'cy', 73, true);
  await query(a.page, '#location', 'Arrival Gate');
  await runTo(a.page, 'ArrowUp', 'cy', 58, true);
  await query(a.page, '#location', 'Lantern Street');
  await runTo(a.page, 'ArrowUp', 'cy', 49, true);
  await query(a.page, '#location', 'Plaza of Memories');
  await a.page.getByRole('button', { name: 'Hide chat' }).click();
  await shot(a.page, '03-plaza-street-level');
  await runTo(a.page, 'ArrowUp', 'cy', 46.5, true);
  await runTo(a.page, 'ArrowRight', 'cx', 83.5);
  await runTo(a.page, 'ArrowUp', 'cy', 43, true);
  await runTo(a.page, 'ArrowRight', 'cx', 112);
  await query(a.page, '#location', 'East Lookout');
  await runTo(a.page, 'ArrowUp', 'cy', 36, true);
  await query(a.page, '#location', 'Belfry Walk');
  await a.page.mouse.move(780, 410);
  await a.page.mouse.down();
  await a.page.mouse.move(882, 416, { steps: 8 });
  await a.page.mouse.up();
  await shot(a.page, '04-belfry-walk');
  console.log('Walked in the rendered city: bridge → gate → lantern street → plaza → east stairs/lookout → Belfry Walk.');

  await service.stop();
  await a.page.getByRole('button', { name: 'Cross the bridge' }).waitFor({ timeout });
  await serve(port);
  await a.page.reload({ waitUntil: 'domcontentloaded' });
  await join(a.page, 'Sol');
  await query(a.page, '#presence-count', '1');
  assert.equal(await a.page.locator('#chat-log li').count(), 0);
  await noStorage(a);
  assert.deepEqual(errors, []);
  console.log('Server restart on the same origin: one new visitor, empty chat and storage; no browser errors.');
} finally {
  if (browser) await browser.close();
  if (service?.http.listening) await service.stop();
}
