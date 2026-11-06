# 小程序微信登录：安全配置与开通验收

核对日期：2026-10-21。对象为小程序「冬菜之影」，AppID `wx1cb3e08b6adc0fcd`。当前仍为个人主体。

## 当前已完成

2026-10-21 01:05:54（北京时间）auth d25ccfe及0033已部署，微信登录/绑定能力已开启。用户已在私密输入窗口配置AppSecret，并真实确认绑定原网站账号、退出后微信登录及原课表正常；密钥未进入聊天、仓库或前端。0.3.6体验版无需重新上传。下方保留安全配置和验收方法，当前不需重复填写密钥；首次使用仍需已有网站账号，不自动注册。

## 先区分三种能力

- 本方案使用小程序 `wx.login → code2Session → OpenID`，绑定既有网站账号UUID；不依赖获取手机号、微信昵称或开放平台网站扫码登录。
- 微信手机号授权 `getPhoneNumber` 当前仅面向完成认证的非个人主体，不能作为本方案的前提。
- 东财墙公开发帖与交流涉及“社交—社区/论坛”。该类目列在非个人主体表，个人表没有；主体及类目材料单独处理。非个人主体不等于只有个体工商户，也不能承诺仅有营业执照就能通过。

官方来源：[小程序登录](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/login.html)、[code2Session](https://developers.weixin.qq.com/miniprogram/dev/server/API/user-login/api_code2session.html)、[手机号授权](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/getPhoneNumber.html)、[服务类目](https://developers.weixin.qq.com/miniprogram/product/material/)、[社区类目材料](https://developers.weixin.qq.com/miniprogram/product/material/shejiao/shequ.html)。类目以提交时后台要求为准。

## 你需要准备的内容

1. 使用管理员微信登录公众平台的小程序账号，核对名称及上面的AppID，找到后台的开发设置/开发密钥入口。
2. 按后台提示获取小程序AppSecret，管理员扫码由你完成。它是服务器密钥，不是上传私钥、网站密码、登录二维码或临时code。不要发到聊天、截图、仓库或小程序源码中。
3. 在已授权的服务器终端内，用本地编辑器修改现有私有文件 `/srv/apps/dufesh/shared/config/auth.env`。保留文件原有内容，只增补或更新下面三个键；不要在含密钥的shell命令中赋值，也不要运行会打印整个文件或容器环境的命令。
4. 该文件应只允许服务管理者读取（通常root拥有、权限0600）；备份也需同等保护，不复制到仓库或上传凭证目录。

配置结构如下；示例没有真实密钥，最后一项的占位内容必须由你仅在服务器编辑器中填写：

```dotenv
AUTH_MINIPROGRAM_WECHAT_ENABLED=false
AUTH_MINIPROGRAM_WECHAT_APP_ID=wx1cb3e08b6adc0fcd
AUTH_MINIPROGRAM_WECHAT_APP_SECRET=<仅在服务器私有文件填写，不发聊天>
```

先保留微信开关为false。原生及密码登录需已启用；原有TOKEN_PEPPER、SMTP、代理与数据库配置保持现有值。已经存在AppSecret且被其他服务使用时，不应为本次配置直接重置它。

完成后只需回复“服务器密钥已配置，微信开关仍关闭”，不要附文件内容。

## 后续由部署流程处理

1. 重新读取实际运行的auth版本、现有配置挂载和数据库迁移账本。候选来自独立工作树；不从原目录未提交的后端文件打包，不覆盖较新的网站app/current。
2. 微信绑定候选需追加0033迁移；逐字节保留现有32个迁移。必须使用同一候选版本的 `ops/postgres/run-migrations.sh` 完成迁移及runtime权限收敛，不能仅把0033 SQL单独送入psql：运行角色不得UPDATE/DELETE/TRUNCATE微信身份映射表，以保持绑定不可被运行时替换。先做备份、隔离恢复与预发布验证，再部署；不能拿原目录旧编号的安全迁移执行。
3. 开关关闭时只更新auth-api，验证原网站登录、原生密码登录和私人课表读取仍可用；核对能力接口存在且两个微信能力为false。
4. 凭据、迁移和权限就绪后显式开启微信开关，只重新创建auth-api以加载环境。仅重启已有容器通常不会载入更新的env_file；必须使用已经核对的Compose与发布工件，不在这里拼接未知现场命令。
5. 检查能力接口只返回功能布尔状态，不返回AppSecret、OpenID或session_key，再进行受控真实微信验证。

部署后匿名探测：`GET /api/auth/miniprogram/session`及snapshot为401（未登录），`GET /api/auth/miniprogram/capabilities`为200，passwordLogin、wechatLogin、wechatBinding均true；微信写端点的GET请求为405。私人内容仍要求当前账号认证。

## 必须实际验证的用户路径

- 既有网站用户：微信验证后提示未绑定 → 登录原网站账号 → 重新验证微信 → 明示目标账号并用网站密码确认 → 读取相同UUID下的原课表。
- 已绑定用户：退出后再次点击微信登录，可回到原账号；不是生成另一个相似昵称的账号。
- 绑定其他账号、取消、临时代码过期、挑战重放、退出/改密竞争均按明确错误处理；切号后旧账号内容不可见。
- 网络中断不显示绑定成功，密码、code及绑定挑战不落盘，AppSecret始终只在服务器。
- 当前候选不会为没有网站账号的人自动注册；这是仍需补齐的产品路径，不能把“微信登录”写成面向所有新用户的一键注册。
- iOS/Android真机与隐私声明复核完成后才计为真实微信登录可用；合成测试通过、开关true或上传成功都不能替代。

## 当前发布边界

0.3.6已于2026-10-19上传并设为体验版，备案已完成，微信登录于2026-10-21通过服务端开放并经用户验证；网站内容仍只读，完整双端写入及东财墙/教师评价原生操作未接入。用户要求先补齐相关能力再上线，不直接把该体验版当最终正式版本；未提交最终审核或正式发布小程序包。
