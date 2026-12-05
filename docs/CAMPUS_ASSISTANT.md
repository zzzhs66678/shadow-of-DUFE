# 校园学习助手

公开入口为 [东财之影校园学习助手](https://dufesh.cn/assistant/)。

助手按课程号、课程名和公开目录查课程及资料，依据学期起始日、节次和有效教学周推算空教室。教室问题可以接着指定教学楼或换日期。

同站 API 从可信的公开目录复算查询结果，将相关记录提供给自托管的 Qwen2.5-0.5B-Instruct。模型处理难以识别的问法，对简短课程问题直接生成受证据约束的答复，也可从多个有记录依据的答复中选择。来源链接和结果卡片由公开目录直接生成。当模型忙碌或无法核验回复时，页面仍可直接使用公开目录。问题仅在当次请求中处理，个人课表由用户在主站查看和编辑。

日期推算沿用主站的 2026 年秋学期与 2027 年春学期起始日和 18 周边界。更新学期时同步检查 `public/assistant/engine.mjs` 中的日历及对应测试。空教室结果依据排课，临时调课、考试与实际占用需要现场核实。

## 验证

```sh
node --test tests/campus-assistant.test.mjs
ASSISTANT_TEST_URL=https://dufesh.cn/assistant/ ASSISTANT_REQUIRE_MODEL=1 npx playwright test -c playwright.assistant.config.mjs
```

## 发布

从已核验提交部署 `deploy/campus-assistant.compose.yml`、`services/campus-assistant` 和 `public/assistant`。以 `ASSISTANT_RELEASE` 指定只读发布目录，以 `ASSISTANT_NODE_IMAGE` 指定本地 Node 镜像摘要。两个容器的 CPU、内存和并发受限。推理容器只连接内部网络，网关仅通过现有反代网络提供站内 API。

在服务器独立的 `/srv/apps/dufesh-assistant` 目录放置经过 SHA256 校验的模型与运行时。模型为 Qwen2.5-0.5B-Instruct IQ2_M，SHA256 为 `2fc237e65e1f963310e9c961d8e71e932734a72f90e3216a972d83edd1feb756`。运行时为 llama.cpp b13017 Linux x64，归档 SHA256 为 `1c2206d316a8e4f96f9ec3dd13d58fab5546b32459174c76ebefb4caced50c18`。Ubuntu 22.04 的兼容库分别解包到独立运行时目录，通过容器内的动态加载器调用。

在内部验证模型回答后，将 `public/assistant` 与 `deploy/Caddyfile` 按 `assistant/` 和 `Caddyfile` 置于同一个暂存目录，再以有权限的运行账号执行 `python3 deploy/publish-campus-assistant.py <暂存目录>`。主站公开数据通过只读目录挂载，在课程目录发布后重建助手网关以读取更新后的目录。

发布脚本核对正在运行的网关和挂载文件，验证追加后的配置，按内容摘要安装静态文件，再切换独立目录下的 `current` 链接。上线时复验主站和助手静态资源。出错时恢复原网关配置和原目录指向。网关配置备份保存在 `/srv/apps/dufesh/shared/backups/dufesh-assistant`。
