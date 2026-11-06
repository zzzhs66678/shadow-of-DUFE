# 原网站源码适配小程序

2026-11-06 当前路线：基于现有个人主体，尽量复用正式站 `d823f36` 的页面与业务，通过独立兼容层编译为小程序。这里是本地候选，尚未上传、提审或正式发布。

直接导入 `app/DufeHubV2.tsx`、原始三份全局 CSS 和组件 CSS Modules，保留网站布局、配色、公开数据及五个主视图。网站 `app/`、`public/`、`server.mjs` 保持正式源码一致，不另画原生页面。旧 `miniprogram/` 0.3.6 与 `miniprogram-webview/` 候选保留，小影排除。

兼容转换只在本目录发生：

- 选择器构建插件在 CSS Modules 后、kbone 标签转换前处理属性、函数、状态、结构、ID及通配选择器，保留声明和媒体查询顺序。运行时用 css-select 在真实 kbone 逻辑 DOM 上匹配，按 DOM 变化合并更新类名，根主题镜像到实际 body 宿主。ID、函数、通配符和兄弟规则有权重差异，报告明确记录，不承诺逐像素一致。
- JSX/SVG 适配器使用可信本地图样生成透明 mask，保留尺寸、颜色变量与多色绘制顺序；不接受外链、脚本或 `foreignObject`。微信实际 mask 显示以官方工具和设备验证为准。
- 平台层接真实屏宽、微信确认框/页面滚动、相交观察、图片地址与安全随机数，恢复 HTML details/summary 的真实属性与默认动作。异步微信随机数先装入每窗口独立字节池，耗尽和超时明确失败，无 `Math.random` 安全回退。
- TS AST 构建层把原站七处确认变为真正等待结果，取消不删除。相册保留原入口、照片和浏览顺序，改用微信原生图片预览；明确减少装饰动效，不假造尺寸、ResizeObserver 或动画接口。
- 入口在网站模块加载前安装兼容能力及更新 kbone 词法全局，使用 16px rem 基准；卸载清理观察器、兼容类和原生等待状态。

公开网络只允许固定 `https://dufesh.cn` 白名单 GET；账号由单独的 `native-account.cjs` 映射到固定原生端点，独立 Bearer/device 只在私有客户端和微信存储使用，不传给网页、URL或DOM。原站登录表单、账号缓存隔离和完整云同步算法保留；微信登录/密码复核绑定增加平台入口，前台恢复通知原账号组件重新读取会话。HTML 未指定 type 的登录按钮保留其浏览器默认提交行为。

服务端候选新增 `PUT /api/auth/miniprogram/sync`、只读设备列表和白名单本人资料，复用同 UUID/数据库、完整状态校验、CAS、mutation去重和409快照。原生写入在事务中复核精确会话与到期，账号 NO KEY UPDATE 锁与网站 FK KEY SHARE兼容；不要求0034或另建迁移。`AUTH_MINIPROGRAM_SYNC_ENABLED=false` 为默认值，未部署或开启。旧服务不具备完整资料能力时入口明确不可用，不以缺字段冒充“未验证”。原站 Cookie、Origin 不被复制或伪装。

87项客户端测试通过，2项可选图形预览默认跳过；原React实际UI的合成HTTP流程已验证登录、读取、加入教学班后保存与退出。原同步算法另通过真实HTTP/PGlite测试网页修改合并、多设备和冲突。PGlite连接串行化；quality42175091069另在真实PG17通过六项多连接用例，包括网站/原生首次FK锁兼容、CAS、幂等、撤销竞争及到期回滚；同次Linux镜像/隔离预发布与CodeQL通过，其他质量门禁修正待重跑。均不代替正式服务、微信模拟器/iOS/Android账号验收。注册/找回、头像/昵称修改、设备撤销、账号注销、独立路由、下载、外链、图片导出仍未完成；不支持的私有请求返回明确非成功响应。

```powershell
npm ci --ignore-scripts
npm --prefix miniprogram-website ci --ignore-scripts
npm --prefix miniprogram-website test
npm --prefix miniprogram-website run build
node miniprogram-website/probe.cjs home
node miniprogram-website/probe.cjs home --navigate
node miniprogram-website/probe.cjs home --account
node miniprogram-website/probe.cjs catalog
node miniprogram-website/probe.cjs schedule
node miniprogram-website/probe.cjs rooms
node miniprogram-website/probe.cjs me
node miniprogram-website/compile.cjs 'C:/Program Files (x86)/Tencent/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec'
```

先安装仓库根依赖，再安装本目录依赖。React 19.2.8、kbone render 2.2.29 / element 2.2.23 与 css-select 6.0.0 均锁定。`dist/` 为生成目录；构建将选择器诊断移到 `output/website-miniprogram/2026-11-06/`，不放入小程序包。

Node 探针使用受限VM、真实 kbone DOM、模拟 wx、仓库公开 JSON 和图片元数据，不提供Node的浏览器全局；验证脚本挂载、原React导航事件与清理，不能证明布局、手势或真机性能。17 个 SVG 变体另有 Sharp/Chrome 检查，也不替代微信图形验证。官方工具应单独导入本目录 `dist/` 并保持域名检查。当前最终验证事实见 `docs/CURRENT_STATE.md`。

依据：[腾讯 kbone](https://github.com/Tencent/kbone)、[kbone 限制](https://wechat-miniprogram.github.io/kbone/docs/qa/)、[WXSS](https://developers.weixin.qq.com/miniprogram/dev/framework/view/wxss.html)、[安全随机数](https://developers.weixin.qq.com/miniprogram/dev/api/device/crypto/wx.getRandomValues.html)、[web-view](https://developers.weixin.qq.com/miniprogram/dev/component/web-view.html)。
