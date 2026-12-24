function localDateKey() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatNumber(value) {
  return new Intl.NumberFormat('zh-CN').format(Math.max(0, Number(value) || 0));
}

function weekdayLabel(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(year, month - 1, day, 12, 0, 0);
  return ['日', '一', '二', '三', '四', '五', '六'][date.getDay()];
}

function prettyDate(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return `${month} 月 ${day} 日`;
}

export function activate(ctx) {
  let data = {
    date: localDateKey(),
    goal: 500,
    added: 0,
    recent: []
  };
  let statusRoot = null;
  let panelRoot = null;

  function progressPercent(added, goal) {
    if (!goal) return 0;
    return Math.min(100, Math.round((added / goal) * 100));
  }

  function renderStatus() {
    if (!statusRoot) return;
    const done = data.added >= data.goal;
    const progress = statusRoot.firstElementChild;
    progress.innerHTML = [
      `<span class="goal-pip${done ? ' is-done' : ''}"></span>`,
      `<span class="goal-status-text">今日 <strong>${formatNumber(data.added)}</strong> / ${formatNumber(data.goal)} 字${done ? ' · 已达成' : ''}</span>`
    ].join('');
  }

  function renderPanel() {
    if (!panelRoot) return;
    const percent = progressPercent(data.added, data.goal);
    const remaining = Math.max(0, data.goal - data.added);
    const recent = Array.isArray(data.recent) && data.recent.length ? data.recent : [];
    const maxRecent = Math.max(data.goal, ...recent.map((day) => day.added || 0), 1);
    const bars = recent.map((day) => {
      const height = day.added > 0 ? Math.max(4, Math.round((day.added / maxRecent) * 100)) : 0;
      const done = day.added >= data.goal;
      return [
        `<div class="goal-bar-col" title="${day.date}：${formatNumber(day.added)} 字">`,
        `<span class="goal-bar-value">${day.added > 0 ? formatNumber(day.added) : ''}</span>`,
        `<span class="goal-bar-track"><span class="goal-bar-fill${done ? ' is-done' : ''}" style="height:${height}%"></span></span>`,
        `<span class="goal-bar-label">${weekdayLabel(day.date)}</span>`,
        '</div>'
      ].join('');
    }).join('');

    panelRoot.innerHTML = [
      '<div class="goal-panel">',
      '  <div class="goal-head">',
      '    <div>',
      '      <div class="goal-date">今日 · ' + prettyDate(data.date) + '</div>',
      `      <div class="goal-numbers">${formatNumber(data.added)}<small> / ${formatNumber(data.goal)} 字</small></div>`,
      '    </div>',
      `    <div class="goal-percent${percent >= 100 ? ' is-done' : ''}">${percent}%</div>`,
      '  </div>',
      '  <div class="goal-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + percent + '" aria-label="今日写作目标进度">',
      '    <span class="goal-progress-fill' + (percent >= 100 ? ' is-done' : '') + '" style="width:' + percent + '%"></span>',
      '  </div>',
      '  <p class="goal-note">' + (remaining === 0
        ? '今日目标已达成，给自己留一点余韵。'
        : `离今天的目标还差 <strong>${formatNumber(remaining)}</strong> 字，慢慢写就好。`) + '</p>',
      '  <form class="goal-form">',
      '    <label for="goal-input">每日目标</label>',
      '    <div class="goal-form-row">',
      `      <input id="goal-input" name="goal" type="number" inputmode="numeric" min="1" max="100000" step="1" value="${data.goal}" required>`,
      '      <span>字 / 天</span>',
      '      <button type="submit" class="goal-save">保存目标</button>',
      '    </div>',
      '  </form>',
      '  <div class="goal-chart-wrap">',
      '    <div class="goal-chart-title"><span>最近七天</span><span>新增字数</span></div>',
      `    <div class="goal-chart">${bars || '<span class="goal-empty">还没有写作记录。</span>'}</div>`,
      '  </div>',
      '  <p class="goal-footnote">只统计保存时净增的字数；删除或改写不会倒扣今日进度。</p>',
      '</div>'
    ].join('');

    const form = panelRoot.querySelector('.goal-form');
    const input = panelRoot.querySelector('#goal-input');
    const button = panelRoot.querySelector('.goal-save');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const goal = Number(input.value);
      if (!Number.isInteger(goal) || goal < 1 || goal > 100000) {
        ctx.app.notify('每日目标请填写 1–100000 之间的整数。', { type: 'error' });
        input.focus();
        return;
      }
      button.disabled = true;
      button.textContent = '保存中…';
      try {
        const result = await ctx.api.put('/goal', { goal, date: localDateKey() });
        data = result;
        renderStatus();
        renderPanel();
        ctx.app.notify('每日目标已更新。', { type: 'success' });
      } catch (error) {
        ctx.app.notify(error.message || '保存目标失败，请稍后再试。', { type: 'error' });
        button.disabled = false;
        button.textContent = '保存目标';
      }
    });
  }

  async function refresh() {
    try {
      data = await ctx.api.get(`/progress?date=${localDateKey()}`);
      renderStatus();
      renderPanel();
    } catch (error) {
      ctx.app.notify('每日目标暂时无法读取，请稍后重试。', { type: 'error' });
    }
  }

  ctx.ui.addStatusItem({
    id: 'today',
    render(container) {
      statusRoot = container;
      const progress = document.createElement('button');
      progress.className = 'goal-status plugin-status-control';
      progress.type = 'button';
      progress.title = '查看每日目标';
      progress.onclick = () => ctx.ui.openPanel('goal');
      container.append(progress);
      renderStatus();
      refresh();
      return () => {
        if (statusRoot === container) statusRoot = null;
      };
    }
  });

  ctx.ui.addPanel({
    id: 'goal',
    title: '每日目标',
    description: '给自己一个温和的节奏：设定每日字数，查看最近七天的积累。',
    icon: 'target',
    mount(container) {
      panelRoot = container;
      renderPanel();
      refresh();
      return () => {
        if (panelRoot === container) panelRoot = null;
      };
    }
  });

  ctx.ui.addCommand({
    id: 'open-goal',
    title: '设置每日写作目标',
    hint: '每日目标',
    keywords: ['目标', '字数', '每日', '统计'],
    run() {
      ctx.ui.openPanel('goal');
    }
  });

  ctx.on('chapter:saved', () => {
    refresh();
  });

  refresh();
}
