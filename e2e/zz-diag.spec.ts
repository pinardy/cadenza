import { test } from '@playwright/test';

// TEMPORARY: finds which folder call ends the page on CI. Removed before merging.
test('diag: folder calls one by one', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium');
  page.on('crash', () => console.log('DIAG page crashed'));
  page.on('close', () => console.log('DIAG page closed'));
  page.on('console', (m) => console.log('DIAG console', m.type(), m.text()));
  page.on('pageerror', (e) => console.log('DIAG pageerror', e.message));
  await page.goto('./');
  const steps: [string, string][] = [
    ['dir', `window.d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Music scores', { create: true }); return d.name`],
    ['query', `return await d.queryPermission({ mode: 'readwrite' })`],
    ['request', `return await d.requestPermission({ mode: 'readwrite' })`],
    ['list', `const n = []; for await (const e of d.values()) n.push(e.name); return n.join()`],
    ['idb', `return await new Promise((res, rej) => { const o = indexedDB.open('diag', 1); o.onupgradeneeded = () => o.result.createObjectStore('k'); o.onerror = () => rej(o.error); o.onsuccess = () => { const t = o.result.transaction('k', 'readwrite'); t.objectStore('k').put(d, 'h'); t.oncomplete = () => res('stored'); t.onerror = () => rej(t.error); }; })`],
    ['idbget', `return await new Promise((res, rej) => { const o = indexedDB.open('diag', 1); o.onsuccess = () => { const r = o.result.transaction('k').objectStore('k').get('h'); r.onsuccess = () => res(String(r.result && r.result.name)); r.onerror = () => rej(r.error); }; })`],
    ['lock', `return await navigator.locks.request('diag', async () => 'locked')`],
    ['handle', `window.f = await d.getFileHandle('a.cadenza.json', { create: true }); return f.name`],
    ['writable', `window.w = await f.createWritable(); return 'open'`],
    ['write', `await w.write('{"a":1}'); return 'written'`],
    ['close', `await w.close(); return 'closed'`],
    ['getFile', `const x = await f.getFile(); return x.lastModified + ' ' + x.size`],
    ['text', `return await (await f.getFile()).text()`],
    ['remove', `await d.removeEntry('a.cadenza.json'); return 'removed'`],
  ];
  for (const [name, body] of steps) {
    console.log('DIAG step', name);
    try {
      const out = await page.evaluate(`(async () => { ${body} })()`);
      console.log('DIAG ok', name, String(out));
    } catch (err) {
      console.log('DIAG FAILED', name, String(err).slice(0, 300));
      if (page.isClosed()) break;
    }
  }
});
