# NetworkFamily · RD / BOM / 建设逻辑 / Web 独立核查

日期：2026-11-23  
方式：只读审查；没有修改产品计算或页面实现。另创建了复算脚本和证据输出。  
项目根目录：`/Users/luyan/Desktop/TT/NetworkFamily`

## 0. 结论先行

**当前版本不宜被标为可直接采购或施工的 BOM。** 最容易误导用户的地方，不是页面样式，而是若干“总结果 / 拓扑 / 导出看似完整，但计算口径没有闭合”的问题。

| 范围 | 本次结果 | 结论 |
|---|---|---|
| Spectrum-X 98 / 182 柜的计算网 Leaf、Spine、Node/Leaf/Spine 模块与计算网 MPO | 与样例复算一致 | 此局部通过 |
| IB XDR 144 柜的计算网 Q3400、主机及交换机模块、MPO、Q3400 电源线 | 与样例复算一致 | 此局部通过 |
| IB 288 / 576 柜三层计算网 | 漏 Spine-Core 的 Spine 端模块 | **P0，阻断使用** |
| 融合网 / HPS / Control | 与 144 柜样例的 Leaf 数、模块形态有明显差异；默认 CI/HPS 按 BOM 单口模型会超过64笼位 | **P0 物理可行性错误 + 版本差异待裁决** |
| 物理拓扑 | 三层缺真实 HPS / Control Spine 节点；多条聚合关系混入 per-source 字段 | **不能作为真实物理拓扑** |
| Excel 公式 | 非标准设计点重算后与网页输出不同 | **P0，导出结果不可直接依赖** |
| RoCE 和 IB 自动设计的边界输入与人工架构编辑 | 0 台可成为有效 BOM，IB 部分输入会直接抛异常；零普通服务器语义不一致 | **P1，需要统一校验** |
| 权威 RD | `Source` 未附 SPX v3 / IB v5.1 原始 PDF；但 `research` 存在对应文本提取件，可核对文本和表格 | 能做文本级复核；图形、原始文件 hash/完整交付 provenance 仍不足 |
| Web 页面 | 已有 6 项高优先级流程/状态错误，另有键盘、错误反馈和移动端问题 | **不能仅凭现有浏览器测试通过验收** |
| 机房 / 机柜规划 | 冻结源可替换成实时 BOM、实盘 Cabinets 输入清空 GPU 柜、模板可绕过确认 | **P0/P1，工程数据门禁未闭合** |

定义：**P0** = 会错误改变采购/建筑/导出核心结果，应阻断发布；**P1** = 明确功能失灵、状态或拓扑不可信；**P2** = 可复现的局部遗漏、可用性或可维护性问题。**“口径差异”** 不直接等于代码错误，必须标明文档版本。

---

## 1. 证据边界：现在能验证什么，不能验证什么

### 1.1 实际存在的资料
- [Spectrum-X 98 柜 v0.3 预算 BOM](<../../Source/NCP_98_GB300_Aolani_MY v0.3 - Spectrum-X.xlsx>)：`GB300 BOM - SPX`，`B5=Budgetary`、`B7=Draft`。
- [Spectrum-X 182 柜 v0.9 预算 BOM](<../../Source/NCP_182_GB300_Aolani_MY v0.9 - Spectrum-X.xlsx>)：同一工作表，亦标 `Budgetary / Draft`。
- [IB XDR 144 柜 v0.4 预算 BOM](<../../Source/YCO_Aolani -144Rack-BomList-v0.4.xlsx>)：`Sheet2`，含计算网、融合网、HPS、Control、OOB、UFM、备件等。
- [XDR Design v0.5 PDF](<../../Source/NCP 144 + 16 x GB300 NVL72 with XDR Design v0.5.pdf>)，共 8 个物理页，已逐页提取并渲染核查。它不是实现声明中的 IB v5.1 文件。

### 1.2 原始 PDF 的可追溯性缺口，以及补充文本提取件
[RD 对齐声明](../../docs/rd-alignment.md#L5-L10) 点名 Spectrum-X v3 64 页和 IB v5.1 69 页两份无水印文件；当前 `Source` 没有这两份原始 PDF，也没有声明中曾引用的 `ib_source.txt`。但在后续全项目复核中定位到了两个重要补充来源：
- [Spectrum-X RD 文本提取件](../../research/roce-rd.txt)：具 `NVIS139-NCPRA-GB300` 页眉和 `--- PAGE 1…64 ---` 标记。
- [IB RD V5.1 文本提取件](../../research/ib-rd.txt#L1-L25)：具 `RD-12505-001-V5.1` 页眉、2026年6/9/11月的文档历史和 69 页标记。

它们可以用于文本/表格级差异复核，而不是“完全没有新版资料”。但有三个限制：

1. 当前没有随 `Source` 附上原始 PDF、hash 和提取记录，不能从文本提取件单独证明原始文件完整性或所有图形细节。
2. 旧 PDF、预算 BOM、当前 v3/v5.1 文本可能描述不同设计代际，必须分开，不能用一个版本身份替代另一个。
3. 仍不能只凭代码注释、`tag:'doc'`、README 或测试绿灯宣称已获 NVIDIA 生产配置认证。对原始资料互相矛盾的地方，应登记采用哪条事实及原因。

### 1.3 复算方法
- 原始工作簿分别经 Office 实际重算，公式和缓存值均读取；原文件未被覆盖。
- 当前引擎在 Node.js 中直接执行，并保存可重复生成的场景数据。
- 额外生成 IB 48、IB 145、RoCE 449 三份应用导出，再实际重算其 Excel 公式。
- 本次较早一轮曾得到 `engine 25/25`、`topology-engine 6/6`、`custom-fabric 21/21`、`layout 8/8`、物料分类 29 项通过；收尾时检测到目录中的实现文件发生更新，`custom-fabric` 最新为 **20/21**（仅模块显示文案与旧测试不一致，见3.13）。最新的 engine/topology/layout/materials 和比较脚本再次通过。**通过既有测试只是回归结果，不等于 RD 完整合规。**
- 目录不是 Git 仓库。为固定受审版本，已记录 [输入和实现文件SHA-256及修改时间](../../artifacts/rd-review/audited-source-fingerprints.json)；之后若文件再更新，关键差异和数值需要重新复核。

新版提取文本进一步确认的**通过项**：
- [RoCE Table 3/4/5](../../research/roce-rd.txt#L411-L554) 的公开 SU 点、Leaf/Spine/SuperSpine 与三类计算链路，和 [`engine.js`](../../js/engine.js#L95-L113) 对应。
- [IB Table 3](../../research/ib-rd.txt#L513-L530) 的 1/2/4/7/8/9/18/36 SU 点、Leaf/Spine/Core 和三段 1152×SU 链路，和 [`engine-ib.js`](../../js/engine-ib.js#L93-L106) 对应；光学漏项发生在这些正确链路之后。
- RoCE Table 7/9、IB Table 5/6 的 CI 公开点与实现对应；HPS 两层64、三层48的上联有依据。这些是融合网超订阅/目标带宽设计，不可套用计算网全非阻塞口径。
- 每对 Tray 的两个2×2 Shuffle、每SU的8个Shuffle Box、Direct不设中间配线架，均有 [RD文本](../../research/roce-rd.txt#L1012-L1092) 支持；错误出在其后的MPO分段公式。

证据索引：[源工作簿实际值](../../artifacts/rd-review/evaluated-source-rows.json)、[当前引擎场景](../../artifacts/rd-review/current-engine-cases.json)、[导出重算对照](../../artifacts/rd-review/export-recalculation-comparison.json)。

---

## 2. 三份样例实际复算

### 2.1 Spectrum-X：98 和 182 柜计算网主体一致

以下“当前”均为 [`BOMEngine.calculate`](../../js/engine.js#L894-L941) 输出；“样例”是原工作簿公式实际重算结果。比较仅限计算网，不把同一文件里另存的第三方旧网络方案或服务/备件混入该小计。

| 项目 | 98 样例 | 98 当前 | 182 样例 | 182 当前 | 判定 |
|---|---:|---:|---:|---:|---|
| 设计机柜 | 98 | 98 | 182 | 182 | 一致 |
| Compute Leaf | 224 (`E20`) | 224 | 416 (`E20`) | 416 | 一致 |
| Compute Spine | 128 (`E14`) | 128 | 252 (`E14`) | 252 | 一致 |
| 主机侧模块 | 7,056 (`E13`) | 7,056 | 13,104 (`E13`) | 13,104 | 一致 |
| Leaf 下联模块 | 7,168 (`E23`) | 7,168 | 13,312 (`E23`) | 13,312 | 一致 |
| Leaf 上联模块 | 7,168 (`E19`) | 7,168 | 13,312 (`E19`) | 13,312 | 一致 |
| Spine 侧模块 | 7,168 (`E17`) | 7,168 | 13,104 (`E17`) | 13,104 | 一致 |
| **上述光模块合计** | **28,560** | **28,560** | **52,832** | **52,832** | **一致** |
| Leaf-Spine MPO | 14,336 (`E18`) | 14,336 | 26,208 (`E18`) | 26,208 | 一致 |
| Direct Shuffle Cable | 7,056 (`E24`) | 7,056 | 13,104 (`E24`) | 13,104 | 一致 |

补充：182 柜的样例 Leaf 上联表达式采用 `Leaf × 64 / 2`，当前采用每 Leaf 63 条后除以 2 并向上取整；两者该场景都得到每台 32 只双口模块。模块数量一致不代表所有版本的逻辑端口公式可以无条件互换，后文仍要求保留 Segment 级复核。

### 2.2 IB XDR：144 柜计算网一致

| 项目 | [144 样例 `Sheet2`](<../../Source/YCO_Aolani -144Rack-BomList-v0.4.xlsx>) | 当前实现 | 判定 |
|---|---:|---:|---|
| Compute Leaf | 144 (`E117`) | 144 | 一致 |
| Compute Spine | 72 (`E112`) | 72 | 一致 |
| 主机侧 XDR 模块 | 10,368 (`E14`) | 10,368 | 一致 |
| Leaf 下联模块 | 5,184 (`E119`) | 5,184 | 一致 |
| Leaf 上联 / Spine 侧对应行 | 5,184 (`E115` / `E114`) | 5,184 / 5,184 | 一致 |
| **计算网光模块合计** | **25,920** | **25,920** | **一致** |
| 计算网 MPO | 10,368 + 10,368 = **20,736** (`E116`,`E120`) | **20,736** | 一致 |
| Q3400 电源线 | (144 + 72) × 8 = **1,728** | **1,728** | 一致 |

当前核心对应代码为 [`engine-ib.js:75-123`](../../js/engine-ib.js#L75-L123)。**这个两层通过结论不能外推到三层**；正是同一函数漏了三层 Spine 上端，见 3.1。

### 2.3 与 144 柜样例的非计算网差异

为减少“默认输入不同”的干扰，另以 **HPS=200、每台 2×400G；其他服务器=150、每台 100G×2** 复算当前 IB 144。仍不能把不同版本的网络设备下限强行视为相等。

| 项目 | 样例 v0.4 | 当前同机柜/同类输入 | 差异性质 |
|---|---:|---:|---|
| CI Leaf / Spine | 72 / 16 (`E44`,`E35`) | 72 / 16 | 数量一致 |
| CI 400G 链路 | 5,184 + 1,152 = 6,336 | 6,336 | 数量一致 |
| CI 模块：主机 5,184 (`E13`) + Leaf 2,592 (`E47`) + Leaf 上联 576 (`E46`) + Spine 576 (`E38`) | **8,928** | **12,672** | **+3,744**；当前所有 CI 端点统一按单口 400G、双端各一计，样例的交换机侧使用 800G 双端口模块 |
| HPS Leaf | 8 (`E49`) | 10 | 下限/version 规则差异，需新版原文裁决 |
| HPS 相关模块（同一样例行） | **1,112** = `E40+E51+E53+E54` = 256+256+200+400 | **2,080** | 同时受 Leaf 数和单/双口折算差异影响，不可只改一个总数 |
| Control Leaf | 4 (`E56`) | 6 | 当前还额外自动加入 192 个 RA 控制节点，范围模型不同 |
| 样例明确列出的 Control/Management 服务器 | 150 (`E63`) | 用户其他服务器 150；另有 192 个隐藏于网络计算的 RA 控制节点 | 服务器范围未闭合，见 3.3 |
| OOB 行末 Leaf | 45 = 5×9 (`E96`) | 63 = 7×9 | PDF p.8 也写每行 7 台，因此当前与 PDF 图一致、与预算 BOM 差 18；需解释角色范围而非笼统称版本差 |
| OOB Core Pod Leaf | 29 (`E84`) | 6 = 4+2×floor(9/8) | 口径差异，且当前物理图还没画出这 6 台 |
| UFM Appliance | 2 台，样例描述 3.5、具体 OPN (`E121`) | 2 台，描述 4.5 Cyber-AI，无同样 OPN | 需确定目标硬件代次和 AVL |

**结论：**计算网一致不是全网一致。CI/HPS/Control 当前还广泛使用“每条链路两端各 1 个单口模块”的公式（[`engine-ib.js:127-202`](../../js/engine-ib.js#L127-L202)），与样例的 800G 双口交换机侧物料不是同一采购口径。V5.1 原文缺失，故这里先记为**高优先级版本/介质差异**，不能将 8,928 直接强写为新版唯一答案。

### 2.4 v0.5 PDF 必须保留的拓扑事实与差异

- [p.3/p.4](<../../Source/NCP 144 + 16 x GB300 NVL72 with XDR Design v0.5.pdf#page=3>) 是两个独立 XDR 设计点，不能把 Cluster #1 144 柜与 Cluster #2 16 柜未经说明合成 160 柜。
- 16 柜 / 1 SU：4 Rail、每 Rail 每 SU 4 Leaf，Leaf=16；**Spine=9**，Leaf+Spine=25。每 Leaf 到 9 个 Spine 各 8 条，仍为 72 上行/72 下联；每个 Spine 使用 128×800G，保留 16 个逻辑端口。
- 当前 [`engine-ib.computeNetwork`](../../js/engine-ib.js#L93-L114) 对 1 SU 给 **8 台 Spine**，若只按旧 v0.5 PDF 验收则少 1 台。但 [V5.1 文本的 Table 3](../../research/ib-rd.txt#L513-L536) 同样列 1SU=8、2SU=18，因此这是**资料代际差异，不是当前实现的确定错误**。总链路 1,152 与总模块 2,880 在某两种编组下可能相同，**总数碰巧相同仍不能掩盖不同 Spine 编组的端口余量差异**。
- [p.6](<../../Source/NCP 144 + 16 x GB300 NVL72 with XDR Design v0.5.pdf#page=6>) 的 TAN/CI 网络：5,184 下行 / 1,152 上联 = **4.5:1 over-subscription**；每 Leaf 28.8T/6.4T。它与 XDR 1:1 non-blocking 是不同 SLA，不能把两个网络都写成完全无阻塞。当前 CI links 与此样例匹配，但模块封装规则仍有 2.3 的差异。
- 同一 p.6 的 Max Scale 为 HPS Leaf=10、Control Leaf=8、Weka=225、Control/Data Lake=256；144 BOM 实际却为 8、4、200、150。应先区分“最大能力配置”和“项目实际配置”，不能宣称逐项完全复刻 PDF 或样例；当前 HPS Leaf=10、Control Leaf=6 又形成第三种口径。
- [p.8](<../../Source/NCP 144 + 16 x GB300 NVL72 with XDR Design v0.5.pdf#page=8>) 明确有 SN2201 `48×GbE+4×100G`、独立 OOB-for-OOB、IT/IB/Eth 与 infra/BMS 管理物理分离、OOB Core→Spine **100G–400G 可变**。当前固定 400G、SN2201 DAC 等属于项目介质假设，需按现场设计选定，不能贴成无条件 RD 强制值。
- [`physical-topology-v1.md:65`](../../docs/physical-topology-v1.md#L65) 泛称“每 Tray 4×400G BF3”，该口径不适用于本 XDR 样例：其 `E13=E12×18×2` 是每 Tray 2 个单口 400G DPU 模块。若属于 Spectrum-X 另一版本，文档必须限定作用域，不能作为 GB300 通用常量。

### 2.5 原始资料自身的错误与不完整

98 柜样例重算后的备件区有：
- `E41 = E19 × 5% = 358.4` 条光纤，数量非整数，而且引用模块数而不是线缆主数量。
- `E42 = E25 × 5% = 1,428` 条 Shuffle Cable；`E25` 是光模块 Extended Warranty 数量，而主 Shuffle Cable 在 `E24=7,056`。这是明显的引用错位/范围可疑。

另外必须登记以下原始资料问题：
- XDR PDF p.3 的 Cluster Size 写成 **10,386 GPU**，但同页 `9×1,152`、144×72 与 BOM 都证明应为 **10,368**。这是原文笔误，不应进入应用常量。
- 98 文件的主表写 `GB300NVL72 / 98 柜`，另一个 Sheet1 又写 `GB200 NVL72 / 97 柜`，同页其他算式却仍按 98 柜。它不能当一份机柜与型号自洽的整项目输入。
- 182 `others` 的不少计算逻辑只是文本。例如 `G16` 写 `=182/3*2` 而 `F16=122`，必须有 `ceil(182/3)×2` 才能得到 122。不能把文本表达式当可执行 Excel 公式。
- 144 表 `E111=576` 个机架内管理模块，却没有对应独立 in-rack SN2201 Switch 数量行；不能只按 100G 模块数反推完整管理交换机采购量。
- PDF 与 BOM 均足以核对组级拓扑/数量，但不足以证明真正逐交换机编号、逐 cage/lane 的施工分配。

这些原文件问题与应用问题分开记录，不能把“匹配样例”当成唯一安全验收条件。

---

## 3. 已确认的计算、范围与导出缺陷

### 3.1 P0 — IB 三层漏算 Spine-Core 的 Spine 端模块

[`opticsBreakdown()`](../../js/engine-ib.js#L75-L91) 目前包含：
`host + leafDown + leafUp + spine(leaf-spine) + core(spine-core)`，却没有 `spineUp(spine-core)`。[链路总量](../../js/engine-ib.js#L103-L114) 则明确包含 `spineCoreLinks = 1152 × SU`。这不是介质版本分歧，而是同一双向链路的端点漏项。

| 规模 | 当前计算网模块 | 缺失的 Spine 上端 | 按当前双端/双口规则应为 |
|---|---:|---:|---:|
| 288 柜 / 18 SU | 62,208 | **10,368** | **72,576** |
| 576 柜 / 36 SU | 124,416 | **20,736** | **145,152** |

复算式（每台独立取整）：`spineUp = spines × ceil(spineCoreLinks / spines / 2)`。BOM 合并行、计算明细、KPI、JSON/CSV/XLSX 及物理图都必须同时修正，而不是只补总 KPI。

现有 [IB 三层测试](../../tests/engine.test.js#L21-L41) 验证 Leaf/Spine/Core 和 links，却未断言三层光学双向端点，所以 25/25 仍然漏检。

### 3.2 P0 — Excel 非设计点在真实重算后变成另一架构

[`Calc / Inputs 公式`](../../js/bom-document.js#L173-L201) 把 SU 固定写成 `ROUNDUP(输入柜数 / 每SU柜数,0)`，没有复现 [`IB 设计点选择`](../../js/engine-ib.js#L37-L69) 或 [`RoCE 三层 128/256 SU 预置`](../../js/engine.js#L159-L183)。生成的缓存初值正确，但含公式的工作簿一旦重算即改变架构。

| 输入 | 网页 / 引擎 SU、机柜、GPU、Leaf | 实际重算后的 SU、机柜、GPU、Leaf |
|---|---|---|
| IB 48 柜 | **4 SU / 64 / 4,608 / 64** | **3 SU / 48 / 3,456 / 48** |
| IB 145 柜，自动三层 | **18 SU / 288 / 20,736 / 288** | **10 SU / 160 / 11,520 / 160** |
| RoCE 449 柜，自动三层 | **128 SU / 896 / 64,512 / 2,048** | **65 SU / 455 / 32,760 / 1,040** |

逐字段证据见 [`export-recalculation-comparison.txt`](../../artifacts/rd-review/export-recalculation-comparison.txt#L1-L151)。当前导出也未完整提供 plane/tier 选择等重建这些规则所需的输入，不能以 README 中“结果以网页为准”来消除错误公式的风险。

修复方向：实现与引擎相同的可查表规则，并覆盖所有分层选择；或者对不可通用编辑的快照结果停用相应 Excel 公式，显式标为不可重算值。不能保留会静默改变结果的伪公式。补充实际 Excel/LibreOffice 重算断言，而非仅验证公式字符串存在。

### 3.3 P0 — IB 自动 RA 控制节点有网络物料，却没有服务器 BOM

[`controlNodes = ceil(5×racks/4+12)`](../../js/engine-ib.js#L173-L182) 自动加入 Control Leaf 端口、200G 光模块和分支。默认 112 柜为 152 台，144 柜为 192 台，288 柜为 372 台，576 柜为 732 台。它与 [V5.1 p.34–35 的“5 个管理节点/租户、4 柜/租户，加 12 个 provider 控制节点”](../../research/ib-rd.txt#L904-L931) 对得上，但原文说这是 sample，且实际数量可随部署要求变化，并不是固定采购数。

但 [服务器明细](../../js/engine-ib.js#L247-L259) 只列 GB300 机柜、用户 HPS、用户普通服务器和端口汇总；[`serverCount`](../../js/engine-ib.js#L391-L393) 也只是 `HPS + app`，不含这些自动 RA 控制节点或 UFM Appliance。结果是：
- 已经为 192 个控制节点采购 384 个 200G 模块和相应 Control 端口/分支（144 柜例）。
- 服务器 BOM 没有任何一行说明这 192 台的型号、数量、是否包含在别处或仅作容量预留。

修复方向：明确区分“真实采购控制节点”“用户输入普通服务器”“只预留容量的逻辑对象”，增加有来源的 S 类行；如果只是容量占位，不应无说明地生成实体端口和模块采购。同时明确服务器 KPI 的统计范围。

### 3.3A P0 — 默认 CI/HPS 单口模块模型放不进64个OSFP笼位

[SN5610 设备目录](../../js/topology-catalog.js#L7-L18) 明确给出 **64×800G OSFP**；[800G双口模块目录](../../js/topology-catalog.js#L40-L54) 允许每笼位承接2条400G逻辑链路。可是 [CI/HPS BOM](../../js/engine.js#L631-L671) 和 [IB CI/HPS 计算](../../js/engine-ib.js#L133-L154) 对所有这些链路按一端一只单口400G计。

实际用每 Leaf 下联+上联检查：

| 默认112柜场景 | 当前 BOM 单口模型需要的笼位/Leaf | SN5610 上限 | 按目录双口模型的笼位 |
|---|---:|---:|---:|
| RoCE CI Leaf | **63 + 16 = 79** | 64 | **40** |
| IB CI Leaf | **72 + 8 = 80** | 64 | **40** |
| RoCE / IB HPS Leaf | **16 + 64 = 80** | 64 | **40** |

同一软件的 [`nodeBudget`](../../js/topology-engine.js#L350-L362) 又按 `cagesPerLink=0.5` 计算出可容纳的40个笼位。结果：物理图采用双口映射，采购 BOM 采用单口映射，默认配置就会超出硬件物理容量。

这解释了为什么 2.3 的旧样例把交换机侧列为800G双口，但**不论新版RD是否提供同样的物料汇总表，当前必须统一光学形态、笼位和端口验证**。RD 也明确是 [128×400G逻辑能力 / 64×800G连接器](../../research/roce-rd.txt#L269-L277)，并没有给这些 Converged 链路“一端一只单口400G”的通用采购公式，更没有允许超过64笼位的映射。修复不能只把模块数除以2：服务器端、不同速率分支和两端都要独立保留物理模块/笼位/逻辑链路的区别，并对 CI/HPS/Control/Border 全部执行同类端口预算验收。

### 3.3B P1 — IB Table 7 的 HPS Max 被代码注释/说明写成 RA Min

[IB Table 7](../../research/ib-rd.txt#L855-L877) 的列名为 `Leafs (Max)`，288/576柜列的是16/32台 HPS Leaf，并给出 Max 400G links for HPS nodes，不是“每个项目必须至少采购16/32台”的最小值。

当前 [`autoHpsLeaf`](../../js/engine-ib.js#L138-L154) 用 `ceil(su×8/9)` 得到16/32，再由 `max(autoHpsLeaf,hpsLeafRequired)` 保留容量；[BOM 文案](../../js/engine-ib.js#L303-L305) 却直接写 `RA 最小`。这在提供“按公开参考设计保留容量”模式时可以消化为规划选择，但不能说成 RD 强制最少采购，特别在用户 HPS 很少时会显著放大投资。

建议给用户分开两个选项：按实际服务器端口需求的最小可行设计、按公开设计点保留容量，并明确标注为 Max/推荐参考点。不要让 `autoHpsLeaf` 同时承担“设计上限”与“RA最低要求”两个语义。不要把此项机械改成旧BOM的8或4，也不要把现有16/32一律判为数学错误。

### 3.4 P1 — 0 台可以成为有效 RA 架构；IB 部分输入还会崩溃

- 所有人工节点 [`min：0`](../../js/architecture.js#L8-L21)，[`integer()` 把负数也 clamp 到 0](../../js/architecture.js#L28-L41)，[架构弹窗也允许 0](../../js/architecture-editor.js#L172-L180)。
- RoCE `computeSpine=0`、`hpsLeaf=-9` 等输出仍 `valid=true`，却保留有需求但无交换机的清单，只发 warning；[`valid` 本身只看机柜范围](../../js/engine.js#L908-L930)。
- IB `computeLeaf=0` / `computeSpine=0` 在 [`perDevice`](../../js/engine-ib.js#L75-L80) 抛 `RangeError`，[`calculate`](../../js/engine-ib.js#L398-L427) 未捕获；[架构预览](../../js/architecture-editor.js#L226-258) 也没有异常边界。
- 无限利用率会在 JSON 序列化时变 `null`，失去真实异常状态。

现有 [`Invalid overrides` 测试](../../tests/engine.test.js#L232-L237) 名称写“忽略非法覆盖”，实际却断言 `hpsLeaf===0`，它把缺陷固定成了预期。应改为：强制的设备在有链路时必须大于零；非法值不是静默变零；容量/链路不变量失败必须阻止“有效采购结果”，而不是仅靠可被忽略的提醒。

物理拓扑的 [`validation`](../../js/topology-engine.js#L112-L155) 对主 Leaf/Spine 的 0 台另有阻止，但两个入口的行为仍必须统一。

### 3.5 P1 — RoCE 输入零台普通服务器会恢复成默认 64 台

页面明确允许数量 `0`（[`app.js:184-205`](../../js/app.js#L184-L205)），但 [`normalizeAppGroups`](../../js/engine.js#L120-L131) 会过滤 0 数量组，然后回退到旧 `appServers`（默认 64）。实测：

| 相同输入 | RoCE | IB |
|---|---:|---:|
| `appServerGroups=[{form:'200Gx2',qty:0}]` | **64 台 / 128 端口** | 0 台 / 0 端口 |
| `appServerGroups=[]` | **64 台** | **64 台**（空数组另走默认） |

`0` 和“未提供输入”必须区分，两个协议也应共用同一规范化函数，避免静默增加服务器、模块和线缆。

### 3.6 P1 — 非 Direct Shuffle 将无关网络段重复加入“Shuffle 两侧”跳线

[`box 分支`](../../js/engine.js#L590-L603) 和 [`intra/inter 分支`](../../js/engine.js#L604-L618) 都把 **整个 `compute.totalLinks` ×2** 作为 Shuffle 两侧跳线，而 `totalLinks` 包含 Tray-Leaf、Leaf-Spine、Spine-SuperSpine；普通 MPO 行又已经按 totalLinks 计一次。

默认 112 柜 Shuffle Box 实测：普通 MPO 32,512 + Shuffle 侧跳线 65,024 = **97,536**。如果只把 Tray-Leaf 经 Shuffle 两段连接，普通 Leaf-Spine 16,384 + 2×Tray-Leaf 16,128 = **48,640**，两者公式口径显然不同。最终正确采购分段需参考真实 Shuffle 方案，但“对全部网络段再乘二”与物料行自己的描述不一致，不能仅凭“规划假设”标签视为正确。

### 3.7 P1 — 物理主链路编辑后，IB 的光学分解字段仍是旧值

以 IB 112 柜，把每台 Leaf-Spine 从 72 改成 49：BOM 合并后的总数为 17,704，但 `compute.switchOptics / leafUpOptics / spineOptics` 仍为 12,096 / 4,032 / 4,032，分解求和仍为旧总数 20,160；实际新主链路两端为 2,800 + 2,808。

[`buildResult`](../../js/topology-engine.js#L246-L272) 只给 RoCE 更新这些分解字段，IB 只改汇总和 BOM。因此不能把总采购量正确视为数据已一致。应以同一分解模型重新生成全部相应字段，再加“明细合计 = BOM = stats”不变量测试。

### 3.8 P2 — 新增 IB Core Pod Leaf 没进入电源线合计

IB OOB 已单独列出 [`coreLeaf`](../../js/engine-ib.js#L205-232)，但电源线的 [`lowSwitches`](../../js/engine-ib.js#L363-L367) 只含 `inRackTor + suMgmtLeaf`。144 柜时少 **6×2=12 根**；112 柜时少 **4×2=8 根**。这说明只修设备总数和光模块并没有完成角色物料闭环。

### 3.9 P2 — 陈旧交换快照与当前引擎语义不一致

[`latest-bom-package-ib.json`](../../exchange/latest-bom-package-ib.json#L595-L605) 仍将主机模块写成 4,032 = 8,064/2，当前正确逻辑是每个单端口 CX-8 一个 OSFP，即 8,064。[`check-handoff`](../../scripts/check-handoff.mjs#L9-L30) 仍通过，因为它只检查 schema/revision/字段，不验证与当前引擎的计算语义。发布给消费者前应重新生成快照并加入数值/协议语义校验，而不是依赖 `latest` 文件名。

### 3.10 P0 — RoCE 三层 Common Core 已超过逻辑端口，仍然只有提醒

[RoCE 的公开16-block设计点](../../research/roce-rd.txt#L808-L858) 给 Common Core=12，CI Spine-Core=1,536，已经占满 `12×128=1,536` 个400G逻辑端口。当前对224柜还加 HPS 576与Control 8，合计 **2,120**，尚未计 Border；[共享Core要求](../../research/roce-rd.txt#L780-L788) 又意味着不能把这些设备假装成另一套独立采购核心。

[`convergedNetwork`](../../js/engine.js#L426-L435) 会给出容量提醒，但总体仍 `valid=true`，继续按原 Core 数量和链路输出。现有文本不足以裁决应增Core、减上联还是调整共享方式，所以正确行为是**阻断“已验证可采购/可实施”状态并交工程复核**，而不是让同一采购配置在KPI正常、角落有提示的情况下继续外发。

### 3.11 P1 — RoCE 机架内管理型号与供电写法沿用了 IB/通用SN2201

[当前RoCE RD](../../research/roce-rd.txt#L154-L170) 明确每柜是 **2×SN2201_M，由DC busbar供电**；IB V5.1才可按另一版本使用SN2201。当前 [RoCE BOM](../../js/engine.js#L715-L745) 将机架内TOR写成SN2201，电源线又按通用SN2201两台两根估算。虽然拓扑节点名称部分出现 `_M`，采购型号和供电语义并未一致映射。应建立 RoCE `SN2201_M` 独立物料/供电规则，避免跨协议/版次复制。

### 3.12 P1/P2 — 还有这些必须改来源标签、披露或项目输入的规则

| 项 | 原始依据与当前差异 | 应如何处理 |
|---|---|---|
| RoCE非公开小SU | [Dual Table 3从4SU/8柜、Quad Table 4从2SU/14柜开始](../../research/roce-rd.txt#L411-L471)，当前仍接受Dual 1–3SU、Quad 1SU，并使用公式推导 | 可保留planning derivation，但不要标成表格直接值，应给推导提示与来源标签 |
| IB超过16SU需联系NVIDIA | [V5.1 Table 3附近明确说明](../../research/ib-rd.txt#L513-L536)，18/36样例并不意味着可直接套用到任意需求；当前 [`resolve`](../../js/engine-ib.js#L37-L70) 没披露此限制 | 保留18/36设计但补工程复核警告 |
| IB Core Pod Leaf公式 | `coreLeaf=4+2×floor(rows/8)` [定义](../../js/engine-ib.js#L205-L217)，RD仅说配置OOB Leaf，没有在该文本中给这个公式 | 从 `doc` 改为 `assumption`，不能冒充原始表格常数 |
| OOB介质 | 两份RD均允许部分Spine/Core互联100–400G，当前固定`links100/links400`与DAC口径 | 依据站点长度、端口与冗余选定；`derived`不删除“项目假设”标签 |
| Border | RoCE/IB均说明exit/edge由NCP根据项目选择并排除在RD外（[RoCE](../../research/roce-rd.txt#L600-L605)、[IB](../../research/ib-rd.txt#L727-L731)），当前却固定两组、32个400G、64个模块 | 标项目策略，不能标通用RD标准；按出口带宽/租户/运营商重算 |
| 固定12.8T出口 | RoCE目标0.2Gbps/GPU（[文本](../../research/roce-rd.txt#L613-L618)），896柜对应12.9024Tbps，而固定2×6.4T=12.8Tbps | 这是固定公式非通用规则的例子，不能只凭差额自动决定扩容，需要带宽评审 |
| 控制节点端口形态 | IB [原文同时出现“8 provider”与“+12”](../../research/ib-rd.txt#L719-L726)，附录有多种200/400G端口形态 | 当前统一2×200G只能算项目模板，不作为所有控制节点的RD事实 |

补充边界：RoCE Figure19/20的精确链路值在文本提取件里只留下图题，不能据缺失图片擅自判定真伪；Shuffle配线架数量、72条/柜线缆和部分OPN来自规划或旧样例，应继续标为假设，而不是反向写成新版RD的数量要求。

### 3.13 P2 — 并发更新已使一项显示文案测试变红，不能照旧引用全绿记录

最终复测发现 [`topology-catalog.js`](../../js/topology-catalog.js#L40-L47) 在审查过程中更新，模块显示名已成为 `MMS4X00-NM-T · 800G 双端口 OSFP（2×400GbE）`；[旧的自定义测试](../../tests/custom-fabric.test.js#L168-L188) 仍精确断言 `800G 双端口 OSFP（2×400G DR4）`，故稳定复现 `custom-fabric 20/21`。

这项失败目前仅为**显示文案/测试版本不同步**，未发现对应数量回归；但恰好说明“断言不崩”与“最新目录已验收”不是一回事。建议以稳定媒介ID/OPN及物理属性做核心断言，显示文案单独审阅；代码变更和测试必须成对提交，禁止继续引用旧的21/21或“全部闭合”描述。

---

## 4. 拓扑建设逻辑问题

### 4.1 P0 — 三层融合网缺真实层，图的端点还连错

[`TopologyEngine.fromResult`](../../js/topology-engine.js#L25-L47) 没有建立 `cv.hpsSpine` 和 `cv.cpSpine` 的真实节点；计算引擎却有这些实际采购设备。

[`fromResult` 连线](../../js/topology-engine.js#L61-L66) 将：
- `hps-spine` 从 HPS Leaf 连到 `ci-spine`，而不是独立 HPS Spine。
- `hps-core` 从 **HPS Leaf** 连到 Common Core，而不是 HPS Spine→Common Core。
- `control-spine` 从 Control Leaf 连到 `ci-spine`，而不是独立 Control Spine。
- `control-core` 从 **Control Leaf** 连到 Common Core，而不是 Control Spine→Common Core。

224 柜 RoCE 的计算结果明确有 **12 HPS Spine + 4 Control Spine**，但这些节点不在物理图中；取而代之是一条每源 **57.6 条**的 HPS→Core 关系。896 柜还出现 Control→Core 每源 **0.5 条**。物理连接不允许“半条/小数条”，这证明此模型是聚合标签，不是文档所称的完整物理拓扑。

必须补全真实节点与两条独立段，重新定义各端的“每设备链路数 / 总组链路数”后才可称为物理结构。BOM 现有的设备总数没有被图缩略影响，不代表图正确。

### 4.2 P1 — 不同实体组的聚合平均误用 `per-source`

[`link()` 默认 `countMode:'per-source'`](../../js/topology-engine.js#L49-L57)，多个边却用 `总链路数 / 对端设备数` 赋值。展示和预算再把该字段解释成每源设备数量（[`x6-fabric.js:164-166`](../../js/x6-fabric.js#L164-L166)、[`topology-editor.js:417-419`](../../js/topology-editor.js#L417-L419)）。

默认 RoCE 的实例：

| 图关系 | 当前 count / 源实体 | 业务实际的源端形态 |
|---|---:|---:|
| 112 个 GPU 柜 → 256 个 Compute Leaf | 63 / 柜（展开仅 7,056） | 每柜 **144×400G**；16,128 总链路 |
| 112 个 GPU 柜 → 64 个 CI Leaf | 63 / 柜 | 每柜 **36×400G**；4,032 总链路 |
| 64 台 HPS（2×400G）→ 8 个 HPS Leaf | 16 / HPS | 每台 **2 个 Leaf 侧等效口** |
| 64 台 200G×2 普通服务器 → Control | 16 / 服务器 | 每台 **1 个 400G Leaf 等效口** |

IB 更混入隐藏控制节点：`app-control` 为每个普通服务器 **54 条**。这不仅是视觉简化的问题，会把 JSON 和端口预算也置于错误的单位语义中。应使用显式 `total` / `per-target` 或拆分实际端点，且图内必须标“组平均、非实际端口”，不可继续交给 `per-source` 计算接口。

### 4.3 P1 — IB 的 Core Pod Leaf、控制服务器在实体图中消失

[fromResult 的 OOB 节点](../../js/topology-engine.js#L38-L47) 不含 `o.coreLeaf`；[OOB 网络域](../../js/topology-engine.js#L308-L319) 也没有它。112 柜 BOM 的 4 台、144 柜的 6 台 Core Pod SN2201 因而不会进入相应实体拓扑。与 3.8 的电源线漏项一起，说明“只补根 stats”不足，需要角色级设备—图—物料核对。

### 4.4 样例中尚未闭合的拓扑/采购粒度

v0.4 样例包括设备的 ISL/MLAG、LC 配线、分支跳线、备件、Support、具体 OPN 等。当前网页在一定程度上明确标记了“概念估算、布线待深化”，因此这些不能一概判为 bug；但若对外交付物叫“采购规划 BOM”，应在交付首页把缺失项汇总为阻断清单，而不是散落在 N8 或 README。尤其 [`referenceOPN`](../../js/bom-document.js#L37-L52) 对 Q3400/SN2201 没给出样例已有的完整 OPN，其他模块也常只剩“AVL/按厂商确认”。

---

## 5. Web 页面实测发现

独立浏览器审查已实际执行既有的 `browser`、`page-experience`、`topology`、`custom-designer`、RD 对齐和 axe 测试，均通过；以下是针对主工作流额外复现的缺口。**现有测试绿不能替代这些端到端场景。**

### 5.1 高优先级状态与导出问题

| 问题与定位 | 实测结果 | 影响 |
|---|---|---|
| **Rack“重新分”用实时 BOM，而非冻结源**：[`layout-studio.js:416-419`](../../js/layout-studio.js#L416-L419) 使用 `getResult()`，[保存仍用选定冻结源](../../js/layout-studio.js#L104-L110) | 冻结源 112 柜，实时改 14 柜后重新生成并保存，得到 `sourceRacks=112 / layoutRacks=14 / valid=true`。[截图](../../artifacts/audit-rack-regenerated-14.png) | 项目来源、列表和落位矛盾；内部 GB300 校验只围绕当前布局，查不出跨对象错源 |
| **自定义设计仍套 NVIDIA RA 视图和通用 Excel 模板**：[`app.js:351-365`](../../js/app.js#L351-L365)、[`app.js:1207-1213`](../../js/app.js#L1207-L1213)、[`bom-document.js:68-99`](../../js/bom-document.js#L68-L99) | 保存自带 custom example 后 Hero 显示 **Dual-Plane × Three-Tier**；JSON profile 成 `nvidia-ncp-rd-gb300-spx-v3`；Excel 声称 Spectrum-X RD，含 `=B9*undefined`、`=B7*NaN` | 自定义厂商/型号被错标来源，工作簿不可供评审采购。[Hero 截图](../../artifacts/audit-custom-hero.png)、[实际工作簿](../../artifacts/custom-designer-test.xlsx) |
| **保存拓扑后修改 HPS，旧图被改成新 revision**：[`topology-editor.js:113-155`](../../js/topology-editor.js#L113-L155) 只比较 racks/tier/plane | 保存 Leaf–Spine=50 后把 HPS 64→1000：当前 BOM=1000，图节点和 sourceInput 仍是64，但 graph.sourceRevision 与新结果同为3，dirty=false | 拓扑、属性检查器与 BOM 不一致；revision 看似一致削弱冲突保护 |
| **Rack 保存失败反而清掉草稿态**：[`layout-studio.js:104-116`](../../js/layout-studio.js#L104-L116) 在 `ProjectStore.create()` 成功前清 dirty | 将机柜功率改为 99,999 kW，保存失败后 `valid=false / checks.valid=false`，但 `dirty=false / draft=false` | 未保存且不合法的数据可能被导出为“正式版本” |

自定义拓扑必须为 Hero、JSON、Excel 建立独立 profile/文档模型；不要把缺失 RA 数据填成 Spectrum-X 模板。冻结源任何重新生成都必须只做两件事之一：仍使用明确选中的 `sourceBomId`，或要求用户显式换源并重新确认全程记录。

### 5.2 功能性交互与可访问性

| 严重度 | 问题与证据 |
|---|---|
| P1 | **自定义同型号 ID 冲突只检查数据端口**。[`custom-designer.js:148-158`](../../js/custom-designer.js#L148-L158) 对第二份同数据端口、不同电源线和管理口规格不提示，静默保留前者；两台示例的最终电源线 4 而非用户输入合计 6。 |
| P1 | **“返回物理拓扑”无可见效果**。[`layout-studio.js:428`](../../js/layout-studio.js#L428) 与 [`workspace-navigation.js:14-33`](../../js/workspace-navigation.js#L14-L33) 的工作区层级不一致，点击后 current 仍是 rack、BOM 工作区仍 hidden。 |
| P1 | **Rows JSON 错误只在控制台出现**。[`layout-studio.js:267-275`](../../js/layout-studio.js#L267-L275) 解析异常未进入对话框错误区；输入 `{not-json` 后 `hallErrors` 仍显示初始说明。 |
| P1 | **自定义自环错误显示在模态框后面**。[源/目标选择](../../js/custom-designer.js#L121-L127) 与 [错误展示](../../js/custom-designer.js#L232-L244) 不在同一可视层，用户看到按钮无反应而看不到原因。[截图](../../artifacts/audit-custom-hidden-error.png) |
| P1 | **X6 节点/连线不能键盘选择**。[事件注册](../../js/x6-fabric.js#L1025-L1098) 主要是 click，实测 26 个可交互图元中 `tabIndex>=0` 为 **0**。axe 通过不代表完整键盘可操作。 |
| P2 | **导出说明 ID 重复**。[`page-experience.js:85-89`](../../js/page-experience.js#L85-L89) 同时生成重复的 `exportCsvMenu-zh-description` / `en-description`，Excel 可能读到 CSV 的说明。 |
| P2 | **光模块状态朗读反了**。[`page-experience.js:258-264`](../../js/page-experience.js#L258-L264) 在 `includeOptics=true` 且正常显示卡片时仍保留 `aria-label="光模块未纳入当前 BOM"`。 |

### 5.3 不合理的首屏与移动端信息架构

- **冷启动资源偏重**。[`index.html:403-428`](../../index.html#L403-L428) 首屏约 2.33 MB，其中 `xlsx.full.min.js` 约 952 KB、X6 约 495 KB。模拟冷缓存 200 kB/s、150 ms RTT 时 DOMContentLoaded **12.23 秒**，该工作簿库单项约 11.83 秒。应把 Excel 导出依赖延迟到首次导出，把图库延迟到打开物理工作台或预热。
- **移动端正文入口过深**。390×844 下虽无横向溢出，但设计输入从 y=196.5 到 y=2262.25，Hero 在 y=2286 才开始，物理画布顶部约 y=3638。建议次要输入默认折叠，持续保留“编辑参数 / 查看结果”和易到达的吸顶结果入口，而非仅以无横向滚动作为移动端完成标准。

![390px 首屏仍停留在长输入区](../../artifacts/audit-mobile-fresh-top.png)

## 6. 机柜与设施建设逻辑

`node tests/layout.test.js` 实测 8/8 通过，但其 [“collision” 用例](../../tests/layout.test.js#L34-L41) 实际只覆盖局部重复 ID，[冻结源用例](../../tests/layout.test.js#L73-L82) 也只证明快照不随后续 input 改变，不证明源与布局配对正确。

### 6.1 P0 — 非 GPU 设备集合和共享实体未闭合

[`componentSource`](../../js/layout-model.js#L26-L72) 基本只针对 GPU/CDU 做后续核对，其他角色依赖“每柜满载 member”或固定值；[`validate`](../../js/layout-model.js#L228-L273) 也没有 CI/HPS/CP Spine、Eth Leaf、OOB 设备与源 BOM 的对账。

| 场景 | 源 BOM / 应有实体 | 布局实际 | 差值 |
|---|---:|---:|---:|
| 112 RoCE Eth Leaf：64 CI + 8 HPS + 4 Control | **76** | 16 柜 ×5 = **80** | **+4 幽灵设备** |
| 112 RoCE CI Spine | **16** | 没有对应分配 | **少16个物理落位** |
| 112 IB Core Spine | **72** | 5 柜 ×16 = **80** | **+8** |
| 896 RoCE 共享 Common Core | 唯一实体 **48** | `ciCore48 + hpsCore48` | **重复48台** |
| 896 RoCE Core 合计（含4 Border） | 1,024 + 48 + 4 = **1,076** | **1,124** | **+48** |
| 896 RoCE 融合网 Spine：256 CI +48 HPS +4 CP | **308** | 没有对应分配 | **少308个物理落位** |
| 14 RoCE 外部 OOB（不含机架内 TOR/Firewall） | **17** | **10** | **–7** |
| 896 RoCE 外部 OOB | **584** | **640** | **+56** |

直接原因：[`Eth/OOB 每柜固定满载`](../../js/layout-model.js#L59-L61) 不按余数收尾；CI/HPS/Control Spine 没用于生成；[`ciCore+hpsCore`](../../js/layout-model.js#L63-L65) 重复计同一共享实体。正确设备集合应先于“放几柜、每柜多少台”的项目自由度；否则 RU、空间和功率概估都会错。偶尔与 112 OOB 总量重合只能算巧合。

### 6.2 P1 — 重复机位静默重排，Row 台账没有约束生成结果

- [`sortedRows`](../../js/layout-model.js#L75-L88) 在 [`validate`](../../js/layout-model.js#L228-L261) 前直接重写连续 position，所以同排两个 `position=2` 被改成 2和3后 `valid=true`；跨行重复 rack ID 也因 `Set` 每行重建而通过。若允许“自动挤位”，必须将改位作为显式事务并让用户确认，不能同时宣称拒绝重复坐标，现有 `slot-collision` 校验实际上很难捕获导入时的原冲突。
- [`toRackSettings`](../../js/data-hall.js#L129-L137) 不传 Row 定义和逐行容量；[`layoutRows`](../../js/layout-model.js#L98-L181) 自创 Row 数字。原始模板只声明 `Row A`，生成的 228 个 placements 却落在 Rows 1–19，**声明行上的 placement 数为0**。
- 896 柜在把 sitePowerMw 提高到 1000 排除功率干扰后，仍自动生成单一 Core 行 72 柜，产生 1 个 row-capacity 错误和 45 个 room-bounds 错误，`depthMm=259400`。主流程支持的规模应在预排时拆行/校验，不能由工具自己创建非法单行。
- [Dual-Plane 密度](../../js/layout-model.js#L50-L59) 一律按8台/SPX柜。当前 [RD Figure 36 文本](../../research/roce-rd.txt#L1669-L1696) 明确 Dual 示例是 64 Leaf/HAC、16台/SPX柜；16柜Dual实测生成8柜，而示例为4柜。若8台是项目更保守的组合，应显式写成项目替代配置，不是直接套用 RA density 标签。

### 6.3 P0/P1 — Data Hall 与 Excel 主输入链路不闭合

1. **实盘 Cabinets 全部变 custom**。[`applyCabinetTemplates`](../../js/layout-model.js#L326-L353) 用 assignment 整体替换自动 racks，且 [`type` 全部写成 custom](../../js/layout-model.js#L345-L350)，后面却仍只按 `type==='gpu'/'cdu'` 验证。导入项目自带 [Data-Hall-Input.xlsx](../../assets/Data-Hall-Input.xlsx) 后剩2个实盘柜，GB300=0而不是112、GPU=0，并触发全部 HAC 的 CDU 错误。[错误截图](../../artifacts/audit-rack-cabinet-errors.png)。即使 assignment 补齐 GPU/CDU，只要仍全标 custom，也无法通过现规则；必须先做组件→角色映射或单独完整 reconciliation。
2. **Excel 往返把16改成1**。[`keyFields`](../../js/data-hall-excel.js#L15-L32) 缺 `space.maxRacksPerRow`；[`importRows`](../../js/data-hall-excel.js#L115-L133) 在 Rows 尚未读取的121行就计算 fallback。`DataHallExcel.importRows(DataHallExcel.build(hall))` 实测导出前16、导入后1，但 Row.maxRacks 仍16。该字段已存在于 [schema](../../docs/data-hall/schema.json#L14-L18)，不是 RD 未知项。
3. **JSON 导入绕过现场证据门禁**。[表单](../../js/layout-studio.js#L304-L325) 和 Excel 要求勘测人/日期/确认人、非 template；[JSON 分支](../../js/layout-studio.js#L469-L478) 只 normalize。原始 `DataHall.template()` 即使四者为空/`template`，仍可进入落位编辑并生成布局。若支持草稿导入，必须保留 draft 且不可保存成合格项目，不能绕过同一政策。
4. **组件功率被丢弃**。[导入映射](../../js/layout-model.js#L348-L350) 给 `power` 直接赋 `pduPowerKw`，不累计 Components 的 `powerKw/powerEachKw`。示例模板 PDU=100kW、组件为2×10kW服务器，RU和member正确、功率却按100kW算。需先定义 PDU 是容量还是需求；如果是容量，应组件求需求并另检容量，而不是把其直接当 IT 负载。
5. **冻结源配对不足**。[`ProjectStore.create`](../../js/project-store.js#L39-L65) 只独立校验 result/layout；实测 RoCE 112 冻结源可与 IB 112 布局保存，`sourceNetwork=roce / layoutNetwork=ib / accepted=true`。应核对 networkType、输入、revision/backbone以及内容 fingerprint；仅有 local 同 ID 时也必须确认 packet 中的源与本地源完全相同。5.1 的实时 BOM 替换属于同一源配对问题。

### 6.4 P1 — 功率/冷却可用非法数值绕过

- [`panelStats`](../../js/layout-model.js#L207-L225) 直接累加 `rack.power`，后续只比较 `总功率 > 可用`，不检查逐柜 finite/非负。单柜改 `-1,000,000 kW` 后实测 `powerMw=-983.232`、`sitePowerMw=25、valid=true`，一个负数抵掉了所有真实负载。
- [`data-hall.js`](../../js/data-hall.js#L62-L76) 对组件 `qty='oops'`、PDU `power='oops'` 没有有效拒绝，因为 `NaN <= 0` 为 false。导出时 NaN 还会变 null。所有进入容量运算的量均须有 finite、范围和单位检查。
- **冷却字段完全不参与统计或校验**。把 Data Hall 冷却能力设为 `0.001 MW`，112 柜 GPU power 合计 15.232 MW（全部 rack 16.904 MW），仍 `valid=true`。本项确定的是“输入未被使用”，不要求武断把全部 IT 功耗等同液冷负荷。真实液冷比例、CDU 降额与1+1失效工况需工程参数，但至少应标“未核算”而不是给布局合格。
- `4×1.3MW CDU/HAC、1+1` 本身有 [RD 文本](../../research/roce-rd.txt#L1635-L1664) 支撑；需要补的是容量/分配/失效校验，而不是否定四个 CDU 的参考数量。

### 6.5 P1（安全）— 项目 JSON 可向 SVG 属性注入事件

[项目导入](../../js/layout-studio.js#L508-L528) 没有对 rack.id 做安全约束，详细图 [`data-rack-id`](../../js/layout-renderer.js#L41) 和缩略图 [`data-rack-id`](../../js/layout-renderer.js#L68-L70) 都未转义。

Node 实测将 id 设为 `\" autofocus onfocus=\"globalThis.__pwned=1`，输出 SVG 出现独立的 `autofocus/onfocus` 属性。浏览器内执行触发未另行验证，但危险字符串确定进入最终 SVG 属性；用户主动导入恶意项目并交互时可影响同源项目/本地数据。应统一对**所有属性和文本**转义，ID 使用严格白名单，并做实际浏览器恶意 fixture 测试。


## 7. 修复顺序与验收门槛

### 第一批：先阻断错误结果
1. IB 三层 Spine 上端光学；修正架构和明细，不只是总数。
2. 目标 RD 对齐 CI/HPS/Control 的光学形态和设备档位；完成 2.3/2.4 的版本差异裁决。
3. 修正三层物理图的真实 HPS/Control Spine 与 Core Pod Leaf 角色；清理错误的 per-source 计数。
4. 修正或停用非设计点 Excel 公式，实际重算所有设计点与相邻输入。
5. 把自动 RA 控制节点的服务器范围、UFM 与服务器 KPI 明示闭环。
6. 自定义拓扑独立出正确的来源、Hero、JSON、Excel；禁止 `NaN/undefined` 公式。Rack 保存前强制冻结源与布局 fingerprint 配对，不能把实时 BOM或另一网络方案混入。

### 第二批：把编辑从“能保存”变成“可以验收”
1. 所有节点分开定义“必需设备的正整数”“可选设备 0”“非法输入”；跨入口统一 `valid/errors`。
2. 重建同一套链路/笼位/光模块分解模型，禁止 RoCE/IB 和主编辑/物理编辑各留一份不同步代码。
3. 修正 Shuffle 的 Segment 级线缆计数、Core Pod 角色全部线缆和电源。
4. 修复普通服务器 0 与空数组语义；清除陈旧交换快照。
5. 拓扑 refresh 必须比较完整输入 fingerprint，不能把保存的旧 HPS 图重标为新 revision；保存失败必须保留 dirty/draft。

### 第三批：机房、安全与交互
1. 机柜先生成与源 BOM 对账的设备集合，再做密度分配；共享 Core 去重，禁止满载取整造出幽灵设备。
2. Row 台账、逐 slot 唯一性、全局 ID、非负 finite 功率、冷却与 CDU 容量进入阻断式校验；修复 Data Hall Excel 往返和 custom 实例流程。
3. JSON→SVG 全部属性转义与 ID 白名单；恶意导入进入实际浏览器安全回归。
4. 自定义 ID 冲突覆盖完整规格；错误在模态框内可读；补齐 X6 键盘选择、导出说明 ID、光模块朗读状态和手机端结果快捷入口。

### 自动化门槛
- 每个链路 Segment 都有源/目的端点、每台密度、取整点和模块/笼位/线缆单位；每项计数可由输入重放。
- `分解合计 = BOM 明细 = stats = Excel/CSV/JSON = 拓扑可见设备/链路模型`。
- 对所有公开设计点和任意非设计点执行生成→实际重算→比对，不能只看公式字符串。
- 非法输入必须返回结构化错误而非抛异常/产生有效但无交换机的 BOM。
- 给每条“来源=文档表格”的记录附真实文档 ID、版本、页码/表号和本地可定位文件。

## 8. 可重放命令

```bash
# 当前主回归
node tests/engine.test.js
node tests/topology-engine.test.js
node tests/custom-fabric.test.js
node tests/layout.test.js
node tests/materials.test.js

# 本次新增只读审查/输出
python3 scripts/inspect-bom-samples.py
python3 scripts/summarize-recalculated-boms.py
node scripts/compare-current-bom.js
node scripts/generate-rd-audit-workbooks.js
# 对上一步三个 xlsx 执行真实 recalculate 后：
python3 scripts/check-rd-export-recalculation.py
```

本次没有替换原始三份 Source 文件。重算副本保存在 [artifacts/rd-review/recalculated](../../artifacts/rd-review/recalculated)；应用非设计点前后文件分别保存在 [export-before-recalc](../../artifacts/rd-review/export-before-recalc) 和 [export-after-recalc](../../artifacts/rd-review/export-after-recalc)。
