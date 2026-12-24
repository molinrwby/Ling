function el(tag, className, text) { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; }
function stateOf(ctx) { try { return ctx.app.getState() || {}; } catch { return {}; } }

export function activate(ctx) {
  let panel = null;
  let selectedText = '';
  let selectionEditor = null;
  let selectionChapter = null;
  let state = { selectedSource: 'personal', canUseShared: false, canUsePersonal: false, roomPresetName: '' };
  let lastResult = '';
  let busy = false;
  let draftPrompt = '';
  const conversation = [];

  function notify(message, type) { ctx.app.notify(message, type ? { type } : undefined); }
  function render() {
    if (!panel) return;
    panel.replaceChildren();
    const source = el('select', 'aiw-select');
    source.setAttribute('aria-label', '模型来源');
    for (const [value, label] of [['personal', '个人 API'], ['room', '书房共享 API']]) {
      const option = el('option', '', label);
      option.value = value;
      source.append(option);
    }
    source.value = state.selectedSource;
    source.onchange = () => { state.selectedSource = source.value; };
    panel.append(source);
    const chat = el('div', 'aiw-chat');
    for (const item of conversation) chat.append(el('div', 'aiw-message aiw-' + item.role, item.text));
    if (conversation.length) panel.append(chat);
    const task = el('textarea', 'aiw-input');
    task.rows = 3;
    task.maxLength = 12000;
    task.placeholder = '写下你的任务，例如调整语气或续写一段';
    task.value = draftPrompt;
    task.oninput = () => { draftPrompt = task.value; };
    task.setAttribute('aria-label', '写作任务');
    panel.append(task);
    if (selectedText && selectionChapter === stateOf(ctx).activeChapterId) {
      const attach = el('button', 'aiw-chip', '带入选中文字');
      attach.type = 'button';
      attach.onclick = () => {
        draftPrompt = task.value = '请根据以下选区处理：\n' + selectedText.slice(0, 11000) + '\n\n';
        task.focus();
      };
      panel.append(attach);
    }
    const run = el('button', 'aiw-primary', busy ? '思考中…' : '发送消息');
    run.type = 'button';
    run.disabled = busy;
    run.onclick = () => void generate(task.value, source.value);
    panel.append(run);
    if (!lastResult) return;
    const actions = el('div', 'aiw-actions');
    const current = stateOf(ctx);
    if (current.activeChapterId && current.access?.canWrite !== false) {
      const insert = el('button', 'aiw-secondary', '插入正文');
      insert.type = 'button';
      insert.onclick = () => {
        if (ctx.app.insertText(lastResult)) notify('已插入正文。');
        else notify('当前章节无法写入。', 'error');
      };
      actions.append(insert);
    }
    if (selectionEditor && selectedText && selectionChapter === current.activeChapterId && current.access?.canWrite !== false) {
      const replace = el('button', 'aiw-secondary', '替换选区');
      replace.type = 'button';
      replace.onclick = () => {
        if (selectionChapter !== stateOf(ctx).activeChapterId || ctx.app.getEditorSelectionText?.() !== selectedText) {
          notify('选中文字已改变，请重新选择。', 'error');
          return;
        }
        if (selectionEditor.replaceSelection(lastResult)) notify('已替换选区。');
        else notify('当前章节无法写入。', 'error');
      };
      actions.append(replace);
    }
    if (actions.childElementCount) panel.append(actions);
  }
  async function refreshState() {
    try { state = { ...state, ...(await ctx.api.get('/state')) }; } catch { /* model selection remains available */ }
  }
  async function generate(prompt, source) {
    if (!prompt.trim()) return notify('请输入写作任务。', 'error');
    if (busy) return;
    busy = true;
    draftPrompt = '';
    lastResult = '';
    conversation.push({ role: 'user', text: prompt.trim() });
    render();
    try {
      const result = await ctx.api.post('/generate', { source, prompt, bookId: stateOf(ctx).activeBookId });
      lastResult = result.text || '';
      conversation.push({ role: 'assistant', text: lastResult });
    } catch (error) {
      conversation.push({ role: 'assistant', text: error.message || '生成失败。' });
    } finally {
      busy = false;
      render();
    }
  }
  function mount(root) {
    const content = el('div', 'aiw-panel');
    root.append(content);
    panel = content;
    render();
    return () => { if (panel === content) panel = null; };
  }
  function open(text = '', editor = null) {
    selectedText = text;
    selectionEditor = editor;
    selectionChapter = stateOf(ctx).activeChapterId;
    ctx.ui.openPanel('writing');
    render();
    panel?.querySelector('.aiw-input')?.focus();
  }

  ctx.ui.addPanel({ id: 'writing', title: 'AI 写作台', description: '起草、续写或处理选中文字。', icon: '✦', inspectorId: 'writing', mount });
  ctx.ui.addInspectorPanel?.({ id: 'writing', title: 'AI 写作台', icon: '✦', mount });
  ctx.ui.addCommand?.({ id: 'open', title: '打开 AI 写作台', hint: '起草、续写或处理选中文字', keywords: ['AI', '写作辅助', '润色', '续写'], run: () => open() });
  ctx.ui.addEditorMenu({ id: 'aiw-selection', label: '用 AI 处理', title: '用 AI 处理选中文字', docTypes: ['plain', 'markdown', 'rich'], allowReadOnly: true,
    run({ text, editor }) { open(text || '', editor); }
  });
  ctx.ui.addSettingsPage({ id:'main', title:'AI 写作台设置', render(root) {
    root.replaceChildren();
    const note = el('p','aiw-settings-note','密钥只写入服务端，不会回填显示。书房共享配置仅书房主人可保存。'); root.append(note);
    const form = el('form','aiw-settings-form');
    const endpoint = el('input','aiw-setting-input'); endpoint.placeholder='个人 API HTTPS 地址'; endpoint.required=true;
    const model = el('input','aiw-setting-input'); model.placeholder='个人模型名'; model.required=true;
    const key = el('input','aiw-setting-input'); key.type='password'; key.placeholder='个人 API 密钥（留空保持不变）';
    const save = el('button','aiw-primary','保存个人 API'); save.type='submit';
    form.append(endpoint,model,key,save); root.append(form);
    ctx.api.get('/me/config').then(value=>{ endpoint.value=value?.personal?.endpoint||''; model.value=value?.personal?.model||''; }).catch(()=>{});
    form.onsubmit=async event=>{ event.preventDefault(); save.disabled=true; try { await ctx.api.patch('/me/config',{endpoint:endpoint.value,model:model.value,apiKey:key.value}); notify('个人 API 配置已保存。'); } catch(error) { notify(error.message||'保存失败。','error'); } finally { save.disabled=false; } };
    const divider = el('hr', 'aiw-settings-divider'); root.append(divider);
    root.append(el('h3', '', '书房共享模型'));
    root.append(el('p', 'aiw-settings-note', '按步骤配置：先在服务器环境变量中设置共享密钥，再在这里填写接口和模型。共享密钥不会在此页面输入或显示。'));
    const sharedForm = el('form','aiw-settings-form');
     const identity = stateOf(ctx); const roomId = identity.activeBookId || ''; const canManage = Boolean(state.canManageShared || ['owner','manager','bookroom-manager'].includes(identity.role));
    const sharedEndpoint = el('input','aiw-setting-input'); sharedEndpoint.placeholder='共享 API HTTPS 地址'; sharedEndpoint.required=true;
    const sharedModel = el('input','aiw-setting-input'); sharedModel.placeholder='共享模型名'; sharedModel.required=true;
    const preset = el('textarea','aiw-setting-input'); preset.rows=3; preset.placeholder='可选预设 JSON，例如 {"version":1,"name":"克制润色","role":"你是中文编辑"}';
    const allow = document.createElement('label'); allow.className='aiw-check'; const allowInput=document.createElement('input'); allowInput.type='checkbox'; allowInput.checked=true; allow.append(allowInput, document.createTextNode('允许书房成员使用共享模型'));
    const sharedSave = el('button','aiw-primary','保存共享模型设置'); sharedSave.type='submit';
     sharedForm.append(sharedEndpoint,sharedModel,preset,allow,sharedSave); const steps=el('ol','aiw-setup-steps'); ['在服务启动环境设置 LING_AI_WRITING_SHARED_API_KEY。','重启 ling.service 让密钥生效。','由书房主人或书房主理填写配置并保存。'].forEach(item=>steps.append(el('li','',item))); root.append(steps, sharedForm); if(!canManage){ [sharedEndpoint,sharedModel,preset,allowInput,sharedSave].forEach(control=>control.disabled=true); root.append(el('p','aiw-settings-note','当前身份只能查看共享模型设置；只有书房主人或书房主理可以修改。')); }
    sharedForm.onsubmit=async event=>{ event.preventDefault(); if(!roomId) return notify('请先打开一本书，再配置当前书房共享模型。','error'); sharedSave.disabled=true; try { const parsed=preset.value.trim()?JSON.parse(preset.value):undefined; await ctx.api.patch('/bookroom-config',{bookId:roomId,endpoint:sharedEndpoint.value,model:sharedModel.value,allowMembersUseShared:allowInput.checked,preset:parsed}); notify('共享模型设置已保存。'); await refreshState(); } catch(error) { notify(error.message||'共享模型保存失败，请检查预设 JSON。','error'); } finally { sharedSave.disabled=false; } };
  } });
  refreshState();
  return () => { panel = null; };
}
