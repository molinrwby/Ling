# 书稿插件授权与读取 API

这套接口用于展示书主明确授权的书稿。**本体负责决定能不能读，插件负责呈现。** 用户正常写作、编辑器核心能力、既有协作权限和公开试读链接均有各自的权限规则，不应拿来代替插件展示授权。

## 接入原则

- 默认无授权：没有匹配的书稿授权时，插件应显示空书架或「暂无可展示书稿」，不要回退到普通书库接口、共享链接、跨账号资料接口或读取文件。
- 好友关系不自动授予书稿权限。好友插件自己的关系判断可用于收紧展示范围，但不能扩大宿主允许的范围；不能把某个账户读得的数据转发给另一个账户。
- 在宿主接收当前登录用户的请求时读取。插件不得接受客户端传来的 `pluginId`、`userId` 或用户名作为授权凭据，不要把个人会话 ID 投递给独立视图。
- 书稿授权只约束从这套受控接口获得的资料。翎的服务端 Node 插件和主页面 `client.js` 是**可信代码**，并不在安全沙箱中；宣称的权限或本授权接口不能隔离恶意第三方代码。仅安装、启用可信插件。

## 书主：查询、设置与撤销授权

`GET /api/books/:bookId/plugin-access` 查询授权；`PUT /api/books/:bookId/plugin-access` **完整替换**授权。两者都是本体接口，只供书主在宿主的登录会话下使用，不是插件 `ctx.api` 的相对路径。不要让插件代替书主自动授予权限。

`PUT` 请求示例（实例中的书稿和章节 ID 替换为当前书库中的实际 ID）：

```json
{
  "grants": [
    { "pluginId": "writing-friends", "audience": "members", "access": "metadata", "chapterIds": [] },
    { "pluginId": "ebook-reader", "audience": "self", "access": "preview", "chapterIds": ["chapter-id"] }
  ]
}
```

| 字段 | 说明 |
| --- | --- |
| `pluginId` | 接收权限的插件清单 `id`。插件读时由宿主确定调用插件，不接受访问者选填。 |
| `audience` | `self`：仅书主；`members`：对这一本书已有协作访问权的账号（含书主），**不是整个书房的注册用户**。 |
| `access` | `metadata`：书稿展示资料，不含章节正文；`preview`：仅指定章节的试读；`read`：仅指定章节的正文。不提供 `export`。 |
| `chapterIds` | `metadata` 可以省略或传空数组；`preview` 和 `read` 必须列出至少一章，每章都必须存在且属于本书，不自动授权新章节。 |

两个接口的成功响应都是 `{ "grants": [...] }`。单书最多 32 条授权，每个插件只能有一条授权；每条最多 500 个不重复的章节 ID，回收站中的章节不能添加。只有当前未停用的书主可以管理授权（单用户本地模式可管理本地无归属书稿）；转让书权会清除旧书主的授权，新书主须重新选择。撤销单个插件时，读取当前授权，删除对应条目，并提交剩余完整列表；`{"grants":[]}` 撤销该书所有插件授权。修改或保存失败后应重新查询，不要仅靠修改前端缓存声称已经撤销。

成功修改授权会记录 `book.plugin-access.updated`，包含操作者和书稿 ID，不记正文。完整备份恢复可能恢复备份时的授权配置；恢复后应复核授权，尤其是备份之后已撤销的授权。

管理端应按 HTTP 状态处理失败：`400 VALIDATION_ERROR` 提示调整授权字段或章节范围；`401 UNAUTHORIZED` 回到登录；`403 FORBIDDEN` 不允许当前账号管理，隐藏编辑操作。收到 `404 NOT_FOUND` 时刷新书稿列表；不要用响应区分书稿不存在与当前账号不可访问。插件端的 `null` 或 `[]` 是正常的无访问结果，示例里的 `MANUSCRIPT_UNAVAILABLE` 是插件自己定义的错误码。

## 插件：经自己的服务端路由读书稿

在清单 `plugin.json` 顶级声明 `"manuscriptAccess": true`。声明仅申请宿主提供能力，不代表任何书主已经授权。支持的宿主在 `GET /api/plugins` 中以插件的 `capabilities.manuscripts` 标记这项能力；最终以路由处理器是否收到 `manuscripts` 为准。

以下以电子书房为例。**浏览器端**通过 `ctx.api` 调用自己注册的路由；**服务端**在路由处理器参数中使用 `manuscripts`，返回当前访问者获准读取的结果。这个对象不是 `activate(ctx)` 的顶级属性；只在本次请求有效且尚未发送响应时使用，不要保存供后台任务使用。宿主会设置 `Cache-Control: no-store`，插件不得覆盖为可缓存响应。不要把示例路由 `/shelf`、`/reader` 当成宿主内置 HTTP 接口。

```js
// server.mjs
export function activate(ctx) {
  ctx.route('GET', '/shelf', ({ manuscripts, res }) => {
    res.setHeader('Cache-Control', 'no-store');
    return { books: manuscripts?.list() ?? [] };
  });

  ctx.route('GET', '/shelf/:id', ({ manuscripts, params, res }) => {
    res.setHeader('Cache-Control', 'no-store');
    return { book: manuscripts?.get(params.id) ?? null };
  });

  ctx.route('GET', '/reader/:id/:chapterId', ({ manuscripts, params, res }) => {
    res.setHeader('Cache-Control', 'no-store');
    const chapter = manuscripts?.getChapter(params.id, params.chapterId) ?? null;
    if (!chapter) {
      res.statusCode = 404;
      return { error: { code: 'MANUSCRIPT_UNAVAILABLE', message: '书稿当前不可用' } };
    }
    return { chapter };
  });
}
```

```js
// client.js：在 activate(ctx) 的交互处理函数内
const { books } = await ctx.api.get('/shelf');
const { book } = await ctx.api.get(`/shelf/${encodeURIComponent(bookId)}`);
const { chapter } = await ctx.api.get(`/reader/${encodeURIComponent(bookId)}/${encodeURIComponent(chapterId)}`);
```

正式界面还需捕获请求失败；例如在收到 404 时清空阅读区域，而不是继续显示此前取得的正文。用 `manuscripts` 是否存在来兼容尚未收录此能力的宿主；不能仅以版本号推断启用情况。

| 同步方法 | 返回 |
| --- | --- |
| `manuscripts.list()` | 当前账号有权通过此插件展示的书稿数组。无结果时是 `[]`。 |
| `manuscripts.get(bookId)` | `{ id, title, author, description, access, chapters: [{ id, title }] }`，或 `null`。列表项也使用此形状。`metadata` 的 `chapters` 为 `[]`。 |
| `manuscripts.getChapter(bookId, chapterId)` | `{ id, bookId, title, content, truncated }`，或 `null`。调用方不选择权限级别，由宿主判定。 |

正文只返回字符串：Markdown 章节返回 Markdown 源文本，富文本和纯文本章节返回纯文本，不返回 HTML。`preview` 从当前正文取最多 1,000 个 Unicode 码点；过长时 `truncated: true`。`read` 可读取已选章节的当前完整文本，并非全文批量导出。如只打算分享小片段，不要把 `preview` 用在开头含敏感正文的章节。当前不支持公开、好友专属、整站成员范围，也不自动过滤「创作中」章节；书主应只选确实愿意展示的章节。

### 好友插件：展示对当前访问者已经授权的书稿

好友插件可在既有 `/overview` 路由处理中，读取 `manuscripts?.list() ?? []` 并返回这些条目作为**当前访问者**的获准展示书目。若只需书名和简介，可进一步裁剪：

```js
ctx.route('GET', '/shared-manuscripts', ({ manuscripts, res }) => {
  res.setHeader('Cache-Control', 'no-store');
  return {
    books: (manuscripts?.list() ?? []).map(({ id, title, author, description }) =>
      ({ id, title, author, description }))
  };
});
```

这里只得到书稿署名 `author`，它不是可验证的账号 ID，不能用于把作品匹配到好友账号。不要查询好友身份后以其身份调用门面，也不要用 `accounts.getBookTitle` 来补出未授权的书名。若未来需要好友主页自动按好友账号筛选，应等宿主提供经授权的书主标识和对应能力。

## 存储与撤销

- 不把原稿授权结果放进共享存储、持久缓存、静态文件、日志或搜索索引；不用旧成功结果补本次空结果。不得把书稿上传到外部服务、用于训练或打包导出。
- 每次打开详情、切换章节或切换账号都重新查询。账号或书房切换时清空当前展示；书稿不再可读时，立即移除已有标题、目录和内容，并给出中性的「书稿当前不可用」提示。不要根据不可用响应判断它是否存在或原授权如何设置。
- 撤销影响后续调用，不会追回已送达客户端、已截图或已复制的文本。不要向书主承诺技术上无法实现的追回能力。
- 渲染标题和正文时使用文本节点，例如 `target.textContent = chapter.content`；不要将书稿字符串直接写入 `innerHTML`。

## 插件接入验收

用隔离测试书房准备书主、书稿协作者、非协作者三个账号，并创建两本标题容易区分的书：

1. 没有授权时，列表为空；猜测书稿或章节 ID 也不应返回内容。
2. 只授予 `metadata` 时可看到书稿展示资料，但打开章节不得读到任何正文。
3. 授予 `preview` 或 `read` 后，逐一对比允许、未列入清单和不同书稿的章节，确认没有越范围读取。
4. 分别以书主、协作者、未参与这本书的好友登录。未参与协作的好友不得因好友关系或知道书稿 ID 而读到内容；授权给某个插件也不应在另一个插件中生效。
5. 阅读期间撤销授权或撤销协作者权限，再次请求应不再返回内容。确认账号/书房切换后不会残留上一个账号或书房的内容。
