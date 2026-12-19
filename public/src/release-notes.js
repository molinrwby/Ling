const ROOT = '/api/release-notes';
let nextDialogId = 0;

function showReleaseNotes({ doc, releases, lastConfirmedVersion, history, unavailable, onConfirm, onClose }) {
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const dialog = el('dialog', 'release-notes');
  const num = ++nextDialogId;
  const hero = el('header', 'release-notes__hero');
  const eyebrow = el('div', 'release-notes__eyebrow', '翎 · 更新公告');
  const heading = el('h2', 'release-notes__heading', history ? '更新记录' : '书房更新了');
  heading.id = `release-notes-title-${num}`;
  dialog.setAttribute('aria-labelledby', heading.id);
  const summary = el('p', 'release-notes__summary');
  summary.id = `release-notes-summary-${num}`;
  dialog.setAttribute('aria-describedby', summary.id);
  if (history) {
    summary.textContent = unavailable ? '暂时无法读取更新记录，请稍后再试。' : releases.length ? '按版本回看翎的正式更新。' : '暂无正式发布记录。';
  } else if (lastConfirmedVersion) {
    summary.append('自上次确认以来，共更新了 ', el('strong', '', `${releases.length} 个版本`), `：${lastConfirmedVersion} → ${releases[0].version}`);
  } else {
    summary.append('当前正式发布：', el('strong', '', releases[0].version));
  }
  hero.append(eyebrow, heading, summary);

  const content = el('div', 'release-notes__content');
  content.tabIndex = 0;
  content.setAttribute('role', 'region');
  content.setAttribute('aria-label', '版本内容');
  for (const { version, title, changes, publishedAt } of releases) {
    const section = el('section', 'release-notes__version');
    const label = el('h3', 'release-notes__version-title');
    label.append(el('span', 'release-notes__badge', version), doc.createTextNode(title));
    const date = el('time', 'release-notes__date', publishedAt.slice(0, 10));
    date.dateTime = publishedAt;
    const list = el('ul', 'release-notes__changes');
    for (const item of changes) {
      const row = el('li', 'release-notes__change');
      row.append(el('h4', '', item.title), el('p', '', item.description));
      list.append(row);
    }
    section.append(label, date, list);
    content.append(section);
  }
  const footer = el('footer', 'release-notes__footer');
  const hint = el('small', '', history ? '' : '以后可在「关于翎 → 更新记录」回看。');
  const action = el('button', 'release-notes__action', history ? '关闭' : '知道了');
  action.type = 'button';
  action.addEventListener('click', () => { dialog.close(); onConfirm?.(); });
  footer.append(hint, action);
  dialog.append(hero);
  if (releases.length) dialog.append(content);
  dialog.append(footer);

  const opener = doc.activeElement;
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose();
    if (opener?.isConnected && doc.activeElement === doc.body) opener.focus?.({ preventScroll: true });
  }, { once: true });
  doc.body.append(dialog);
  try {
    dialog.showModal();
    (releases.length ? content : action).focus({ preventScroll: true });
  } catch (error) {
    if (dialog.open) dialog.close();
    dialog.remove();
    throw error;
  }
  return () => { if (dialog.open) dialog.close(); };
}

// Host calls check() without awaiting it after entering a bookroom. Buttons can use openHistory().
export function createReleaseNotesController({ api, getAccountId, doc = globalThis.document, show = showReleaseNotes }) {
  let ticket = 0;
  let active = null;
  function reset() {
    ticket++;
    const previous = active;
    active = null;
    previous?.close?.();
  }
  async function open(history) {
    const accountId = getAccountId();
    if (active && active.accountId !== accountId) reset();
    if (!accountId || active) return false;
    const current = ++ticket;
    const isCurrent = () => current === ticket && getAccountId() === accountId;
    let data;
    try { data = await api.get(history ? ROOT : `${ROOT}/unread`); }
    catch { if (!history) return false; }
    if (!isCurrent() || (data?.accountId && data.accountId !== accountId)) return false;
    const unavailable = data?.accountId !== accountId || !Array.isArray(data?.releases);
    const releases = unavailable ? [] : data.releases;
    if (!history && !releases.length) return false;
    const entry = { accountId, close: null };
    active = entry;
    try {
      entry.close = show({
        doc, releases, lastConfirmedVersion: data?.lastConfirmedVersion, history, unavailable,
        onClose() { if (active === entry) active = null; },
        onConfirm: history ? undefined : async () => {
          if (!isCurrent()) return;
          try { await api.post(`${ROOT}/confirm`, { accountId, version: releases[0].version }); }
          catch { /* no persisted acknowledgement; it can be shown again next entry */ }
        },
      });
      return true;
    } catch {
      if (active === entry) active = null;
      return false;
    }
  }
  return { check: () => open(false), openHistory: () => open(true), reset };
}
