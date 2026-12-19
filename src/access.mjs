import { forbiddenError, notFoundError, validationError } from './errors.mjs';
import { publicUser } from './auth.mjs';

/** 书籍成员管理：邀请、改角色、移除、退出与转让书主。 */
export class AccessService {
  constructor({ store, auth, emit = async () => {}, onAccessChange = async () => {} }) {
    this.store = store;
    this.auth = auth;
    this.emit = emit;
    this.onAccessChange = onAccessChange;
  }

  _role(actor, bookId) { return this.store.getBookRole(bookId, actor.id); }

  _requireOwner(actor, bookId) {
    const role = this._role(actor, bookId);
    if (!role) throw forbiddenError('你没有访问这本书的权限');
    if (role !== 'owner') throw forbiddenError('只有书主可以管理成员');
    return role;
  }

  _userView(userId) {
    const user = this.auth.findUserById(userId);
    if (!user) return { id: userId, username: '已注销', displayName: '已注销用户', role: 'member', disabled: true, missing: true };
    return publicUser(user);
  }

  getMembers(actor, bookId) {
    const role = this._role(actor, bookId);
    if (!role) throw forbiddenError('你没有访问这本书的权限');
    const book = this.store.getBook(bookId);
    const owner = this._userView(book.ownerId);
    const members = (book.members || []).map((member) => ({
      ...this._userView(member.userId), memberRole: member.role, addedAt: member.addedAt, addedBy: member.addedBy || null
    }));
    return {
      owner, members, myRole: role, canManage: role === 'owner',
      roleLabels: { owner: '书主', editor: '编辑者', viewer: '查看者' }
    };
  }

  _findTarget(input = {}) {
    let target = null;
    if (typeof input.userId === 'string' && input.userId) target = this.auth.findUserById(input.userId);
    else if (typeof input.username === 'string' && input.username.trim()) {
      const name = input.username.trim().toLowerCase();
      target = this.auth.auth.users.find((user) => user.username.toLowerCase() === name) || null;
    }
    if (!target) throw notFoundError('没有找到这个用户，请确认对方已经注册');
    if (target.disabled) throw validationError('这个账号已被停用，无法加入书籍');
    return target;
  }

  async _changed(event, payload) {
    await this.emit(event, payload);
    await this.emit('members.changed', payload);
    // 通知仍然是异步的；在返回给调用方之前同步撤销/调整已有实时连接。
    try { await this.onAccessChange(payload.bookId); }
    catch (error) { this.logger?.warn?.(`[access] 同步实时权限失败：${error.message}`); }
  }

  async addMember(actor, bookId, input = {}) {
    this._requireOwner(actor, bookId);
    const target = this._findTarget(input);
    if (target.id === actor.id) throw validationError('你已经是这本书的书主');
    const role = input.role === undefined ? 'editor' : input.role;
    if (!['editor', 'viewer'].includes(role)) throw validationError('成员角色只能是 editor（编辑者）或 viewer（查看者）');
    const book = this.store.addMember(bookId, target.id, role, actor.id);
    await this._changed('members.updated', { bookId, actorId: actor.id, memberId: target.id, role });
    return { ...this.getMembers(actor, bookId), book };
  }

  async updateMember(actor, bookId, userId, input = {}) {
    this._requireOwner(actor, bookId);
    const book = this.store._getBookRef(bookId);
    if (book.ownerId === userId) throw validationError('书主角色需通过“转让书主”变更');
    if (!(book.members || []).some((member) => member.userId === userId)) throw notFoundError('这个用户不是书籍成员');
    const role = input.role;
    if (!['editor', 'viewer'].includes(role)) throw validationError('成员角色只能是 editor（编辑者）或 viewer（查看者）');
    const updated = this.store.addMember(bookId, userId, role, actor.id);
    await this._changed('members.updated', { bookId, actorId: actor.id, memberId: userId, role });
    return { ...this.getMembers(actor, bookId), book: updated };
  }

  async removeMember(actor, bookId, userId) {
    this._requireOwner(actor, bookId);
    const book = this.store._getBookRef(bookId);
    if (book.ownerId === userId) throw validationError('不能移除书主；请先转让书主');
    if (!(book.members || []).some((member) => member.userId === userId)) throw notFoundError('这个用户不是书籍成员');
    const updated = this.store.removeMember(bookId, userId);
    await this._changed('members.updated', { bookId, actorId: actor.id, memberId: userId, removed: true });
    await this.emit('member.removed', { bookId, actorId: actor.id, userId });
    return { ...this.getMembers(actor, bookId), book: updated };
  }

  async leaveBook(actor, bookId) {
    const role = this._role(actor, bookId);
    if (!role) throw forbiddenError('你没有访问这本书的权限');
    if (role === 'owner') throw validationError('书主不能退出自己的书；请先把书主转让给其他成员');
    const updated = this.store.removeMember(bookId, actor.id);
    await this._changed('members.updated', { bookId, actorId: actor.id, memberId: actor.id, removed: true, left: true });
    return { ok: true, book: updated };
  }

  async transferOwner(actor, bookId, input = {}) {
    this._requireOwner(actor, bookId);
    const book = this.store._getBookRef(bookId);
    const targetId = typeof input.userId === 'string' ? input.userId : null;
    if (!targetId) throw validationError('必须指定新的书主');
    if (targetId === actor.id) throw validationError('你已经是书主');
    const target = this._userView(targetId);
    if (target.missing || target.disabled) throw validationError('新书主必须是可用的成员');
    if (!(book.members || []).some((member) => member.userId === targetId)) throw validationError('只能把书主转让给当前的编辑者或查看者');
    const updated = this.store.transferOwner(bookId, targetId, actor.id);
    await this._changed('members.updated', { bookId, actorId: actor.id, ownerId: targetId, transferred: true });
    return { ...this.getMembers({ ...actor, role: target.role }, bookId), book: updated };
  }
}
