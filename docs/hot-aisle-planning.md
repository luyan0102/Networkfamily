# GB300 · 竖向热通道与四字段机柜

日期：2026-12-16（四字段分开展示修订）。本期仅开放 GB300 规划；B300 落位保持暂缓。

## 布局

- **整个热通道块竖放**：中间竖向热通道，左侧左排机柜列、右侧右排机柜列；每列从上到下按 RD Figure 35 柜序 `Eth → OOB → NVL72×7 → Sp-X×2`。
- **所有热通道块统一每排 11 个柜位**：8 个 HAC + `汇聚层 / Core Pod` + `存储 / 服务器 / 扩容`，共 10 块；208 台真实非 CDU 机柜（203 + 5 个网络汇聚柜；总物理柜240=208+32CDU），另有 12 个预留位（非采购）。
- **8 个 HAC 设计一致**：每个 HAC 2×Eth + 2×OOB + 4×SpX + 14×GB300 NVL72 + 4×CDU；两排都是 `Eth OOB 7×GPU 2×SpX`（每排11柜位）。为补齐对称网络支撑，新增5个Eth柜、6个OOB柜（**只加柜位，不增加交换机/GPU/CDU数量**）。
- **机柜编号由后端按行列生成并全局唯一**：`A01…A11`、`B01…B11`，下一块 C/D 排…最后 S/T 排。编号是位置标识，不是 BOM id；上传换位后按新位置重新生成。
- **SU 编号（Quad-Plane）**：每个 HAC=14 台 NVL72=2 SU×7 台。HAC-01 左排=SU1、右排=SU2；HAC-02=SU3/SU4，依次到 SU15/SU16。行头与设备信息都带 SU 编号。
- **南北向 TAN Leaf 分组（RoCE）**：每 14 台 GB300（1 HAC/2 SU）合计 **8 台 SN5610 TAN Leaf**；HAC-01～03 的两个 Eth 柜各 4 台，HAC-04～08 的单 Eth 柜各 8 台。
- **Leaf 与服务器同列同柜（避免跨列布线）**：HPS 服务器4柜全部在 S 列（hps-183～186），HPS Leaf 2 台在 S 列 hps-183/184 各1；普通服务器4柜全部在 T 列（app-187～190），普通服务器 Leaf 2 台在 T 列 app-187/188 各1；S/T 各带1个预留扩容位。Eth 柜不再混装 HPS/Control Leaf。
- **东西向 Spine 独占柜**：Q01–Q08、R01–R08 共16柜，每柜只放 **8×SN5610 东西向 Spine**，功率17.6kW；柜内只简写 `4-Plane 冗余`（完整口径：4-Plane active-active/ECMP，单Plane故障由余下3个Plane承载、约75%带宽；并非N+1备机）。
- **Q/R 网络汇聚柜镜像**：Q09↔R09（南北向 Spine×4 / OOB Core×1 / OOB Spine×1）、Q10↔R10（南北向 Spine×4，×4台）内容与数量完全一致；Q11/R11 为两个对称 Border Leaf 柜（各 SN5610×1 + SN4700×1，原4台 Border 平分）；每柜再各放1台防火墙（Firewall · 旁挂 Internet Border ×1，两台双机 HA；同 SN4700 Border 同柜）。Q/R 每排11个实柜、每侧移出设备10台（Spine8+OOB Core1+OOB Spine1）。Eth 柜只留 TAN Leaf。
- **OOB Border 去重**：`OOB管理 Border` 不是独立设备；OOB Core 连接的就是南北向共享 Internet Border Leaf（SN4700×2，已在 “Border Leaf · 互联网” 中计数）。布局不再出现 OOB Border 成分；Q11/R11 的 Border Leaf 中 SN4700 即这对共享互联网 Border。
- **OOB 汇聚层**：Core Pod 的 2×OOB Spine、OOB Core2 放在以上 Q/R 网络汇聚柜（OOB Core 对端为共享 Internet Border Leaf，不另列 OOB Border）；每 HAC 的 2 台 OOB Spine（共16台）和 7 台 OOB Leaf（共56台）留在该 HAC 的 OOB 柜。
- **RD 的 OOB↔SU 适配**：每柜 2×SN2201（机架内 TOR，随柜附带）；**每 HAC（Quad=14柜=2 SU）7×SN2201 行末 OOB Leaf + 2×SN4700 OOB Spine**；Figure 36 双平面示例按两行 **4+1 / 3+1** 分。OOB Leaf 服务整个 HAC 两行，标 `SUx–SUy`（如 SU1–SU2）；OOB Spine 每 HAC 2 台在 HAC OOB 柜（共16台）；Core Pod 的 2 台 OOB Spine 与 OOB Core 在 Q/R 镜像网络汇聚柜；Border Leaf 4台均分到 Q11/R11（互联网Border SN4700 与 OOB Core对端共享，不另列OOB Border）。
- CDU 按每 HAC 4 台、共 32 台计数与校验，但不排位置。

## 卡片：四字段分开展示

每个机柜卡片为 2×2 的独立字段格，每格有标签与值：
1. **机柜编号**：`A03`
2. **设备信息**：SU 前缀 + 角色/型号/数量，如 `SU1 · GB300 NVL72 ×1`（整套 NVL72 计 1）、`SU1 · 东西向 Leaf · SN5610 ×8 台`、`SU1–SU2 · 南北向 TAN Leaf · SN5610 ×4 台`、`SU1–SU2 · OOB管理 Leaf · SN2201 ×4 台`、`南北向 Border Leaf · SN5610 ×2 台 / SN4700 ×2 台`、`南北向 HPS Leaf · SN5610 ×1 台 / HPS 服务器（2×400G） ×16 台`、`南北向 普通服务器 Leaf · SN5610 ×1 台 / 普通服务器（200G×2） ×16 台`。不再带 `NVL72 01 ·` / `Eth 161 ·` / `OOB 172 ·` 前缀；数量按冻结 BOM 的角色明细汇总
3. **额定功率**：按当前柜内设备逐项加总；系数为 SN5610 `2.2 kW/台`、SN4700 `1.5 kW/台`、SN2201 `0.5 kW/台`、HPS 服务器 `1.25 kW/台`、普通服务器 `1.125 kW/台`、GPU 整柜 `135 kW`。重排后随之变化：Eth 4台 TAN Leaf=`8.8 kW`、HPS 16台+Leaf=`22.2 kW`、Q/R 东西向 Spine 独占柜=`17.6 kW`；镜像网络汇聚柜=`12.5 / 10.3 kW`；Border Leaf 柜=`3.7 kW`。
4. **PDU功率**：按 RD 标注：GPU `135 kW`（项目确认，与额定一致）；Sp-X 每交换机 `2.75 kW`（8 台=22 kW）；Eth `24 kW`（Designed for）；**普通机柜 PDU**：额定功率 ≤20 kW 的按21 kW，>20 kW 的保持22 kW（OOB/Core/HPS/普通服务器及预留柜）；SpX22/Eth24 按 RD；GPU 135 为项目确认。

- 四字段不再揉成一行；屏幕为原生 HTML/CSS，导出的 SVG 同样分字段、保留竖向热通道。
- **PDU 超容提醒**：额定功率超过 PDU 功率（如汇聚层 26.5 > 22 kW、部分 HPS 22.2 > 22 kW）会列为 `pdu-over` 提醒，不再阻断布局上传；这是重组后需要工程确认的容量项。
- **PDU 功率以 RD 标注为准，只读**（RD Table 16 / Figure 36-37；GPU 按用户最新确认改135）：GPU 135 kW；Sp-X 按每交换机 2.75 kW × 交换机数（本方案每柜8台=22）；Eth 设计 24 kW。OOB/核心/HPS/普通服务器/预留柜 RD 未给逐柜标注，项目按 **额定≤20kW → PDU21kW、>20kW →22kW** 处理（这是项目约定，不冒充 RD 值）。真实机房模板明确给出的 PDU 值在正式流程中保留。
- 数量来自冻结 BOM 的逐设备角色清单（含 CI/TAN Leaf、HPS Leaf、Control Leaf 等明细）；同角色同型号合并显示数量。点击机柜右侧仍可查看完整设备明细。

## Excel：只保留一张竖放布局表

XLSX 只有 `竖放布局` 一张工作表。每个热通道块的两侧机柜列，各分成四列并排在竖向热通道两侧：

`机柜编号 ｜ 设备信息 ｜ 额定功率(kW) ｜ PDU功率(kW) ｜ 热通道 ｜ 机柜编号 ｜ 设备信息 ｜ 额定功率(kW) ｜ PDU功率(kW)`

- 每个值单独一个单元格；E 列（热通道）为纵向合并并被文字填充，纸向 landscape 以容纳九列。
- 顶部包含 `schema aolani.rack-layout-sheet/v3` 与 BOM 指纹。每个热通道块有独立标题和字段表头（共 10 组）。
- 设备信息（角色/型号×数量）为 BOM 核对值，只读不可改；同一 HAC 内交换两机柜的四个字段可换位；配套区位置只读。**PDU功率(kW)** 按 RD 标注只读，不能手工覆盖。
- 角色口径：Spectrum-X 计算网的 Compute Leaf/Spine 为东西向 Leaf/Spine；RoCE 南北向 TAN Leaf 单列，HPS Leaf 与普通服务器 Leaf 各按所在服务器柜标注，TAN/HPS/CP 共用 Spine 为南北向 Spine；Border Leaf 与 OOB 管理边界独立标记。GPU 只标 `GB300 NVL72 ×1`。
- **SU 随位置变化**：上传换位后 SU 前缀自动按新排号重算；设备信息的校验只比较去掉 SU 前缀后的“角色/型号×数量”正文。
- 机柜编号、具体型号、设备额定功率、PDU功率为后端/BOM/RD核对值，改动会被上传拒绝；更换 BOM 会因指纹不同被拒绝。
- 导出渲染见 [推荐流程](gb300-recommendation-workflow.md)。

## 验收

- `node tests/hot-aisle-layout.test.js`：8 项模型/编号/型号/四字段/SVG/Spine独占与Q/R平衡校验。
- `node tests/layout-recommendation.test.js`：7 项单表四字段导出、原样回读、四字段换位+改名、PDU 更新与超额拒绝、重复/缺失/旧指纹/格式错误。
- `python3 tests/hot-aisle-browser.test.py`：23 项（竖放、列对齐、全局唯一 A01…T11、四字段标签与值、无重叠/溢出、配套区、放大与 SVG）。
- `python3 tests/gb300-recommendation-browser.test.py`：34 项（四字段单表、九个字段列与纵向合并热通道、四字段换位、RD PDU 校验、刷新/重下载、拒绝与回退流程）。
- `python3 tests/gb300-layout-browser.test.py`：15 项原 GB300 正式流程；`node tests/engine.test.js`：25 项。

## 实现

- `js/hot-aisle-layout.js`：全局 `rackCode`（A01…T11）、`modelSummary`、统一 `rowLength=11`、`placement` 覆盖。
- `js/hot-aisle-renderer.js`：HTML/SVG 四字段卡片（机柜编号、设备信息、额定功率、PDU功率）。
- `js/layout-recommendation.js`：单表九列竖放 Excel、字段级解析、名称/PDU 更新与校验、本机草稿。
- `js/layout-studio.js` / `js/layout-model.js`：渲染、上传应用与校验、推荐项目边界。
- `rack-layout.css` / `index.html`：四字段样式与 `?v=20261217c` 缓存版本 / `推荐落位 v29 · 2026-12-17`。

截图：[HAC 热通道](../artifacts/gb300-planning/hot-aisle-detail.png) · [汇聚层 Core Pod](../artifacts/gb300-planning/hot-aisle-core-zone.png) · [存储/服务器](../artifacts/gb300-planning/hot-aisle-server-zone.png)。


- **资产表**：`下载资产表` 输出 `设备资产明细`（1014 条已落位设备；暂定资产编号/角色/型号/BOM分类/机柜编号·ID/HAC·SU/排·列·柜位/柜内序号）、`机柜位置`（208个实柜，含额定/PDU/资产台数/U位）、`汇总与说明`（BOM数量对账、编号规则、未落位）。序列号、资产标签号、责任人、实际U位留空待现场绑定；系统资产编号格式 `GB300-<族>-<4位>`。
