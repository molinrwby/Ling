const MAX_PROMPT = 12000;
const MAX_PRESET = 32768;
const DEFAULT_TIMEOUT_MS = 30000;

function fail(res, status, code, message) {
  res.statusCode = status;
  return { error: { code, message } };
}
function text(value, max = 2000) {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim().slice(0, max) : '';
}
function validUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.length > 0 && url.pathname.length < 500;
  } catch { return false; }
}
function actorRole(ctx, actor) {
  if (!actor?.id) return null;
  return actor.role || null;
}
function isOwner(ctx, actor, bookId) {
  const role = actorRole(ctx, actor);
  if (role === 'owner' || role === 'manager' || role === 'bookroom-manager') return true;
  try {
    const bookRole = bookId && ctx.core?.bookRole?.(actor, bookId);
    return bookRole === 'owner' || bookRole === 'manager' || bookRole === 'bookroom-manager';
  } catch { return false; }
}
function readConfig(ctx) {
  const value = ctx.storage.get('config', {});
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function sharedKey() {
  return typeof process.env.LING_AI_WRITING_SHARED_API_KEY === 'string'
    ? process.env.LING_AI_WRITING_SHARED_API_KEY.trim()
    : '';
}
function publicState(config, actor) {
  const shared = config.shared || {};
  const personal = config.personal || {};
  const canManageShared = isOwner(null, actor, null);
  const canUseShared = Boolean(shared.endpoint && shared.model && sharedKey()) && (shared.allowMembersUseShared !== false || canManageShared);
  return {
    canUseShared,
    canManageShared,
    canUsePersonal: Boolean(personal.endpoint && personal.model && personal.key),
    selectedSource: config.selectedSource === 'room' ? 'room' : 'personal',
    availableModels: [shared.model, personal.model].filter(Boolean),
    keyConfigured: { room: Boolean(sharedKey()), personal: Boolean(personal.key) },
    roomPresetName: shared.preset?.name || '',
    allowMembersUseShared: shared.allowMembersUseShared !== false
  };
}
function normalizePreset(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    if (value.length > MAX_PRESET) return null;
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (!value || value.version !== 1 || !text(value.name, 60) || !text(value.role, 2000)) return null;
  return { version: 1, name: text(value.name, 60), role: text(value.role, 2000), tone: text(value.tone, 2000), preferences: text(value.preferences, 2000) };
}
async function callModel({ endpoint, model, key, system, prompt }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetch(`${endpoint.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, temperature: 0.7, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] })
    });
    const raw = await response.text();
    if (!response.ok) throw new Error(`上游模型返回 HTTP ${response.status}`);
    if (raw.length > 200000) throw new Error('上游响应过大。');
    const data = JSON.parse(raw);
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new Error('上游模型没有返回可显示的文本。');
    return content.trim().slice(0, 30000);
  } finally { clearTimeout(timer); }
}

export function activate(ctx) {
  ctx.route('GET', '/state', async ({ actor }) => publicState(readConfig(ctx), actor));

  ctx.route('GET', '/me/config', async () => {
    const config = readConfig(ctx);
    return { selectedSource: config.selectedSource === 'room' ? 'room' : 'personal', personal: { endpoint: config.personal?.endpoint || '', model: config.personal?.model || '', keyConfigured: Boolean(config.personal?.key) } };
  });

  ctx.route('PATCH', '/me/config', async ({ body, res }) => {
    const endpoint = text(body?.endpoint, 500);
    const model = text(body?.model, 120);
    const config = readConfig(ctx);
    if (endpoint && !validUrl(endpoint)) return fail(res, 400, 'VALIDATION_ERROR', '个人 API 仅支持 HTTPS 地址。');
    if (!model || !endpoint) return fail(res, 400, 'VALIDATION_ERROR', '请填写个人 API 地址和模型名。');
    const personal = { endpoint, model, key: text(body?.apiKey, 500) || config.personal?.key || '' };
    if (!personal.key) return fail(res, 400, 'VALIDATION_ERROR', '请填写个人 API 密钥。');
    ctx.storage.set('config', { ...config, personal, selectedSource: body?.selectedSource === 'room' ? 'room' : 'personal' });
    return { ok: true, state: publicState({ ...config, personal }, null) };
  });

  ctx.route('PATCH', '/bookroom-config', async ({ actor, body, res }) => {
    if (!isOwner(ctx, actor, body?.bookId)) return fail(res, 403, 'FORBIDDEN', '只有书房主人或书房主理可以配置共享 API。');
    const endpoint = text(body?.endpoint, 500), model = text(body?.model, 120);
    if (!endpoint || !model || !validUrl(endpoint)) return fail(res, 400, 'VALIDATION_ERROR', '请填写有效的 HTTPS API 地址和模型名。');
    const preset = body?.preset ? normalizePreset(body.preset) : null;
    if (body?.preset && !preset) return fail(res, 400, 'VALIDATION_ERROR', '预设 JSON 不符合 v1 格式。');
    const config = readConfig(ctx);
    const shared = { ...config.shared, endpoint, model, allowMembersUseShared: body?.allowMembersUseShared !== false, ...(preset ? { preset } : {}) };
    if (!sharedKey()) return fail(res, 503, 'SECRET_NOT_CONFIGURED', '服务器尚未配置共享 API 密钥环境变量。');
    ctx.storage.set('config', { ...config, shared });
    return { ok: true, state: publicState({ ...config, shared }, actor) };
  });

  ctx.route('POST', '/generate', async ({ actor, body, res }) => {
    const config = readConfig(ctx);
    const source = body?.source === 'room' ? 'room' : 'personal';
    const prompt = text(body?.prompt, MAX_PROMPT);
    if (!prompt) return fail(res, 400, 'VALIDATION_ERROR', '请输入写作任务。');
    const selected = source === 'room' ? config.shared : config.personal;
    const key = source === 'room' ? sharedKey() : selected?.key;
    if (!selected?.endpoint || !selected?.model || !key) return fail(res, 400, 'NOT_CONFIGURED', source === 'room' ? '书房尚未配置共享 API。' : '请先配置个人 API。');
    if (source === 'room' && selected.allowMembersUseShared === false && !isOwner(ctx, actor, body?.bookId)) return fail(res, 403, 'SHARED_DISABLED', '书房主人或书房主理暂未开放共享 API。');
    const preset = source === 'room' ? selected.preset : null;
    const system = preset ? `${preset.role}\n${preset.tone}\n${preset.preferences}`.trim() : '你是温和、具体的中文写作助手。先给出可直接使用的结果，再用简短要点说明取舍。';
    try { return { source, model: selected.model, text: await callModel({ ...selected, key, system, prompt }) }; }
    catch (error) { return fail(res, error.name === 'AbortError' ? 504 : 502, 'UPSTREAM_ERROR', error.message || '上游模型请求失败。'); }
  });
}
