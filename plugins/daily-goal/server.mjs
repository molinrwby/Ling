function dateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isDateKey(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function lastSevenDays(endDate) {
  const [year, month, day] = endDate.split('-').map(Number);
  const base = new Date(year, month - 1, day, 12, 0, 0);
  const days = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(base);
    date.setDate(base.getDate() - offset);
    days.push(dateKey(date));
  }
  return days;
}

function normalizeGoal(value) {
  return Number.isInteger(value) && value >= 1 && value <= 100000 ? value : null;
}

export function activate(ctx) {
  const calculateProgress = (date) => {
    const goal = normalizeGoal(ctx.storage.get('goal', 500)) ?? 500;
    const days = ctx.storage.get('days', {});
    const safeDays = days && typeof days === 'object' && !Array.isArray(days) ? days : {};
    return {
      date,
      goal,
      added: Number(safeDays[date]) || 0,
      recent: lastSevenDays(date).map((key) => ({ date: key, added: Number(safeDays[key]) || 0 }))
    };
  };

  ctx.route('GET', '/progress', async ({ query }) => {
    const date = isDateKey(query.date) ? query.date : dateKey();
    return calculateProgress(date);
  });

  ctx.route('PUT', '/goal', async ({ body, res }) => {
    const goal = normalizeGoal(body && body.goal);
    if (goal === null) {
      res.statusCode = 400;
      return { error: { code: 'VALIDATION_ERROR', message: '每日目标必须是 1–100000 之间的整数' } };
    }
    ctx.storage.set('goal', goal);
    const date = isDateKey(body.date) ? body.date : dateKey();
    return calculateProgress(date);
  });

  ctx.on('chapter.saved', async ({ delta }) => {
    if (!delta || delta.words <= 0) return;
    const today = dateKey();
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - 60);
    const cutoff = dateKey(cutoffDate);

    ctx.storage.update('days', (current) => {
      const next = current && typeof current === 'object' && !Array.isArray(current) ? { ...current } : {};
      next[today] = (Number(next[today]) || 0) + delta.words;
      for (const key of Object.keys(next)) {
        if (key < cutoff) delete next[key];
      }
      return next;
    }, {});
  });
}
