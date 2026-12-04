import { test, expect, chromium } from '@playwright/test';
import { mkdtemp, readFile, cp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('real MV3 mode A: draft edit, classification, physical backup, native apply and exact rollback',async()=>{
  const profile=await mkdtemp(join(tmpdir(),'bookmark-e2e-')),dir=join(profile,'extension');
  await cp(resolve('dist'),dir,{recursive:true});
  const fixtureManifest=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
  fixtureManifest.host_permissions=['https://api.deepseek.com/*'];
  fixtureManifest.permissions=[...fixtureManifest.permissions,'downloads'];
  fixtureManifest.optional_permissions=[];
  await writeFile(join(dir,'manifest.json'),JSON.stringify(fixtureManifest));
  const context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,acceptDownloads:true,args:['--headless=new',`--disable-extensions-except=${dir}`,`--load-extension=${dir}`]});
  try{
    const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');const id=new URL(worker.url()).host;const errors=[];
    const monitor=page=>{page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});};
    const api='https://api.deepseek.com';let requests=0;
    await context.route(api+'/**',async route=>{
      if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'}});
      requests++;const input=JSON.parse(route.request().postDataJSON().messages[1].content);let recommendations;
      if(input.themes)recommendations=[{id:'f1',parentId:null,title:'AI'},{id:'f2',parentId:'f1',title:'Guides'}];
      else if(input.bookmarks?.[0]?.domain)recommendations=[{topic:'AI and development'}];
      else recommendations=input.bookmarks.map(b=>({bookmarkId:b.id,folderId:input.folders.find(f=>f.id==='f2')?.id??input.folders[0].id,confidence:0.99,ambiguous:false})).reverse();
      return route.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({recommendations})}}]})});
    });
    // Isolated fresh profile only. No real credentials or user's browser tree.
    const seeded=await worker.evaluate(async()=>{
      const tree=await chrome.bookmarks.getTree();const parent=tree[0].children.find(n=>n.folderType==='bookmarks-bar')??tree[0].children[0];
      const holder=await chrome.bookmarks.create({parentId:parent.id,title:'E2E Sources'});
      await chrome.bookmarks.create({parentId:holder.id,title:'AI Docs',url:'https://example.com/docs?v=1&utm_source=e2e'});
      await chrome.bookmarks.create({parentId:holder.id,title:'Code Guide',url:'https://example.org/guide'});
      return {parentId:parent.id,holderId:holder.id};
    });
    const options=await context.newPage();monitor(options);await options.goto(`chrome-extension://${id}/ui/options.html`);
    await expect(options.locator('#provider')).not.toBeEmpty();
    // Keep this fixture deterministic even when the runner's browser UI is English.
    await options.locator('#language-options').selectOption('zh-CN');await expect(options.locator('html')).toHaveAttribute('lang','zh-CN');
    await options.locator('#api-key').fill('synthetic-e2e-key');await options.locator('#consent').check();await options.locator('#rule-new').check();await options.locator('#native-capture').uncheck();
    await options.locator('#save-settings').click();await expect(options.locator('#save-feedback')).toHaveAttribute('data-state','success');
    const before=await worker.evaluate(()=>chrome.bookmarks.getTree());
    const ordinary=await context.newPage();await context.route('https://ordinary.example/**',r=>r.fulfill({contentType:'text/html',body:'<html><head><title>Ordinary</title></head><body><h1>Ordinary</h1></body></html>'}));await ordinary.goto('https://ordinary.example/');
    expect(JSON.parse(await readFile('dist/manifest.json','utf8')).content_scripts).toBeUndefined();expect(await ordinary.locator('script').count()).toBe(0);
    expect(await ordinary.evaluate(()=>[...document.querySelectorAll('*')].some(n=>n.shadowRoot))).toBe(false);
    const page=await context.newPage();monitor(page);page.on('dialog',d=>d.accept());await page.goto(`chrome-extension://${id}/ui/organizer.html`);
    await page.locator('#mode').selectOption('A');await page.locator('#scope').selectOption('all');await page.locator('#scope-root').selectOption(seeded.holderId);await page.locator('#library-parent').selectOption(seeded.parentId);await page.locator('#library-title').fill('E2E Smart');await page.locator('#batch-consent').check();await page.locator('#start').click();
    await expect(page.locator('#draft-lock')).toBeEnabled();await page.locator('#draft-rows input').first().fill('Edited AI');await page.locator('#draft-lock').click();await expect(page.locator('#apply')).toBeEnabled();
    const cdp=await context.newCDPSession(page);await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:join(profile,'downloads'),eventsEnabled:true});
    await page.locator('#apply').click();
    await expect(page.locator('#task-info')).toContainText('任务结束');
    const backup=await worker.evaluate(async()=>{const tasks=(await chrome.storage.local.get('core.tasks.v1'))['core.tasks.v1'];return (await chrome.downloads.search({id:tasks[0].downloadId}))[0];});
    expect(backup.state).toBe('complete');expect(backup.exists).toBe(true);expect(await readFile(backup.filename,'utf8')).toContain('NETSCAPE-Bookmark-file-1');
    const after=await worker.evaluate(()=>chrome.bookmarks.getTree());expect(JSON.stringify(after)).toContain('E2E Smart');expect(JSON.stringify(after)).toContain('Edited AI');
    await page.locator('#undo').click();await expect(page.locator('#task-info')).toContainText('已撤销');
    // Browser-updated dateGroupModified is intentionally excluded; IDs, ordering, URL and dateAdded must match.
    const stable=tree=>tree.map(n=>({id:n.id,parentId:n.parentId,index:n.index,title:n.title,url:n.url,dateAdded:n.dateAdded,...(n.children?{children:stable(n.children)}:{})}));
    expect(stable(await worker.evaluate(()=>chrome.bookmarks.getTree()))).toEqual(stable(before));expect(requests).toBeGreaterThan(2);expect(errors).toEqual([]);
  }finally{await context.close();}
});
