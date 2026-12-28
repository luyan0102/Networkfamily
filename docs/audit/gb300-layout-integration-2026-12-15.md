# GB300 · BOM 到实际落位规划验收

日期：2026-12-15

## 当前决策

**本期只开放 GB300 机房落位。** B300 的 BOM 可继续查阅，但 B300 layout 入口已暂缓显示；此前实现的原子规划器、源码、数据结构和验证保留，后续按实际需求再启用，不作为本期默认成果。

已有问题不是删除实现，而是把本期开放范围与后续能力分开：当前主链路重新回到 GB300 的冻结 BOM → Data Hall → 实际机柜排布。

## GB300 已验证的实际链路

1. 默认平台 `gb300`，冻结 `GB300-RD112-layout`，工作 revision 写入本地版本。
2. 选择冻结源，看见 **112 柜 / 8,064 GPU** 与对应的 Quad-Plane / Two-Tier 来源，不出现节点/机柜口径混用。
3. 输入 Data Hall、来源人和确认人、真实尺寸、IT 与液冷容量，按冻结 BOM 生成 **20 行**台账草案并再行核定。
4. 正常生成 **8 HAC / 112 个 GB300 计算机柜、32 台 CDU（每 HAC 4 台）**及网络、管理和预留机柜。按现有 GB300 布局规则的数据面位置不改变 BOM 数量。
5. Data Hall 规范、机柜库存、行列、功率和冷却校验均通过；出现 `row-ledger-short` 会要求补真实台账，未静默跳过。
6. 原生 SVG 下载、项目 JSON 下载、ProjectStore 保存和刷新后的项目恢复均可工作。
7. B300 按钮明确显示“B300 落位 · 后续开放”；B300 源码和可选高手动启用用例保留，当前 UI 不开放。

## 修复的问题

- **行建议按钮的空字段引用**：对 B300 IB 才需要检查的节点密度，GB300 表单不存在此字段，也已加`isB300Ib`与对象空值防护，避免点击按钮直接报错。
- **项目恢复布局为空**：加载时先显式恢复已保存的 `project.layout` 到当前编辑器，再执行对应 profile normalize；不再出现本地项目确实保存但面板没有体现。

这些修复同时保持了既有 GB300 数据形态和后续 B300 profile 的扩展可能性。

## 验证记录

| 检查 | 结果 |
|---|---|
| `python3 tests/gb300-layout-browser.test.py` | **15 / 15 通过** |
| `node tests/engine.test.js` | **25 / 25 通过** |
| `node tests/engine-b300.test.js` | **50 / 50 通过** |
| `node tests/b300-layout-planning.test.js` | **12 / 12 通过**（保留模型/数据结构验证，非当前 UI 开放声明） |
| `node --check js/app.js` / `js/layout-studio.js` | 通过 |

## 实测文件

- [GB300 HAC 布局概览](../../artifacts/gb300-planning/gb300-rack-overview.png)
- [GB300 SVG 详细图](../../artifacts/gb300-planning/gb300-rack-layout.svg)
- [GB300 项目 JSON](../../artifacts/gb300-planning/gb300-rack-layout.json)
- [GB300 校验通过的工作页](../../artifacts/gb300-planning/gb300-layout-workflow.png)

这些是 112 柜 GB300 的机柜级设计验证样例，不代替真实机房勘测 / OEM 选型、BOM AVL 核对或工程施工图。

## 仍需独立处理的历史差异

同前期 BOM 引擎演进相关的 README 物料行数、部分 GB layout 期望、旧 CSV 导出按钮和部分旧 GB300 边界用例仍有独立差异，并未在本次 GB300 开放链路验证中强行改写为一致。独立差异详见[过程评估记录](b300-layout-integration-2026-12-15.md#独立遗留差异--后续-qa)，应单独排期，不影响本次 GB300 主链路已实现的可操作性。

下一步应真实导入项目 Data Hall、电力制冷与厂商机架参数，再进入设备 U 位、PDU、冷却、VCM 及工程审查；B300 Node / Density 类型留待后续明确启用时接入，而不是提前混入 GB300 的机柜模型。
