import { test, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { manifestFor } from '../../scripts/build.mjs';
import { scanTree, selectBookmarks } from '../../dist/bookmarks.js';
import { createLockedPolicy, partnerConfig } from '../../dist/policy.js';
import { CoreStore, createSnapshot } from '../../dist/storage.js';
import { NativeBookmarks } from '../../dist/native.js';

const folder=(id,title,children=[],extra={})=>({id,title,children,...extra});
const link=id=>({id,title:id,url:'https://example.com/'+id,dateAdded:1});
const source=()=>[folder('root________','',[
  folder('toolbar_____','Localized toolbar',[link('loose'),folder('user-trash','Trash',[link('ordinary')]),folder('review','Review')]),
  folder('unfiled_____','Localized other',[link('other')]),
  folder('menu________','Localized menu',[link('menu-link')]),
  folder('vendor-trash','Trash',[folder('deleted','Deleted',[link('trashed')])]),
  folder('vendor-speed','Speed Dial',[link('speed')])
])];

test('Firefox string roots and legacy Chromium trees do not require numeric IDs or folderType',()=>{
  const tree=scanTree(source());
  expect(selectBookmarks(tree,{kind:'scattered'}).map(n=>n.id)).toEqual(['loose','other']);
  expect(selectBookmarks(tree,{kind:'all'}).map(n=>n.id)).toContain('menu-link');
  expect(tree.nodes.find(n=>n.id==='user-trash').writable).toBe(true);
  const legacy=scanTree([folder('root','',[folder('opaque-root','Bookmarks bar',[link('legacy')])])]);
  expect(selectBookmarks(legacy,{kind:'all'})).toHaveLength(1);
  expect(selectBookmarks(legacy,{kind:'scattered'})).toHaveLength(0);
  expect(legacy.warnings).toHaveLength(1);
});
test('special system roots, separators, unmodifiable and vendor-marked subtrees are never writable',()=>{
  const raw=source();raw[0].children[0].children.push(
    folder('managed','Normal name',[link('managed-link')],{unmodifiable:'policy'}),
    folder('marked','Normal name',[link('marked-link')],{meta_info:{Speeddial:'1'}}),
    folder('typed-trash','Normal name',[link('typed-link')],{folderType:'trash'}),
    {id:'separator',title:'',type:'separator'}
  );
  const tree=scanTree(raw), selected=selectBookmarks(tree,{kind:'all'}).map(n=>n.id);
  for(const id of ['vendor-trash','deleted','trashed','vendor-speed','speed','managed','managed-link','marked','marked-link','typed-link','separator'])expect(tree.nodes.find(n=>n.id===id).writable,id).toBe(false);
  expect(selected).toEqual(['loose','ordinary','other','menu-link']);
  expect(()=>createLockedPolicy(tree,['marked'],'review')).toThrow();
  expect(()=>selectBookmarks(tree,{kind:'all',rootFolderId:'vendor-trash'})).toThrow();
  expect(tree.childOrder['vendor-trash']).toEqual(['deleted']);
});
test('all explicit vendor protection flags propagate without blocking similarly named ordinary folders',()=>{
  for(const flag of [{isTrash:true},{isSpeedDial:true},{speeddial:true},{metaInfo:{trash:true}},{folderType:'speed-dial'}]){
    const tree=scanTree([folder('root','',[folder('bar','Bar',[folder('protected','Custom',[link('hidden')],flag),folder('ordinary','Speed Dial',[link('visible')])])])]);
    expect(selectBookmarks(tree,{kind:'all'}).map(n=>n.id)).toEqual(['visible']);
  }
});
test('Firefox manifest uses a nonpersistent module event page and optional hosts compatible with 127',async()=>{
  const source=JSON.parse(await readFile('manifest.json','utf8')),before=structuredClone(source);
  const ff=manifestFor(source,'firefox');expect(source).toEqual(before);
  expect(ff.background).toEqual({scripts:['background/service-worker.js'],type:'module',persistent:false});
  expect(ff.browser_specific_settings.gecko).toEqual({id:'ai-bookmark-organizer@github.io',strict_min_version:'127.0'});
  expect(ff.minimum_chrome_version).toBeUndefined();expect(ff.optional_host_permissions).toBeUndefined();
  expect(ff.optional_permissions).toEqual(['downloads','https://*/*']);expect(ff.content_scripts).toBeUndefined();
  expect(ff.permissions).toEqual(source.permissions);expect(manifestFor(source)).toEqual(source);
});
test('Firefox build includes entry points, six locales, Promise aliases and imports compatible with 127',async()=>{
  const ff=JSON.parse(await readFile('dist-firefox/manifest.json','utf8'));
  for(const file of [...ff.background.scripts,ff.options_ui.page,ff.action.default_popup])expect((await readFile('dist-firefox/'+file,'utf8')).length).toBeGreaterThan(0);
  expect(await readFile('dist-firefox/background/service-worker.js','utf8')).toContain("import '../background.js'");
  for(const file of ['background.js','native.js','ui.js','i18n.js'])expect(await readFile('dist-firefox/'+file,'utf8')).toMatch(/^const chrome = globalThis\.browser;/);
  expect(await readFile('dist-firefox/i18n.js','utf8')).not.toContain("with { type: 'json' }");
  expect(await readFile('dist-firefox/ui/options.html','utf8')).toContain('value="about:addons"');
  expect(await readFile('dist-firefox/ui.js','utf8')).not.toContain('chrome://extensions/shortcuts');
  const {default:dictionary}=await import('../../dist-firefox/locales-data.js');expect(Object.keys(dictionary)).toHaveLength(6);
  for(const locale of ['en','zh_CN','zh_TW','ja','ko','es'])expect(JSON.parse(await readFile('dist-firefox/_locales/'+locale+'/messages.json','utf8')).extensionName.message).toBeTruthy();
});
test('snapshot fallback works without getBytesInUse and still enforces the storage budget',async()=>{
  let data={};const area={get:async k=>structuredClone(k===null?data:{[k]:data[k]}),set:async value=>Object.assign(data,structuredClone(value)),remove:async()=>{}};
  const snapshot=await createSnapshot(scanTree(source()));await new CoreStore(area).saveSnapshot(snapshot);
  expect(await new CoreStore(area).listSnapshots()).toHaveLength(1);const before=structuredClone(data);
  await expect(new CoreStore(area,1,0).saveSnapshot({...snapshot,taskId:'second'})).rejects.toThrow(/budget/);
  expect(data).toEqual(before);
});
test('missing import events disable native capture instead of breaking startup or processing imports',()=>{
  const previous=globalThis.chrome;try{
    let listeners=0;globalThis.chrome={bookmarks:{onCreated:{addListener:()=>listeners++}}};
    const native=new NativeBookmarks({},async()=>'',async work=>work());expect(native.supportsCapture()).toBe(false);native.install();expect(listeners).toBe(0);
  }finally{if(previous===undefined)delete globalThis.chrome;else globalThis.chrome=previous;}
});
test('internal support configuration cannot expose commercial, payment or redirect URLs',async()=>{
  const homepage='https://github.com/T-F07/ai-bookmark-organizer';
  const config=partnerConfig({enabled:true,projectUrl:homepage,contactUrl:'mailto:salihen1111@gmail.com',items:[{name:'Pay',url:'https://ifdian.net/a/T-F07'}]});
  expect(config).toEqual({items:[],contactUrl:null,projectUrl:homepage});
  for(const projectUrl of ['https://github.com.evil.example/T-F07/ai-bookmark-organizer',homepage+'?redirect=https://example.com','https://ifdian.net/a/T-F07','https://u:p@github.com/T-F07/ai-bookmark-organizer'])expect(partnerConfig({projectUrl}).projectUrl).toBeNull();
  expect(partnerConfig(JSON.parse(await readFile('src/partners.json','utf8')))).toEqual(config);
});
