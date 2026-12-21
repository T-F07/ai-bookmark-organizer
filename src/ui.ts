import { initializeLanguage, tr, localizeError, localizeNotice, onLanguageChanged, getLanguage } from './i18n.js';
import { endpointFor, PROVIDERS } from './ai.js';
import { waitForDownload } from './backup.js';
import { mergeLibraryPlan } from './build-library.js';
import { decideAutoSave, partnerConfig } from './policy.js';
import type { LibraryPlan, NativeNotice, OrganizeTask, Position, QuickJob, Scope, Settings } from './types.js';

type Folder = { id: string; path: string; parentId?: string | null };
interface State { nativeCaptureSupported?: boolean; settings: Settings; keyPresent: boolean; folders: Folder[]; libraryParents?: Folder[]; tasks: OrganizeTask[]; stats: { total: number; scattered: number; recent: number; snapshots: number } }
interface TaskView { task: OrganizeTask; positions: Position[] }
const el = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const value = document.getElementById(id); if (!value) throw new Error(tr('缺少界面元素：') + id); return value as T;
};
const input = (id: string) => el<HTMLInputElement>(id);
const select = (id: string) => el<HTMLSelectElement>(id);
const button = (id: string) => el<HTMLButtonElement>(id);
const status = (value: string, state = 'info') => {
  for (const target of [document.getElementById('status'), document.getElementById('settings-feedback'), document.getElementById('save-feedback')]) {
    if (target) {
      target.textContent = value; target.dataset.state = state;
      if (document.body.dataset.view === 'options') {
        const placement = document.body.dataset.feedback ?? (state === 'info' ? 'none' : 'service');
        target.hidden = target.id !== (placement === 'save' ? 'save-feedback' : placement === 'service' ? 'settings-feedback' : '');
      }
    }
  }
};
async function api<T>(type: string, args: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
  type Response = { ok: boolean; data?: T; error?: string };
  const pending = chrome.runtime.sendMessage({ type, ...args }) as Promise<Response>;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await (timeoutMs === undefined ? pending : Promise.race([pending, new Promise<Response>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(tr('测试等待超时，请重新加载扩展并刷新设置页后重试。'))), timeoutMs);
    })]));
    if (!result?.ok) throw new Error(result?.error ?? tr('后台请求失败；请刷新扩展后重试。')); return result.data as T;
  } finally { if (timer !== undefined) clearTimeout(timer); }
}
const message = (e: unknown) => localizeError(e instanceof Error ? e.message : tr('操作失败。'));
const safely = (work: () => Promise<void>) => { void work().catch(e => status(message(e), 'error')); };
function choices(element: HTMLSelectElement, folders: Folder[], first?: string): void {
  element.replaceChildren();
  if (first !== undefined) { const option = new Option(first, ''); if(option.dataset)option.dataset.uiOption=''; element.add(option); }
  for (const folder of folders) element.add(new Option(folder.path, folder.id));
}
function stats(s: State['stats']): string { return tr('全部链接 ') + s.total + tr(' · 根目录散落 ') + s.scattered + tr(' · 近 7 天 ') + s.recent + tr(' · 快照 ') + s.snapshots + '/2'; }
for (const element of document.querySelectorAll<HTMLButtonElement>('[data-options]')) element.addEventListener('click', () => { void chrome.runtime.openOptionsPage(); });
for (const element of document.querySelectorAll<HTMLButtonElement>('[data-organizer]')) element.addEventListener('click', () => { void chrome.tabs.create({ url: chrome.runtime.getURL('ui/organizer.html') }); });

async function shortcutGuide(): Promise<void> {
  const target = document.getElementById('shortcut-status');
  if (!target) return;
  const address = input('shortcut-address');
  const compact = document.body.dataset.view === 'popup';
  button('copy-shortcut').addEventListener('click', () => {
    void (async () => {
      try { await navigator.clipboard.writeText(address.value); target.textContent = compact ? tr('设置地址已复制，请粘贴到地址栏') : tr('地址已复制。粘贴到浏览器地址栏后，为本插件设置快捷键。'); }
      catch { address.hidden = false; address.focus(); address.select(); target.textContent = compact ? tr('请复制下方地址，在地址栏打开') : tr('已选中设置地址，请按 Ctrl+C（Mac 为 Command+C）复制，再粘贴到地址栏。'); }
    })();
  });
  try {
    const commands = await chrome.commands.getAll();
    const shortcut = commands.find(command => command.name === '_execute_action')?.shortcut?.trim() ?? '';
    target.title = tr('复制 chrome://extensions/shortcuts 到地址栏检查绑定；建议 Alt+Shift+S，Mac 用 Command+Shift+S。');
    if (!shortcut) { target.textContent = compact ? tr('快捷键未生效（可能存在冲突）') : tr('快捷键未生效（可能存在冲突）。请复制设置地址，手动绑定。'); target.dataset.state = 'error'; }
    else if (shortcut === 'Alt+S') { target.textContent = compact ? tr('快捷键：Alt+S（建议变更）') : tr('当前仍绑定 Alt+S，建议改成 Alt+Shift+S，避免菜单或输入法冲突。'); target.dataset.state = 'error'; }
    else { target.textContent = compact ? tr('快捷键：') + shortcut : tr('当前快捷键：') + shortcut + tr('。没有反应时请检查系统或其他插件冲突。'); target.dataset.state = 'success'; }
  } catch { target.textContent = compact ? tr('快捷键暂时无法检测') : tr('暂时无法检测快捷键，请复制设置地址手动检查。'); target.dataset.state = 'error'; }
  const panel = document.getElementById('shortcut-panel') as HTMLDetailsElement | null;
  if (panel && target.dataset.state === 'error') panel.open = true;
}
async function renderPartners(): Promise<void> {
  const target = el('partners');
  try {
    const response = await fetch(chrome.runtime.getURL('partners.json'), { credentials: 'omit' });
    if (!response.ok) throw new Error();
    const data = partnerConfig(await response.json());
    const fragment = document.createDocumentFragment();
    const note = document.createElement('p'); note.className = 'muted'; note.textContent = tr('合作与赞助信息请查看 GitHub 项目主页。'); fragment.append(note);
    if (data.projectUrl) {
      const anchor = document.createElement('a'); anchor.textContent = tr('项目主页'); anchor.href = data.projectUrl; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'; fragment.append(anchor);
    }
    target.replaceChildren(fragment);
  } catch { target.textContent = tr('合作推荐暂不可用，不影响收藏和整理。'); }
}
async function optionsPage(): Promise<void> {
  const state = await api<State>('GET_STATE');
  const s = state.settings;
  let keyPresent = state.keyPresent;
  const exclusions = new Map<string, HTMLInputElement>();
  const busy = (value: boolean): void => { for (const id of ['save-settings', 'test-ai', 'clear-key']) button(id).disabled = value; };
  const readSettings = (): Settings => ({ ...s,
    provider: select('provider').value as Settings['provider'], model: input('model').value.trim(), baseUrl: input('base-url').value.trim(),
    rememberApiKey: input('remember').checked, strictPrivacy: input('strict').checked, autoSave: input('save-direct').checked, aiConsent: input('consent').checked,
    nativeCapture: input('native-capture').checked, allowLibrary: input('rule-new').checked, excludedFolderIds: Array.from(exclusions).filter(([, field]) => field.checked).map(([id]) => id),
    candidateRootId: select('candidate-root').value, fallbackFolderId: select('fallback').value, batchSize: Number(input('batch-size').value),
    concurrency: Number(input('concurrency').value), minConfidence: Number(input('confidence').value), autoSaveThreshold: Number(input('auto-threshold').value)
  });
  for (const [id, provider] of Object.entries(PROVIDERS)) select('provider').add(new Option(tr(provider.name), id));
  const preserveAddress = s.provider !== 'custom' && endpointFor(s.baseUrl).url !== endpointFor(PROVIDERS[s.provider].baseUrl).url;
  select('provider').value = preserveAddress ? 'custom' : s.provider;
  input('model').value = s.model || PROVIDERS[s.provider].model; input('base-url').value = s.baseUrl;
  input('remember').checked = s.rememberApiKey; input('strict').checked = s.strictPrivacy;
  input('save-direct').checked = s.autoSave; input('save-confirm').checked = !s.autoSave; input('consent').checked = s.aiConsent;
  input('native-capture').checked = s.nativeCapture && state.nativeCaptureSupported !== false; input('native-capture').disabled = state.nativeCaptureSupported === false; el('native-support-note').hidden = state.nativeCaptureSupported !== false;
  input('rule-new').checked = s.allowLibrary; input('rule-existing').checked = !s.allowLibrary;
  const folderRule = (): void => { select('fallback').required = !input('rule-new').checked; };
  input('rule-new').addEventListener('change', folderRule); input('rule-existing').addEventListener('change', folderRule); folderRule();
  input('batch-size').value = String(s.batchSize); input('concurrency').value = String(s.concurrency);
  input('confidence').value = String(s.minConfidence); input('auto-threshold').value = String(s.autoSaveThreshold);
  choices(select('candidate-root'), state.folders, tr('我的全部文件夹')); select('candidate-root').value = s.candidateRootId;
  const excluded = (id: string): boolean => {
    const ids = new Set(Array.from(exclusions).filter(([, field]) => field.checked).map(([folderId]) => folderId));
    const byId = new Map(state.folders.map(folder => [folder.id, folder]));
    let current = byId.get(id);
    while (current) { if (ids.has(current.id)) return true; current = current.parentId ? byId.get(current.parentId) : undefined; }
    return false;
  };
  const refreshFallback = (selected: string): void => {
    const rootId = select('candidate-root').value;
    const byId = new Map(state.folders.map(folder => [folder.id, folder]));
    const inside = (folder: Folder): boolean => {
      if (!rootId) return true;
      let parentId = folder.parentId;
      while (parentId) { if (parentId === rootId) return true; parentId = byId.get(parentId)?.parentId; }
      return false;
    };
    let candidates = state.folders.filter(folder => !excluded(folder.id) && inside(folder));
    const root = byId.get(rootId);
    if (!candidates.length && root && !excluded(rootId)) candidates = [root];
    choices(select('fallback'), candidates, tr('请选择一个现有文件夹，例如 99 待核对'));
    select('fallback').value = selected;
  };
  const fragment = document.createDocumentFragment();
  for (const folder of state.folders) {
    const label = document.createElement('label'); label.className = 'check';
    const field = document.createElement('input'); field.type = 'checkbox'; field.checked = s.excludedFolderIds.includes(folder.id);
    field.setAttribute('aria-label', tr('保护 ') + folder.path); exclusions.set(folder.id, field);
    const name = document.createElement('span'); name.textContent = folder.path;
    field.addEventListener('change', () => refreshFallback(select('fallback').value));
    label.append(field, name); fragment.append(label);
  }
  el('privacy-folders').replaceChildren(fragment); refreshFallback(s.fallbackFolderId);
  select('candidate-root').addEventListener('change', () => refreshFallback(select('fallback').value));
  const serviceDisplay = (): void => {
    const provider = select('provider').value as Settings['provider'];
    el('custom-service').hidden = provider !== 'custom';
    const keyLink = el<HTMLAnchorElement>('key-link');
    keyLink.hidden = provider === 'custom'; keyLink.href = PROVIDERS[provider].keyUrl;
    el('custom-key-help').hidden = provider !== 'custom';
  };
  serviceDisplay();
  select('provider').addEventListener('change', () => {
    const provider = select('provider').value as Settings['provider'], preset = PROVIDERS[provider];
    if (provider !== 'custom') { input('base-url').value = preset.baseUrl; input('model').value = preset.model; }
    serviceDisplay();
  });
  el('key-state').textContent = keyPresent ? tr('已保存密钥；留空会继续使用同一服务的已存密钥。') : tr('还没有保存密钥。可以先粘贴并测试。');
  input('api-key').addEventListener('input', () => {
    el('key-state').textContent = input('api-key').value.trim() ? tr('这串密钥尚未保存。可以直接测试，点保存后才会记住。') : keyPresent ? tr('留空会使用同一服务的已存密钥。') : tr('还没有保存密钥。');
  });
  el<HTMLFormElement>('settings-form').addEventListener('invalid', event => {
    document.body.dataset.feedback = 'save';
    const field = event.target as HTMLInputElement | HTMLSelectElement;
    status(field.id === 'fallback' ? tr('保存前，请选择 AI 拿不准时放书签的位置。仅测试连接可以先不选。') : tr('请检查必填内容，再保存设置。'), 'error');
  }, true);
  el<HTMLFormElement>('settings-form').addEventListener('submit', event => {
    event.preventDefault();
    document.body.dataset.feedback = 'save';
    safely(async () => {
      const settings = readSettings(), endpoint = endpointFor(settings.baseUrl);
      busy(true); status(tr('正在申请连接权限并保存你的选择…'));
      try {
        if ((input('api-key').value.trim() || keyPresent) && !await chrome.permissions.request({ origins: [endpoint.origin] })) throw new Error(tr('你还没有允许连接这个服务，设置未保存。'));
        const result = await api<{ keyPresent: boolean }>('SAVE_SETTINGS', { settings, apiKey: input('api-key').value });
        input('api-key').value = ''; Object.assign(s, settings); keyPresent = result.keyPresent;
        el('key-state').textContent = keyPresent ? tr('密钥已保存，不会在这里显示原文。') : tr('选择已保存，还需要填写密钥。');
        status(tr('设置已保存。') + (settings.nativeCapture && settings.aiConsent && keyPresent ? tr('现在可以点浏览器星星自动分类，或点本插件图标收藏。') : tr('点击本插件图标即可收藏；自动分类需要连接 AI 并开启相应选项。')), 'success');
      } finally { busy(false); }
    });
  });
  button('test-ai').addEventListener('click', () => safely(async () => {
    document.body.dataset.feedback = 'service';
    const current = readSettings(), apiKey = input('api-key').value.trim(), endpoint = endpointFor(current.baseUrl);
    if (!current.model) throw new Error(tr('自定义服务还需要填写服务商给你的模型名称。'));
    if (!current.aiConsent) throw new Error(tr('请先勾选上方的 AI 数据发送同意，再测试连接。'));
    if (!apiKey && !(keyPresent && endpointFor(s.baseUrl).origin === endpoint.origin)) throw new Error(tr('请先填写密钥（API Key），再测试连接。'));
    busy(true); button('test-ai').textContent = tr('正在测试…'); button('test-ai').setAttribute('aria-busy', 'true');
    status(tr('正在用示例数据检查当前输入，单次请求最长 25 秒。本次测试不会保存密钥或更改书签。'));
    try {
      if (!await chrome.permissions.request({ origins: [endpoint.origin] })) throw new Error(tr('尚未授权连接这个服务，没有发送测试请求。'));
      await api('TEST_AI_DRAFT', { settings: { provider: current.provider, baseUrl: current.baseUrl, model: current.model, aiConsent: current.aiConsent }, apiKey }, 35_000);
      status(tr('连接成功，AI 也能返回分类结果！测试未保存密钥和设置；请点下方“保存设置，开始使用”。'), 'success');
    } finally { busy(false); button('test-ai').textContent = tr('测试能不能连接'); button('test-ai').removeAttribute('aria-busy'); }
  }));
  button('clear-key').addEventListener('click', () => safely(async () => {
    document.body.dataset.feedback = 'service';
    busy(true);
    try { await api('CLEAR_KEY'); keyPresent = false; input('api-key').value = ''; el('key-state').textContent = tr('已忘记这台浏览器保存的密钥。'); status(tr('已忘记密钥。'), 'success'); }
    finally { busy(false); }
  }));
  void renderPartners();
  document.body.dataset.feedback = 'none';
  status(tr('先连接 AI，再按自己的收藏习惯选择下面的选项。'));
}

async function popupPage(): Promise<void> {
  const prepared = await api<{ job: QuickJob; settings: Settings; nativeCaptureSupported?: boolean; keyPresent: boolean; existing: { id: string; parentId: string } | null; folders: Folder[]; nativeNotice: NativeNotice | null }>('QUICK_PREPARE', { jobId: new URL(location.href).searchParams.get('job') ?? '' });
  const { job, settings, folders } = prepared;
  onLanguageChanged(()=>{el('native-result').textContent=prepared.nativeNotice && Date.now()-prepared.nativeNotice.at<600_000 ? localizeNotice(prepared.nativeNotice.message) : '';});
  el('native-info').textContent = prepared.nativeCaptureSupported === false ? tr('本浏览器暂不支持安全的星星自动分类，请使用插件快存。') : settings.nativeCapture ? tr('星星自动分类已开启 · 可在设置中更改') : tr('星星自动分类已关闭 · 当前仅手动快存');
  el('native-result').textContent = prepared.nativeNotice && Date.now() - prepared.nativeNotice.at < 600_000 ? localizeNotice(prepared.nativeNotice.message) : '';
  el('native-result').title = el('native-result').textContent ?? '';
  el('page-title').textContent = job.page.title; el('page-title').title = job.page.title;
  input('title').value = job.page.title; el('page-url').textContent = job.page.url;
  el('page-url').title = job.page.url;
  input('title').addEventListener('input', () => {
    const title = input('title').value || job.page.title;
    el('page-title').textContent = title; el('page-title').title = title;
  });
  select('folder').addEventListener('change', () => { el('ai-badge').hidden = true; });
  choices(select('folder'), folders, tr('选择目录')); select('folder').value = job.recommendation?.folderId ?? settings.fallbackFolderId;
  let saved = Boolean(prepared.existing), busy = false;
  button('save').disabled = saved || !folders.length;
  const recommend = async (): Promise<void> => {
    if (saved || busy) return;
    busy = true; button('recommend').disabled = true; button('save').disabled = true; el('ai-badge').hidden = true; status(tr('AI 正在推荐现有目录…'));
    try {
      const result = await api<{ folderId: string; confidence: number; fallback: boolean }>('QUICK_RECOMMEND', { jobId: job.id });
      select('folder').value = result.folderId;
      el('ai-badge').textContent = result.fallback ? tr('待核对') : tr('✨ AI 推荐'); el('ai-badge').hidden = false;
      el('recommendation').textContent = tr('匹配评分 ') + result.confidence.toFixed(2) + (result.fallback ? tr(' · 模糊或跨界，已归入兜底目录') : tr(' · 可手动调整目录'));
      status(tr('推荐完成，请回车确认。'));
      if (settings.autoSave) {
        const decision = decideAutoSave({ ...result, fallbackFolderId: settings.fallbackFolderId, autoSaveThreshold: settings.autoSaveThreshold });
        select('folder').value = decision.targetFolderId;
        if (decision.autoSaveBlockReason) el('ai-badge').textContent = tr('待核对');
        await save(true);
      }
    } finally { busy = false; button('recommend').disabled = saved; button('save').disabled = saved || !folders.length; }
  };
  const save = async (automatic: boolean): Promise<void> => {
    button('save').disabled = true;
    try {
      const result = await api<{ existing: boolean }>('QUICK_SAVE', { jobId: job.id, folderId: select('folder').value, title: input('title').value, automatic });
      saved = true; button('recommend').disabled = true;
      status(result.existing ? tr('已有相同 URL，未重复创建。需要改分类时可使用批量全量核对。') : tr('已保存到：') + select('folder').selectedOptions[0]?.textContent);
      button('save').textContent = tr('已收藏');
    } finally { button('save').disabled = saved || !folders.length; }
  };
  el<HTMLFormElement>('quick-form').addEventListener('submit', event => { event.preventDefault(); safely(() => save(false)); });
  button('recommend').addEventListener('click', () => safely(recommend));
  button('scan').addEventListener('click', () => safely(async () => { const s = await api<State>('GET_STATE'); el('stats').textContent = stats(s.stats); }));
  if (saved) { status(tr('这个网页已经收藏，不会重复保存。如果刚点过星星，可以查看上方自动分类结果。')); button('recommend').disabled = true; }
  else if (!folders.length) status(tr('请先点“设置”，选择分类范围和现有兜底目录。'));
  else if (settings.aiConsent && prepared.keyPresent) await recommend();
  else status(tr('可手动选择目录保存。启用 AI 推荐前请设置模型、API Key 和数据发送同意。'));
}

async function organizerPage(): Promise<void> {
  const state = await api<State>('GET_STATE');
  el('stats').textContent = stats(state.stats);
  choices(select('scope-root'), state.folders, tr('所有可整理书签'));
  let task: OrganizeTask | null = null, positions: Position[] = [], page = 0, generation = 0;
  let editedPlan: LibraryPlan | null = null;
  let packages: string[] = [];
  input('source-web').checked = new URL(location.href).searchParams.get('source') === 'web';
  input('source-api').checked = !input('source-web').checked;
  const webPart = (): void => { el<HTMLTextAreaElement>('web-instructions').value = packages[Number(select('web-parts').value)-1] ?? ''; };
  const refreshWeb = async (): Promise<void> => {
    const active = task?.source==='web' && ['taxonomy','analysis'].includes(task.phase);
    el('web-panel').hidden = !active; if(!active || !task)return;
    const selectedPart=select('web-parts').value;
    packages=await api<string[]>('WEB_PACKAGES',{id:task.id,locale:getLanguage()});
    choices(select('web-parts'),packages.map((_,i)=>({id:String(i+1),path:tr('资料批次')+' '+(i+1)+' / '+packages.length+(task!.web?.completed.includes(i)?' ✓':'')})));
    const next=packages.findIndex((_,i)=>!task!.web?.completed.includes(i));
    select('web-parts').value=selectedPart && !task.web?.completed.includes(Number(selectedPart)-1) ? selectedPart : String(Math.max(0,next)+1);
    webPart();el('web-stage').textContent=task.phase==='taxonomy' ? tr('阶段：生成统一目录草案（仅标题和域名）') : tr('阶段：分类映射（标题和脱敏 URL）');
    el('web-feedback').textContent=tr('已接收 ')+(task.web?.completed.length??0)+' / '+packages.length+tr(' 批结果');
  };
  select('web-parts').addEventListener('change',webPart);
  button('web-copy').addEventListener('click',()=>safely(async()=>{
    try {await navigator.clipboard.writeText(el<HTMLTextAreaElement>('web-instructions').value);el('web-feedback').textContent=tr('完整资料已复制。');}
    catch {el<HTMLTextAreaElement>('web-instructions').focus();el<HTMLTextAreaElement>('web-instructions').select();el('web-feedback').textContent=tr('请手动复制已选中的资料。');}
  }));
  button('web-export').addEventListener('click',()=>safely(async()=>{
    if(!packages.length)return;
    if(!await chrome.permissions.request({permissions:['downloads']}))throw new Error(tr('请授权资料下载。'));
    const blob=URL.createObjectURL(new Blob([packages.join('\n\n========== NEXT PART ==========\n\n')],{type:'text/plain;charset=utf-8'}));
    try {const id=await chrome.downloads.download({url:blob,filename:'AI-Bookmark-Analysis/analysis-'+task!.id+'.txt',saveAs:true});await waitForDownload(id);}finally{URL.revokeObjectURL(blob);}
  }));
  button('web-accept').addEventListener('click',()=>safely(async()=>{
    if(!task)return;button('web-accept').disabled=true;
    try {await api('WEB_ACCEPT',{id:task.id,result:el<HTMLTextAreaElement>('web-result').value});el<HTMLTextAreaElement>('web-result').value='';await loadTask(task.id);await setTaskOptions(task.id);status(task.phase==='draft'?tr('草案已通过校验，请调整后确认。'):task.phase==='preview'?tr('分类已完整校验，请核对预览。'):tr('此批已校验，请继续下一批。'),'success');}
    catch(e){el('web-feedback').textContent=message(e);el('web-feedback').dataset.state='error';throw e;}
    finally{button('web-accept').disabled=false;}
  }));
  choices(select('library-parent'), state.libraryParents ?? state.folders, tr('选择目标位置'));
  const modeChoice = (): void => {
    const enabled = select('mode').value === 'A';
    el('library-target').hidden = !enabled; el('library-flow').hidden = !enabled;
    button('start').textContent = input('source-web').checked ? tr('生成网页版 AI 资料包') : enabled ? tr('开始设计目录草案') : tr('备份并开始分析');
    if (enabled && !state.settings.allowLibrary) status(tr('请先在整理设置中授权“允许 AI 帮我建新文件夹”。'));
  };
  select('mode').addEventListener('change', modeChoice);
  input('source-api').addEventListener('change',modeChoice);input('source-web').addEventListener('change',modeChoice);modeChoice();
  const drawDraft = (): void => {
    const a = task?.library, editable = task?.phase === 'draft';
    el('library-draft').hidden = !a?.plan;
    if (!a?.plan) return;
    el('draft-version').textContent = tr('草案版本 ') + a.version + tr(' · 待核对目录 ') + a.plan.fallbackId + (a.locked ? tr(' · 已锁定') : tr(' · 可编辑'));
    for (const id of ['draft-add','draft-save','draft-lock']) button(id).disabled = !editable;
    button('draft-reopen').disabled = !['analysis','preview'].includes(task!.phase);
    const fragment = document.createDocumentFragment();
    for (const folder of editedPlan?.folders ?? []) {
      const row = document.createElement('tr');
      const cell = (node: HTMLElement): void => { const td = document.createElement('td'); td.append(node); row.append(td); };
      const id = document.createElement('span'); id.textContent = folder.id + (folder.id === editedPlan!.fallbackId ? tr(' · 待核对') : ''); cell(id);
      const title = document.createElement('input'); title.value = folder.title; title.maxLength = 100; title.disabled = !editable; title.setAttribute('aria-label',folder.id+tr(' 名称')); title.addEventListener('input',()=>{folder.title=title.value;}); cell(title);
      const parent = document.createElement('select'); choices(parent, editedPlan!.folders.filter(f=>f.id!==folder.id && f.parentId===null).map(f=>({id:f.id,path:f.title})), tr('容器下的一级目录'));
      parent.value = folder.parentId ?? ''; parent.disabled = !editable || folder.id===editedPlan!.fallbackId; parent.addEventListener('change',()=>{folder.parentId=parent.value||null;}); cell(parent);
      const target = document.createElement('select'); choices(target,editedPlan!.folders.filter(f=>f.id!==folder.id).map(f=>({id:f.id,path:f.title}))); target.value=editedPlan!.fallbackId; target.disabled=!editable || folder.id===editedPlan!.fallbackId; target.setAttribute('aria-label',folder.id+tr(' 删除或合并去向')); cell(target);
      const tools = document.createElement('div'); tools.className='actions';
      for (const merge of [true,false]) {
        const label = merge ? tr('合并') : tr('删除');
        const action = document.createElement('button'); action.type='button'; action.className='secondary'; action.textContent=label; action.disabled=!editable || folder.id===editedPlan!.fallbackId;
        action.addEventListener('click',()=>safely(async()=>{
          const descendants = new Set([folder.id]); for(const item of editedPlan!.folders) if(item.parentId===folder.id)descendants.add(item.id);
          if(descendants.has(target.value)) {status(tr('去向必须位于被移除目录之外。'),'error');return;}
          const next = merge ? mergeLibraryPlan(editedPlan!,folder.id,target.value) : { ...editedPlan!, folders: editedPlan!.folders.filter(f=>!descendants.has(f.id)) };
          if(!confirm(label+tr('该目录及其子目录？去向：')+target.selectedOptions[0]?.textContent+tr('。旧分类会清空，全部书签重新分析。')))return;
          editedPlan=next; drawDraft();
        })); tools.append(action);
      }
      cell(tools); fragment.append(row);
    }
    el('draft-rows').replaceChildren(fragment);
  };
  const names: Record<OrganizeTask['phase'], string> = { taxonomy: tr('生成目录草案'), draft: tr('等待调整目录草案'), backup: tr('等待 HTML 备份'), analysis: tr('AI 分析'), preview: tr('等待确认预览'), apply: tr('原地移动'), done: tr('任务结束'), undo: tr('撤销中'), undone: tr('已撤销') };
  const setTaskOptions = async (id?: string): Promise<void> => {
    const fresh = await api<State>('GET_STATE');
    choices(select('task-select'), fresh.tasks.map(t => ({ id: t.id, path: new Date(t.createdAt).toLocaleString() + ' · ' + tr(names[t.phase]) })), tr('选择任务'));
    if (id) select('task-select').value = id;
    el('stats').textContent = stats(fresh.stats);
  };
  const pathFor = (id: string): string => {
    if (task?.library?.plan?.folders.some(f=>f.id===id)) {
      const byId = new Map(task.library.plan.folders.map(f=>[f.id,f])); const f=byId.get(id)!;
      return tr('[新建] ') + task.library.containerTitle + ' / ' + (f.parentId ? byId.get(f.parentId)!.title+' / ' : '') + f.title;
    }
    const parts: string[] = []; let current = positions.find(p => p.id === id), depth = 0;
    while (current && current.parentId !== null && depth++ < 128) { parts.unshift(current.title); current = positions.find(p => p.id === current!.parentId); }
    return parts.join(' / ');
  };
  const render = (): void => {
    const t = task;
    button('start').disabled = Boolean(t && !['done', 'undone'].includes(t.phase));
    for (const id of ['pause', 'resume', 'apply', 'undo', 'discard']) button(id).disabled = !t;
    if (!t) { el('task-info').textContent = tr('暂无任务'); button('creation-retry').hidden=true; return; }
    el('library-flow').hidden=!t.library;
    button('creation-retry').hidden=!t.library?.preCreateIntent;
    select('mode').disabled=!['done','undone'].includes(t.phase);
    input('source-web').checked=t.source==='web';input('source-api').checked=t.source!=='web';
    input('source-web').disabled=select('mode').disabled;input('source-api').disabled=select('mode').disabled;
    if(t.library) select('mode').value='A';
    const total = t.batches.reduce((n, b) => n + b.ids.length, 0), analyzed = t.batches.filter(b => b.state === 'done').reduce((n, b) => n + b.ids.length, 0);
    el('task-info').textContent = tr(names[t.phase]) + ' · ' + tr(t.status) + tr(' · 已分析 ') + analyzed + '/' + total + tr(' · 已移动 ') + t.applied.length + (t.error ? '\n' + localizeError(t.error) : '');
    el<HTMLProgressElement>('progress').value = t.phase === 'analysis' ? analyzed / total * 100 : t.phase === 'apply' ? t.cursor / Math.max(1, t.moves.length) * 100 : t.phase === 'undo' ? (t.applied.length - 1 - t.undoCursor) / Math.max(1, t.applied.length) * 100 : ['preview', 'done', 'undone'].includes(t.phase) ? 100 : 0;
    button('pause').disabled = !['taxonomy', 'analysis', 'apply', 'undo'].includes(t.phase) || t.status !== 'active';
    button('resume').disabled = !['taxonomy', 'backup', 'analysis', 'apply', 'undo'].includes(t.phase) || t.source==='web' && ['taxonomy','analysis'].includes(t.phase);
    button('apply').disabled = t.phase !== 'preview';
    button('undo').disabled = !(t.applied.length || t.library?.createdFolders.length || t.library?.preCreateIntent) || t.phase === 'undone' || t.phase === 'undo';
    button('discard').disabled = Boolean(t.applied.length || t.intent || t.library?.createdFolders.length || t.library?.preCreateIntent || ['done', 'undone'].includes(t.phase));
    const fragment = document.createDocumentFragment();
    for (const m of t.moves.slice(page * 100, (page + 1) * 100)) {
      const row = document.createElement('tr');
      const title = positions.find(p => p.id === m.bookmarkId)?.title ?? m.bookmarkId;
      const done = t.applied.some(record => record.id === m.bookmarkId);
      const reason = m.fallbackReason === null ? tr('采纳建议') : m.fallbackReason === 'MODEL_AMBIGUOUS' ? tr('模型标记模糊') : m.fallbackReason === 'SCORE_BELOW_CLASSIFY' ? tr('低于分类门槛') : m.fallbackReason === 'MODEL_CHOSE_REVIEW' ? tr('模型选择待核对') : tr('未记录');
      for (const value of [title, pathFor(m.sourceParentId), m.recommendedFolderId ? pathFor(m.recommendedFolderId) : tr('未记录'), pathFor(m.targetFolderId), m.confidence.toFixed(2), reason, m.fallback ? tr('兜底') : t.phase === 'undone' ? tr('已撤销') : done ? tr('已移动') : m.sourceParentId === m.targetFolderId ? tr('保持原位') : tr('待移动')]) {
        const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
      }
      fragment.append(row);
    }
    el('preview').replaceChildren(fragment);
    if(t.library) el('task-info').textContent += tr('\n已提炼 ') + t.library.themeCursor + '/' + t.batches.length + tr(' 批主题 · 已建目录 ') + t.library.createdFolders.length + (t.phase==='undo' ? tr(' · 回滚阶段 ')+tr(t.library.rollbackStage) : '') + (t.library.rollbackReport.length ? '\n'+t.library.rollbackReport.map(localizeNotice).join('\n') : '');
    drawDraft();
    el('page-info').textContent = (page + 1) + ' / ' + Math.max(1, Math.ceil(t.moves.length / 100));
    button('previous').disabled = page === 0; button('next').disabled = (page + 1) * 100 >= t.moves.length;
  };
  const loadTask = async (id: string): Promise<void> => {
    const view = await api<TaskView>('TASK_GET', { id }); task = view.task; positions = view.positions; editedPlan = task.library?.plan ? structuredClone(task.library.plan) : null; render(); await refreshWeb();
  };
  const run = async (): Promise<void> => {
    const runId = ++generation;
    while (task && runId === generation && task.status === 'active' && ['taxonomy', 'backup', 'analysis', 'apply', 'undo'].includes(task.phase)) {
      if (task.phase === 'analysis' || task.phase === 'taxonomy') {
        const pending = task.phase==='taxonomy' ? task.batches.slice(task.library!.themeCursor,task.library!.themeCursor+1) : task.batches.filter(b => b.state === 'pending');
        const when = pending.length ? Math.min(...pending.map(b => b.retryAt)) : 0;
        if (when > Date.now()) { status(tr('等待限流 / 失败退避，最早重试：') + new Date(when).toLocaleTimeString()); await new Promise(resolve => setTimeout(resolve, Math.min(when - Date.now(), 1000))); continue; }
      }
      const id = task.id;
      try { await api<OrganizeTask>('TASK_STEP', { id }); await loadTask(id); }
      catch (e) { await loadTask(id); status(message(e)); return; }
    }
    if (task?.phase === 'preview') status(tr('分析完成。请检查预览，再点击“确认按预览移动”。'));
    else if (task?.phase === 'done') status(tr('任务结束。移动保持原节点和添加时间；可在没有后续变更时撤销。'));
    else if (task?.phase === 'undone') status(tr('已撤销，位置和整体结构已与原始快照核对一致。'));
    if (task) await setTaskOptions(task.id);
  };
  const download = async (html: string, id: string): Promise<void> => {
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    try {
      const downloadId = await chrome.downloads.download({ url, filename: 'AI-Bookmark-Backups/bookmarks-' + id + '.html', saveAs: false, conflictAction: 'uniquify' });
      await api('TASK_DOWNLOAD', { id, downloadId }); status(tr('正在确认 HTML 物理备份下载完成…'));
      await waitForDownload(downloadId);
    } finally { URL.revokeObjectURL(url); }
    await loadTask(id);
  };
  button('start').addEventListener('click', () => safely(async () => {
    if (!input('batch-consent').checked) throw new Error(tr('请先确认发送范围和备份说明。'));
    const grant = chrome.permissions.request({ permissions: ['downloads'] });
    button('start').disabled = true;
    try {
      if (!await grant) throw new Error(tr('下载权限未授权，未开始任务。'));
      const scope: Scope = { kind: select('scope').value as Scope['kind'] };
      if (select('scope-root').value) scope.rootFolderId = select('scope-root').value;
      if (scope.kind === 'recent') {
        const days = select('days').value;
        scope.since = days === 'custom' ? new Date(input('since').value).getTime() : Date.now() - Number(days) * 86400_000;
        scope.until = days === 'custom' ? new Date(input('until').value).getTime() : Date.now();
        if (!Number.isFinite(scope.since) || !Number.isFinite(scope.until) || scope.since > scope.until) throw new Error(tr('请填写有效的起止时间。'));
      }
      status(tr('正在生成整理前快照…'));
      const started = await api<{ task: OrganizeTask; html: string }>('TASK_START', { scope, consent: true, mode: select('mode').value, parentId:select('library-parent').value, containerTitle:input('library-title').value, source:input('source-web').checked?'web':'api', locale:getLanguage() });
      await setTaskOptions(started.task.id); await loadTask(started.task.id); page = 0;
      if(!started.task.library && started.task.source!=='web') await download(started.html, started.task.id); await run();
    } finally { render(); }
  }));
  button('pause').addEventListener('click', () => safely(async () => { generation++; if (task) { await api('TASK_PAUSE', { id: task.id }); await loadTask(task.id); status(tr('已暂停；不会派发新批次。')); } }));
  button('resume').addEventListener('click', () => safely(async () => {
    if (!task) return;
    const id = task.id;
    if (task.phase === 'backup') {
      const grant = chrome.permissions.request({ permissions: ['downloads'] });
      if (!await grant) throw new Error(tr('请授权备份下载。'));
      await download(await api<string>('TASK_HTML', { id }), id);
    }
    await api('TASK_RESUME', { id }); await loadTask(id); await run();
  }));
  button('apply').addEventListener('click', () => safely(async () => {
    if (!task || !confirm(tr('确认按当前预览原地移动？现有目录结构不会改变。'))) return;
    const id = task.id;
    if((task.library || task.source==='web') && !await chrome.permissions.request({permissions:['downloads']})) throw new Error(tr('需要下载权限完成物理备份。'));
    await api('TASK_APPLY', { id }); await loadTask(id);
    if(task.phase==='backup') await download(await api<string>('TASK_HTML',{id}),id);
    await run();
  }));
  button('undo').addEventListener('click', () => safely(async () => {
    if (!task || !confirm(tr('撤销该次整理？如有后续修改，系统会停止而不覆盖。'))) return;
    generation++; await api('TASK_UNDO', { id: task.id }); await loadTask(task.id); await run();
  }));
  button('discard').addEventListener('click', () => safely(async () => {
    if (!task || !confirm(tr('结束未移动的任务？之后可以开始新任务。'))) return;
    generation++; await api('TASK_DISCARD', { id: task.id }); await loadTask(task.id); await setTaskOptions(task.id);
  }));
  select('task-select').addEventListener('change', () => safely(async () => { generation++; page = 0; if (select('task-select').value) await loadTask(select('task-select').value); }));
  button('previous').addEventListener('click', () => { page = Math.max(0, page - 1); render(); });
  button('next').addEventListener('click', () => { page++; render(); });
  button('draft-add').addEventListener('click',()=>{
    if(!editedPlan || task?.phase!=='draft')return;
    let index=1;while(editedPlan.folders.some(f=>f.id==='f'+index))index++;
    editedPlan.folders.push({id:'f'+index,parentId:null,title:tr('新分类')});drawDraft();
  });
  for(const [id,type] of [['draft-save','LIBRARY_EDIT'],['draft-lock','LIBRARY_LOCK']] as const) button(id).addEventListener('click',()=>safely(async()=>{
    if(!task || !editedPlan)return;
    await api(type,{id:task.id,plan:editedPlan});await loadTask(task.id);await run();
  }));
  button('draft-reopen').addEventListener('click',()=>safely(async()=>{
    if(!task?.library?.plan || !confirm(tr('修改目录将清空已有映射，并重新分类。继续？')))return;
    generation++;await api('LIBRARY_EDIT',{id:task.id,plan:task.library.plan});await loadTask(task.id);
  }));
  button('creation-retry').addEventListener('click',()=>safely(async()=>{
    if(!task || !confirm(tr('仅在你已核对目标目录、确认该次创建没有发生，并恢复其他变化后使用。确认尚未创建？')))return;
    await api('LIBRARY_RETRY_CREATE',{id:task.id,confirm:true});await loadTask(task.id);
  }));
  onLanguageChanged(()=>{render();safely(async()=>{await setTaskOptions(task?.id);await refreshWeb();});});
  const latest = state.tasks[0];
  await setTaskOptions(latest?.id); if (latest) await loadTask(latest.id); else render();
  status(tr('先选择范围。将先备份、再分析和预览；确认后才移动。关闭页面后可回来继续。'));
}
void initializeLanguage().then(()=>{
const view = document.body.dataset.view;
if (view === 'options' || view === 'popup') void shortcutGuide();
safely(() => view === 'options' ? optionsPage() : view === 'organizer' ? organizerPage() : popupPage());
}).catch(e=>status(message(e),'error'));
