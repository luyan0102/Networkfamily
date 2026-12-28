# B300 · BOM 到前期机房落位规划验收（后续方案记录）

日期：2026-12-15

> **当前范围调整**：本文记录 B300 的实现基础和已完成验证。用户已明确**当前阶段先按 GB300 进行机房落位**，因此 B300 的页面落位入口已暂时关闭；B300 的源码和样例仅用于后续启用，不作为当前默认交付或宣传语。不会删除原实现和验证证据。

## 交付状态

已接通完整可用的**前期概念规划**链路：

```text
冻结 BOM（锁定实际 revision）
  → 选择冻结源
  → 真实 Data Hall + 节点工程参数 + Row 台账
  → 生成 SU / SU Group 机柜布局
  → 行位、容量、U 位、功耗、冷却及库存校验
  → 编辑/重算/SVG/JSON
  → 项目保存与恢复
```

范围不包括施工图、完整设备 U 位附件图、VCM、消防抗震、未确认的 PDU/CDU 数量与线路/冷量冗余。所有场景输出继续显示概念属性及待补工程参数，不把 RD 硬件分组冒充完整施工系统。

## 代码与交互成果

- `B300Planning` 分别实现 RoCE / IB 的 HGX 节点/SU 转机柜组织，继承冻结 BOM，不继承 GB300 `72GPU/柜`、136kW/柜、每 HAC 2 TOR / 行末 7 / 4 CDU 等约束。
- 保留 `LayoutModel.defaultState` 的统一入口及 GB300 原逻辑；`layoutKind=b300` 单独校验 HGX nodes、GPU 与库存，不为 IB 强加机柜数。
- `Data Hall` 持久化 `density / powerKw / ru`；补充每柜节点密度、整节点功耗、节点机架 U 位；标准机柜 U 位使用原 `ruin`，不覆盖节点 U 位。
- 从 Data Hall 编辑器至机柜工作台均可补充工程输入；首次生成后保留**编辑机房与 Row 台账**按钮，重新规划不会悄悄更换冻结源。
- IB 密度默认留空并必填；缺失和非法密度不生成空图或虚假“通过”。补 Row、缺功耗、超 U/站点/冷却预算均有分别的错误原因。
- ProjectStore 使用 `layout.backbone.nodes` 校验真实的 HGX 节点源，不把 IB 的 `arch.racks=null` 当固定数量；项目加载显式恢复已保存 layout 后 normalize。
- GUI 使用 `HGX B300-##`、SU / 节点模型和独立概念来源/能量下限说明；空功率显示“待确认”，不发 0kW。
- 原生 SVG 输出和包含冻结源、机房输入、参数、布局、检查结果的项目 JSON 输出工作正常。

## 已验证的模型与场景

| 场景 | 结果 |
|---|---|
| RoCE 128 节点，液冷 8 节点/柜 | 16 个计算柜、1,024 GPU |
| RoCE 128 节点，风冷 4 节点/柜 | 32 个计算柜 |
| IB 144 节点，显式输入 4 节点/柜 | 36 个计算柜、1,152 GPU、16 个计算 Leaf+Spine、OOB 16 的管理/边界数量仍保留 |
| IB density=7 | 每 SU 第末柜为 2 节点，节点和 GPU 总数不增加、不缺失 |
| IB density 缺失、非数字、零、非整数 | 阻断；无拟合法填充一个貌似正确的机柜数 |
| 缺节点完整功耗 | 明确阻断，不伪造 0kW 校验通过 |
| U/电力/冷却超限 | 分项错误并阻止保存 |
| 缺 Row 台账 | 阻止重算；补齐后可重新生成 |
| 项目保存/恢复 | 保留原始冻结 revision、ID、density、powerKw、ru、Rack 行位置与状态 |

## 实测记录

| 测试 | 结果 |
|---|---|
| `tests/b300-layout-planning.test.js` | **12 / 12 通过** |
| `tests/b300-layout-browser.test.py` | **26 / 26 通过**，RoCE 两条行进、冻结、Data Hall、静态 SVG 下载、JSON、保存与恢复、IB 密度门槛、第二次编辑 Row、真实容量阻断与恢复 |
| `tests/engine-b300.test.js` | **50 / 50 通过** |
| `tests/engine.test.js` | **25 / 25 通过** |
| `tests/b300-browser.test.py` | **35 / 35 通过** |
| `tests/sidebar-custom-entry.test.py` | **30 / 30 通过** |
| `node --check` | `js/b300-layout-planning.js`, `js/layout-studio.js` 通过 |
| `node scripts/check-doc-consistency.mjs` | **现有文档存在 4 项已有 GB300 数值漂移**（不与 B300 roadmap 混算，详见下方） |

图像与实际导出：

- [RoCE 128 SU / HGX 布局预览](../../artifacts/b300-planning/roce128-overview.png)
- [RoCE 128 参数页预览](../../artifacts/b300-planning/roce128-layout.png)
- [RoCE 128 SVG](../../artifacts/b300-planning/roce-layout.svg)
- [RoCE 128 项目 JSON](../../artifacts/b300-planning/roce-layout.json)
- [IB 144 预览](../../artifacts/b300-planning/ib144-layout.png)
- [IB 144 项目 JSON](../../artifacts/b300-planning/ib-layout.json)

这些 artifacts 是验收示例，不代表 NVIDIA 的施工图纸、真实勘测报告或已确认 AVL 采购包。

## 独立遗留差异 / 后续 QA

本次新平台的专项验收均通过，但不能据此宣称全项目所有历史测试口径已经一致。下面的独立既有问题**没有**在本 B300 落位功能中掩盖或改动规则去强行通过：

1. `tests/layout.test.js` 旧布局数量预期与当前 GB300 库存/扩容逻辑存在差异（本次实测旧 `112` converged 期望为 92，而实际为 84；前期审计另有 896 核心容量扩大的差异）。应由 GB300 专项修订数量依据或相应实现。
2. `tests/browser.test.py` 的一些 IB UI钳制数量及超额提示仍假设旧行为；当前非标规模/容量的工程 BOM 逻辑已有演化，须明确 UI 设计点与工程外推边界。
3. `tests/accessibility.test.py` 依赖的旧 `#ptInvalidNotice` 出现条件，与部分当前自动扩展处理不一致。
4. 旧 CSV 导出选择器 `#exportCsvMenu [data-lang="zh"]` 在当前以 Excel（含参考报价）为主的导出菜单下已不存在，旧 `b300-browser / page-experience` 用例需要迁移到当前实际导出功能，不应沿用已退役按钮继续计数。
5. 最新 `node scripts/check-doc-consistency.mjs` 给出 4 个既有文档数字漂移：README RoCE 物料行 **61 → live 78**、IB **72 → live 89**；Part 2 总机柜 **225 → live 224**、功率 **16.76 → live 16.74 MW**。这些与 GB300 引擎/采购详单迭代相关，需要独立示例及来源复审，**未在本次文档中强行改成未经复核的数字**。

这些问题应另行排期处理，**不纳入或未冒充 B300 BOM→前期规划链路验收通过的证明**。

## 下阶段建议

1. 用真实客户/OEM 服务器型号补齐节点总功耗、机架高度、网络设备柜内安排及 PDU/CDU/冷却参数。
2. 再把实盘 cabinetTemplates、项目电力与温度分组、走线和设备 U 位审计接入现有 planner，而不是把估算精度装饰成施工精度。
3. 维护上述 GB300 / 导出历史测试口径，与前期规划 generator 和交付通道分别验收。
