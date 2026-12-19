export class ApiError extends Error {
  constructor(message, { status = 0, code = 'UNKNOWN', details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(path, { method = 'GET', body, headers = {}, signal } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal
    });
  } catch (error) {
    if (error && error.name === 'AbortError') throw error;
    throw new ApiError('无法连接到本地服务，请确认翎仍在运行。', { code: 'NETWORK_ERROR' });
  }

  let payload = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const info = payload && payload.error ? payload.error : {};
    throw new ApiError(info.message || `请求失败（${response.status}）`, {
      status: response.status,
      code: info.code || 'HTTP_ERROR',
      details: info.details || null
    });
  }
  return payload;
}

export const api = {
  get: (path, options = {}) => request(path, { ...options, method: 'GET' }),
  post: (path, body = {}, options = {}) => request(path, { ...options, method: 'POST', body }),
  put: (path, body = {}, options = {}) => request(path, { ...options, method: 'PUT', body }),
  patch: (path, body = {}, options = {}) => request(path, { ...options, method: 'PATCH', body }),
  delete: (path, options = {}) => request(path, { ...options, method: 'DELETE' }),
  request
};
