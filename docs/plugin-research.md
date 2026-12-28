# 插件与工具评估（2026-11-22）

## 调研方法与范围

目标是优化当前**纯静态、离线 HTML + CSS + JavaScript** 的 GB300 网络架构与 BOM 工具，而不是为项目堆叠依赖。

通用搜索端点返回 HTTP 402（额度不足），因此调研直接核对官方项目页面、npm 元数据及对应许可证，不采用搜索摘要作为事实依据。涉及 NV RA 的数值仍以工作区持有的 RA 文件为准，不以互联网内容替换用户提供的受控参考设计。

## 评估结果

| 工具 | 官方信息 | 本项目决定 |
|---|---|---|
| **fflate 0.8.3** | [npm 官方页](https://www.npmjs.com/package/fflate) 标注 0 Dependencies，面向浏览器与 Node 的轻量 ZIP 实现，MIT 许可。 | 将本地 UMD 从 0.8.2 升级到 0.8.3，继续使用其 `zipSync/unzipSync` 生成和校验原生 XLSX，不引入新的服务。 |
| **axe-core 4.14.1** | [npm 官方页](https://www.npmjs.com/package/axe-core) 面向现代浏览器和现有测试环境，支持 WCAG 规则及最佳实践，MPL-2.0，发行方说明自动检查只能覆盖部分问题。 | 只作为本地 Playwright 测试插件集成，非页面运行时依赖；对 RoCE、IB、编辑弹窗、移动端做回归并保存机器可读报告。 |
| **Papa Parse 5.7.1** | [npm 官方页](https://www.npmjs.com/package/papaparse) 无依赖，支持 RFC 4180 CSV 与 JSON→CSV，MIT 许可。 | 当前只做已知数据的导出，已有引号、换行、公式注入与真实文件回归。现阶段不新增 CSV 库；若将来增加外部 CSV 导入，优先复评其流式解析。 |
| 大面积图形编辑器 / 全功能 Spreadsheet 库 | 替换成本大，且可能破坏已验证的格式、公式和发布链路。 | 不重写核心引擎或画布。当前按端口规则的 SVG 节点编辑 + 原生 XLSX 已满足需求。 |

## 实际应用

### fflate 升级

- 官方包：<https://cdn.jsdelivr.net/npm/fflate@0.8.3/umd/index.js>
- 包下载 SHA-256：`462ef8041fc970e3615a20a9dd2b2e3047a073b2da729ef4f02b634bba8b7b83`
- 执行 JavaScript 语法检查与 ZIP 写入/读取往返验证后，更新 `js/fflate.js`。
- 许可证与版权从官方 0.8.3 文件同步，保留于 `tests/vendor/FFLATE-LICENSE.txt` 和 `NOTICE.md`。

### axe-core 回归

- 官方包：<https://cdn.jsdelivr.net/npm/axe-core@4.14.1/axe.min.js>
- 下载 SHA-256：`29348999450cdf2849a8e70b7912fc2da85a849da39c0d0d5394f51d4a9ed95c`
- 只通过 `python3 tests/accessibility.test.py` 在测试时注入真实页面，不添加 UI 的 CDN 或外部请求。
- MPL-2.0 及第三方许可随测试资源保存。

首次检查发现：

1. 表格表头 `--muted-2` 对比度不足。
2. 机柜滑块、HPS 和普通服务器数量缺少可访问名称。
3. `role="img"` 的拓扑 SVG 包住可聚焦节点按钮，形成嵌套交互语义。
4. BOM 表格滚动区不能通过键盘聚焦。

修复后：

- `--muted-2` 提升亮度并留出对比度余量。
- 添加动态分组 `aria-label`。
- 可编辑拓扑改为 `role="group"`，保留节点真实按钮语义。
- BOM 滚动区成为可聚焦、具名的 region，并有 focus-visible 边框。

RoCE、IB、编辑弹窗及移动端当前 **violations=0**。仍有 color-contrast 的自动判断 `incomplete`，需要结合页面视觉人工检查；不能把自动扫描等同于完整 WCAG 认证。详见 `artifacts/accessibility-report.json`。

## 后续维护

- 依赖白名单与许可证统一在 `NOTICE.md` 留档。
- 每次升级后重新运行引擎、浏览器、工作簿及 axe-core 回归，而不是仅下载最新文件。
- 扩展自由绘图、CSV 外部导入或大量实时协作时，再分别做图形架构和解析库的选型，不在本轮引入不参与实际功能的库。
