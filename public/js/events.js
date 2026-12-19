export class Emitter {
  constructor() {
    this._listeners = new Map();
  }

  on(event, handler) {
    if (typeof handler !== 'function') throw new TypeError('事件处理函数必须是函数');
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(handler);
    return () => this.off(event, handler);
  }

  off(event, handler) {
    const listeners = this._listeners.get(event);
    if (!listeners) return;
    listeners.delete(handler);
    if (listeners.size === 0) this._listeners.delete(event);
  }

  emit(event, payload) {
    const listeners = this._listeners.get(event);
    if (!listeners) return;
    for (const handler of [...listeners]) {
      try {
        const result = handler(payload);
        if (result && typeof result.catch === 'function') {
          result.catch((error) => console.error(`[events] ${event} 的监听器执行失败：`, error));
        }
      } catch (error) {
        console.error(`[events] ${event} 的监听器执行失败：`, error);
      }
    }
  }
}
