// Keep the reset credential in memory. Never send it in a URL or persist it in browser storage.
export function createPasswordResetFlow(api) {
  let application = null;
  const prefix = '/api/auth/password-reset';
  return {
    current: () => application && ({ ...application, credential: undefined }),
    async request(username) {
      application = await api.post(`${prefix}/request`, { username });
      return this.current();
    },
    async check() {
      if (!application) return null;
      const state = await api.post(`${prefix}/status`, { credential: application.credential });
      application.status = state.status;
      return this.current();
    },
    async complete(newPassword) {
      if (application?.status !== 'approved') throw new Error('请先确认申请已经批准。');
      await api.post(`${prefix}/complete`, { credential: application.credential, newPassword });
      application = null;
    },
  };
}
