function el(tag, className, text) { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; }
function stateOf(ctx) { try { return ctx.app.getState() || {}; } catch { return {}; } }

export function activate(ctx) {
  let currentEditor = null;
  let selectedText = '';
  let panel = null;
  let bubble = null;
  let pinned = false;
  let hoverTimer = 0;
  let state = { selectedSource: 'personal', canUseShared: false, canUsePersonal: false, roomPresetName: '' };
  let lastResult = '';
  const conversation = [];
  const positionKey = `ling.ai-writing-assistant.position:${stateOf(ctx).userId || 'local'}`;
  let dragging = false;
  let moved = false;
  let dragStart = null;

  const dock = el('section', 'aiw-dock');
  dock.setAttribute('aria-label', 'AI 写作台');
  bubble = el('button', 'aiw-bubble', '✦');
  bubble.type = 'button'; bubble.title = 'AI 写作台'; bubble.setAttribute('aria-expanded', 'false');
  panel = el('div', 'aiw-panel'); panel.hidden = true;
  dock.append(bubble, panel); document.body.append(dock);

  function clampPosition(left, top) {
    const size = bubble.getBoundingClientRect();
    return { left: Math.max(8, Math.min(window.innerWidth - size.width - 8, left)), top: Math.max(8, Math.min(window.innerHeight - size.height - 8, top)) };
  }
  function applyPosition(position, save = false) {
    const next = clampPosition(Number(position?.left), Number(position?.top));
    if (!Number.isFinite(next.left) || !Number.isFinite(next.top)) return;
    dock.style.left = `${next.left}px`; dock.style.top = `${next.top}px`; dock.style.right = 'auto'; dock.style.bottom = 'auto';
    if (save) try { localStorage.setItem(positionKey, JSON.stringify(next)); } catch { /* optional preference */ }
  }
  function snapToEdge(save = true) {
    const rect = dock.getBoundingClientRect();
    const size = bubble.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - size.width - 8);
    const maxTop = Math.max(8, window.innerHeight - size.height - 8);
    const edge = rect.left + size.width / 2 < window.innerWidth / 2 ? 'left' : 'right';
    const left = edge === 'left' ? 8 : maxLeft;
    const top = Math.max(8, Math.min(maxTop, rect.top));
    dock.classList.remove('aiw-dragging');
    dock.dataset.edge = edge;
    dock.classList.remove('aiw-revealed');
    applyPosition({ left, top }, save);
  }
  function resetPosition() {
    dock.style.left = ''; dock.style.top = ''; dock.style.right = ''; dock.style.bottom = '';
    try { localStorage.removeItem(positionKey); } catch { /* optional preference */ }
  }
  try { const saved = JSON.parse(localStorage.getItem(positionKey) || 'null'); if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) { dock.dataset.edge = saved.left + bubble.getBoundingClientRect().width / 2 < window.innerWidth / 2 ? 'left' : 'right'; applyPosition(saved); } } catch { /* optional preference */ }

  function notify(message, type) { ctx.app.notify(message, type ? { type } : undefined); }
  function render() {
    panel.replaceChildren();
    const head = el('div', 'aiw-head'); head.append(el('strong', '', 'AI 写作台'));
    const close = el('button', 'aiw-icon', '收起'); close.type = 'button'; close.onclick = () => { pinned = false; closePanel(); }; head.append(close);
    panel.append(head);
    const row = el('div', 'aiw-row');
    const source = document.createElement('select'); source.className = 'aiw-select'; source.setAttribute('aria-label', '模型来源');
    [['personal','个人 API'],['room','书房共享 API']].forEach(([v,t]) => { const o = el('option','',t); o.value=v; source.append(o); });
    source.value = state.selectedSource; source.disabled = state.selectedSource === 'room' && !state.canUseShared && !state.canUsePersonal;
    row.append(source); panel.append(row);
    const chat = el('div','aiw-chat'); conversation.forEach(item=>{ const msg=el('div',`aiw-message aiw-${item.role}`,item.text); chat.append(msg); }); if (conversation.length) panel.append(chat);
    const task = document.createElement('textarea'); task.className='aiw-input'; task.rows=3; task.maxLength=12000; task.placeholder='告诉 AI 你想怎么处理，不限固定指令……'; task.setAttribute('aria-label','写作任务'); panel.append(task);
    const actions = el('div','aiw-actions'); const attach=el('button','aiw-chip',selectedText?'已带入选区':'带入当前选区'); attach.type='button'; attach.onclick=()=>{ if(!selectedText) return notify('请先在正文中选择一段文字。','error'); task.value=`请根据以下选区处理：\n${selectedText}\n\n`; task.focus(); }; actions.append(attach); panel.append(actions);
    const run=el('button','aiw-primary','发送消息'); run.type='button'; run.onclick=()=>generate(task.value, source.value); panel.append(run);
    const result=el('div','aiw-result'); result.hidden=!lastResult; result.textContent=lastResult; panel.append(result);
    if (lastResult) { const foot=el('div','aiw-actions'); const insert=el('button','aiw-secondary','插入正文'); insert.type='button'; insert.onclick=()=>{ if (currentEditor?.insertText) { currentEditor.insertText(lastResult); notify('已插入正文。'); } else notify('请先在章节编辑器中打开写作台。','error'); }; const replace=el('button','aiw-secondary','替换选区'); replace.type='button'; replace.onclick=()=>{ if (currentEditor?.replaceSelection) { currentEditor.replaceSelection(lastResult); notify('已替换选区。'); } else notify('当前没有可替换的选区。','error'); }; foot.append(insert,replace); panel.append(foot); }
    source.onchange=()=>{ state.selectedSource=source.value; };
  }
  async function refreshState() { try { state = { ...state, ...(await ctx.api.get('/state')) }; } catch {} }
  async function generate(prompt, source) { if (!prompt.trim()) return notify('请输入写作任务。','error'); const button=panel.querySelector('.aiw-primary'); if(button){button.disabled=true;button.textContent='思考中…';} conversation.push({role:'user',text:prompt.trim()}); try { const result=await ctx.api.post('/generate',{source,prompt,bookId:stateOf(ctx).activeBookId}); lastResult=result.text || ''; conversation.push({role:'assistant',text:lastResult}); render(); } catch(e) { conversation.push({role:'assistant',text:e.message || '生成失败。'}); render(); } }
  function openPanel(fix=false) { pinned = fix || pinned; clearTimeout(hoverTimer); panel.hidden=false; bubble.setAttribute('aria-expanded','true'); dock.classList.add('aiw-open','aiw-revealed'); render(); if (fix) panel.querySelector('.aiw-input')?.focus(); }
  function closePanel() { if (pinned) return; panel.hidden=true; bubble.setAttribute('aria-expanded','false'); dock.classList.remove('aiw-open'); if (!dragging) dock.classList.remove('aiw-revealed'); }
  bubble.addEventListener('pointerdown', event => { if (event.button !== 0) return; dragging = true; moved = false; dock.classList.add('aiw-dragging'); const rect = dock.getBoundingClientRect(); dragStart = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top }; bubble.setPointerCapture?.(event.pointerId); event.preventDefault(); });
  bubble.addEventListener('pointermove', event => { if (!dragging || !dragStart || event.pointerId !== dragStart.pointerId) return; const dx = event.clientX - dragStart.x, dy = event.clientY - dragStart.y; if (Math.abs(dx) + Math.abs(dy) < 4) return; moved = true; applyPosition({ left: dragStart.left + dx, top: dragStart.top + dy }); event.preventDefault(); });
  bubble.addEventListener('pointerup', event => { if (!dragging || !dragStart || event.pointerId !== dragStart.pointerId) return; dragging = false; if (moved) snapToEdge(true); dock.classList.remove('aiw-dragging'); dragStart = null; bubble.releasePointerCapture?.(event.pointerId); event.preventDefault(); });
  bubble.addEventListener('pointercancel', () => { dragging = false; dragStart = null; dock.classList.remove('aiw-dragging'); });
  bubble.addEventListener('mouseenter',()=>{ dock.classList.add('aiw-revealed'); openPanel(false); }); bubble.addEventListener('focus',()=>{ dock.classList.add('aiw-revealed'); openPanel(true); }); bubble.addEventListener('click',event=>{ if (!moved) openPanel(true); moved = false; }); bubble.addEventListener('dblclick', () => { resetPosition(); dock.removeAttribute('data-edge'); dock.classList.add('aiw-revealed'); notify('已恢复 AI 气泡默认位置。'); });
  dock.addEventListener('mouseleave',()=>{ if(!pinned) hoverTimer=setTimeout(closePanel,230); }); dock.addEventListener('mouseenter',()=>{ clearTimeout(hoverTimer); dock.classList.add('aiw-revealed'); });
  const onResize = () => { if (dock.style.left) applyPosition({ left: dock.getBoundingClientRect().left, top: dock.getBoundingClientRect().top }, true); };
  window.addEventListener('resize', onResize);
  const onKeydown = event=>{ if(event.key==='Escape' && !event.isComposing && !panel.hidden){ pinned=false; closePanel(); bubble.focus(); } };
  document.addEventListener('keydown', onKeydown);

  ctx.ui.addEditorMenu({ id:'aiw-selection', label:'AI 写作台', title:'用 AI 处理选中文字', docTypes:['plain','markdown','rich'], allowReadOnly:true, run({ text, editor }) { selectedText=text || ''; currentEditor=editor; openPanel(true); } });
  ctx.ui.addEditorAction({ id:'aiw-open', label:'AI 写作', title:'打开 AI 写作台', allowReadOnly:true, run({ editor }) { currentEditor=editor; openPanel(true); } });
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
  return () => { clearTimeout(hoverTimer); document.removeEventListener('keydown', onKeydown); window.removeEventListener('resize', onResize); dock.remove(); };
}
