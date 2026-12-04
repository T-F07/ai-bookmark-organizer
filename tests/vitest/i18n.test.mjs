import { test, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { DICTIONARIES, LANGUAGES, tr, matchLanguage, localizeError, assertDictionaryIntegrity } from '../../dist/i18n.js';

test('all six dictionaries contain the full non-empty English key set',()=>{
  expect(LANGUAGES).toEqual(['en','zh-CN','zh-TW','ja','ko','es']);expect(()=>assertDictionaryIntegrity()).not.toThrow();
  expect(Object.keys(DICTIONARIES.en).length).toBeGreaterThan(300);
  const missing=structuredClone(DICTIONARIES);delete missing.ja['设置'];expect(()=>assertDictionaryIntegrity(missing)).toThrow();
  const blank=structuredClone(DICTIONARIES);blank.es['设置']='';expect(()=>assertDictionaryIntegrity(blank)).toThrow();
});
test('browser language matching uses English fallback and regional Chinese variants',()=>{
  for(const [input,wanted] of Object.entries({'en-US':'en','zh-CN':'zh-CN','zh-SG':'zh-CN','zh-HK':'zh-TW','zh-Hant-TW':'zh-TW','zh_TW':'zh-TW','ja-JP':'ja','ko-KR':'ko','es-MX':'es','fr-FR':'en'}))expect(matchLanguage(input)).toBe(wanted);
  expect(tr('设置','en')).toBe('Settings');expect(tr('设置','ja')).toBe('設定');expect(tr('设置','ko')).toBe('설정');expect(tr('设置','es')).toBe('Ajustes');
  expect(tr('批量整理 / 撤销','zh-TW')).toContain('復原');
});
test('dynamic UI literals and static HTML copy are covered by dictionaries',async()=>{
  const source=await readFile('src/ui.ts','utf8'),sf=ts.createSourceFile('ui.ts',source,ts.ScriptTarget.Latest,true);
  const found=[];const walk=node=>{if(ts.isStringLiteral(node)&&/[\u3400-\u9fff]/.test(node.text))found.push(node.text);ts.forEachChild(node,walk);};walk(sf);
  for(const key of found)expect(Object.hasOwn(DICTIONARIES.en,key),key).toBe(true);
  for(const page of ['index','options','organizer']){
    const html=await readFile('src/ui/'+page+'.html','utf8');
    for(const match of html.matchAll(/>([^<>]+)</g)){const text=match[1].trim();if(/[\u3400-\u9fff]/.test(text))expect(Object.hasOwn(DICTIONARIES.en,text),text).toBe(true);}
    for(const match of html.matchAll(/(?:placeholder|title|aria-label)="([^"]+)"/g)){if(/[\u3400-\u9fff]/.test(match[1]))expect(Object.hasOwn(DICTIONARIES.en,match[1]),match[1]).toBe(true);}
  }
});
test('localized validation errors retain short IDs but do not leak raw untranslated diagnostics',()=>{
  for(const lang of ['en','ja','ko','es','zh-TW']){
    const error=localizeError('分类遗漏：b1, b2',lang);expect(error).toContain('b1');expect(error).toContain('b2');expect(error).not.toContain('分类遗漏');
    expect(localizeError('模型服务 HTTP 401，请检查 Key',lang)).toContain('HTTP 401');
  }
  const missing=Array.from({length:100},(_,i)=>'b'+(i+1));
  expect(localizeError('分类遗漏：'+missing.join(', '),'en')).toContain('b100');
});
test('standard extension locale messages exist in production for all languages',async()=>{
  const manifest=JSON.parse(await readFile('dist/manifest.json','utf8'));expect(manifest.default_locale).toBe('en');expect(manifest.name).toBe('__MSG_extensionName__');
  for(const code of ['en','zh_CN','zh_TW','ja','ko','es']){
    const messages=JSON.parse(await readFile('dist/_locales/'+code+'/messages.json','utf8'));
    expect(messages.extensionName.message.length).toBeGreaterThan(0);expect(messages.extensionDescription.message.length).toBeLessThanOrEqual(132);expect(messages.actionTitle.message.length).toBeGreaterThan(0);
  }
});
