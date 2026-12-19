export class AppError extends Error {
  constructor(code, message, { status = 400, details = null } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function validationError(message) {
  return new AppError('VALIDATION_ERROR', message, { status: 400 });
}

export function notFoundError(message) {
  return new AppError('NOT_FOUND', message, { status: 404 });
}

export function conflictError(message, current) {
  return new AppError('CONFLICT', message, { status: 409, details: { current } });
}

export function unauthorizedError(message = '请先登录') {
  return new AppError('UNAUTHORIZED', message, { status: 401 });
}

export function forbiddenError(message = '你没有执行这项操作的权限') {
  return new AppError('FORBIDDEN', message, { status: 403 });
}

export function rateLimitError(message, retryAfterSeconds) {
  return new AppError('RATE_LIMITED', message, { status: 429, details: { retryAfterSeconds } });
}

export function payloadTooLargeError(message) {
  return new AppError('PAYLOAD_TOO_LARGE', message, { status: 413 });
}

export function unsupportedMediaTypeError(message) {
  return new AppError('UNSUPPORTED_MEDIA_TYPE', message, { status: 415 });
}
