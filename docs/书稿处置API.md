# 停用账号的书稿处置 API

这是书房管理界面使用的本体 API，不是插件阅读接口。仅多人模式可用，使用当前书房登录会话；权限判定以服务端当前账号状态为准。

## 查询书稿与接收人

`GET /api/auth/users/:id/book-disposition` 返回 `{ books, recipients }`。`:id` 是已停用的原书主账号 ID。`books` 中每项含 `id`、`title`、`updatedAt`、`trashedAt`（未入回收站为 `null`）、`ownerId`、`collaboratorCount`。列表包含回收站书稿，不返回正文或章节详情。`recipients` 是可接收书稿的账号列表。

书房主人可处置已停用的主理、管理员或成员；主理只能处置已停用的管理员或成员。不能处置自己或书房主人。接收人必须存在且未停用，不能是原书主或执行操作的人；主理只能转给管理员或成员。

## 转让选中书稿或全部书稿

`POST /api/auth/users/:id/book-disposition`，请求格式为 `application/json`。转让一本时传入只有一个 ID 的列表：

```json
{"targetUserId":"usr_recipient","bookIds":["bk_selected"],"reason":"停用账号交接"}
```

转让原书主当前拥有的全部书稿时（含回收站），改为：

```json
{"targetUserId":"usr_recipient","all":true,"reason":"停用账号交接"}
```

`reason` 为 1–160 字符的单行文本，会进入操作日志，请不要填写密码或其他秘密。`all: true` 不可与 `bookIds` 混用。成功返回 `{ "transferredIds": ["bk_selected"], "remainingCount": 0 }`。转让原子保存；若任何选中书稿已不归原书主，整批不变，返回 `409`，应重新查询列表。未登录返回 `401`，权限不足返回 `403`，目标账号不存在返回 `404`，接收人或请求格式无效返回 `400`。仍有书稿时删除用户返回 `409`。

转让不会删除书稿、章节和协作历史，不会把书稿移出回收站。新书主若原为协作者，会由书主身份替代；其他协作者保持原权限，原书主不会自动成为协作者。原书主的插件授权立即清除，新书主可按需重新授权。转让后本体同步协作权限并通知客户端更新；管理员可通过书房操作日志查询转让记录。
