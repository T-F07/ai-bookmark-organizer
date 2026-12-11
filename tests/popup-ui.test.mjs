import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DomFixture } from './dom-fixture.mjs';
import { DEFAULT_SETTINGS } from '../dist/storage.js';

let number = 0;
async function until(check) {
  for (let i = 0; i < 80; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 1)); }
  assert.fail('Popup state did not settle');
}
async function boot({ shortcut = '', autoSave = false, existing = true, confidence = 0.9 } = {}) {
  const html = await readFile(new URL('../dist/ui/index.html', import.meta.url), 'utf8');
  const dom = new DomFixture(html, { url: 'chrome-extension://popup-test/ui/index.html' });
  const saved = new Map(), requests = [];
  const chrome = {
    i18n: { getUILanguage: () => 'zh-CN' },
    commands: { getAll: async () => [{ name: '_execute_action', shortcut }] },
    runtime: { openOptionsPage: async () => {}, getURL: path => 'chrome-extension://popup-test/' + path,
      sendMessage: async request => {
        requests.push(request); let data;
        if (request.type === 'QUICK_PREPARE') data = {
          job: { id: 'job', page: { title: 'Example', url: 'https://example.test/', description: '' } },
          settings: { ...DEFAULT_SETTINGS, fallbackFolderId: 'fallback', aiConsent: true, autoSave }, keyPresent: true,
          folders: [{ id: 'target', path: '01 AI' }, { id: 'fallback', path: '99 待核对' }],
          existing: existing ? { id: 'kept', parentId: 'target' } : null,
          nativeNotice: { kind: 'ok', message: '刚才的星星收藏已放到：01 AI', at: Date.now() }
        };
        else if (request.type === 'QUICK_RECOMMEND') data = { folderId: 'target', confidence, fallback: false };
        else if (request.type === 'QUICK_SAVE') data = { id: 'new', existing: false };
        else throw new Error('Unexpected request: ' + request.type);
        return { ok: true, data };
      }
    }, tabs: { create: async () => {} }
  };
  for (const [name, value] of Object.entries({ document: dom.window.document, window: dom.window, location: dom.window.location, Option: dom.window.Option, chrome })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name)); Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const el = id => dom.window.document.getElementById(id);
  const close = () => { for (const [name, descriptor] of saved) descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]; };
  try { await import('../dist/ui.js?popup-test=' + ++number); await until(() => el('status').textContent.length > 0); }
  catch (error) { close(); throw error; }
  return { el, requests, close };
}

test('Popup shows missing-shortcut guidance and latest native result without duplicating an existing bookmark', async () => {
  const ui = await boot();
  try {
    assert.match(ui.el('shortcut-status').textContent, /快捷键未生效/);
    assert.match(ui.el('native-result').textContent, /01 AI/);
    assert.ok(!ui.requests.some(r => ['QUICK_RECOMMEND', 'QUICK_SAVE'].includes(r.type)));
  } finally { ui.close(); }
});

test('Popup confirm habit recommends but waits for explicit save', async () => {
  const ui = await boot({ shortcut: 'Command+Shift+S', existing: false });
  try {
    await until(() => ui.el('recommendation').textContent.includes('0.90'));
    assert.match(ui.el('shortcut-status').textContent, /Command\+Shift\+S/);
    assert.ok(!ui.requests.some(r => r.type === 'QUICK_SAVE'));
    assert.equal(ui.el('folder').value, 'target');
    assert.equal(ui.el('ai-badge').hidden, false);
    ui.el('folder').value = 'fallback'; ui.el('folder').dispatchEvent(new window.Event('change'));
    assert.equal(ui.el('ai-badge').hidden, true, 'manual adjustments must not keep an AI recommendation badge');
    ui.el('title').value = 'Renamed bookmark'; ui.el('title').dispatchEvent(new window.Event('input'));
    assert.equal(ui.el('page-title').textContent, 'Renamed bookmark');
  } finally { ui.close(); }
});

test('Popup direct habit automatically stores uncertain matches in the fallback', async () => {
  const ui = await boot({ autoSave: true, existing: false, confidence: 0.9 });
  try {
    await until(() => ui.requests.some(r => r.type === 'QUICK_SAVE'));
    const request = ui.requests.find(r => r.type === 'QUICK_SAVE');
    assert.equal(request.folderId, 'fallback'); assert.equal(request.automatic, true);
    await until(() => ui.el('save').textContent === '已收藏');
  } finally { ui.close(); }
});

for (const confidence of [0.93,0.95]) test(`Popup direct save routes score ${confidence} through the automatic-save gate`, async () => {
  const ui = await boot({autoSave:true,existing:false,confidence});
  try {
    await until(() => ui.requests.some(r => r.type === 'QUICK_SAVE'));
    const request = ui.requests.find(r => r.type === 'QUICK_SAVE');
    assert.equal(request.folderId, confidence < 0.95 ? 'fallback' : 'target');
    assert.equal(request.automatic,true);
    await until(() => ui.el('save').textContent === '已收藏');
  } finally { ui.close(); }
});
test('Popup manual confirmation keeps a 0.93 classified target and bypasses the automatic threshold', async () => {
  const ui = await boot({autoSave:false,existing:false,confidence:0.93});
  try {
    await until(() => ui.el('recommendation').textContent.includes('0.93'));
    assert.equal(ui.el('folder').value,'target');
    assert.ok(!ui.requests.some(r => r.type === 'QUICK_SAVE'));
    ui.el('quick-form').dispatchEvent(new window.Event('submit',{cancelable:true}));
    await until(() => ui.requests.some(r => r.type === 'QUICK_SAVE'));
    const request = ui.requests.find(r => r.type === 'QUICK_SAVE');
    assert.equal(request.folderId,'target');
    assert.equal(request.automatic,false);
    await until(() => ui.el('save').textContent === '已收藏');
  } finally { ui.close(); }
});
