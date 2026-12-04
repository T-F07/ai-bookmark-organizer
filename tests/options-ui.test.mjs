import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DomFixture } from './dom-fixture.mjs';
import { DEFAULT_SETTINGS } from '../dist/storage.js';

let bootId = 0;
test('manual language changes persist without reloading or clearing unsaved Key and folder choices',async()=>{
  const ui=await boot();try{
    ui.typeKey('synthetic-unsaved-key');ui.element('fallback').value='fallback';
    ui.element('language-options').value='es';ui.element('language-options').dispatchEvent(new window.Event('change'));
    await until(()=>ui.languageStorage['ui.language.v1']==='es');
    const {getLanguage,tr}=await import('../dist/i18n.js');await until(()=>getLanguage()==='es');
    assert.equal(tr('设置'),'Ajustes');assert.equal(ui.element('api-key').value,'synthetic-unsaved-key');assert.equal(ui.element('fallback').value,'fallback');
    assert.ok(!ui.requests.some(r=>r.type==='SAVE_SETTINGS'));
  }finally{ui.close();}
});
async function until(predicate) {
  for (let i = 0; i < 80; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 1)); }
  assert.fail('Expected options-page state did not appear');
}
async function boot({ keyPresent = false, grant = true, draftResponse, shortcut = 'Alt+Shift+S', settings = {}, folders, partners = { enabled: false, items: [] } } = {}) {
  const html = await readFile(new URL('../dist/ui/options.html', import.meta.url), 'utf8');
  const dom = new DomFixture(html, { url: 'chrome-extension://ui-test/ui/options.html' });
  const saved = new Map();
  const requests = [], permissions = [];
  const languageStorage={};
  const state = { settings: { ...structuredClone(DEFAULT_SETTINGS), ...settings }, keyPresent, folders: folders ?? [{ id: 'fallback', path: '99 待核对' }], tasks: [], stats: {} };
  const chrome = {
    i18n: { getUILanguage: () => 'zh-CN' },
    storage: { local: { get: async key => ({[key]:languageStorage[key]}), set: async values => Object.assign(languageStorage,values) } },
    runtime: {
      openOptionsPage: async () => {}, getURL: path => 'chrome-extension://ui-test/' + path,
      sendMessage: async request => {
        requests.push(structuredClone(request));
        if (request.type === 'GET_STATE') return { ok: true, data: structuredClone(state) };
        if (request.type === 'TEST_AI_DRAFT') return draftResponse ? draftResponse(request) : { ok: true, data: true };
        if (request.type === 'SAVE_SETTINGS') { state.settings = structuredClone(request.settings); state.keyPresent = Boolean(request.apiKey || state.keyPresent); return { ok: true, data: { keyPresent: state.keyPresent } }; }
        if (request.type === 'CLEAR_KEY') { state.keyPresent = false; return { ok: true, data: true }; }
        return { ok: false, error: 'Unexpected test request' };
      }
    },
    permissions: { request: async value => { permissions.push(structuredClone(value)); return grant; } },
    commands: { getAll: async () => [{ name: '_execute_action', shortcut }] },
    tabs: { create: async () => {} }
  };
  const fetch = async url => {
    assert.equal(url, 'chrome-extension://ui-test/partners.json', 'partner rendering must not fetch remote URLs');
    return { ok: true, json: async () => structuredClone(partners) };
  };
  for (const [name, value] of Object.entries({ document: dom.window.document, window: dom.window, location: dom.window.location, Option: dom.window.Option, chrome, fetch })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const element = id => dom.window.document.getElementById(id);
  try {
    await import('../dist/ui.js?options-test=' + ++bootId);
    await until(() => element('status').textContent.includes('收藏习惯'));
  } catch (error) { dom.window.close(); for (const [name, descriptor] of saved) descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]; throw error; }
  const typeKey = value => { element('api-key').value = value; element('api-key').dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
  return { element, requests, permissions, state, typeKey, languageStorage, close: () => {
    dom.window.close(); for (const [name, descriptor] of saved) descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name];
  } };
}

test('clicking test uses unsaved fields without requiring a fallback folder or saving the Key', async () => {
  const ui = await boot();
  try {
    ui.element('provider').value = 'custom';
    ui.element('provider').dispatchEvent(new window.Event('change'));
    ui.element('base-url').value = 'https://current.example.test/v1'; ui.element('model').value = 'current-model';
    ui.element('remember').checked = true; ui.element('consent').checked = true;
    ui.typeKey('synthetic-unsaved-key');
    assert.match(ui.element('key-state').textContent, /尚未保存/);
    assert.equal(ui.element('fallback').value, '');
    ui.element('test-ai').click();
    await until(() => ui.element('settings-feedback').dataset.state === 'success');
    const request = ui.requests.find(r => r.type === 'TEST_AI_DRAFT');
    assert.equal(request.settings.model, 'current-model'); assert.equal(request.apiKey, 'synthetic-unsaved-key');
    assert.deepEqual(ui.permissions, [{ origins: ['https://current.example.test/*'] }]);
    assert.ok(!ui.requests.some(r => r.type === 'SAVE_SETTINGS'));
    assert.equal(ui.element('api-key').value, 'synthetic-unsaved-key');
    assert.match(ui.element('settings-feedback').textContent, /测试未保存/);
    assert.equal(ui.element('test-ai').disabled, false);
  } finally { ui.close(); }
});

test('test progress is visible beside the button while the response is pending', async () => {
  let finish;
  const ui = await boot({ draftResponse: () => new Promise(resolve => { finish = resolve; }) });
  try {
    ui.typeKey('synthetic-key'); ui.element('consent').checked = true; ui.element('test-ai').click();
    await until(() => Boolean(finish));
    assert.equal(ui.element('test-ai').disabled, true); assert.match(ui.element('test-ai').textContent, /正在测试/);
    assert.match(ui.element('settings-feedback').textContent, /25 秒/);
    assert.equal(ui.element('test-ai').getAttribute('aria-busy'), 'true');
    finish({ ok: true, data: true }); await until(() => !ui.element('test-ai').disabled);
  } finally { ui.close(); }
});

test('missing Key and missing consent show inline errors without requesting permissions or contacting the Worker', async () => {
  const ui = await boot();
  try {
    ui.element('consent').checked = true; ui.element('test-ai').click();
    await until(() => ui.element('settings-feedback').dataset.state === 'error');
    assert.match(ui.element('settings-feedback').textContent, /填写密钥/);
    ui.typeKey('synthetic-key'); ui.element('consent').checked = false; ui.element('test-ai').click();
    await until(() => ui.element('settings-feedback').textContent.includes('数据发送同意'));
    assert.equal(ui.permissions.length, 0); assert.ok(!ui.requests.some(r => r.type === 'TEST_AI_DRAFT'));
  } finally { ui.close(); }
});

test('permission denial is visible at the controls and always re-enables the test button', async () => {
  const ui = await boot({ grant: false });
  try {
    ui.typeKey('synthetic-key'); ui.element('consent').checked = true; ui.element('test-ai').click();
    await until(() => ui.element('settings-feedback').dataset.state === 'error');
    assert.match(ui.element('settings-feedback').textContent, /未授权/);
    assert.equal(ui.element('test-ai').disabled, false); assert.equal(ui.element('test-ai').textContent, '测试能不能连接');
    assert.ok(!ui.requests.some(r => r.type === 'TEST_AI_DRAFT'));
  } finally { ui.close(); }
});

test('HTTP/backend failures appear inline instead of being hidden at the top of the page', async () => {
  const ui = await boot({ draftResponse: async () => ({ ok: false, error: '模型服务 HTTP 401：请检查 API Key。' }) });
  try {
    ui.typeKey('synthetic-key'); ui.element('consent').checked = true; ui.element('test-ai').click();
    await until(() => ui.element('settings-feedback').dataset.state === 'error');
    assert.match(ui.element('settings-feedback').textContent, /HTTP 401/);
    assert.equal(ui.element('settings-feedback').textContent, ui.element('status').textContent);
    assert.equal(ui.element('test-ai').disabled, false);
  } finally { ui.close(); }
});

test('blank input may reuse a saved Key only for the same API origin', async () => {
  const ui = await boot({ keyPresent: true });
  try {
    ui.element('consent').checked = true; ui.element('test-ai').click();
    await until(() => ui.element('settings-feedback').dataset.state === 'success');
    assert.equal(ui.requests.find(r => r.type === 'TEST_AI_DRAFT').apiKey, '');
    ui.element('base-url').value = 'https://different.example.test'; ui.element('test-ai').click();
    await until(() => ui.element('settings-feedback').dataset.state === 'error');
    assert.equal(ui.requests.filter(r => r.type === 'TEST_AI_DRAFT').length, 1);
  } finally { ui.close(); }
});

test('the actual Save button explains a missing required fallback, then saves and clears the input when valid', async () => {
  const ui = await boot();
  try {
    ui.typeKey('synthetic-key'); ui.element('save-settings').click();
    await until(() => ui.element('settings-feedback').dataset.state === 'error');
    assert.match(ui.element('settings-feedback').textContent, /拿不准/); assert.equal(ui.permissions.length, 0);
    ui.element('fallback').value = 'fallback'; ui.element('save-settings').click();
    await until(() => ui.element('settings-feedback').dataset.state === 'success');
    assert.ok(ui.requests.some(r => r.type === 'SAVE_SETTINGS')); assert.equal(ui.element('api-key').value, '');
  } finally { ui.close(); }
});

test('a non-responsive Worker times out visibly and restores controls', async () => {
  const ui = await boot({ draftResponse: () => new Promise(() => {}) });
  const realTimeout = globalThis.setTimeout;
  try {
    globalThis.setTimeout = (callback, ms, ...args) => realTimeout(callback, ms === 35_000 ? 1 : ms, ...args);
    ui.typeKey('synthetic-key'); ui.element('consent').checked = true; ui.element('test-ai').click();
    await until(() => ui.element('settings-feedback').dataset.state === 'error');
    assert.match(ui.element('settings-feedback').textContent, /超时/); assert.equal(ui.element('test-ai').disabled, false);
  } finally { globalThis.setTimeout = realTimeout; ui.close(); }
});

test('missing or legacy shortcut bindings are prominent and the copy fallback selects the settings address', async () => {
  const ui = await boot({ shortcut: '' });
  try {
    assert.equal(ui.element('shortcut-status').dataset.state, 'error');
    assert.match(ui.element('shortcut-status').textContent, /快捷键未生效/);
    ui.element('copy-shortcut').click();
    await until(() => ui.element('shortcut-address').selected);
    assert.equal(ui.element('shortcut-address').value, 'chrome://extensions/shortcuts');
  } finally { ui.close(); }
  const legacy = await boot({ shortcut: 'Alt+S' });
  try { assert.match(legacy.element('shortcut-status').textContent, /Alt\+Shift\+S/); }
  finally { legacy.close(); }
});

test('presets hide developer fields, custom reveals them, and old relay addresses are never silently replaced', async () => {
  const ui = await boot();
  try {
    assert.equal(ui.element('custom-service').hidden, true);
    assert.equal(ui.element('status').hidden, true);
    assert.equal(ui.element('settings-feedback').hidden, true);
    assert.equal(ui.element('save-feedback').hidden, true);
    assert.ok(ui.element('key-link').href.startsWith('https://'));
    ui.element('provider').value = 'custom'; ui.element('provider').dispatchEvent(new window.Event('change'));
    assert.equal(ui.element('custom-service').hidden, false); assert.equal(ui.element('key-link').hidden, true);
    ui.element('provider').value = 'qwen'; ui.element('provider').dispatchEvent(new window.Event('change'));
    assert.equal(ui.element('custom-service').hidden, true);
    assert.match(ui.element('base-url').value, /dashscope/); assert.match(ui.element('model').value, /qwen/);
    assert.equal(ui.element('rule-new').disabled, false);
    assert.equal(ui.element('advanced-options').getAttribute('open'), null);
    assert.equal(ui.element('native-capture').checked, true); assert.equal(ui.element('save-confirm').checked, true);
  } finally { ui.close(); }
  const custom = await boot({ settings: { provider: 'deepseek', baseUrl: 'https://my-relay.example/v1', model: 'my-custom-model' } });
  try {
    assert.equal(custom.element('provider').value, 'custom'); assert.equal(custom.element('custom-service').hidden, false);
    assert.equal(custom.element('base-url').value, 'https://my-relay.example/v1'); assert.equal(custom.element('model').value, 'my-custom-model');
  } finally { custom.close(); }
});

test('human privacy and save-habit controls map to backend fields and exclude descendant fallback choices', async () => {
  const ui = await boot({ folders: [
    { id: 'private', parentId: 'bar', path: '账号与个人入口' },
    { id: 'child', parentId: 'private', path: '账号与个人入口 / 子目录' },
    { id: 'fallback', parentId: 'bar', path: '99 待核对' }
  ] });
  try {
    const privacy = ui.element('privacy-folders').descendants().filter(node => node.tagName === 'INPUT');
    privacy[0].checked = true; privacy[0].dispatchEvent(new window.Event('change'));
    assert.deepEqual(ui.element('fallback').options.map(option => option.value), ['', 'fallback']);
    ui.element('fallback').value = 'fallback'; ui.element('native-capture').checked = false;
    ui.element('save-direct').checked = true; ui.element('save-confirm').checked = false;
    ui.typeKey('synthetic-key'); ui.element('save-settings').click();
    await until(() => ui.element('save-feedback').dataset.state === 'success');
    const request = ui.requests.find(r => r.type === 'SAVE_SETTINGS');
    assert.deepEqual(request.settings.excludedFolderIds, ['private']);
    assert.equal(request.settings.nativeCapture, false); assert.equal(request.settings.autoSave, true);
  } finally { ui.close(); }
});

test('support card exposes only the project homepage even if local config contains commercial links', async () => {
  const ui = await boot({ partners: { enabled: true, projectUrl: 'https://github.com/T-F07/ai-bookmark-organizer', contactUrl:'https://ifdian.net/a/T-F07', items: [
    { name: '<img src=x onerror=alert(1)>', description: 'Example cooperation', url: 'https://partner.example/' }
  ] } });
  try {
    await until(() => ui.element('partners').descendants().some(node => node.tagName === 'A'));
    const nodes = ui.element('partners').descendants();
    const link = nodes.find(node => node.tagName === 'A');
    assert.equal(link.textContent, '项目主页'); assert.equal(link.rel, 'noopener noreferrer');
    assert.equal(link.href,'https://github.com/T-F07/ai-bookmark-organizer');
    assert.equal(nodes.filter(node => node.tagName === 'A').length,1); assert.ok(!nodes.some(node => node.tagName === 'IMG'));
  } finally { ui.close(); }
});

test('fallback choices follow the selected category group and never offer an invalid outside folder', async () => {
  const ui = await boot({ folders: [
    { id: 'group', parentId: 'bar', path: '我的分类' },
    { id: 'fallback', parentId: 'group', path: '我的分类 / 99 待核对' },
    { id: 'outside', parentId: 'bar', path: '其他分类' }
  ] });
  try {
    ui.element('candidate-root').value = 'group'; ui.element('candidate-root').dispatchEvent(new window.Event('change'));
    assert.deepEqual(ui.element('fallback').options.map(option => option.value), ['', 'fallback']);
    ui.element('candidate-root').value = 'outside'; ui.element('candidate-root').dispatchEvent(new window.Event('change'));
    assert.deepEqual(ui.element('fallback').options.map(option => option.value), ['', 'outside']);
  } finally { ui.close(); }
});
