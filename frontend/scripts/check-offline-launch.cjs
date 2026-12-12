const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { extname, resolve, sep } = require('node:path');
const { chromium, webkit, devices } = require('playwright');

const release = resolve(process.argv[2]);
const songs = {
  10: { id: 10, title: 'First rehearsal song', song_key: 'C', lyrics: 'First lyric', chords: '[C] First lyric' },
  11: { id: 11, title: 'Second rehearsal song', song_key: 'E', lyrics: 'Second lyric', chords: '[E] Second lyric' },
};
const setlist = { id: 7, name: 'Offline rehearsal' };
const items = [
  { id: 101, item_type: 'song', song_id: 10, song_title: songs[10].title, target_key: 'D', capo: 2 },
  { id: 102, item_type: 'song', song_id: 11, song_title: songs[11].title, target_key: 'F', capo: 0 },
];

async function serve(request, response) {
  const url = new URL(request.url, 'http://localhost');
  const path = url.pathname;
  if (path.endsWith('.php')) {
    let data = { ok: true };
    if (path === '/api.php') data = url.searchParams.has('id') ? songs[url.searchParams.get('id')] : Object.values(songs);
    if (path === '/setlists_api.php') data = { setlist, items };
    if (path === '/auth_me.php') data = { ok: true, authenticated: true, user: { id: 42, name: 'Test user' } };
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data || {}));
    return;
  }
  const extension = extname(path);
  const file = resolve(release, '.' + (extension ? path : '/index.html'));
  if (!file.startsWith(release + sep)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const content = await readFile(file);
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png' };
    response.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' }).end(content);
  } catch {
    response.writeHead(404).end();
  }
}

async function smokeTest(engine, name, options, launchOptions) {
  const server = createServer(serve);
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((ready) => server.listen(0, ready));
  const origin = `http://localhost:${server.address().port}`;
  let browser;
  try {
    browser = await engine.launch(launchOptions);
    const context = await browser.newContext(options);
    await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.addInitScript(() => {
      const original = window.matchMedia.bind(window);
      window.matchMedia = (query) => {
        const result = original(query);
        if (query === '(display-mode: standalone)' || query === '(display-mode: browser)') {
          Object.defineProperty(result, 'matches', { value: query === '(display-mode: standalone)' });
        }
        return result;
      };
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin + '/?source=pwa');
    await page.waitForFunction(async () => {
      if (!navigator.serviceWorker.controller) return false;
      return Boolean(await caches.match('/__offline__/app-shell', { cacheName: 'worship-verified-shell' }));
    }, null, { timeout: 30_000 });
    await page.waitForLoadState('networkidle');
    await page.goto(origin + '/setlists/7/live');
    await page.getByRole('heading', { name: setlist.name }).waitFor();
    await page.getByRole('button', { name: /Պատրաստել անցանց|Prepare offline/ }).click();
    await page.getByText(/2\/2 (երգ պատրաստ|songs ready)/).waitFor();
    assert.deepEqual(errors, []);

    await page.close();
    server.close();
    for (const socket of sockets) socket.destroy();
    if (engine === chromium) await context.setOffline(true);
    else await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false }));
    const reopened = await context.newPage();
    reopened.on('pageerror', (error) => errors.push(error.message));
    await reopened.goto(origin + '/?source=pwa');
    await reopened.waitForFunction(() => document.querySelector('#root')?.innerText?.trim().length > 30);
    await reopened.waitForLoadState('networkidle');
    await reopened.goto(origin + '/setlists/7/live');
    await reopened.getByRole('heading', { name: setlist.name }).waitFor();
    await reopened.getByRole('button', { name: /Սկսել փորձը|Start rehearsal/ }).click();
    await reopened.waitForURL('**/song/10?**');
    await reopened.locator('.seq-nav button').last().click();
    await reopened.waitForURL('**/song/11?**');
    await reopened.getByText(/Second lyric/).first().waitFor();
    const query = new URL(reopened.url()).searchParams;
    assert.equal(query.get('capo'), '0');
    assert.equal(query.get('tkey'), 'F');
    assert.deepEqual(errors, []);
    console.log(`${name}: reopened standalone and played both prepared songs with the server stopped.`);
  } finally {
    await browser?.close();
    server.close();
  }
}

(async () => {
  const chrome = process.env.WORSHIP_CHROME_CHANNEL;
  await smokeTest(chromium, 'Android viewport (Chromium)', devices['Pixel 7'], chrome ? { channel: chrome } : {});
  if (process.env.WORSHIP_CHROMIUM_ONLY !== '1') {
    await smokeTest(webkit, 'iPhone viewport (WebKit)', devices['iPhone 13'], {});
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
