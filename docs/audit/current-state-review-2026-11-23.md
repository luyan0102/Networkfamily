# Network Family · GB300 BOM 与 Part 2 落位 · 当前态审查与落地方案

日期：2026-11-23  
审查对象：`/Users/luyan/Desktop/TT/NetworkFamily` 当前工作区（非 Git 仓库，以下结论均绑定本次文件状态）  
审查方式：代码通读 + Node 引擎实算 + 三路独立子审查（BOM / 布局 / 视图）+ 浏览器实测  
证据目录：[`artifacts/audit-2026-11-23/`](../../artifacts/audit-2026-11-23/)

> 本文是新增的当前态审查，不改写历史审查记录（[`rd-bom-web-review-2026-11-23.md`](rd-bom-web-review-2026-11-23.md) 等保留原样）。

---

## 0. 结论

**BOM 的规模/拓扑表已经对上 NV RD，但“光学模型”和“物料闭合”仍是半成品；Part 2 的设备集合闭合了，但物理落位还没有按 RD Appendix F 的 HAC 组织。当前版本可以演示，不能作为已验收的采购/施工基线。**

| 领域 | 当前判断 |
|---|---|
| GB300 Spectrum-X 计算网 Leaf/Spine/链路 | 与 RD Table 4 一致；98/182 柜与客户 BOM 的计算网四行数量逐项一致 |
| GB300 InfiniBand 计算网 Leaf/Spine/Core/链路 | 与 RD Table 3 一致；144 柜与 YCO v0.4 的计算网三段一致 |
| IB 三层 Spine-Core | **漏算 Spine 侧模块**：288 柜 62,208（应 72,576），576 柜 124,416（应 145,152） |
| 融合网光学 | RoCE 已切到“每设备 800G 双口”模型，但 Border 和人工覆盖仍走旧公式；IB 仍整体走“每链路单口 400G”，CI/HPS Leaf 超过 64 笼位 |
| 拓扑保存 | 保存一次 RoCE 物理拓扑会多算 16,384 个 Leaf-Spine 光学，BOM 光学行 57,388、stats 回到 44,628 |
| 共享 Common Core | 三层规模下端口超卖，仍返回 `valid=true`，只给一条提醒 |
| 输入边界 | IB 显式 `[]` 会恢复成 64 台；0 台机柜被默认成 112；非法覆盖在 IB 会抛 `RangeError` |
| Part 2 设备集合 | 八个角色与冻结 BOM 逐项相等；共享 Core 只计一次；这部分已修好 |
| Part 2 物理落位 | 按设备类型排 26 行，HAC 没有本地支持柜；两层 Spine 被放进 HAC；16 台 Eth/OOB 柜与 RD 8 台/24kW 冲突 |
| 数据完整性 | 机房深度会被静默放大（41,000→54,900mm）；项目配对不校验 revision/fingerprint/hall ID；表格注入可执行 |
| 视图/工作流 | 主链路能走通；但生成后无返回入口、两个模板下载不可用、项目导入监听器丢失、KPI 分项少 4 台 |
| 回归 | `engine 23/25`、`source-optics` 崩溃、`custom-fabric 20/21`、`rd-alignment` 失败、`shared-app-contract` 发现 `undefined/NaN`；只有 layout 17/17 和浏览器主流程通过 |

---

## 1. 我实际读过的逻辑与视图

### 1.1 计算与 BOM

- **输入与架构解析**：[`engine.js`](../../js/engine.js) `resolveArchitecture/normalizeAppGroups`；[`engine-ib.js`](../../js/engine-ib.js) `resolve`。
- **计算网**：`computeNetwork`（RoCE）与 `computeNetwork`（IB）。RoCE 走 SU/Leaf/Spine 分档；IB 走 SU Group/16 柜、2-Tier 8/18/36/72、3-Tier 288/576 + Core 144/288。
- **融合网**：`convergedNetwork`（两份引擎各一套）。CI/HPS/Control/Border 的 Leaf/Spine/Core、端口与链路。
- **OOB**：RoCE 每 14 柜、IB 每 16 柜，每 HAC 7×SN2201 + 2×SN4700 Spine；Core Pod 另设。
- **光学**：RoCE 新增 `opticalEndpoint/buildConvergedOpticalModel/convergedOpticalItems`（每设备 800G 双口、64 笼位）；IB 仍用 `hpsOptics = ... *2` 的旧公式。
- **BOM 行**：[`engine.js`](../../js/engine.js) `buildBom` 645–935；[`engine-ib.js`](../../js/engine-ib.js) `buildBom` 239–380。
- **统计/导出**：`buildStats`、[`bom-document.js`](../../js/bom-document.js) Summary/BOM/Calc/Inputs。
- **人工覆盖**：[`architecture.js`](../../js/architecture.js) `apply/deriveCompute/deriveConverged/deriveOob`。

### 1.2 Part 2 落位

- 机柜骨架：[`layout-model.js`](../../js/layout-model.js) `sourceInventory → componentSource → defaultState → layoutRows → validate`。
- 交互与项目：[`layout-studio.js`](../../js/layout-studio.js)、[`project-store.js`](../../js/project-store.js)、[`data-hall.js`](../../js/data-hall.js)、[`data-hall-excel.js`](../../js/data-hall-excel.js)。
- 渲染：[`layout-renderer.js`](../../js/layout-renderer.js)。
- 页面入口：[`index.html`](../../index.html) 三个工作区（BOM Studio / Rack 布局 / 项目）；结果页四个签（BOM 清单 / 物理拓扑 / 架构与计算 / 假设与来源）。

### 1.3 依据

- [`Source/NCP RD GB300 NVL72 with SpectrumX version3_2026-11-19_无水印.pdf`](../../Source/NCP%20RD%20GB300%20NVL72%20with%20SpectrumX%20version3_2026-11-19_无水印.pdf)，文本件 [`research/roce-rd.txt`](../../research/roce-rd.txt)。
- [`Source/NVIDIA Cloud Partner Reference Design - GB300 NVL72 Systems with InfiniBand-v5.1_无水印.pdf`](../../Source/NVIDIA%20Cloud%20Partner%20Reference%20Design%20-%20GB300%20NVL72%20Systems%20with%20InfiniBand-v5.1_无水印.pdf)，文本件 [`research/ib-rd.txt`](../../research/ib-rd.txt)。
- 客户样例：98 柜 v0.3、182 柜 v0.9、YCO 144 柜 v0.4（是 `Budgetary/Draft` 采购草稿，不是 RD 表格本身）。
- 额外 RD：HGX B300 SPX v2 / IB v4.1、Vera Rubin NVL72 SPX v4 / IB v2、144+16 XDR v0.5（**当前引擎未覆盖**，见 §6）。

---

## 2. P0：会改变采购/验收结果的问题

### P0-1 IB 三层 Spine-Core 漏掉 Spine 侧模块

`js/engine-ib.js:75-90` 的 `opticsBreakdown` 只有 `leafDown / leafUp / spine / core` 四段；`spineCoreLinks` 只算了 Core 端，没有算 Spine 上联端。

| 规模 | 当前 `compute.optics` | 应有（逐设备取整） | 差额 |
|---|---:|---:|---:|
| 112 柜（两层） | 20,160 | 20,160 | 0 |
| 288 柜（三层） | 62,208 | **72,576** | 10,368 |
| 576 柜（三层） | 124,416 | **145,152** | 20,736 |

证据：[`bom/cases.json`](../../artifacts/audit-2026-11-23/bom/cases.json) `auditChecks.ibCageAudit288/576`；代码 `engine-ib.js:88-90`。

**修复**：增加 `spineUpOptics = perDevice(spineCoreLinks, spines)`，并把 `switchOptics`、`compute.optics`、N1 模块行、`stats.totalOptics`、Excel Calc/说明一起改为五段求和；补 288/576 断言。

### P0-2 融合网光学有两套模型，且都没有完全闭合

**RoCE**：新模型已经能保证每台 SN5610 ≤64 笼位（112 柜最大 50），但：

- Border BOM 行固定 `2 × 32 条链路 = 64`（`engine.js:907`），模型实际是 **40**（SN5610 双口 8 + SN4700 单口 16 + 对端 16），`stats` 仍按 64。**当前 41,004 里有 24 个是 Border 多算的**。
- 人工覆盖时 `architecture.js:70-100` 仍用旧公式覆盖 `ciOptics/hpsOptics/cpOptics`，但 `convergedOpticalModel` 不重建。实测 `hpsLeaf:16`：`stats.totalOptics=45,652`，BOM 光学行合计仍是 **41,004**，`opticalModel` 里 HPS Leaf 还是 8 台。

**InfiniBand**：`engine-ib.js:154,182,186` 仍按“每条逻辑链路两端各一只单口 400G”计：

| 112 柜 IB | 每 Leaf 链路 | 单口模型笼位 | SN5610 上限 | 双口模型笼位 |
|---|---:|---:|---:|---:|
| CI Leaf | 80 | **80** | 64 | 44 |
| HPS Leaf | 80 | **80** | 64 | 40 |
| 288 柜 CI Spine | 76 | **76** | 64 | 40 |
| 288 柜 HPS Spine | 112 | **112** | 64 | 56 |

证据：[`bom/cases.json`](../../artifacts/audit-2026-11-23/bom/cases.json) `ibCageAudit112/288/576`、`overrideDivergence`、`borderDivergence`。

**修复**：把 `opticalEndpoint/buildConvergedOpticalModel/convergedOpticalItems` 提升为两份引擎共用的单一模块（或 `BOMEngine.helpers` 导出），IB 的 N2/N3/N4 行改由模型生成；Border 也走模型；`architecture.deriveConverged` 在任何覆盖后重建模型；`buildStats` 只从模型取总数。验收不变量：`BOM 光学行合计 = stats.totalOptics = 模型 totals`，且每个交换端 `used ≤ 64`。

> 口径结论：旧 44,628 在物理上放不进 64 笼位（CI Leaf 79、共享 Spine 99、HPS Leaf 80），不应作为“正确基线”。按统一模型修正 Border 后，112 柜 RoCE 物理总量应为 **40,980**；IB 需重算后冻结新基线。客户 182 BOM 只覆盖计算网，正好证明 800G 双口模型是正确的。

### P0-3 三层共享 Common Core 超卖但仍 `valid=true`

`architecture.js:125-129` 和 `engine.js:582-586` 只 push warning；`result.valid` 仍为 true，BOM 继续按 12/48 台 Core 外发。

- 224 柜：CI 1,536 + HPS 576 + Control 8 = 2,120 个 400G 逻辑端口，12 台 Core 只有 1,536。
- 896 柜：8,456 vs 48 台 × 128 = 6,144。
- 按 800G 双口笼位：224 柜 Common Core 每台需 91 笼位（上限 64）。

这是 RD 本身没有给出“三 fabric 共享后 Core 如何加台”的空白，不能由工具自行编数。

**修复**：
1. 增加 `capacityChecks.commonCore` 的硬门槛：`reviewRequired=true`，UI 红色“需 NVIDIA 工程复核”，导出 Summary 首屏标注，禁止“已校验可采购”文案。
2. 同时给一个 **engineering estimate**（例如 `ceil(spineCoreLinks/128)` 台）但明确标 `assumption`，不覆盖 RD 表格数。
3. 若产品要求“可保存”，保存可以保留，但项目状态必须是 `review` 而不是 `validated`；Report/JSON 带同一状态。

### P0-4 输入边界不统一

| 输入 | 当前行为 | 应有行为 |
|---|---|---|
| IB `appServerGroups: []` | 恢复默认 64 台（`engine-ib.js:157`） | 0 台 |
| RoCE `appServerGroups: []` / `qty:0` | 0 台（已修） | 0 台 |
| `racks: 0` | 被默认成 112（`engine.js:1030`） | 结构化错误：至少 1 柜 |
| IB `computeLeaf:0` / `computeSpine:0` | 抛 `RangeError` | 返回 errors，`valid=false`，不产生半套 BOM |
| IB `hpsLeaf:-9` | 归 0，BOM 仍可能 valid | 明确“必需设备不能为 0”，或标人工容量不足 |
| 缺失 `includeOptics` 的 IB 调用 | 静默 0 光学 | 合并 DEFAULTS，与 RoCE 一致 |

证据：[`bom/cases.json`](../../artifacts/audit-2026-11-23/bom/cases.json) `edgeCases`。

**修复**：把 `normalizeAppGroups` 和输入 DEFAULTS 提取为共享函数；两份引擎都走同一套校验；非法覆盖返回 `errors[]`，不在 `derive*` 里抛异常。

### P0-5 保存物理拓扑会把 Leaf-Spine 光学再加一遍

`topology-engine.js:218-220` 仍用旧正则 `/Leaf \/ Spine \/ SuperSpine 侧/` 找“主光学行”；当前引擎已把它拆成 `Leaf端` / `Spine端` 两行，匹配不到，于是新插一条 16,384 的 `Leaf ↔ Spine` 行，却没有扣掉原两行。`architecture.js:70-100` 又把 converged 光学改回旧公式。

112 柜实测：BOM 项 59→60，N1 光学合计 32,640→49,024，全 BOM 光学行合计 **57,388**，`stats.totalOptics` 却是 **44,628**；`ciOptics/hpsOptics/cpOptics` 回到 10,112/1,280/224。

现有 `tests/topology-engine.test.js:24` 之所以通过，是因为它断言的是 44,628 而不是 BOM 合计。

**修复**：按 `lineSpec.segment/endpoint` 识别新旧主光学行；加新行前先扣当前主分配；用 BOM 反算 `stats`；增加“保存后 `stats.totalOptics === 光学行合计`”不变量。这个修复必须在 P0-2 的统一模型之后做，否则会互相覆盖。

---

## 3. P1：Part 2 落位与数据完整性

### P1-1 设备集合闭合 ✅，物理组织不合格

已确认：112 RoCE = 112 GPU + 384 计算交换机 + 92 融合 + 80 外部 OOB + 4 Core/Border + 64 HPS + 64 app + 32 CDU，全部与源 BOM 相等；896 柜共享 Core 只算 48 台（总计 1,076，不是 1,124）。这是当前 Part 2 最扎实的部分。

但 [`layout-model.js:170-194`](../../js/layout-model.js) 按设备类型分行：16 行 GPU → 3 行 SpX → 1 行 Eth → 1 行 Core → 5 行 OOB → 1 行 HPS → 2 行 CDU → 1 行 Spare。结果：

- 26 行，HAC 的两个 7 柜行没有 Spectrum-X / Eth / OOB / CDU。
- `hacId=(i)=>HAC-(i%hacs)` 是按 **机柜序号** 分组，112 RoCE 下 HAC-07/08 没有 Eth，HAC-06/07/08 没有 OOB；896 柜有 9 个 HAC 没有 Eth、27 个没有 OOB。
- 两层计算网 128 台 Spine 被放进 HAC SpX 柜；RD 明确两层 Spine 在 Core Pod。
- Eth/OOB 用 `supportDensity=16`，16 台 Eth 的功率被写成 24kW（`member*1.5`），实际 16×2.75=44kW；改到 60kW 也不会新增错误。

证据：[`layout/findings.md`](../../artifacts/audit-2026-11-23/layout/findings.md) §2–§4；[`layout/cases.json`](../../artifacts/audit-2026-11-23/layout/cases.json)。

### P1-2 机房深度被静默改写

`layout-model.js:253`：`depthMm = max(输入, roomDepthFor(plans))`。实测 Data Hall 41,000mm → 布局 54,900mm，仍显示“校验通过”；896 柜被拉成 374,700mm 单房间。保存的项目同时保留 `dataHall.space.depthMm=41000` 和 `layout.settings.depthMm=54900`。

**修复**：输入深度是约束，不是建议；排不下就报 `room-depth-short`，要求拆 Hall/减行/加密度，或由用户显式确认扩展并记录 `expandedDepthMm`。896 柜必须走多 Hall/DU 拆分，不能自动生成 374 米房间。

### P1-3 项目/机房配对缺 revision、fingerprint、hall 身份

`project-store.js:55-66` 只校验 networkType、backbone racks、sourceBomId、inputKey。实测 `resultRevision=999` 可保存；布局 `roomId=OTHER-HALL` 与 hall `DC1-MH-A` 可保存；导入无 `dataHall` 的项目会复用上一份 hall。

**修复**：保存前比对 `source.fingerprint`、`source.revision`、`layout.sourceRevision`、`layout.settings.roomId === hall.identity.hallId`、hall 尺寸/行台账；导入时无 `dataHall` 就清空并要求重新确认。`sourceBomId:null` 的导入要无条件走 `BomVersions.create`，当前 `layout-studio.js:567` 会 `bom.id` 空引用。

### P1-4 注入面

- `layout-renderer.js:21,24,26` 把 `widthMm/depthMm/rowMarginMm/sitePowerMw/aisleMm` 原样拼进 SVG 属性；`widthMm='9000" onload=...'` 会在根 SVG 产生 `onload`。
- `layout-studio.js:89` 的机柜表把 `rack.id/rowId` 原样写入 `innerHTML`；浏览器实测可插入 `<img onerror>` 并执行。
- 现有测试只覆盖 SVG 的 `rack.id` 路径。

**修复**：所有 SVG/HTML 属性统一 `escape`/`safeAttr`；设置项先 `Number.isFinite` 再渲染；表体也走 `esc`；补真实浏览器恶意 fixture。

### P1-5 生成后的工作流断点

- 生成后输入面板隐藏，结果页没有“更换冻结 BOM / 编辑 Data Hall”，只能“重新分”。
- `initializeMarkup()` 重建子树后，`#rlImportFile/#hallValidateBtn` 的直接监听器丢失；实测 change 监听 1→0。
- 两个模板下载：JSON 按钮无 handler；Excel 按钮因 `DataHall.template()` 不通过证据门禁而抛未捕获异常。
- KPI 交换机分项 `384+92+304=780`，总数 784，少 Border 4 台。
- Hero 写“Control Leaf 端口”却显示 13.3%。
- 默认落在“物理拓扑”，与 BOM Studio 首签“BOM 清单”矛盾。

**修复**：结果页增加“来源/机房”摘要与编辑入口；用事件委托；模板下载改为“结构有效的空白模板 + 不触发证据门禁”；KPI 分项与总数同源；文案与默认签修正；移动端 `min-width:0`。

### P1-6 BOM 配套缺口：IB 控制节点与 Excel 笼位

- IB 引擎自动算 `controlNodes = ceil(5×racks/4+12)`（112 柜 152 台、288 柜 372 台、576 柜 732 台），并为它们买了 200G 光模块和 1:2 分支，但服务器 BOM 只有 HPS + 用户普通服务器，`serverCount` 不含控制节点。**买了网络物料，却没有服务器行**。
- Excel `Inputs` 写了可编辑公式，但没有实现三层设计点吸附（引擎 449 柜 → 896 柜/128 SU，Excel `ROUNDUP(449/7)=65 SU/455 柜`）；`Calc`/`Inputs` 只列 `capacityChecks`，**不列 `opticalCageChecks`**，导出读者看不到 64 笼位失败。
- 自定义拓扑导出仍有 `undefined/NaN`（`shared-app-contract`），且 Summary 仍写 NVIDIA 参考设计。

**修复**：控制节点要么补 S2/S3 行并计入 `serverCount` 与 Part 2 设备集合，要么明确标“容量预留、不采购”，二者只能选一；Excel 要么实现完整吸附，要么把不可安全重算的单元格改成静态快照并标注；导出必须带 `opticalCageChecks`；自定义 profile 走独立 Summary。

---

## 4. P2：文档、测试与可维护性

### P2-1 回归是红的，且文档引用旧数

| 检查 | 结果 |
|---|---|
| `node tests/engine.test.js` | **23/25**（RoCE total 41,004≠44,628；224 柜 HPS optics 1,254≠2,368） |
| `node tests/source-optics.test.js` | 在默认 112 柜处 **抛错**（41004≠44628） |
| `node tests/custom-fabric.test.js` | **20/21**（模块显示名新增 OPN 前缀） |
| `python3 tests/rd-alignment.test.py` | 失败（仍断言 44,628） |
| `python3 tests/shared-app-contract.test.py` | 失败：自定义工作簿含 `undefined/NaN` |
| `node tests/layout.test.js` | 17/17 通过（但没有断言文档样例/HAC 局部性） |
| `python3 tests/page-experience.test.py` / `layout-browser.py` | 通过 |

文档旧数：README 44,628 / 52 行；`docs/physical-topology-v1.md` 44,628；`docs/collaboration/part2-rack-layout.md` 228 柜/19 行/16.904MW，实际 214/26/16.68。按文档的 19 行台账生成会被拒绝（需要 26 行）。

**处理原则**：不为了变绿改预期。先用统一模型重算并冻结基线，再一次性更新测试、README、文档；同时补“文档样例可生成/可保存”的回归。

### P2-2 自定义拓扑导出污染

`shared-app-contract` 在自定义工作簿里发现 `undefined/NaN`：自定义结果 `arch.su=0`、`racksPerSU` 缺失、`hpsSpec` 缺失，`bom-document.js` 仍按 NVIDIA 模板生成 `SU × undefined`、`BEA*undefined`、`undefined/undefined`，且参考设计写 NVIDIA。

**修复**：`bom-document` 增加 profile 分支；自定义 profile 使用通用 Summary/Calc（或只输出 BOM + Inputs），不出现 NVIDIA 来源；公式单元格在字段缺失时直接写静态值。

### P2-3 来源标签混用

BOM 里出现 `Source v0.9 Draft E13`、`MMS4X00-NM-FLT/T`。这些来自客户 182 BOM，不是 RD 表格或唯一 AVL。RD 原文只说“consult NVIDIA for approved transceiver options”。

**修复**：tag 区分 `doc / sample / assumption`；把客户 98/182/144 的 OPN 标为“参考客户草稿，需 AVL 确认”，不要写成 RD 规定。设计点表格继续标 `doc`。

### P2-4 多平台没有 profile 层

当前 `engine.js` / `engine-ib.js` 把 GB300 的 72 GPU/柜、SU 规则、SN5610/Q3400 端口模型写死。`Source` 里另有：

- HGX B300 NVL8 · Spectrum-X v2 / IB v4.1
- Vera Rubin NVL72 · Spectrum-X v4 / IB v2
- 144+16 XDR v0.5（GB300）

这些不能靠 if 分支堆进现有引擎。要做“Network Family”，需要 `ReferenceProfile` 注册表（平台、GPU/柜、SU 规则、表号、交换机型号/端口、光学规则、OOB/Converged 表），引擎只接收 profile；GB300 作为第一个 profile 稳定后，再按 profile 增加 HGX/Vera Rubin。

---

## 5. 建议的落地方案与顺序

### 阶段 0：冻结基线，阻止继续漂移（0.5–1 天）

1. 记录当前文件哈希（非 Git 仓库），生成 `baseline.json`。
2. 把 `engine 23/25`、`source-optics`、`custom-fabric`、`rd-alignment`、`shared-app-contract` 的失败登记为“已知红”，不得在总结里写“全绿”。
3. 冻结 112 / 224 / 896 RoCE、112 / 144 / 288 / 576 IB 的当前 JSON 作为对照。

### 阶段 1：BOM 数值与物理闭合（建议先做）

1. IB `opticsBreakdown` 增加 Spine-Core 的 Spine 侧；288=72,576、576=145,152。
2. 抽出唯一的 `ConvergedOptics` 模型，RoCE/IB/Border/人工覆盖共用；覆盖后重建。
3. 统一 `BOM 光学行合计 = stats = model`；每个交换端 ≤64 笼位。
4. 修复物理拓扑保存：按 `lineSpec` 扣旧主光学行，禁止保存后 stats 回到 44,628。
5. Common Core 从 warning 升级为 `reviewRequired`（不静默 valid）。
6. 统一输入规范化：`[]`/0、racks 0、非法覆盖、IB DEFAULTS。
7. 更新/新增测试与文档数字；把 40,980（RoCE 统一模型）作为新基线，除非产品明确要求保留 44,628 旧口径（不推荐）。
8. Excel：非设计点不再输出会误导的“可编辑公式”；自定义 profile 无 `undefined/NaN`、无 NVIDIA 错源；导出带 `opticalCageChecks`。

**验收**：288/576 IB 光学；RoCE 每类交换端笼位；`BOM=stats=model`；非法输入有结构化错误；Excel 实际重算与引擎一致。

### 阶段 2：Part 2 按 RD HAC 重排（建议紧随其后）

1. 生成器改为“每个 HAC 一个 block”：两行 GPU（7+7 或 8+8），行内放 Spectrum-X / Eth / OOB / CDU；两层 Spine 与三层 SuperSpine/Core 放 Core Pod。
2. 支持密度按 RD 默认：SpX 8（Quad）/16（Dual），Eth 8/HAC（4/行），OOB 7 leaf+2 spine/HAC；功率按 2.75/1.5/0.5 kW 计算，Eth ≤24kW。
3. 机房深度不自动放大；排不下报错；896 柜多 Hall/DU。
4. 闭合校验增加：每 HAC 支持设备、每 HAC CDU 负载、in-rack TOR、共享 Core 唯一、per-tier placement。
5. 预期 112 柜仍是约 214 个机柜（HAC 局部化后行数减少，机柜数不变）；文档样例随生成器重算，不再写 228/19。

**验收**：112 RoCE 每个 HAC 有 32 SpX leaf（4 柜）、8 Eth、9 OOB、4 CDU；两层 Spine 在 Core Pod；`valid` 只在真实适配时通过；测试覆盖文档样例。

### 阶段 3：数据完整性与工作流

1. 项目配对：revision + fingerprint + hall ID + 尺寸；导入 null sourceBomId 不崩。
2. 全部 SVG/HTML 转义；真实浏览器注入回归。
3. 事件委托/重新绑定；模板下载；生成后编辑入口；KPI 分项；移动端。
4. 版本管理（冻结列表/重命名/删除/占用提示）。

### 阶段 4：多平台 profile（可独立立项）

按 `ReferenceProfile` 逐步加 HGX B300、Vera Rubin；每个 profile 有自己的表号、设计点、交换机与光学规则，不复制第二套 UI。

---

## 6. 需要拍板的三件事

1. **光学口径**：采用物理可实现的“每设备 800G 双口”单一模型（RoCE 约 40,980，IB 重算），并据此更新文档/测试；还是保留 44,628 旧口径？建议前者。
2. **Part 2 形态**：按 RD HAC 局部化重排（推荐），还是保留当前“按设备类型分行”的概念布局？前者改动更大，但才符合“机柜落位规划”。
3. **本期范围**：先完成 GB300（RoCE+IB）闭环，还是同时启动 HGX B300 / Vera Rubin profile？建议先把 GB300 做扎实，profile 化放下一阶段。

---

## 7. 可重放命令

```bash
cd /Users/luyan/Desktop/TT/NetworkFamily
node tests/engine.test.js
node tests/source-optics.test.js
node tests/custom-fabric.test.js
node tests/layout.test.js
python3 tests/rd-alignment.test.py
python3 tests/layout-browser.py
python3 tests/page-experience.test.py
python3 tests/shared-app-contract.test.py
node artifacts/audit-2026-11-23/bom/dump.js
node artifacts/audit-2026-11-23/layout/dump.js
python3 artifacts/audit-2026-11-23/layout/probes.js
```

三路原始证据：

- BOM：[`bom/cases.json`](../../artifacts/audit-2026-11-23/bom/cases.json)、`bom/test-output.txt`
- 布局：[`layout/findings.md`](../../artifacts/audit-2026-11-23/layout/findings.md)、[`layout/cases.json`](../../artifacts/audit-2026-11-23/layout/cases.json)、`layout/probes.json`
- 视图：[`ux/findings.md`](../../artifacts/audit-2026-11-23/ux/findings.md)、`ux/walk.log`、`ux/screens/`

---

**边界声明**：本文能证明“当前代码在这些输入下的实际行为”，不能证明 NVIDIA 已认证任何采购配置；RD 未给唯一的融合网光学配比、Common Core 加台规则和机房尺寸，均需 NVIDIA/工程复核。
