# 修复协作与写入边界（2026-11-23）

## 实际续跑修正（后续确认）

用户纠正了调用目标：应分派的是**当前 lead 的三个可续跑子代理**，不是早期独立历史 root，也不是之前暂停的新职责代理。已通过 `send_message` 实际投递：
- `83d4bf46-b530-43f9-ad48-2219e5a4ea0b`（`rd-baseline`）→ BOM / 计算与 Excel。
- `6583f25e-53b7-45ac-ba76-8f2dfea2a6c7`（`layout-audit`）→ 拓扑和编辑事务。
- `3c40c19e-d711-4acb-a319-3ac07131c9b3`（`web-audit`）→ Rack / Data Hall / Web 体验。

PTC、桌面权限和 one-shot headless 都不是这条已验证链路的前置条件。此前有关手动投递的描述只反映当时错误的执行路径，**不作为现在的工作状态**。最终仍以三子代理实际完成的代码和lead复验为准。

## 运行约定

原审查：[rd-bom-web-review-2026-11-23.md](rd-bom-web-review-2026-11-23.md)。

按三个实际可续跑子代理的历史能力分派：BOM计算 `rd-baseline`、物理拓扑 `layout-audit`、Rack/UX `web-audit`。消息已经经 `send_message` 成功交付。真正采用哪个算法仍以当前 RD、代码和复算证据为准，不机械继承历史结论，也不把暂停代理或旧文档作为已完成修复。

| 修复线 | 历史能力依据 | 新代理职责 | 独占写入范围 |
|---|---|---|---|
| BOM 核心 `bom-core` | `session-2660e568-df68-43b1-a917-9eccf1fcf5bf`：原始 BOM 引擎、物料分类、文档、光学及公式复算 | 修复计算网/Converged 光学、容量与来源、输入规范、Excel 和 BOM 不一致 | `js/engine.js`、`js/engine-ib.js`、`js/architecture.js`、`js/bom-document.js`；`tests/engine.test.js`、`tests/documents.test.py`、`tests/generate_documents.js`；`scripts/generate-rd-audit-workbooks.js`、`scripts/check-rd-export-recalculation.py`；仅本线新增测试和 `artifacts/repair/bom/**` |
| 拓扑与编辑 `topology-repair` | `session-1e52753f-9126-4d33-ab5a-2c2461a23e3b`：拓扑展示、X6、物理端口、编辑事务和自定义图 | 补真实三层节点、单位语义、状态指纹、X6键盘、自定义型号和错误反馈 | `js/topology-*.js`、`js/x6-*.js`、`js/architecture-editor.js`、`js/custom-fabric.js`、`js/custom-designer.js`、`js/custom-renderer.js`；`tests/topology-engine.test.js`、`tests/topology-browser.test.py`、`tests/custom-designer.test.py`、`tests/custom-fabric.test.js`、`tests/supervision-browser.test.py`；仅本线新增测试和 `artifacts/repair/topology/**` |
| Rack 与体验 `rack-ux` | `session-435db13f-7bda-437d-8337-565ccec19d14`：页面呈现、工作区、响应式、Data Hall/Rack 流程与浏览器检查 | 修复机柜数量闭合、源版本、Data Hall 往返、功率/冷却、SVG 属性安全、导航和可访问性 | `js/layout-*.js`、`js/data-hall*.js`、`js/project-store.js`、`js/workspace-navigation.js`；`index.html`、`styles.css`、`page-experience.css`、`rack-layout.css`、`js/page-experience.js`；`tests/layout.test.js`、`tests/layout-browser.py`、`tests/page-experience.test.py`、`tests/accessibility.test.py`；仅本线新增测试和 `artifacts/repair/rack/**` |
| 集成与独立验收 `lead` | 原独立审查、复算和差异追踪 | 共享应用入口、集成冲突、复核 BOM/Excel/浏览器与安全、闭环报告 | `js/app.js`、`js/architecture-sync.js`、`scripts/sync-handoff.mjs`、`scripts/check-handoff.mjs`、`exchange/**`、`docs/audit/**`；`tests/browser.test.py`、`tests/rd-alignment.test.py`；独立验收脚本和 `artifacts/repair/integration/**` |

## 接口约束

1. `engine*.js` 只能由 `bom-core` 修改。光学规则必须返回“逻辑链路、每端模块、每设备笼位、取整点”，不要只给一个大整数。公开 RD 给 links/ports 而没有唯一采购模块配比时，明确标注实现采用的规划介质选择，不能把假设重新标成 RD 规定。
2. `app.js` 只能由 lead 修改。拓扑代理通过现有 `BOMStudio.getResult()` / handoff 获得结果，不另建第二份计算状态。页面代理不得通过直接改 app.js 处理共享状态。
3. 索引脚本、样式、导航只能由 `rack-ux` 修改；需要应用入口 hook 时给 lead 一个明确接口，不自行改 app.js。
4. 人工覆盖值错误要返回结构化错误，不能同时将负数归为合法0台、返回 valid=true 或抛未捕获异常。所有使用者遵守同一字段与错误语义。
5. 禁止扩写或替换原审查报告，禁止以 `README`/旧测试绿灯代替算法证据。禁止把规划参数写成唯一NVIDIA认证值。
6. 不启动面向用户的替代 DSH Web 服务。已有项目测试的临时静态服务器可以使用。
7. 文件写入严格保持在上述范围；确需跨界先停止并告知 lead。任何回归失败必须附实际错误，不得只修改预期值制造绿灯。

## 验收优先级

### P0：核心数值和物理可行性
- IB 288/576 柜的 Spine-Core 两端不再漏算，并沿用逐设备取整与原设计点链路。
- Converged 不得按一个逻辑端口一个笼位而超过 SN5610 64 OSFP；CI/HPS/Control/Border 都须采用可追溯的光学模型，兼顾主机端、交换端、速率和分支。
- 非 Direct Shuffle 不再把 Leaf-Spine/Spine-SuperSpine 无依据乘二或重复分段；Direct 的既有正确数量保持不变。
- 机柜设备首先和源 BOM 集合一致，再给项目密度；共享 Common Core 只能有一份物理实体。冻结源、布局、网络方案、revision/fingerprint 完整配对。
- 非设计点 Excel 实际重算必须与引擎一致，自定义文档不得出现 NVIDIA 错源、NaN/undefined 公式。

### P1：状态、工作流和安全
- 物理图存在正确的 HPS Spine、Control Spine、Common Core 和 Core Pod Leaf，不使用伪造半条链路或错误源端单位。
- 保存的旧图遇到源输入变化必须重新绑定或拒绝；不能冒充当前 revision。保存失败保留 draft/dirty。
- 重复机位/ID、负功率、NaN、错误 Rows JSON、非法 Data Hall、未核实冷却条件必须返回可见错误；JSON→SVG 全属性转义并有安全用例。
- 自定义型号同 ID 全规格冲突不能静默丢弃；键盘选择、模态框内错误、正确 ARIA 状态与导出说明均须检查。

## 完成定义

1. 各代理提供逐项“修改文件、实际结果、复现测试、未覆盖边界”。
2. lead 重新检查差异和跨界写入，不接受仅自报的 finished。
3. 重新执行真实 BOM 样例复算、IB 224/288/576 与 RoCE 设计点、非法输入、物理编辑 roundtrip、非设计点 Excel 实际 recalculate、浏览器工作流程、Data Hall Excel 往返和 JSON/SVG 安全验证。
4. 报告未解决项和仍需工程确认的参数；没有证据支持时不得宣告 NVIDIA 生产认证。
