# B300 · 从冻结 BOM 到前期机房落位规划

状态：实现基础与验证已保留，**本期暂缓开放 B300 落位入口**。当期主流程先以 GB300 为主（2026-12-15 用户选择调整）。

## 已交付的使用链路

1. **冻结 BOM**：在 BOM Studio 选择 GB300 / HGX B300，冻结当前收窄的架构与数量。冻结快照含 `generatorRevision`、`sourceBomId` 和原始输入，不能用变更后的实时 BOM 偷偷替换。
2. **选择冻结源**：Rack 布局页列出冻结版本，B300 以 **HGX 节点数** 展示，不把机柜/节点/整机柜混为一谈。
3. **填写 Data Hall 与 Row 台账**：真实机房尺寸、行数、单柜规格、IT 电力、冷却能力、勘测与确认信息均需核实。建议行数由冻结 BOM + 当前工程输入计算，不使用默认机房或临时输入冒充实测。
4. **前期概念规划**：生成 SU / SU Group 机柜行、设施参数、按节点估算供配电、机架 U 位和库存闭合检查。可编辑各机柜成员、功率、U、房间、行/列，必要时重新按冻结 revision 重建。
5. **审查、导出、保存、恢复**：支持详图/缩略图、SVG、项目 JSON、本地 ProjectStore 版本，并恢复冻结源、工程参数和已编辑布局。

## 两类信息必须分开

### 来自冻结 BOM / RD 的结构，不在画布推测

- 每个 HGX B300 = 8 GPU；Leaf / Spine / CI / HPS / Control / OOB 等数量来自当前冻结 BOM。
- RoCE：Dual / Quad 与 rail-grouped/isolated 的节点/SU 口径；**64 节点/OOB row 的管理分组**不等同固定物理 row。
- InfiniBand：72 节点/SU，三层 4 SU / 288 节点 SU Group；288 节点/12 SN2201 的管理分组。
- 参考来源：[RoCE 文本](../research/b300-roce-rd.txt)、[IB 文本](../research/b300-ib-rd.txt)，以及 Source 中的对应 B300 RD 原文件。

### 项目 / OEM 输入，不自动生成权威数量

| 参数 | 处理方式 |
|---|---|
| 每柜 HGX 节点数 | RoCE 可参考液冷 8 / 风冷 4；IB **必填**，文档未给通用机柜密度 |
| 每节点总规划功耗 kW | 必填项目/OEM 参数，不能用 GB300 的 136kW 柜或 8×1.1kW 混充整节点总功耗 |
| 节点机架 U 位 | 默认 4U 仅作**项目假设**，不是 OEM 规格 |
| Row / 机柜宽深、行列 | 真实机房数据输入；短的 Row ledger 阻止保存或重算，不静默伪造空位 |
| IT 容量、冷却余量 | 大于站点/冷却时错误，超过 85% 的运营余量也提醒 |
| PDU、CDU、电源架、换算损失 | 未给定量则保持待确认，不按 GB300 HAC 比例补充虚构数量 |
| Fire / security / VCM / cabling / pipeline | 本阶段不生成施工图或厂商详细 U 位图、母线/消防/抗震/热设计或布线单 |

**8×1.1kW 仅是 SXM 功率分量小计**，不能据此推断完整节点、机柜或全站工程供电。不能确定 NVSwitch/CX-8、CPU、内存、DPU、磁盘、风扇及 AC/DC 损失的 OPN/规格时，不能加入伪造功耗。规范字段按 `density / powerKw / ru` 持久化；页面则分开“每柜节点数 / 节点总功耗 / 节点 U 位”和“机柜标准 U 位”，避免相同字段覆盖。

## 当前具体示例

- **RoCE 128 节点，液冷 8/柜**：16 个计算柜 / 1,024 GPU，SU2。
- **RoCE 128 节点，风冷 4/柜**：32 个计算柜。
- **IB 144 节点，显式选择 4/柜**：36 个计算柜 / 1,152 GPU，`Q3400` 计算网络，CI/HPS/Control 维持 Ethernet，OOB 基础 12 Leaf（BOM 当前样例规则）。
- 不满柜的余数以节点拆分，保证 GPU 数量精确守恒，不强行填满或丢弃尾柜。
- 这些数量是概念示例，**不是统一采购机柜包，也不是说每项目必须用此密度**。

## 实现方式及兼容

- `js/b300-layout-planning.js` 持有独立 B300 profile、余量分配和校验；`LayoutModel.defaultState` 统一路由，GB300 保留原生成器。
- `LayoutModel.validate` 和 `ProjectStore.create` 按平台校验库存及真实源；`layoutKind=b300` 使用 HGX nodes，不再校验 IB 的 `arch.racks=null` 伪比例。
- `layout-studio.js` 复用既有指令／编辑／SVG/JSON 输出；同时包含 B300 专属的 **前期落位规划参数区**、**编辑机房与 Row 台账入口**，支持首次生成后补充工程条件并重算。
- Data Hall 按字段扩展，未声明平台参数的既有对象保持原样。旧自定义自由拓扑不会自动升级成 RD 落位。
- 项目加载会显式恢复 `project.layout` 后再校验，避免持久化目录存在但布局仍为空。

## 验证

- `node tests/b300-layout-planning.test.js`：**12 项模型与保存测试**。
- `python3 tests/b300-layout-browser.test.py`：**26 项浏览器测试**，RoCE/IB 冻结、Data Hall、密度必填、补 Row、JSON/SVG、保存与恢复、移动端覆盖。
- `node tests/engine.test.js` / `node tests/engine-b300.test.js`：25 / 50 原有引擎测试均通过。
- `tests/b300-browser.test.py`：35 项平台/BOM/导出检查通过。
- `tests/sidebar-custom-entry.test.py`：30 项自定义入口检查通过。

详见[集成验证记录](audit/b300-layout-integration-2026-12-15.md)，包含独立遗留测试差异。

## 不包含在本次前期设计范围

OEM 精确机架节点选择与实装图、每节点硬件完整 U 位/附件分配、完整机柜电力包、PDU/CDU 确定数量、交流转直流/冗余损失复核、热工管路、消防抗震、运维施工图。OEM 实盘机柜模板仍需项目评审后再扩展；现有模板/布局 import 入口仍遵循实际库存校验，不鼓励伪精确补机架与设备。
