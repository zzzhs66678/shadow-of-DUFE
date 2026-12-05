# 校园学习助手

公开入口为 [东财之影校园学习助手](https://dufesh.cn/assistant/)。

助手在浏览器内识别常见问题，按课程号、课程名和公开目录查课程及资料，依据学期起始日、节次和有效教学周推算空教室。教室问题可以接着指定教学楼或换日期。页面只请求已有的公开课程和资料目录，对话文本留在当前页面。助手以公开记录为依据，个人课表由用户在主站查看和编辑。

日期推算沿用主站的 2026 年秋学期与 2027 年春学期起始日和 18 周边界。更新学期时同步检查 `public/assistant/engine.mjs` 中的日历及对应测试。空教室结果依据排课，临时调课、考试与实际占用需要现场核实。

## 验证

```sh
node --test tests/campus-assistant.test.mjs
ASSISTANT_TEST_URL=https://dufesh.cn/assistant/ npx playwright test -c playwright.assistant.config.mjs
```

## 发布

从已核验提交取出 `public/assistant`、`deploy/Caddyfile` 和 `deploy/publish-campus-assistant.py`。将前两者按 `assistant/` 和 `Caddyfile` 置于服务器上同一个暂存目录，再以有权限的运行账号执行 `python3 publish-campus-assistant.py <暂存目录>`。

发布脚本核对正在运行的网关和挂载文件，验证追加后的配置，按内容摘要安装静态文件，再切换独立目录下的 `current` 链接。上线时复验主站和助手静态资源。出错时恢复原网关配置和原目录指向。网关配置备份保存在 `/srv/apps/dufesh/shared/backups/dufesh-assistant`。
