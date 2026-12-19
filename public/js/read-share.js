const token = location.hash.slice(1);
const form = document.getElementById('share-password');
const status = document.getElementById('share-status');
async function open(password) {
  if (!/^[a-f0-9]{64}$/.test(token)) { status.textContent = '分享地址无效。'; return; }
  try {
    const response = await fetch('/api/read-share', { method: 'POST', credentials: 'omit', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }) });
    const result = await response.json();
    if (!response.ok) {
      status.textContent = result.error?.message || '暂时无法打开分享。';
      form.hidden = ![403, 429].includes(response.status);
      return;
    }
    form.hidden = true;
    status.textContent = '只读快照 · 不跟随原稿更新';
    document.getElementById('share-title').textContent = result.title;
    document.getElementById('share-content').textContent = result.content;
  } catch { status.textContent = '暂时无法连接服务器，请刷新重试。'; }
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  try { await open(form.elements.password.value); }
  finally { form.reset(); button.disabled = false; }
});
void open('');
