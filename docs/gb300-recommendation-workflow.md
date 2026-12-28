# GB300 · BOM 推荐落位与单表竖放 Excel 回写

日期：2026-12-16（四字段分开展示修订）。

## 当前流程

进入 **Rack 布局** 即按当前有效 GB300 BOM 生成 **推荐落位（规划基线）**，无需先冻结版本或现场勘测。整个热通道块竖放，所有热通道统一每排 11 柜位（8 HAC + 2 配套块，10 块）。每台机柜以四个独立字段展示（网页 2×2 字段格，各自带标签）：

1. **机柜编号**：`A03`（后端按行列生成、全局唯一，A01…T11；“HAC-02 起 C/D 排”）。
2. **设备信息**：SU 前缀 + 网络角色代码 + 设备类型/型号/数量，不带机柜名称前缀：`SU1 · GB300 NVL72 ×1` / `SU1 · GS0 东西向 Leaf · SN5610 ×8 台` / `SU1–SU2 · S0 南北向 TAN Leaf · SN5610 ×4 台` / `SU1–SU2 · MS0 OOB管理 Leaf · SN2201 ×4 台 / MS1 OOB管理 Spine · SN4700 ×1 台`；HPS/普通服务器柜有各自 Leaf 同柜：`S0 南北向 HPS Leaf · SN5610 ×1 台 / HPS 服务器（2×400G） ×16 台`、`S0 南北向 普通服务器 Leaf · SN5610 ×1 台 / 普通服务器（200G×2） ×16 台`。网络角色代码：东西向 `GS0` 接入 / `GS1` Spine / `GS2` SuperSpine/Core；南北向 `S0` 接入 / `S1` Spine / `S2` Core；Border Leaf/防火墙 `border`；OOB 管理网络设备 `MS0` 接入 / `MS1` 汇聚 / `MS2` 核心；服务器管理口接入 `BS0` / 汇聚 `BS1` / 核心 `BS2`。资产表、落位规划与 RackLayout（页面及下载 Excel 图例）同步显示设备类型与网络角色代码。SU 为 Quad-Plane：每 HAC=2 SU×7 柜，SU1…SU16；每14台 GB300 配8台 TAN Leaf。8 个 HAC 设计一致：每个 2×Eth + 2×OOB + 4×SpX + 14×NVL72 + 4×CDU；新增5 Eth + 6 OOB 网络支撑柜，设备数量不变（总物理柜 235 = 203 非CDU +32 CDU）。再新增4个Q/R镜像网络汇聚柜 + 1个对称Border Leaf柜（用原预留位）：总物理柜 240 = 208 非CDU +32 CDU。东西向 Spine 共16柜（Q01–Q08/R01–R08）独占，每柜8×SN5610，柜内简写 `4-Plane 冗余`（完整说明：4-Plane active-active/ECMP，单Plane故障由余下3个Plane承载、约75%带宽，并非N+1备机）。南北向 Spine16 + OOB Core2 + OOB Spine2（共20台）移到4个镜像网络汇聚柜：Q09=R09、Q10=R10；Border Leaf 4台平分到 Q11/R11 两个对称柜；每柜各放1台防火墙（Firewall · 旁挂 Internet Border ×1，双机 HA，共2台），与SN4700同柜。OOB管理 Border 不独立存在：OOB Core 对端就是南北向共享 Internet Border Leaf（SN4700×2，已在 Border Leaf 计数），不再重复列 OOB Border。Q/R两侧设备型号与数量一致，各11个实柜。HPS 服务器全部在 S 列、HPS Leaf 在 S 列同柜；普通服务器全部在 T 列、普通服务器 Leaf 在 T 列同柜。OOB 适配：每柜 2×SN2201 TOR；每 HAC（2 SU/14柜）7×SN2201 OOB Leaf +2×SN4700 OOB Spine，均在 HAC 的 OOB 柜（Figure 36 分两行4+1/3+1）；OOB Leaf/Spine 标 `SUx–SUy` 的 HAC 范围；Core Pod 的 2 台 OOB Spine + OOB Core 留 Q/R 汇聚层；共享 Internet Border Leaf 在 Q11/R11。
3. **额定功率**：按当前柜内设备逐项加总：SN5610 2.2 kW/台、SN4700 1.5 kW/台、SN2201 0.5 kW/台、HPS 服务器 1.25 kW/台、普通服务器 1.125 kW/台、GPU 整柜 135 kW；重排后随设备清单变化。超过 PDU 的柜报 `pdu-over` 提醒（不阻断上传）。
4. **PDU功率**：按 RD 标注只读——GPU `135 kW`（用户确认，与额定一致）、Sp-X 每交换机 `2.75 kW`（8 台=22 kW）、Eth `24 kW`（Designed for）；**普通机柜 PDU**：额定功率 ≤20 kW 按21 kW，>20 kW 保持22 kW（OOB/Core/HPS/普通服务器及预留柜）；SpX22/Eth24 不变。真实机房模板明确给出 PDU 值时在正式流程保留。数量由后端/BOM 管理，右侧点击仍有完整明细。

布局规则见 [热通道落位文档](hot-aisle-planning.md)。

## 下载、修改、上传

1. 点击 **`下载可编辑 Excel`**：生成 `GB300 推荐落位…xlsx`，**只有一张 `竖放布局` 工作表**。
2. 表格分字段列：每个热通道块的两侧各为
   `机柜编号 ｜ 设备信息 ｜ 额定功率(kW) ｜ PDU功率(kW)`，中间是纵向合并的热通道列（共 9 个字段列，纸向 landscape）。例如 A03 为 `A03 ｜ SU1 · GB300 NVL72 ×1 ｜ 135 ｜ 135`（PDU 按用户确认135）。
   - 顶部：schema `aolani.rack-layout-sheet/v3` + BOM 指纹（`fingerprint fnv1a-xxxxxxxx`）。
   - 10 个热通道块标题与字段表头；E 列为纵向合并的“热通道 / 1500 mm”。
3. **可修改**：
   - 设备信息（型号×数量）为 BOM 核对值，只读不可改；
   - **PDU功率(kW)** 按 RD 标注只读，不能手工修改；填入其他数值上传会被明确拒绝；
   - 在**同一个 HAC 内**把两机柜的四个字段（编号/设备信息/额定/PDU）一起交换到对方行，可换位；上传后编号按位置重算。配套区位置只读，可改名称；
   - 机柜编号、型号、设备额定功率、PDU功率为后端/BOM/RD核对值，改动会报错；不增删行，不改变统一 `rowLength=11`。
4. **上传修改后的 Excel**：通过字段/柜号/指纹校验后立即更新网页、右侧明细并保存本机草稿。
5. **刷新/重新生成**：草稿存当前浏览器（含位置、名称、PDU），刷新保留；`重新生成推荐` 清空草稿恢复自动推荐；`按真实机房录入` 保留原正式流程。

## 缓存

**推荐落位保存为具体项目**：推荐页面可直接点“保存为项目”。保存时会冻结当前 BOM 版本、用当前 20 行布局台账建立 `planning-data` 规划基线 Data Hall（非现场实测）、去掉 `recommendation` 标记、写入 `sourceBomId/inputKey`，再创建正式 Rack 项目（可在“项目”页打开）。Data Hall 的勘测人/日期/确认人来自规划基线，不代表现场验收；后续可改为真实现场数据。

资产表：`下载资产表` 导出 `GB300-资产表.xlsx`，含 `设备资产明细`（1014 行，每台一行；系统资产编号 `GB300-<族>-<4位>`，设备角色/型号、BOM分类、机柜编号/ID、HAC/SU、排/列/柜位、预留序列号/资产标签/U位/责任人）、`机柜位置`（208个实柜）、`汇总与说明`（BOM对账、编号规则、6台SN2201管理Leaf未落位、CDU32未排位等）。来源：保存后的正式项目；建议先保存项目再导出资产表。

最新版查询参数 **`?v=20261217c`**，顶部标 **`推荐落位 v29 · 2026-12-17`**。看到旧三步输入页/旧文案时请打开 **http://127.0.0.1:8765/?v=20261217c** 或 `Cmd+Shift+R` 硬刷新。

## 上传校验与边界

- 必须是 `aolani.rack-layout-sheet/v3` 的 `竖放布局` 单表，BOM 指纹一致；否则要求重新下载。
- 全部 208 台真实非 CDU 机柜必须存在且各一次；柜号重复、缺少机柜、缺块/空编号、配套区换位均被拒绝。
- 四列必须分别保持：编号 `A01…T11`；设备信息 `SU + 角色/型号×数量`（如 `SU1 · 东西向 Leaf · SN5610 ×8 台`；GPU 为 `SU1 · GB300 NVL72 ×1`；无名称前缀）；SU 前缀由位置自动生成，换位后重算；额定功率数字 kW；PDU 必须等于规则值（GPU 135、Sp-X 22、Eth 24；其余普通柜额定≤20→21、>20→22 kW）。设备信息、额定、PDU 改动均被拒绝；可通过同 HAC 内交换四个字段换位。
- CDU 每 HAC 4 台共 32 台只计库存/校验，不排位置；B300 落位仍暂缓。
- 推荐落位是规划草稿，不是现场证据；推荐模式禁用“保存为项目/另存版本”。本机草稿只存在当前浏览器，跨人协作暂用 Excel 文件交换。
- 不是现场勘测、厂商逐 U 装配图或施工图；机柜内部 U 位、PDU、回路、线缆与冷量仍需工程复核。

## 关键实现与验证

- `js/layout-recommendation.js`：单表四字段 Excel 导出/解析、名称/PDU更新、校验与本机草稿。
- `js/hot-aisle-layout.js`：全局 `rackCode`、`modelSummary`、统一 `rowLength`、`placement`。
- `js/hot-aisle-renderer.js`：HTML/SVG 四字段卡片；`js/layout-studio.js`：下载/上传/草稿/项目边界。
- `node tests/layout-recommendation.test.js`：7 项（四字段导出、原样回读、四字段换位+改名、PDU合法/超额、拒绝格式/重复/旧指纹）。
- `python3 tests/gb300-recommendation-browser.test.py`：34 项（四字段单表、九列与纵向合并热通道、openpyxl交换 A03/B03 四字段、SU 自动重算、RD PDU 校验、刷新/重下载/拒绝）。
- `python3 tests/hot-aisle-browser.test.py`：23 项（四字段卡片、全局编号、无重叠/溢出、SVG/放大/窄屏）。
- `python3 tests/gb300-layout-browser.test.py`：15 项；`node tests/engine.test.js`：25 项。

样例：[GB300 推荐 Excel（单表四字段竖放）](../artifacts/gb300-planning/GB300-recommended-layout.xlsx) · [编辑后 Excel](../artifacts/gb300-planning/GB300-recommendation-edited.xlsx) · [默认推荐截图](../artifacts/gb300-planning/recommendation-entry.png) · [上传后截图](../artifacts/gb300-planning/recommendation-after-upload.png)。
