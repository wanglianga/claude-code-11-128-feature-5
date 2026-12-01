# E2E（开发期浏览器验证）

这些脚本使用 Playwright + 真实 Chromium 验证构建产物，不参与运行时，也不是交付物的一部分。

前置：

- 已安装 `playwright`（能被 `require('playwright')` 解析，或在 `/tmp/pw-root/node_modules/playwright`、`/tmp/npm-cache/_npx/playwright-root/node_modules/playwright` 下；
  可用 `npm i -D playwright && npx playwright install chromium` 安装到项目内）。
- 已启动构建产物服务：`npm run build && node server.mjs`（默认 `http://127.0.0.1:4173`）。
- `CHROME_BIN` 指向 Chromium 可执行文件（可选）。容器内若无系统图形库，可 `apt-get download` 所需 deb 解包到 `/tmp/chrome-libs/root` 后 `export LD_LIBRARY_PATH=/tmp/chrome-libs/root/usr/lib/x86_64-linux-gnu`；
  本环境实测完整 chrome 二进制在 crashpad 处 core，改用 Playwright 自带的 `chromium_headless_shell-*/chrome-linux/headless_shell` 作为 `CHROME_BIN` 可正常运行。

运行：

```bash
CHROME_BIN=/path/to/chrome node e2e/playwright.mjs [baseUrl]       # 主流程 13 项（默认 http://127.0.0.1:4173）
CHROME_BIN=/path/to/chrome node e2e/scenarios.mjs                  # 扩展流程 9 项（含冻结桌面 / 重开一致 / 存档恢复 / 宽相对比）
CHROME_BIN=/path/to/chrome node e2e/undetermined.mjs                 # 同刻双接触 → 未定暂停
CHROME_BIN=/path/to/headless_shell node e2e/gates.mjs               # 周期挡门 15 项（t*=2 夹球 / t*=0 直达 / 日历与逐门查询 / 门编辑器）
```

本环境（Debian 12 容器 + Playwright 1.55 + Chromium 140 headless shell，2026-12-01 实测）的实际结果：

- `e2e/playwright.mjs`：`13/13` 通过（含 4 个关卡标签、刷新后恢复「4 个关卡」工程与存档、单步精确 1/240）。
- `e2e/scenarios.mjs`：`9/9` 通过（冻结提示、按冻结桌面重开 2 条接触、存档恢复物理时间 t=0.266667、宽相对比表、无控制台错误）。
- `e2e/undetermined.mjs`：同刻双接触 →  pill「接触未定」、候选 2 个、自动接触 0 条、`errors: 0`。
- `e2e/gates.mjs`：`15/15` 通过（门控卡片/4 行逐门查询/日历分段/9 行时刻扫描；t*=2 发射在门钟 t=3.000s 关门同刻暂停为「夹球未定」并点名①基准门；t*=0 同角发射成功且接触日志仅出口 1 条；画布门钟徽章、选中门打开 T=4 编辑器；无控制台错误）。

历史结果（早先环境）：主流程 `13/13`、扩展 `9/9`、未定场景 `2 个候选 · 0 条自动判定 · 无报错`。
