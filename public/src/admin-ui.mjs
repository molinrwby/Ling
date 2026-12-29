export function createAdminUi({
  api,
  state,
  els,
  id,
  $,
  esc,
  busy,
  notify,
  getErrorMessage,
  fmtDateTime,
  bookroomRoleLabel,
  isAdmin,
  canManageBookroom,
  openModal,
  closeModal,
  confirmDialog,
  setModalError,
  formToObject,
  hardReloadLibrary
}) {
  async function openUserDispositionModal(user) {
    let data;
    try {
      data = await api.get(`/api/auth/users/${encodeURIComponent(user.id)}/book-disposition`);
    } catch (error) {
      notify(getErrorMessage(error), { type: 'error' });
      return;
    }
    const books = Array.isArray(data?.books) ? data.books : [];
    const recipients = Array.isArray(data?.recipients) ? data.recipients : [];
    const displayName = user.displayName || user.username || user.id;
    if (!books.length) {
      openModal({
        title: `书稿处置 · ${displayName}`,
        submitLabel: '返回用户管理',
        cancelLabel: '关闭',
        body: `<p>停用账号 <strong>@${esc(user.username || user.id)}</strong> 名下已没有书稿（含回收站）。</p><p class="hint-text">如需清理该账号，可返回「用户与角色」执行删除。</p>`,
        onSubmit: async () => { await openAdminModal('users'); return false; }
      });
      return;
    }
    const canTransfer = recipients.length > 0;
    const bookRows = books.map((book) => `<label class="disposition-book-row"><input type="checkbox" data-disposition-book value="${esc(book.id)}" checked><span class="disposition-book-meta"><strong>${esc(book.title || '未命名书籍')}${book.trashedAt ? ' <span class="role-pill">回收站</span>' : ''}</strong><small>协作者 ${Number(book.collaboratorCount || 0)} 人 · 更新于 ${esc(fmtDateTime(book.updatedAt))}</small></span></label>`).join('');
    const recipientOptions = recipients.map((r) => `<option value="${esc(r.id)}">${esc(r.displayName || r.username)} (@${esc(r.username)} · ${esc(bookroomRoleLabel(r.role))})</option>`).join('');
    openModal({
      title: `书稿处置 · ${displayName}`,
      wide: true,
      submitLabel: canTransfer ? '确认转让书主' : '返回用户管理',
      cancelLabel: '返回',
      body: `<form id="disposition-form" class="form-stack">
        <p class="hint-text">原书主 <strong>@${esc(user.username || user.id)}</strong> 名下共有 <strong>${books.length}</strong> 本书稿（含回收站）。此操作仅转让所有权，不会暴露正文、不会删除章节或历史、不会移出回收站，且会清除原书主的插件授权。</p>
        ${canTransfer ? `
        <label class="field-label">接收新书主<select name="targetUserId" required>${recipientOptions}</select></label>
        <label class="disposition-book-row"><input type="checkbox" name="transferAll" data-disposition-all><span>转让名下全部 ${books.length} 本书稿（含回收站）</span></label>
        <div class="plugin-access-chapters-head"><span data-disposition-count>已选 ${books.length} / ${books.length} 本</span><span class="plugin-access-chapter-btns"><button type="button" class="link-btn" data-disposition-select-all>全选</button><button type="button" class="link-btn" data-disposition-select-none>清空</button></span></div>
        <div class="disposition-book-list" data-disposition-list>${bookRows}</div>
        <label class="field-label">转让原因（1–160 字，将记入书房操作日志）<input name="reason" type="text" required maxlength="160" placeholder="例如：停用账号交接" autocomplete="off"></label>
        ` : '<div class="admin-warning">当前没有可接收书稿的活跃账号，无法执行转让。请先确保存在其他未停用成员。</div>'}
        <div class="form-error" hidden></div>
      </form>`,
      onSubmit: async () => {
        if (!canTransfer) { await openAdminModal('users'); return false; }
        setModalError('');
        const form = id('disposition-form');
        const targetUserId = form?.querySelector('[name="targetUserId"]')?.value || '';
        const transferAll = Boolean(form?.querySelector('[data-disposition-all]')?.checked);
        const reason = String(form?.querySelector('[name="reason"]')?.value || '').replace(/[\r\n]+/g, ' ').trim();
        const bookIds = [...els.modalBody.querySelectorAll('[data-disposition-book]:checked')].map((input) => input.value);
        if (!targetUserId) { setModalError('请选择接收书稿的新书主。'); return false; }
        if (!transferAll && !bookIds.length) { setModalError('请至少选择 1 本书稿，或勾选「转让名下全部书稿」。'); return false; }
        if (!reason || reason.length > 160) { setModalError('请填写 1–160 字的转让原因。'); return false; }
        const payload = transferAll ? { targetUserId, all: true, reason } : { targetUserId, bookIds, reason };
        try {
          const result = await api.post(`/api/auth/users/${encodeURIComponent(user.id)}/book-disposition`, payload);
          const count = Array.isArray(result?.transferredIds) ? result.transferredIds.length : (transferAll ? books.length : bookIds.length);
          const remaining = Number(result?.remainingCount || 0);
          notify(`已原子转让 ${count} 本书稿${remaining > 0 ? `，名下还剩 ${remaining} 本。` : '，名下已无书稿。'}`);
          if (remaining > 0) await openUserDispositionModal(user);
          else await openAdminModal('users');
          return false;
        } catch (error) {
          if (error?.status === 409) {
            notify('书稿归属已变化，正在刷新列表…', { type: 'error' });
            await openUserDispositionModal(user);
            return false;
          }
          throw error;
        }
      }
    });
    const syncCount = () => {
      const allChecked = Boolean(els.modalBody.querySelector('[data-disposition-all]')?.checked);
      const inputs = [...els.modalBody.querySelectorAll('[data-disposition-book]')];
      inputs.forEach((input) => { input.disabled = allChecked; });
      const count = allChecked ? books.length : inputs.filter((input) => input.checked).length;
      const badge = els.modalBody.querySelector('[data-disposition-count]');
      if (badge) badge.textContent = allChecked ? `已选全部 ${books.length} 本` : `已选 ${count} / ${books.length} 本`;
    };
    els.modalBody.onchange = (event) => {
      if (event.target.closest('[data-disposition-all]') || event.target.closest('[data-disposition-book]')) {
        syncCount();
        setModalError('');
      }
    };
    els.modalBody.onclick = (event) => {
      const allBtn = event.target.closest('[data-disposition-select-all]');
      const noneBtn = event.target.closest('[data-disposition-select-none]');
      if (!allBtn && !noneBtn) return;
      const allToggle = els.modalBody.querySelector('[data-disposition-all]');
      if (allToggle) allToggle.checked = false;
      els.modalBody.querySelectorAll('[data-disposition-book]').forEach((input) => { input.checked = Boolean(allBtn); input.disabled = false; });
      syncCount();
      setModalError('');
    };
  }

  async function openAdminModal(tab = 'users') {
    if (!isAdmin()) { notify('只有书房管理员可以打开管理面板。', { type: 'error' }); return; }
    const active = ['users', 'invites', 'backups', 'library'].includes(tab) ? tab : 'users'; const multi = state.authMode === 'multi';
    const manages = canManageBookroom();
    let users = [], invites = [], backups = [], registrations = [], resets = [], loadError = '';
    try {
      const [u, b] = await Promise.all([api.get('/api/auth/users'), api.get('/api/backups')]); users = u.users || []; backups = b.backups || []; state.extra.backupInfo = { autoIntervalMs: b.autoIntervalMs ?? (b.autoIntervalHours ? b.autoIntervalHours * 3600000 : 0), autoIntervalHours: b.autoIntervalHours, keepAuto: b.keepAuto, lastError: b.lastError || '', lastAutoAt: b.lastAutoAt || null, nextAutoAt: b.nextAutoAt || null };
      if (multi && active === 'invites') {
        const [i, r] = await Promise.all([api.get('/api/auth/invites'), api.get('/api/auth/registration-requests')]);
        invites = i.invites || []; registrations = r.requests || [];
      }
      if (multi && active === 'users') resets = (await api.get('/api/auth/password-resets')).requests || [];
    } catch (error) { loadError = getErrorMessage(error); }
    const userRows = users.map((user) => {
      const isSelf = user.id === state.user?.id;
      const canModify = multi && manages && !isSelf && user.role !== 'owner' && (user.role !== 'steward' || state.user?.role === 'owner');
      const roles = canModify ? ['member', 'admin', ...(state.user?.role === 'owner' ? ['steward'] : [])] : [user.role];
      const actions = canModify ? `<span class="admin-row-actions"><button type="button" class="btn btn-outline btn-sm" data-user-toggle="${esc(user.id)}" data-user-disabled="${user.disabled ? '0' : '1'}">${user.disabled ? '启用' : '停用'}</button>${user.disabled ? `<button type="button" class="btn btn-outline btn-sm" data-user-disposition="${esc(user.id)}">书稿处置…</button><button type="button" class="link-btn danger" data-user-delete="${esc(user.id)}">删除用户…</button>` : ''}</span>` : '';
      return `<div class="admin-row"><span class="user-avatar">${esc([...(user.displayName || user.username || '作')][0])}</span><div class="admin-row-main"><strong>${esc(user.displayName || user.username || '未命名')} ${isSelf ? '<small>（你）</small>' : ''}</strong><small>@${esc(user.username || '—')} · ${user.disabled ? '已停用' : '正常'} · 加入于 ${esc(fmtDateTime(user.createdAt))}</small></div><select data-user-role="${esc(user.id)}" aria-label="用户角色" ${canModify ? '' : 'disabled'}>${roles.map((role) => `<option value="${role}" ${user.role === role ? 'selected' : ''}>${esc(bookroomRoleLabel(role))}</option>`).join('')}</select>${actions}</div>`;
    }).join('') || '<p class="empty-line">还没有用户。</p>';
    const inviteRows = invites.map((invite) => `<div class="admin-row"><div class="admin-row-main"><strong><code class="invite-code">${esc(invite.code || invite.id)}</code></strong><small>角色：${invite.role === 'admin' ? '管理员' : '成员'} · 已用 ${invite.uses || 0}/${invite.maxUses || 1} · ${invite.revokedAt ? '已撤销' : invite.expiresAt ? `有效至 ${esc(fmtDateTime(invite.expiresAt))}` : '长期有效'}${invite.expired ? ' · 已过期' : ''}</small></div><button type="button" class="link-btn danger" data-invite-revoke="${esc(invite.id)}" ${invite.revokedAt ? 'disabled' : ''}>撤销</button></div>`).join('') || '<p class="empty-line">还没有邀请码。创建一个，发给信任的人。</p>';
    const backupRows = backups.map((backup) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc(backup.filename || backup.id)}</strong><small>${esc(backup.kind === 'auto' ? '自动备份' : backup.kind === 'pre-restore' ? '恢复前快照' : '手动备份')} · ${esc(fmtDateTime(backup.createdAt))} · ${(Number(backup.size ?? backup.sizeBytes ?? 0) / 1024).toFixed(1)} KB${backup.reason ? ` · ${esc(backup.reason)}` : ''}</small></div><span class="admin-row-actions"><a class="btn btn-outline btn-sm" href="/api/backups/${encodeURIComponent(backup.id)}/download" download>下载</a>${state.user?.role === 'owner' ? `<button type="button" class="btn btn-outline btn-sm" data-backup-verify="${esc(backup.id)}">检查备份</button><button type="button" class="btn btn-outline btn-sm" data-backup-restore="${esc(backup.id)}">恢复</button>` : ''}<button type="button" class="link-btn danger" data-backup-delete="${esc(backup.id)}">删除</button></span></div>`).join('') || '<p class="empty-line">还没有备份。点击「立即备份」保存一份完整快照。</p>';
    const tabs = `<div class="pref-tabs admin-tabs">${[['users', '用户与角色'], ['invites', '邀请与注册'], ['backups', '备份与恢复'], ['library', '整库导入导出']].map(([key, label]) => `<button type="button" role="tab" class="pref-tab ${active === key ? 'is-active' : ''}" data-admin-tab="${key}">${label}</button>`).join('')}</div>`;
    let pane = '';
    if (active === 'users') pane = `<div class="pref-section"><h3>书房成员</h3><p class="hint-text">${multi ? '只有主人可以任免书房主理。书房角色不改变任何书稿的所有权或协作权限。' : '当前为本地兼容模式：只有你一个本地作者。'}</p><div class="admin-list">${userRows}</div></div>${multi ? `<div class="pref-section"><h3>密码重置申请</h3><p class="hint-text">请通过原有可信联系方式核对申请人本人，再向本人索取核对码。批准后由申请人自己设置新密码。</p><div class="admin-list">${resets.map((r) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc(r.displayName || r.username)}</strong><small>@${esc(r.username)} · ${r.status === 'approved' ? '已批准' : '待审批'} · ${esc(fmtDateTime(r.createdAt))}</small></div>${r.status === 'pending' ? `<button class="btn btn-outline btn-sm" type="button" data-reset-approve="${esc(r.id)}">核对并批准</button>` : ''}<button class="link-btn danger" type="button" data-reset-reject="${esc(r.id)}">拒绝</button></div>`).join('') || '<p class="empty-line">暂无密码重置申请。</p>'}</div></div>` : ''}`;
    else if (active === 'invites') {
      const open = state.bootstrap?.registrationOpen !== false;
      const newInvite = state.extra.newInvite;
      pane = `<div class="pref-section"><h3>注册开关</h3><div class="admin-toggle-row"><div><strong>${open ? '允许凭邀请码注册' : '已暂停新注册'}</strong><p class="hint-text">即使关闭，已登录用户与已有邀请仍可使用；关闭后新账号注册会被拒绝。</p></div><button type="button" class="btn ${open ? 'btn-outline' : 'btn-primary'} btn-sm" data-admin-registration="${open ? 'close' : 'open'}">${open ? '暂停新注册' : '重新开放注册'}</button></div></div>
        <div class="pref-section"><h3>创建邀请码</h3><form id="invite-create-form" class="invite-form"><label class="field-label">角色<select name="role"><option value="member">成员（可被授予书稿权限）</option><option value="admin">管理员（可管理书房）</option></select></label><label class="field-label">最多使用次数<input name="maxUses" type="number" min="1" max="100" value="1"></label><label class="field-label">有效小时数<input name="expiresInHours" type="number" min="0.1" step="0.1" value="72"></label><button type="submit" class="btn btn-primary btn-sm">生成邀请码</button></form>${newInvite ? `<div class="invite-result"><strong>新邀请码已生成</strong><code class="invite-code">${esc(newInvite.code)}</code><span class="hint-text">只在这里完整显示一次，请复制并发送给对方；对方在登录页「用邀请码注册」输入。</span><button type="button" class="btn btn-outline btn-sm" data-invite-copy="${esc(newInvite.code)}">复制邀请码</button></div>` : ''}</div>
        ${multi ? `<div class="pref-section"><h3>无邀请码注册申请</h3><p class="hint-text">开启后，没有邀请码的人可提交申请，批准前不能登录。批准后获得普通成员账号。</p>${manages ? `<button class="btn btn-outline btn-sm" type="button" data-reg-settings>${state.bootstrap?.registrationApplicationsOpen ? '关闭无邀请码申请' : '开启无邀请码申请'}</button>` : ''}<div class="admin-list">${registrations.filter((r) => r.status === 'pending').map((r) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc(r.displayName || r.username)}</strong><small>@${esc(r.username)} · ${esc(fmtDateTime(r.createdAt))}</small></div><button class="btn btn-outline btn-sm" type="button" data-reg-id="${esc(r.id)}" data-reg-decision="approve">批准</button><button class="link-btn danger" type="button" data-reg-id="${esc(r.id)}" data-reg-decision="reject">拒绝</button></div>`).join('') || '<p class="empty-line">暂无待审批的注册申请。</p>'}</div></div>` : ''}
        <div class="pref-section"><h3>已有邀请</h3><div class="admin-list invite-scroll" tabindex="0" aria-label="已有邀请">${inviteRows}</div></div>`;
    } else if (active === 'backups') {
      const info = state.extra.backupInfo || {};
      const autoPolicy = !info.autoIntervalMs ? '自动定时备份已关闭。' : info.autoIntervalHours ? `自动备份间隔：每 ${info.autoIntervalHours} 小时，保留最近 ${info.keepAuto ?? '若干'} 份自动备份。` : `自动备份间隔：每 ${Math.round(info.autoIntervalMs / 1000)} 秒，保留最近 ${info.keepAuto ?? '若干'} 份自动备份。`;
      const autoState = info.autoIntervalMs ? `<p class="hint-text">自动备份状态：${info.lastAutoAt ? `上次成功 ${esc(fmtDateTime(info.lastAutoAt))}` : '尚无自动备份记录'}${info.nextAutoAt ? ` · 下次检查 ${esc(fmtDateTime(info.nextAutoAt))}` : ''}。只在书稿内容有变化时新增备份，内容未变会跳过。</p>` : '';
      pane = `<div class="pref-section"><div class="admin-head-row"><div><h3>完整备份</h3><p class="hint-text">每份备份包含书稿、历史、账号（密码哈希）、协作状态、插件数据与设置。${autoPolicy}</p>${autoState}</div><button type="button" class="btn btn-primary btn-sm" data-backup-now>立即备份</button></div>${info.lastError ? `<p class="error-text">上次自动备份失败：${esc(info.lastError)}</p>` : ''}<div class="admin-warning">恢复备份会替换当前全部数据，所有在线成员会重新载入书稿；恢复前系统会自动再保存一份当前快照。建议先下载一份备份到安全的位置。</div></div><div class="pref-section"><h3>备份记录</h3><div class="admin-list">${backupRows}</div></div>`;
    } else pane = `<div class="pref-section"><h3>导出整库</h3><p class="hint-text">导出为一本可迁移的 JSON 文件，包含书稿、章节、历史快照、大纲与标签（不包含账号密码与插件数据）。适合迁移到另一台服务器或做离线留档。</p><a class="btn btn-outline btn-sm" href="/api/library/export" download>下载整库 JSON</a></div><div class="pref-section"><h3>导入整库</h3><p class="hint-text">导入会把文件里的书稿加入当前书房，并为同名书籍自动加「（导入）」后缀，不会覆盖已有书稿。请只导入你自己信任的 JSON。</p><button type="button" class="btn btn-primary btn-sm" data-library-import>选择 JSON 文件并导入</button></div>`;
    openModal({ title: '书房管理', wide: true, hideActions: true, body: `<div class="admin-shell">${tabs}<div class="admin-pane">${loadError ? `<p class="error-text">${esc(loadError)}</p>` : ''}${pane}</div></div>` });
    els.modalBody.onclick = async (event) => {
      const tabBtn = event.target.closest('[data-admin-tab]'); if (tabBtn) { openAdminModal(tabBtn.dataset.adminTab); return; }
      const dispositionBtn = event.target.closest('[data-user-disposition]');
      if (dispositionBtn) {
        const user = users.find((entry) => entry.id === dispositionBtn.dataset.userDisposition);
        if (user?.disabled) await openUserDispositionModal(user);
        return;
      }
      const deleteUserBtn = event.target.closest('[data-user-delete]');
      if (deleteUserBtn) {
        const user = users.find((entry) => entry.id === deleteUserBtn.dataset.userDelete);
        if (!user?.disabled) return;
        confirmDialog({
          title: '永久删除用户', confirmLabel: '删除用户',
          message: `确定删除 @${user.username} 吗？账号和登录记录将被删除，此操作无法撤销。书稿与协作历史会保留；如果该用户仍拥有书稿，需先转让书主。`,
          onConfirm: async () => {
            await api.delete(`/api/auth/users/${encodeURIComponent(user.id)}`);
            notify('用户已删除。');
            await openAdminModal('users');
          }
        });
        return;
      }
      const regSetting = event.target.closest('[data-reg-settings]');
      if (regSetting) {
        busy(regSetting, true);
        try { const { registrationApplicationsOpen } = await api.put('/api/auth/registration-requests/settings', { open: !state.bootstrap?.registrationApplicationsOpen }); state.bootstrap = { ...state.bootstrap, registrationApplicationsOpen }; await openAdminModal('invites'); }
        catch (error) { notify(getErrorMessage(error), { type: 'error' }); } finally { busy(regSetting, false); }
        return;
      }
      const regDecision = event.target.closest('[data-reg-decision]');
      if (regDecision) {
        busy(regDecision, true);
        try { await api.patch(`/api/auth/registration-requests/${encodeURIComponent(regDecision.dataset.regId)}`, { decision: regDecision.dataset.regDecision }); await openAdminModal('invites'); }
        catch (error) { notify(getErrorMessage(error), { type: 'error' }); } finally { busy(regDecision, false); }
        return;
      }
      const resetApprove = event.target.closest('[data-reset-approve]');
      const resetReject = event.target.closest('[data-reset-reject]');
      if (resetApprove || resetReject) {
        const approving = Boolean(resetApprove);
        const resetId = resetApprove?.dataset.resetApprove || resetReject.dataset.resetReject;
        openModal({ title: approving ? '核对密码重置申请' : '拒绝密码重置申请', submitLabel: approving ? '批准重置' : '拒绝申请', body: `${approving ? `<form id="reset-approval-form" class="form-stack"><small>申请编号：${esc(resetId)}</small><label class="field-label">申请人提供的核对码<input name="verificationCode" required maxlength="16" autocomplete="off" spellcheck="false"></label><label><input name="identityVerified" required type="checkbox"> 我已通过原有可信联系方式确认是账号本人</label></form>` : '<p>拒绝后，此申请不能用来设置新密码。</p>'}<div class="form-error" hidden></div>`, onSubmit: async () => {
          const form = id('reset-approval-form');
          if (approving && !form?.reportValidity()) return false;
          const values = approving ? new FormData(form) : null;
          await api.patch(`/api/auth/password-resets/${encodeURIComponent(resetId)}`, approving ? { decision: 'approve', verificationCode: values.get('verificationCode'), identityVerified: values.has('identityVerified') } : { decision: 'reject' });
          await openAdminModal('users'); return false;
        } });
        return;
      }
      const regBtn = event.target.closest('[data-admin-registration]'); if (regBtn) { try { const next = regBtn.dataset.adminRegistration === 'open'; const result = await api.put('/api/auth/registration', { open: next }); state.bootstrap = { ...(state.bootstrap || {}), registrationOpen: result.registrationOpen ?? result.open ?? next }; notify(next ? '已开放邀请码注册。' : '已暂停新注册。'); openAdminModal('invites'); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); } return; }
      const revokeBtn = event.target.closest('[data-invite-revoke]'); if (revokeBtn) { try { await api.delete(`/api/auth/invites/${encodeURIComponent(revokeBtn.dataset.inviteRevoke)}`); notify('邀请码已撤销。'); openAdminModal('invites'); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); } return; }
      const copyBtn = event.target.closest('[data-invite-copy]'); if (copyBtn) { try { await navigator.clipboard.writeText(copyBtn.dataset.inviteCopy); notify('邀请码已复制。'); } catch { notify('复制失败，请手动选中邀请码复制。', { type: 'error' }); } return; }
      const backupNow = event.target.closest('[data-backup-now]'); if (backupNow) { busy(backupNow, true); try { const result = await api.post('/api/backups', { reason: 'manual' }); state.extra.newInvite = null; notify(`已创建备份${result.backup?.filename ? `：${result.backup.filename}` : ''}。`); await openAdminModal('backups'); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); busy(backupNow, false); } return; }
      const backupVerify = event.target.closest('[data-backup-verify]');
      if (backupVerify) {
        busy(backupVerify, true);
        try {
          const result = await api.post(`/api/backups/${encodeURIComponent(backupVerify.dataset.backupVerify)}/verify`, {});
          notify(`备份检查通过：${result.fileCount} 个文件，未执行恢复。`, { type: 'success' });
        } catch (error) {
          notify(`备份检查未通过：${getErrorMessage(error)}`, { type: 'error' });
        } finally { busy(backupVerify, false); }
        return;
      }
      const backupDelete = event.target.closest('[data-backup-delete]'); if (backupDelete) { confirmDialog({ title: '删除备份', message: '删除后这份备份无法恢复；现有书稿不会受影响。', confirmLabel: '删除备份', onConfirm: async () => { await api.delete(`/api/backups/${encodeURIComponent(backupDelete.dataset.backupDelete)}`); notify('备份已删除。'); openAdminModal('backups'); return false; } }); return; }
      const backupRestore = event.target.closest('[data-backup-restore]'); if (backupRestore) { confirmDialog({ title: '从备份恢复全部数据', message: '这会用所选备份替换服务器当前的全部书稿、历史与设置，所有在线成员都会重新载入。恢复前会自动为当前状态再保存一份快照。确定继续吗？', confirmLabel: '恢复这份备份', onConfirm: async () => { notify('正在恢复备份，请稍候…', { type: 'info' }); try { await api.post(`/api/backups/${encodeURIComponent(backupRestore.dataset.backupRestore)}/restore`, {}); closeModal(); notify('备份已恢复，正在重新载入书稿…'); await hardReloadLibrary({ reloadPreferences: true }); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); } return false; } }); return; }
      if (event.target.closest('[data-library-import]')) { closeModal(); els.fileInput.value = ''; els.fileInput.click(); }
    };
    els.modalBody.onchange = async (event) => {
      const roleSelect = event.target.closest('[data-user-role]'); if (roleSelect) { try { await api.patch(`/api/auth/users/${encodeURIComponent(roleSelect.dataset.userRole)}`, { role: roleSelect.value }); notify('用户角色已更新。'); await openAdminModal('users'); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); await openAdminModal('users'); } }
    };
    els.modalBody.onsubmit = async (event) => {
      if (event.target.id !== 'invite-create-form') return; event.preventDefault(); const form = event.target; const button = $('button[type=submit]', form); busy(button, true);
      try { const data = formToObject(form); const result = await api.post('/api/auth/invites', { role: data.role, maxUses: Number(data.maxUses), expiresInHours: Number(data.expiresInHours) }); state.extra.newInvite = result.invite; notify('邀请码已生成。'); await openAdminModal('invites'); }
      catch (error) { notify(getErrorMessage(error), { type: 'error' }); busy(button, false); }
    };
    els.modalBody.querySelectorAll('[data-user-toggle]').forEach((button) => button.addEventListener('click', async () => { busy(button, true); try { await api.patch(`/api/auth/users/${encodeURIComponent(button.dataset.userToggle)}`, { disabled: button.dataset.userDisabled === '1' }); notify(button.dataset.userDisabled === '1' ? '用户已停用。' : '用户已重新启用。'); await openAdminModal('users'); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); busy(button, false); } }));
  }

  return { openAdminModal, openUserDispositionModal };
}
