# 冬菜之影网站承载候选 0.4.0

2026-10-21 用户明确选择优先保留“云”项目现有网站，接受先满足支持 web-view 的非个人主体条件。本目录是隔离候选，尚未上传、提审或发布；正式网站与0.3.6体验版保持原状。旧根工作区未跟踪的同名目录未被修改。

## 当前实现

- 网站仍由 `https://dufesh.cn/` 提供原界面、路由、课表、课程、空教室、日程、教师评价、资料与东财墙。没有再建原生课表或另一套底部导航，小影不接入。
- 两个原生页面：`pages/site/index` 承载网站，`pages/bridge/index` 只完成微信身份验证及已有网站UUID绑定。失败可选择先打开网站，继续匿名或网站密码登录。
- 网站 Cookie 与原生 Bearer 分开签发；原生凭据、批准秘密只在当前页面闭包内存中，不写持久化、不进网页URL、不放到setData。分享只回固定主入口。
- 原生 shell 从服务器创建两分钟流程，保留批准秘密；网页只收到不具批准能力的流程定位符。网页同源 POST 设置专用 `__Host-` HttpOnly/Secure Cookie，并取得绑定挑战。
- 只有当前 shell 内存中活动流程可以进入原生批准页。微信登录或明确绑定已有账号后，服务器同时核对秘密、挑战、原生会话ID与UUID。返回网页显示具体账号，由用户确认后在单个事务内消费并签发网站Cookie，跳转固定 `/`。
- 同一浏览器重试保持相同挑战；不同浏览器、错误秘密、切号、过期、重放或原生会话已撤销均拒绝。网站已登录其他UUID时不自动覆盖，须主动退出后重新打开。

服务器新增能力 `AUTH_MINIPROGRAM_WEBVIEW_ENABLED` 默认 **false**。新增0034迁移仍只是候选，原33项SQL与已部署d25ccfe逐字节相同。已工作的原生微信登录及密钥配置未被替换，不需重新提供或复制AppSecret。

## 本地检查

```powershell
npm --prefix miniprogram-webview test
node miniprogram-webview/scripts/compile.mjs 'C:/Program Files (x86)/Tencent/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec'
npm --prefix services/auth-api test
```

账号服务测试从仓库根目录运行，需先安装根目录与服务依赖；浏览器测试使用本机Chrome，CI使用预装的Playwright Chromium。auth测试串行运行，避免多个PGlite引擎同时占用内存。

45项客户端测试与官方WXML/WXSS语法检查已通过；HTTP、真实迁移/PGlite和Chrome合成SDK检查证据在 `../output/website-miniprogram/2026-10-21/`。它们不能代替真实PostgreSQL并发、微信模拟器或iOS/Android验收。当前官方CLI仍报告本机服务端口关闭。最终完整测试结果以CURRENT_STATE为准。

## 微信后台条件

官方区分账号迁移与同账号主体变更；后者说明AppID保持不变。当前沿用已核对的 `wx1cb3e08b6adc0fcd`，并不表示主体已变更成功。用户应在“设置 → 基本信息 → 主体信息 → 小程序主体变更”按实际入口核对目标主体、材料和服务类目；涉及个人原主体的材料按平台当前要求办理，不假设必获准。

个人主体当前不能用web-view。满足主体能力后，还需在“开发管理 → 开发设置 → 业务域名”配置 `dufesh.cn`，下载本账号实际校验文件并按后台提示部署验证。已有request合法域名、ICP备案、小程序备案不等同业务域名已验证。备案、主体或授权材料要求以后台为准，不编造域名校验文件。

社区、论坛及评价投稿场景分别核对实际服务类目、UGC与隐私要求；换成网页容器不会自动取得相应资格。若另行注册新AppID而非同账号主体变更，必须单独核对微信映射与服务配置，不按昵称合并身份。

图片导出、PDF/资料下载、外链/iframe、分享、键盘与前后台等平台差异仍按 `../docs/ROADMAP.md` 验收，不能承诺所有浏览器行为直接可用。当前不要向个人主体上传本目录。服务器发布还需完整CI、原生PG权限与真实多连接门禁、备份恢复及回滚演练；新增运行文件必须包含 `services/auth-api/src/webview-connect.js`。

官方依据（2026-10-21核查）：[web-view](https://developers.weixin.qq.com/miniprogram/dev/component/web-view.html)、[主体变更与账号迁移的区别](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/migrateMiniprogram.html)、[主体变更条件](https://kf.qq.com/faq/180831FBfE32180831UBr6Vn.html)、[主体变更步骤](https://kf.qq.com/faq/180831vu6bMn1808317R73AV.html)、[业务域名](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/domain.html)。
