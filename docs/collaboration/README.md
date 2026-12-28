# 网络呈现与 BOM 生成协作约定

## 目标

由 `session-1e52753f-9126-4d33-ab5a-2c2461a23e3b` 负责**网络架构拓扑呈现与节点编辑**，本 BOM 会话负责**物料分类、BOM 文档、公式复算、验证与导出**。双方消费**同一份 `ArchitectureResult` / revision**，不分别画不同拓扑、不分别计算另一批物料。

共享工作目录：`/Users/luyan/Desktop/TT/NetworkFamily`

## 1. 职责与所有权

| 层 / 文件 | 所有者 | 责任 | 下游是否可直接覆盖 |
|---|---|---|---|
| 源输入与人工设备覆盖 | 架构会话 | 节点编辑、参数选择、RA 恢复、人工配置边界 | 只有它能改变架构输入与人工设备覆盖 |
| 引擎结果及 revision | 架构计算管线 | `ArchitectureResult`、`architectureAuto`、`architectureOverrides` | 下游只读 |
| 拓扑展示、放大图 | 架构会话 | 三张 Fabric 的连接关系、节点上下联、编辑入口 | 本 BOM 会话不另写第二套 topology renderer |
| 物料分类与表格展示 | BOM 会话 | M1–M10 类型映射、表格分组/筛选、物料编号、来源标签 | 可由 BOM 会话修改；不得改变数量或架构结果 |
| 原生 XLSX、CSV、JSON | BOM 会话 | 类型、公式逻辑、输入输出、语言、下载 | 不反向改节点或 BOM 明细单元格 |
| 结构/行为验证 | 双方 | 数量和节点一致、revision 一致、公式可执行、导出可下载 | 只有经过验证才能宣称“同步完成” |

**核心原则：不是画布改 BOM 单元格，而是输入或设备覆盖变化 → 引擎再生 revision → 对方呈现 → BOM/导出重新生成。**

## 2. 单一数据来源

```text
form / architectureOverrides
  -> currentEngine().calculate()
  -> BOMArchitecture.apply / annotate
  -> ArchitectureResult (+ monotonically increasing revision)
       ├─ architecture-editor.refresh(result)     [架构会话]
       ├─ viewGroups(result) / Materials          [BOM 会话]
       ├─ exportExcel / exportCsv / exportJson     [BOM 会话]
       └─ architectureSync.build(...)             [共享 handoff]
```

`r.revision` 由 `generateNow()` 递增。**网络模式、revision 和人工覆盖必须作为整体同步，不能只复制节点数量。** 切换 RoCE/IB 时以新的 `networkType` 作为独立设计域，不能误用前一种模式的覆盖。

## 3. 交换文件

默认交换目录：`exchange/`

| 文件 | 方向 | 内容 |
|---|---|---|
| `latest-architecture.json` | BOM 会话 → 架构呈现会话 | 源输入、计算拓扑、人工覆盖、容量检查、警告、架构所有者 |
| `latest-bom-package.json` | BOM 会话 → 物料/采购复核 | 当前视图的分类物料明细、类型、公式标签、稳定 revision |
| `latest-export.json`（可选） | BOM 会话 → 二次处理 | 与原来的 JSON 下载兼容，并新增 `handoff` 与 `materialGroups` |

### 元数据约定

Shared 头均含：

- `schema = "aolani.network-architecture/handoff"`
- `schemaVersion = 1`
- `revision`、`revisionKey = "<networkType>:<revision>"`
- `networkType = "roce" | "ib"`
- `project.name`、`project.technology`、`project.source`
- `generatedAt`
- `producer.sessionRole = "bom"`
- `presentationTarget.sessionId = "session-1e52753f-9126-4d33-ab5a-2c2461a23e3b"`
- `control.sourceIsAuthoritative = true`
- `control.modifyProtocol = "engine -> revision regeneration -> handoff; never edit independent BOM cells"`

架构输入文件额外含 `input`、`architecture`、`computeNetwork`、`convergedNetwork`、`oobNetwork`、`architectureAuto`、`overrides` 与 `capacityChecks`。

BOM 包额外含 `stats`、`groups[].count`、`groups[].items[].materialType`、`itemCount`、`warnings`、`notes`、`revisionSummary`。

## 4. 实际使用方式

### 同页直接互操作（首选）

对方渲染器使用当前 `state.result` 和它自己的 `renderTopology(result)`；本会话只在它刷新后创建 handoff。它无需重复调用另一套计算。

浏览器 API：

```js
BOMStudio.getResult();               // 当前共享计算结果，权威来源
BOMStudio.getForm();                // 当前表单（不应直接覆盖编辑器状态）
BOMStudio.getHandoff();             // 当前架构 handoff（输入 + 控制元数据）
BOMStudio.exportArchitectureJson(); // 下载当前 latest-architecture.json
```

### 文件交换

1. 页面右上方 **导出 → 架构 JSON（共享）**，下载 `latest-architecture.json` 到 `exchange/`。
2. 原 **JSON** 按钮下载含 `handoff` 和 `materialGroups` 的 BOM 数据包。
3. 架构会话只读这些文件，保证 `schema`、`schemaVersion`、`revisionKey`、`networkType` 一致后呈现。普通 JSON / XLSX / CSV 不替代交换协议。
4. 离线或需要原子落盘时，可调用：

```bash
node scripts/sync-handoff.mjs
```

脚本从**当前引擎**生成样例 handoff，使用临时文件后 rename 原子落盘。对于每次实时应用，仍以浏览器当前 result 为准，不是后台轮询另一个值。

## 5. 校验与接受条件

消费者先验证，再呈现：

```js
packet.schema === 'aolani.network-architecture/handoff'
packet.schemaVersion === 1
packet.revisionKey === `${packet.networkType}:${packet.revision}`
packet.networkType === 当前设计域
packet.validation.valid === true
packet.presentationTarget.sessionId 为上述架构会话
```

任意条件不匹配：**拒绝消费并保留旧 revision，不渲染那个包**。不要为了“看似同步”静默选回旧拓扑。若 `validation.valid === false`，不生成可信拓扑或 BOM。

必须对账：

- `compute.leaves / spines / superspines`、Leaf–Spine 链路与 `bom` 对应行的数量一致；
- 服务器分组、端口类型与其对应 Leaf 光模块/分支物料一致；
- OOB 设备与其 BOM 及 DAC 开关一致，不能低值光模块与高值 DAC 双计；
- 人工行 `manualKey` 与 `overrides` 一致，自动值与人工值不得互换；
- `itemCount = Σ groups[].items.length`，类型与 `M1–M10` 的分类保持一致；
- BOM diff 指向同一 `revisionKey`，不能把上个 revision 的差异混入新图。

## 6. 页面布局建议（按现有页面，不重画）

### 桌面

1. **左侧输入区**：保持表单与现有分组设计，不新增可能影响架构层语义的控制项。
2. **右上主信息区**：保留 headline、当前网络技术、层级、GPU 数量和 errors/warnings。尽量将 REVISION 与来源状态只在 BOM 区展示，避免信息过载。
3. **主图：呈现会话所有**：由它对齐既有框架、三组网络 Fabric 与编辑弹窗；BOM 会话不添加复制节点、不同口径边或替代链路。
4. **主图下 BOM 区**：M1–M10 物料类型 chips 为首选视图；`按功能域`仍可回看 N1–N8 分区。每次分组只改展示，不改 revision。
5. **组元/明细区**：先显示网络关键端口和告警，再看物料行；人工行明确标识自动值并支持恢复 RA；不模拟未在白名单的设备。
6. **右上导出入口**：`导出` 分中文 CSV、英文 CSV、中文 XLSX、英文 XLSX、架构 JSON；独立 JSON 按钮为完整 BOM JSON 包。

### 移动端

- 单列输入与折叠分组。“查看架构与 BOM 结果”跳到结果区，避免必须重新穿越整张图。
- 架构图用横向滚动或放大图，避免低分辨率缩小；节点编辑使用原生 dialog，保留“取消”和 Escape 出口。
- BOM 仅保留类别、型号、数量、单位列；详细说明通过展开/搜索或下载获取，不增加横向硬挤。

### 信息层级

`输入与规模 → 架构与节点编辑 → 节点覆盖/告警 → BOM 分组 → 导出复核`。

**避免在同一位置同时叠加“类型、功能域、层级、人工源、容量、修改时间”五种 badges。** 警告仍保留在拓扑/BOM 相邻处，但显示一次即可。

第二部分（项目保存、机房/机柜信息与可编辑 Rack Layout）另见：[Part 2 实施方案](part2-rack-layout.md)。

## 7. 不写自动同步服务器的理由

页面可以 `file://` 离线运行，本身没有服务进程，也没有后端 API。不能可靠地静默改写服务器交换文件，所以采用以下两种同步途径：

1. 当前页面共享 `state.result`，天然单源；
2. 用户显式下载 JSON 到共享目录，或运行原子导出脚本。

新增 localStorage、后端服务、其他 GUI page/路由或个人页面都不需要，也不在本次范围内。保持现有 Web 页面，不改 DeepSeek Harness 应用外壳。

## 8. 已知边界

此协作只同步已经被引擎承认的概念设计。它不替代 NVIDIA 的 RA 验证，也不自动解决三层共享 Common Core 端口分配、OOB 上联介质/数量、非公开设计点外推、长度极性或者采购价格。

## 9. 页面体验与本次展示层 ownership

2026-11-23 页面体验审查（lead）已完成导航层级、冻结源入口、BOM 操作语义、导出键盘行为、手机明细与 Rack 前置状态优化，完整证据见 [页面审查与修复记录](presentation-review.md)。

- 新增 `page-experience.css` / `js/page-experience.js` 属于展示辅助层，不修改 `ArchitectureResult`、revision 或画布几何。
- 架构会话继续拥有 `x6-fabric.js`、`topology-editor.js` 与 `custom-*.js`，无需合并另一套 renderer。
- 若页面需重新设计，请优先维护已有的 `BOMStudio.getResult()`、`getForm()` 和 `WorkspaceNavigation`，不要从 DOM 文案反算设备数量。
- 当前 112 柜 IB 的 `20,160` 引擎结果与旧断言 `16,128` 不一致，已作为功能会话核对项；不是展示修复的已解决结论。
- 页面回归：`python3 -B tests/page-experience.test.py`；实际生成截图和问题边界均记录在审查文档。

## 10. Source 182 光学物料与可核对计算

- [182 光模块对照与 BOM 细化](source-182-optics-audit.md)：直接读取 Source 原始 XLSX，对端别、OPN、数量和公式逐项比较。Source 是客户 v0.9 Draft，不能用来混淆批准 AVL。
- RoCE 计算网 N1 模块已按节点／Leaf 下联／Leaf 上联／Spine 等端别细分；三层另列上端两级。人工修改仍通过引擎重新生成，不在页面二次计算。
- `bom.items[].lineSpec` 是可序列化的审计字段，包含端别、800G 总速率、400G 逻辑链路、OPN、公式、Source 单元格及原始公式。重新呈现时应保留，不得按“模块用 DR4”一句笼统推断。
- 参考一致性与不动总量门槛：`node --test tests/source-optics.test.js tests/topology-engine.test.js tests/engine.test.js`。Source 里的 0.5% 备件仍作为采购范围复核项，不混入物理 optics 数量。
