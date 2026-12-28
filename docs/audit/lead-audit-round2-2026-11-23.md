# 第二轮独立审查：当前缺漏清单（2026-11-23 19:45 +08:00）

工作目录 `/Users/luyan/Desktop/TT/NetworkFamily`。本文件是 lead 独立复核结果，用于派工与复验，不替代 [原审查](rd-bom-web-review-2026-11-23.md)。

## 0. 复核方法（可重放）

| 手段 | 命令 |
|---|---|
| 主/IB 引擎数值 | `node scripts/compare-current-bom.js` → `artifacts/rd-review/current-engine-cases.json` |
| 源工作簿真值 | `artifacts/rd-review/evaluated-source-rows.json`（由 `Source/*.xlsx` 复算导出） |
| 契约验收 | `node artifacts/repair/integration/acceptance.js` |
| 单测 | `node tests/engine.test.js`、`node tests/custom-fabric.test.js`、`node tests/source-optics.test.js`、`node tests/layout.test.js` |
| 浏览器 | 本地静态服务 `python3 -m http.server 8765` 后跑 `tests/*.py` |

当前实际结果（2026-11-23 19:40 取样）：

- `tests/engine.test.js` **23/25**
- `tests/custom-fabric.test.js` **20/21**
- `tests/source-optics.test.js` **抛错**（41004 !== 44628）
- `tests/rd-alignment.test.py` **失败**（RoCE 默认 totalOptics 不是 44628）
- `tests/shared-app-contract.test.py` **失败**（自定义工作簿含 `undefined`/`NaN`）
- `tests/browser.test.py` 16/16、`tests/layout-browser.py`、`tests/rack-ux-browser.py` 11/11、`tests/page-experience.test.py` 12/12、`tests/documents.test.py` 9 本、`tests/accessibility.test.py` 通过
- `node tests/topology-engine.test.js`、`node tests/layout.test.js` 17/17、`node tests/materials.test.js` 通过

## 1. P0 · BOM / 光学（写权限：`js/engine.js`、`js/engine-ib.js`、`js/architecture.js`、`js/bom-document.js` + 对应测试）

### P0-1 IB 288/576 仍缺 Spine–Core 的 Spine 侧端点

实测：`compute.optics` = **62,208 / 124,416**，`spineUpOptics` 为 0/未定义；`coreOptics` 10,368 / 20,736 只算了 Core 侧。
要求：288→**72,576**、576→**145,152**，并保持 `hostOptics+leafDown+leafUp+spine+spineUp+coreOptics === optics` 的分解恒等式（112 柜 `spineUpOptics` 必须仍为 0）。

### P0-2 IB 融合网仍是“一逻辑端口一模块”的旧模型，且与 RoCE 新模型重复

实测（`ib144SampleInputs`，hps 200 / app 150）：`ciOptics 12,672`、`hpsOptics 2,080`。
源真值 `Source/NCP RD GB300 NVL72 with InfiniBand…xlsx`（`ib-144-v0.4.xlsx`）同行级数量：

| 源行 | 角色 | 型号 | 数量 |
|---:|---|---|---:|
| 35 | Converged Eth Spine | MSN5610 | 16 台 |
| 38/40 | Converged Eth Spine | MMS4X00-NM-T（800G 双口） | 576 / 256 |
| 44 | Converged Eth Leaf | MSN5610 | 72 台 |
| 46/47 | Converged Eth Leaf | MMS4X00-NM-T | 576 / 2592 |
| 49 | HPS Leaf | MSN5610 | 8 台 |
| 51/53/54 | HPS Leaf | MMS4X00-NM-T / MMS4X00-NS400 | 256 / 200 / 400 |
| 56 | Control Leaf | MSN5610 | 4 台 |
| 58/59 | Control Leaf | MMS4X00-NM-T | 32 / 40 |

`12,672 = 2 × 6,336 links`，即每条链路一端一只模块、完全没有双口共享；按源 Leaf 行 3,168 = 72 柜 × 44 只（= ceil(88/2)）正好是 RoCE 新模型的逐设备公式。**IB 分支没有 `opticalCageChecks`，也没有 64 笼位预算校验**（`grep opticalCageChecks js/engine-ib.js` 为空）。
要求：IB 与 RoCE 共用同一套 `opticalEndpoint/opticalCageChecks` 实现（禁止两份不同步代码），并逐行说明上表每一行能否由输入重放；不能重放的源行必须写清理由（例如不属于同一 tier），不能静默改数。

### P0-3 RoCE 默认口径变了，但期望值/快照没有随之重算

实测默认 112 柜：`compute.optics 32,640`（不变）、`converged`：ci 7,104 / hps 704 / control 184 / border 40，`stats.totalOptics` = **41,004**（旧基线 44,628，差 −3,624）。
笼位表实测最大占用 50/64（ciSpine），**是合格的**；因此新口径更接近“双口 800G”目录能力。
裁决依据（已独立复算，见第 6 节 BOM-03 交叉验证）：44,628 需要 CI Leaf 79、HPS Leaf 80、CI/Shared Spine 99 个笼位，全部超过 SN5610 的 64，**不可施工**；41,004 降到 40 / 40 / 50，是默认 112 柜第一个装得下的版本。因此 **41,004 方向保留，44,628 应退役而不是恢复**。

要求：把旧期望按逐设备公式重算替换，并同步 `tests/engine.test.js`、`tests/source-optics.test.js`、`tests/rd-alignment.test.py`、`tests/topology-engine.test.js`、`tests/topology-browser.test.py`、`README.md:386`、`docs/physical-topology-v1.md:77`、`research/reference-audit/current-roce-112.json`（后三者由 lead 在引擎定稿后重生成）；**禁止只改断言数字**，必须留下“逻辑链路 / 每端模块 / 每设备笼位 / 取整点”的推导。

### P0-4 三层共享 Common Core 笼位超预算却仍为有效配置

实测 RoCE 896（三层）：`opticalCageChecks` 中 `commonCore` devices 48、`used 90`、`capacity 64`、`valid false`，但结果仍 `valid=true`，只给文字提示。
要求：超预算必须是结构化错误或明确阻断“已验证/可采购”状态，并给出可执行选项（增 Core 台数到 ceil(90/64)×48=96、或降上联、或改模块形态）；不能只靠角落提示继续外发。

### P0-5 显式零服务器组在 IB 被忽略

`BOMEngineIB.calculate({... appServerGroups: []})` → `converged.appQty = 64`（回落到默认）；`[{qty:0}]` → 0。RoCE 两者都是 0。
要求：IB 与 RoCE 语义一致：显式 `[]` = 0 台，不得回落默认；并加回归用例。

### P0-6 非法人工覆盖没有返回结构化错误

- `BOMEngine.calculate({architectureOverrides:{hpsLeaf:-9}})` → `valid:true`、`errors:[]`
- `BOMEngine.calculate({architectureOverrides:{computeSpine:0}})` → `valid:true`、`errors:[]`
- `BOMEngineIB.calculate({architectureOverrides:{computeLeaf:0}})` / `{computeSpine:0}` → **抛异常**（"IB topology has link endpoints but no switches to receive them"）
要求：负数、0 端口/0 交换机等非法覆盖 → `valid:false` + 结构化 `errors[]`（含字段名、非法值、允许范围），不抛未捕获异常，也不静默归 0。

### P0-7 自定义拓扑导出的工作簿仍含 `undefined` / `NaN`

复现：`python3 -B tests/shared-app-contract.test.py`（导入 `assets/custom-topology-example.json` → 保存 → 导出中英 XLSX），`artifacts/repair/integration/custom-workbook.xlsx` 中实测：

- `sheet1!B15`：`0 × undefined 柜`
- `sheet3`：`CEILING(undefined/undefined) = 0`、`SU × undefined = 0`、`1 × undefined = —`、`0 racks × NaN`
- `sheet4`：`<f>B9*undefined</f>`、`<f>B7*NaN</f>`、`每台 undefined 个 400G Leaf 端口`

根因指向 `js/bom-document.js:87,95,186–194,249–255` 无条件引用 GB300 RA 专属字段：`r.arch.racksPerSU`（自定义结果里是 `NaN`，因为 `js/architecture.js` 的 custom 分支未设 `racksPerSU`）与 `r.converged.hpsSpec`（custom 结果无此对象）。
要求：自定义 profile 下改用中性指标或条件渲染；文档不得出现 `undefined`/`NaN`，也不得把 RA 专属字段当作自定义拓扑的规格。

### P0-8 交接快照仍是旧引擎输出

`exchange/latest-bom-package-ib.json` 的 `generatedAt` 是 **2026-11-22T08:23**，内含旧口径 `4032`（主机侧模块）。原审查已指出 `check-handoff.mjs` 只校验 schema/revision，不校验数值语义。
要求（lead 负责）：引擎定稿后用 `scripts/sync-handoff.mjs` 重生成，并在 `scripts/check-handoff.mjs` 增加“关键数值/协议语义”校验。

## 2. P0/P1 · 物理拓扑（写权限：`js/topology-engine.js`、`js/topology-*.js`、`js/x6-*.js`）

实测 `TopologyEngine.fromResult(BOMEngine.calculate({racks:224, tierMode:'three'}))`：

1. 节点缺 `hps-spine`、`control-spine`、共享 `common-core` 的独立节点（现有 21 个节点里只有 `ci-spine`/`ci-core`）。
2. 连边仍有非整数：`hps-to-leaf 3.2`、`hps-core 57.6`、`control-core 0.5`，且 `countMode:'per-source'` → 违反“不得生成 57.6/0.5 伪物理链路”。
3. `fromResult(IB 112)` 缺 OOB Core Pod Leaf 节点（`oob-coreleaf` 一类），OOB Core Pod 角色仍不可追溯。

以上均是 19:03 独立验收里 `topology.*` 的未闭合项，原拓扑线未提交 `completion.md`。

## 3. P1 · 新模型自身的两处小缺陷

1. `ci-node` 被塞进 `opticalCageChecks`（`devices 2016`、`capacity 64`、`used 2`）——服务器端点不是交换机笼位，该行会误导读者，应排除或改用独立单位。
2. `js/engine.js` 的 `CONVERGED_MEDIA_PLAN` 目前是单点常量；IB 侧若要共用，需抽公共实现而不是复制。

## 4. 已确认无需重做（避免回退）

- 计算网源真值已完全对齐：98 柜 `hostOptics 7,056 / leafDown 7,168 / leafUp 7,168 / spine 7,168`、182 柜 `13,104 / 13,312×2 / 13,104`，与 `spectrum-98/182` 源行逐项一致。
- RoCE Direct Shuffle `8,064 Shuffle Cable + 16,384 普通 MPO`、Box `48,640` 未回归。
- 拓扑连续保存不再膨胀（41,924 ×2）、readonly HPS/Control 不被写成 override、revision 冲突保留 dirty。
- Rack/Data Hall：`layout.test.js` 17/17，源集合闭合（112/896）、共享 Core 只计一次（1,076）、Excel 往返 `maxRacksPerRow` 保持 16、SVG 属性白名单生效。
- `documents.test.py` 9 本工作簿（含中英/IB）公式与缓存一致——**但**不含自定义拓扑导出路径，见 P0-7。

## 5. 验收门槛（定稿必须全绿）

```bash
node tests/engine.test.js            # 期望 25/25，且断言有推导说明
node tests/custom-fabric.test.js     # 期望 21/21（04 需按目录显示名更新并保留口径断言）
node tests/source-optics.test.js     # 期望通过
node tests/topology-engine.test.js; node tests/layout.test.js; node tests/materials.test.js
python3 -B tests/rd-alignment.test.py
python3 -B tests/shared-app-contract.test.py
python3 -B tests/browser.test.py; python3 -B tests/rack-ux-browser.py; python3 -B tests/page-experience.test.py
python3 -B tests/documents.test.py; python3 -B tests/accessibility.test.py; python3 -B tests/layout-browser.py
node artifacts/repair/integration/acceptance.js   # 数值/笼位/拓扑/安全/单一真源不变量
node scripts/check-doc-consistency.mjs            # 文档数字 == 实时引擎/布局
node scripts/check-handoff.mjs                    # 交接快照数值语义（冻结后必须绿）
python3 -B tests/lead-acceptance-security.test.py  # 注入回归（已绿，不得退化）
```

任何“把期望改成实测值”的绿灯都不作数；必须附推导或源行证据。

---

## 6. 补充：BOM 深审交叉验证（19:55 +08:00）

并行 BOM 深审产出 [artifacts/audit-2026-11-23/bom/findings.md](../../artifacts/audit-2026-11-23/bom/findings.md)（27 个引擎用例、cage 审计、源行比对）。lead 已逐条复跑复核，下列条目**独立确认成立**，并入本轮修复清单。

### P0-9 保存物理拓扑会重复计入 16,384 只 Leaf–Spine 模块并退回旧口径

复现：`TopologyEngine.buildResult(TopologyEngine.fromResult(BOMEngine.calculate(默认112)))`

| 指标 | 保存前 | 保存后 |
|---|---:|---:|
| BOM 行数 | 59 | 60 |
| 光模块行合计 | 41,000 | 57,388（新增 `leaf-spine-media` 16,384） |
| `stats.totalOptics` | 41,004 | **44,628** |
| `converged.ciOptics/hpsOptics/cpOptics` | 7,104 / 704 / 184 | **10,112 / 1,280 / 224**（旧公式回写） |

现有 8,192（Leaf 端）+ 8,192（Spine 端）已在 N1 行内，保存又追加一条 16,384；`js/topology-engine.js:218–220` 的旧行匹配正则 `/Leaf \/ Spine \/ SuperSpine 侧/` 已匹配不到新的拆分行，`:246–252` 直接 push 新行而没有先扣减既有 primary。`tests/topology-engine.test.js` 之所以绿灯，是因为它断言的是 `44628` 和“包含 Leaf ↔ Spine 文本的第一行”（其实是 MPO 光缆行），不校验光模块行合计。
要求：按新拆分行的 `manualKey`/`lineSpec` 匹配并在追加前扣减；保存后断言 `stats.totalOptics === 光模块行合计`，且两次保存不增行。

### P0-10 人工覆盖不会重建光学模型，stats 与 BOM 行互相矛盾

`BOMEngine.calculate({...默认112, architectureOverrides:{hpsLeaf:16}})` 实测：`stats.totalOptics 45,652`、`converged.hpsOptics 2,304`（旧公式）、BOM `HPS Leaf` 行 qty 16，而 `opticalCageChecks.hpsLeaf.devices` 仍是 8。
根因：`js/architecture.js:70–100,167` 在 `js/engine.js:612` 建好 `opticalModel` 之后用旧公式重算 `*Optics`，`js/engine.js:790,806,827` 继续读旧模型。
要求：覆盖后重建 `opticalModel` 或删除重复的 `*Optics` 公式、统一从模型派生；加“覆盖下 stats == 行合计”的用例。

### P1-9 Common Core 超限时 `valid` 仍为 true（BOM-03 根因补齐）

`js/engine.js:1036` 的 `valid` 只看 `arch.errors.length`，不并入 `opticalCageChecks[].valid`（`:197`）；`js/app.js:1155` 又只凭 `valid` 放行导出。实测 182 柜 75/64、224 柜 91/64、896 柜 90/64，全部 `valid:true`。这与 P0-4 是同一处，必须一起修。

### P1-10 Border 三个数字互不一致

同一次计算里：光学模型 totals.border = **40**、BOM 行 `400G DR4 OSFP 光模块（Border Leaf-Spine）` = **64**、`stats` 也按 64。且 Internet Border 在模型里是 QSFP-DD（SN4700，32 笼位），BOM 却只卖一种 OSFP DR4。
要求：按模型拆 OSFP 双口 / QSFP-DD 两条线，stats 由行合计派生。

### P1-11 非法 racks 输入被静默替换为 112

`racks: 0`、`'abc'`、`null` 实测都得到 `arch.racks = 112`、`valid:true`、`errors:[]`（`js/engine.js:1023`、`js/engine-ib.js:39` 的 `n0(0) || 112`）。
要求：positive integer 校验 + 结构化错误；“0 台服务器”与“未提供”必须可区分。

### P1-12 IB 自动生成控制节点光学/分支，但没有对应服务器行

实测 IB 112：`controlNodes 152`、`cpOptics 680`，而 S 行只有 GPU 112 / HPS 64 / 普通服务器 64，没有控制节点服务器行（`js/engine-ib.js:174,182,323–331`）。
要求：要么补显式 S 行，要么标为容量预留且不采购光学/分支，并在文档披露口径。

### P1-13 Excel 与引擎不同源

`js/bom-document.js:104` 直接打印 `stats.totalOptics`（保存/覆盖后会与明细行不符）；`:288–291` 导出 `capacityChecks` 但不导出 `opticalCageChecks`（读者看不到 64 笼位失败）；`:248–267` 的 SU/racks 公式没有实现三层设计点吸附（引擎 449 柜 → 896 柜/128 SU，Excel 按 7 柜/SU 算成 65 SU/455 柜）。
要求：导出 cage 检查；要么在 Excel 中实现吸附，要么把该单元格标为不可重算。

### P2 其余（同批确认，可一并处理）

- `ci-node` 不应参与交换机笼位校验（`js/engine.js:186–188`）。
- `tests/custom-fabric.test.js:173` 断言旧显示名，应改为断言 media ID/OPN 与物理属性，显示名单独测。
- 源 98/182 的 spares（66 / 199）未建模，属披露项，不计为缺陷但需在文档说明。

---

## 7. 补充：Rack / Data Hall / 体验 / 安全（20:05 +08:00，lead 已复现关键项）

并行深审原文：[layout/findings.md](../../artifacts/audit-2026-11-23/layout/findings.md)（L-01…L-15）、[ux/findings.md](../../artifacts/audit-2026-11-23/ux/findings.md)（U-01…U-16）。下面只列 lead 认为必须进本轮修复的项；编号沿用原文便于追溯。

### P0-11 存储型 XSS：导入项目 JSON 可直接执行脚本（已实测复现）

- `js/layout-studio.js:88` 用模板串拼 `#rlRackRows.innerHTML`：`data-rack-id="${rack.id}"` 与 `<td>${rack.rowId}</td>` 均未转义（同行的 `rack.id` 单元格反而用了 `esc()`）。
- `js/layout-renderer.js:21,24–26,34,36` 把 `room.widthMm/depthMm/rowMarginMm/aisleMm/sitePowerMw` 原样插进 SVG 属性（`viewBox`、`rect` 宽高、`text x`），Data Hall 导入值是字符串。
- lead 用独立验收脚本 `tests/lead-acceptance-security.test.py`（真实浏览器、走已发布流程）复现：
  - 表格路径：注入后 `#rlRackRows` 出现 **2 个 `<img>` 节点**，`globalThis.__pwned` 被置位；
  - SVG 路径：`widthMm` 注入后实际生成 `<rect … viewBox="0 0 9000" onload="globalThis.__pwned=1 54900" …>`，即 `onload` 成了真实属性（不是文本）。
  - 当前该脚本 4 项失败，正好对应上述两条路径，可作闭环前后的验收开关。
- 现有安全测试只覆盖 `LayoutRenderer.overview()` 的 SVG rack-id 路径（`tests/layout.test.js:218–229`），所以这条一直绿灯。

要求：表格行全部走 `esc()`；房间尺寸在进入渲染前强制 `Number()` + 有限性校验（非法则拒绝导入并给出结构化错误）；新增用真实浏览器、经导入路径注入 `rack.id`/`rowId`/`widthMm` 的回归，断言 `__pwned` 未定义且无新增 `<img>`/事件属性。

### P0-12 Data Hall 深度被静默改写且保存两份不同深度

实测：Data Hall 模板 `depthMm 41000` → 生成后 `layout.settings.depthMm 54900`（896 柜为 374,700），`valid:true`；`ProjectStore.create` 不比较两者，项目里同时存 41000 与 54900，深度边界实际上永远不会失败（原文 U-01/L-04/L-11）。
要求：以输入深度为不变量，装不下就阻断并提示拆行/拆大厅；若确要自动扩展，必须显式记录 `expandedDepthMm` 并在界面标注偏差。896 柜须明确“需要 N 个大厅”。

### P1-14 Data Hall 两个模板下载控件不可用

“下载输入模板（JSON）”没有 `action()` 分支（`js/layout-studio.js:192`），点击无反应；“下载 Excel 模板”直接抛未捕获错误，因为 `DataHallExcel.exportESX(DataHall.template())` 会重新校验故意留空的模板（`js/data-hall-excel.js:89`）。原文 U-03 有 `dead-control-probe.log`。
要求：实现 JSON 模板下载；Excel 模板用结构合法但不触发证据门禁的空样本；两者都 try/catch + 可见提示。

### P1-15 重新渲染后监听器丢失，“导入项目”变死控件

`initializeMarkup()` 替换子树，但 `#rlImportFile`、`#hallValidateBtn`、`#hallExcelImport`、`#hallJsonImport` 只在 `bind()` 绑定一次；CDP 计数从 1 change/1 click 变成 **0/0**，重开项目后导入无效（原文 U-04，`listener-probe.log`）。
要求：改用 `#layoutStudio` 上的事件委托，或每次 `initializeMarkup()` 后重新绑定；加“保存→重开→导入”的浏览器回归。

### P1-16 `sourceBomId` 为空时导入崩溃

`js/layout-studio.js:567–569`：`bom = packet.sourceBomId ? BomVersions.get(...) : null; state.sourceBomId = bom.id` → `null.id` 抛 `Cannot read properties of null`，`try/catch` 覆盖不到（原文 L-15）。
要求：`!packet.sourceBomId || get() 失败` 时统一走 `BomVersions.create(packet.source.result, …)`。

### P1-17 布局未按 HAC 归组，支撑/网络机柜分配错位

- `js/layout-model.js:170–194` 按设备类型分行：112 RoCE 得到 **26 行**（16 GPU + 3 SpX + Eth/Core/OOB/HPS/CDU 各自成行），没有任何 HAC 带同排支撑；RD p59–61 是 HAC 本地支撑（原文 L-02）。
- `js/layout-model.js:85` 的 `hacId = i => HAC-(i%hacs)+1` 用的是机柜下标而不是设备：Eth 6 柜只覆盖 HAC-01…06，OOB 5 柜只覆盖 HAC-01…05，HAC-07/08 没有 Eth，896 柜有 9 个 HAC 缺 Eth、27 个缺 OOB；每个 16 成员 Eth/OOB 柜还把两个 HAC 的交换机混在一起（原文 L-03）。
- 两层设计的计算 Spine 被塞进 HAC 的 SpX 柜（`js/layout-model.js:96–102` 把 leaves+spines 合并），而 RD `research/roce-rd.txt:1648–1649` 要求两层 Spine 在 Core Pod；代码没有按 `computeTier` 分支（原文 L-05）。

要求：按 HAC 归组（7 GPU + 支撑同排），per-HAC 分配 Eth/OOB 设备池，两层 Spine 移到 Core Pod，并加 `support-per-hac` 校验不变量。若判断为“项目偏离 RA”的合理简化，必须改文档与标签，停止宣称 HAC 本地支撑——二选一，不能既不改也不说。

### P1-18 机柜功率是编造系数且缺上限校验

`js/layout-model.js:106,113,120`：Eth `member*1.5`、OOB `member*1.2`、Core `member*1.5`；16 台 Eth ⇒ 24.0 kW、OOB 16 台 ⇒ 19.2 kW、Core 4 台 ⇒ 6 kW；只有 SpX 有功率上限检查（`:329–331`）。把 Eth/OOB/Core 功率改成 60 kW **不会产生任何新错误**。CDU 只校验“每 HAC 4 台”，不校验 4×1.3 MW 与 14×136 kW=1.904 MW 的 1+1 关系（原文 L-06/L-12）。
要求：按 RD 默认（每 HAC 8 Eth leaf、4/排；9 OOB；24 kW/柜上限；SpX 22/44）给出可解释系数，加功率下限/上限与 CDU 容量校验。

### P1-19 文档与产品全面不一致

`README.md:382,386`、`docs/collaboration/part2-rack-layout.md:95`、`docs/physical-topology-v1.md:77` 仍在写 44,628 光学、52 行 BOM、228 柜/19 行/16.904 MW；实际是 41,004、59 行、214 柜/26 行/16.68 MW。且文档声称的 19 行台账会被应用直接拒绝（原文 U-05/L-01）。
要求（lead 负责）：引擎与布局定稿后统一重生成这些表格，并加“文档样例必须能导入并保存”的回归。

### P2 体验项（不阻塞数值验收，但属于缺漏）

`U-06` 390px 下 Rack 结果页 `scrollWidth 1434`（`.rack-studio` 网格给 `.layout-svg{min-width:1400px}` 撑开，缺 `min-width:0`）；`U-07` KPI 交换机合计 784 但子项合计 780（漏 Border 4 台）；`U-08` 主视觉写“Control Leaf 端口”却显示 13.3%；`U-09` 页面默认落在物理拓扑而首个页签是 BOM 清单；`U-10` `#workspace-bom` 缺 `role="tabpanel"`/`aria-labelledby`；`U-11` 冻结版本只能写不能读（无列表/改名/删除/在用标记）；`U-12` Data Hall 错误重复成 8 条；`U-13` 保存后无 `aria-current`；`U-14` 重开项目即 `dirty:true` 且摘要显示“未选择 BOM”；`U-15` “按当前 revision 重新分”文案截断；`L-13` `freeRUs` 把备用柜算进容量、`R10` 按字典序排在 `R2` 前；`L-14` 功率无下限、MaxQ 只在文案里；`L-10` 224 个柜内 OOB TOR 不在闭合校验内。

### 验收增补

以下必须由真实浏览器证明，不能只看单测：

- 恶意 `rack.id` / `rowId` / `widthMm` 经导入路径注入后，`globalThis.__pwned*` 全为 `undefined`，DOM 无新增 `<img>`/事件属性 —— `python3 -B tests/lead-acceptance-security.test.py` 必须转绿。
- Data Hall 深度保持输入值或显式报错，项目中 `dataHall.space.depthMm === layout.settings.depthMm`。
- 保存→重开→导入项目可用；`sourceBomId:null` 的旧导出可导入。
- 每个 HAC 都有 Eth/OOB 支撑柜或输出明确偏差说明。
