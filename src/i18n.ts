import dictionaryData from './locales.json' with { type: 'json' };

export const LANGUAGES = ['en','zh-CN','zh-TW','ja','ko','es'] as const;
export type Language = typeof LANGUAGES[number];
export const DICTIONARIES = dictionaryData as Record<Language, Record<string,string>>;
const STORAGE_KEY = 'ui.language.v1';
const labels: Record<Language,string> = {en:'English','zh-CN':'简体中文','zh-TW':'繁體中文',ja:'日本語',ko:'한국어',es:'Español'};
let current: Language = 'en';
const listeners = new Set<() => void>();
const reverse = new Map<string,string>();
for(const language of LANGUAGES)for(const [key,value] of Object.entries(DICTIONARIES[language]))if(!reverse.has(value))reverse.set(value,key);
export function matchLanguage(value: string): Language {
  const code=value.replaceAll('_','-').toLowerCase();
  if(/^zh(?:-|$)/.test(code))return /(?:tw|hk|mo|hant)/.test(code)?'zh-TW':'zh-CN';
  return LANGUAGES.find(l=>l.toLowerCase()===code.split('-')[0])??'en';
}
export function getLanguage(): Language {return current;}
export function tr(key:string,language:Language=current):string {
  const source=Object.hasOwn(DICTIONARIES.en,key)?key:reverse.get(key)??key;
  return DICTIONARIES[language][source]??DICTIONARIES.en[source]??key;
}
export function assertDictionaryIntegrity(data:Record<string,Record<string,string>>=DICTIONARIES):void {
  const keys=Object.keys(data.en??{}).sort();
  if(!keys.length)throw new Error('Empty English fallback dictionary.');
  for(const language of LANGUAGES){
    const values=data[language];if(!values || JSON.stringify(Object.keys(values).sort())!==JSON.stringify(keys))throw new Error('Dictionary key mismatch: '+language);
    for(const key of keys)if(typeof values[key]!=='string'||!values[key]!.trim())throw new Error('Empty translation: '+language+' '+key);
  }
}
export function localizeError(value:string,language:Language=current):string {
  if(language==='zh-CN' && /[\u3400-\u9fff]/.test(value))return value;
  if(reverse.has(value))return tr(value,language);
  const cases:[RegExp,string][]=[
    [/JSON|HTML|可执行代码|完整对象|格式/i,'结果不是有效 JSON，请粘贴完整对象。'],
    [/遗漏|漏掉|重复|未知.*编号|unknown.*(?:id|identity)|duplicate|missing.*id/i,'结果有遗漏、重复或未知编号，请补齐后重新提交。'],
    [/版本|批次.*(?:匹配|已)|此批次|任务.*失效|stale/i,'任务、版本或批次已失效，请使用当前资料包。'],
    [/循环|两层|层级|草案需|目录编号|父编号|短编号|不在.*草案|目标.*锁定|深度|candidate|target folder|alias/i,'目录不合法：请检查短编号、父目录、循环或两层深度限制。'],
    [/隐私|privacy|excluded/i,'该资料属于隐私排除范围，不会发送给 AI。'],
    [/空间|容量|storage budget|quota/i,'存储空间不足，任务已停止，已有备份不会被删除。'],
    [/备份|快照|backup|snapshot/i,'备份或快照尚未完成或已不可用，禁止执行写入。'],
    [/变化|改变|外部|唯一确认|同名|断点|冲突|不一致|unavailable or managed/i,'检测到书签或目录变化，已停止以避免覆盖。请核对后恢复或重建任务。'],
    [/超时|timeout|无法连接|network|fetch/i,'无法连接 AI 服务或请求超时，请稍后重试。'],
    [/Key|密钥|授权|权限|模型|HTTP|同意|Base URL/i,'请检查服务地址、密钥、模型、发送同意和域名权限。'],
    [/输入|必填|范围|日期|时间|Invalid|invalid|书签已丢失/i,'输入无效，请检查必填项、范围和日期。']
  ];
  const key=cases.find(([pattern])=>pattern.test(value))?.[1]??'操作未完成，请检查设置或稍后重试。';
  const identifiers=[...new Set(value.match(/HTTP\s*\d{3}|\bb[1-9]\d*\b|\bf[1-9]\d*\b/g)??[])];
  return tr(key,language)+(identifiers.length?' ('+identifiers.join(', ')+')':'');
}
export function localizeNotice(value:string):string {
  for(const prefix of ['保留或跳过目录：','刚才的星星收藏已放到：'])if(value.startsWith(prefix)){
    const suffix=['（已修改、非空或不再存在）','（AI 拿不准，先放这里）'].find(s=>value.endsWith(s));
    return tr(prefix)+value.slice(prefix.length,suffix?-suffix.length:undefined)+(suffix?tr(suffix):'');
  }
  const translated=tr(value);
  return translated===value && current!=='zh-CN' && /[\u3400-\u9fff]/.test(value) ? localizeError(value) : translated;
}
export function onLanguageChanged(listener:()=>void):void {listeners.add(listener);}

const textSources=new WeakMap<Node,{key:string;output:string}>();
const attributeSources=new WeakMap<Element,Map<string,{key:string;output:string}>>();
let observer:MutationObserver|undefined;
function sourceKey(value:string):string|undefined {
  if(Object.hasOwn(DICTIONARIES.en,value))return value;
  return reverse.get(value);
}
// Only extension UI copy is translated. Bookmark titles, paths, inputs and
// user-supplied AI results are explicitly excluded from automatic DOM updates.
function protectedElement(element:Element):boolean {
  return Boolean(element.closest('#page-title,#page-url,#privacy-folders,#preview td,#draft-rows,#native-result,textarea,script,style'));
}
function composite(value:string,previous:Language):string {
  for(const prefix of ['已保存到：','[新建] ']){
    const old=tr(prefix,previous);if(value.startsWith(old))return tr(prefix)+value.slice(old.length);
  }
  const fragments=Object.keys(DICTIONARIES.en).filter(k=>k.trim().length>=2&&/[\u3400-\u9fff]/.test(k)).sort((a,b)=>tr(b,previous).length-tr(a,previous).length);
  // A single pass avoids translating inserted output a second time.
  const byValue=new Map<string,string>();for(const key of fragments)if(!byValue.has(tr(key,previous)))byValue.set(tr(key,previous),tr(key));
  const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const pattern=new RegExp([...byValue.keys()].map(escape).join('|'),'g');
  return value.replace(pattern,text=>byValue.get(text)??text);
}
function translateDOM(previous:Language=current):void {
  if(typeof document==='undefined'||typeof document.createTreeWalker!=='function')return;
  observer?.disconnect();
  const walker=document.createTreeWalker(document.documentElement,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){
    const node=walker.currentNode,element=node.parentElement;if(!element||protectedElement(element))continue;
    const value=node.nodeValue??'',trimmed=value.trim();if(!trimmed)continue;
    const option=element.closest('option');
    if(option && !option.hasAttribute('data-ui-option') && !textSources.has(node) && element.parentElement?.id!=='provider')continue;
    const remembered=textSources.get(node);
    const key=remembered?.output===value?remembered.key:sourceKey(trimmed);
    let output=value;
    if(key){output=value.slice(0,value.indexOf(trimmed))+tr(key)+value.slice(value.indexOf(trimmed)+trimmed.length);textSources.set(node,{key,output});}
    else if(element.matches('#stats,#draft-version,#recommendation,#web-stage,#web-feedback,#shortcut-status,#status,#settings-feedback,#save-feedback'))output=composite(value,previous);
    if(output!==value)node.nodeValue=output;
  }
  for(const element of document.querySelectorAll('[placeholder],[title],[aria-label],input[value]')){
    if(protectedElement(element))continue;
    const map=attributeSources.get(element)??new Map();attributeSources.set(element,map);
    for(const name of ['placeholder','title','aria-label','value']){
      const value=element.getAttribute(name);if(value===null)continue;
      const remembered=map.get(name);const key=remembered?.output===value?remembered.key:sourceKey(value);if(!key)continue;
      const output=tr(key);
      if(name==='value' && element instanceof HTMLInputElement){if(element.value===value||element.value===remembered?.output)element.value=output;}
      if(output!==value)element.setAttribute(name,output);map.set(name,{key,output});
    }
  }
  document.documentElement.lang=current;
  observer?.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['title','placeholder','aria-label']});
}
async function applyLanguage(selection:string,persist:boolean):Promise<void>{
  const previous=current;
  const browser=typeof chrome!=='undefined'&&chrome.i18n?.getUILanguage?chrome.i18n.getUILanguage():'en';
  if(persist)await chrome.storage.local.set({[STORAGE_KEY]:selection});
  current=LANGUAGES.includes(selection as Language)?selection as Language:matchLanguage(browser);
  for(const picker of document.querySelectorAll<HTMLSelectElement>('[data-language]'))picker.value=selection;
  translateDOM(previous);for(const listener of listeners)listener();
}
export async function initializeLanguage():Promise<void>{
  let saved='auto';
  try{const data=await chrome.storage?.local.get(STORAGE_KEY);if(typeof data?.[STORAGE_KEY]==='string')saved=data[STORAGE_KEY] as string;}catch{/* use browser language */}
  if(saved!=='auto' && !LANGUAGES.includes(saved as Language))saved='auto';
  const browser=chrome.i18n?.getUILanguage?.()??'en';current=LANGUAGES.includes(saved as Language)?saved as Language:matchLanguage(browser);
  for(const picker of document.querySelectorAll<HTMLSelectElement>('[data-language]')){
    picker.replaceChildren();picker.add(new Option(tr('自动（跟随浏览器）'),'auto'));
    for(const language of LANGUAGES)picker.add(new Option(labels[language],language));picker.value=saved;
    picker.setAttribute('aria-label',tr('界面语言'));
    picker.addEventListener('change',()=>{const selected=picker.value;void applyLanguage(selected,true).then(()=>{saved=selected;}).catch(()=>{picker.value=saved;alert(tr('语言设置未保存，请重试。'));});});
  }
  // Register original option labels before user folder choices are populated.
  if(typeof document.createTreeWalker==='function')for(const option of document.querySelectorAll('option'))option.setAttribute('data-ui-option','');
  translateDOM();
  if(typeof MutationObserver!=='undefined'){observer=new MutationObserver(()=>translateDOM());observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['title','placeholder','aria-label']});}
}
