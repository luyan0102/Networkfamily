# NetworkFamily · BOM Studio

一个可直接在浏览器中运行的网络架构 BOM 生成器。支持 **GB300 NVL72 + Spectrum-X v3 / Quantum-3 v5.1**，以及 **HGX B300 NVL8 + Spectrum-X v2 / Quantum-3 InfiniBand v4.1**。侧边栏可并列选择计算平台与网络技术，另有 **自定义设计** 入口补充 NV RD 之外的设备、端口与介质能力。RD 模式把规模、服务器数量和端口形态转成物理拓扑，并分别生成**网络 BOM** 与**服务器 BOM**。

> 多用户云端平台（登录、云端 BOM 上传解析、落位方案/版本、资产台账与回传、TACACS 运维接入）的完整操作说明见 [docs/platform-guide.md](docs/platform-guide.md)。

![NetworkFamily 预览](assets/preview-desktop.png)

> 896 柜 / 三层计算网示例：![896 柜三层示例](assets/preview-896.png)

> InfiniBand 模式（112 柜 / 7 SU Group）：![IB 模式预览](assets/preview-ib.png)


## 与架构呈现会话的协作

本项目采用**呈现与 BOM 分离、计算结果单源**的协作方式：

- **架构呈现会话** `session-1e52753f-9126-4d33-ab5a-2c2461a23e3b` 负责拓扑展示、放大图和架构节点编辑，是拓扑的呈现权威。
- **BOM/物料会话**负责物料分类、表格、参考 OPN、XLSX / CSV / JSON、公式复算和验证。
- 双方使用同一个 `ArchitectureResult` 与 `revision`，不从示意图或表格反向创造网络设备数量。修改只在源输入或设备覆盖层发生。

接口与布局约定详见：[网络呈现与 BOM 生成协作约定](docs/collaboration/README.md)；验证结果与已知呈现模块审阅项见：[联合验证记录](docs/collaboration/verification.md)。

### 同步方式

- 页面直接互操作：`BOMStudio.getResult()`、`BOMStudio.getHandoff()`。
- 下载 `latest-architecture.json`：导出菜单中的 **架构 JSON（共享）**。
- 下载完整 `latest-bom-package.json`：JSON 按钮，或 `scripts/sync-handoff.mjs` 生成的交换包。
- 文件关系与接受条件见：[exchange 文件说明](exchange/README.md) 与 [handoff 校验器](scripts/check-handoff.mjs)。

## 项目规划与 Rack 布局（并列工作区）

业务组织为 **Network Family → 项目开始 → 规划设计**，其下 **BOM Studio** 与 **Rack 布局**是并列模块，不再把 Rack 作为一个 BOM tab。

### 实际链路

| 步骤 | 操作 |
|---|---|
| 1. 保存源 | 在 BOM Studio 输入集并校验后，点击左栏 **冻结 BOM 版本** |
| 2. 机房输入 | 进入 **Rack 布局**，选择冻结 BOM；填写实际 Data Hall 或导入 JSON |
| 3. 生成落位 | 两个输入都具备且有效后生成预排 |
| 4. 编辑与校验 | 缩略图拖动、详细图编辑，每项数量与空间/容量校验 |
| 5. 项目保存 | 布局合格后才保存为项目，打开/恢复应用层级关系 |

**BOM** 快照和 **Data Hall** 数据是两个独立输入，Rack 项目引用明确的 `sourceBomId` 和 `dataHall`。不选择二者不会进入实际的布局阶段，也不使用当前改变的 BOM 来代替项目源。

### 输入规范

- `aolani.bom-version/v1`：`result` + 当前输入、人工覆盖、真实 `generatorRevision`、profile。
- `aolani.data-hall/v1`：identity 例如片区与机房ID；space（空间尺寸、通道、每 Row 柜数），rack（U、宽、深），rows（行台账），utilities（配电与冷却），evidence（数据证据来源、确认人）。
- 必须拒绝缺测量/日期/确认人的元数据、模板冒充实际机房、重复 Row IDs、尺寸非法和负数值。
- 详尽的 schema 示例及量纲见：[Data Hall 字段规范](docs/data-hall/schema.json)。

第二部分模块化后，已支持房型终端数据体、冻结源、实际机柜预排/可编辑、保存项目和导出 SVG / JSON。

## Part 2：功能、机柜数量与校验

**Rack 布局 · Part 2** 已经把机房和机柜规划接入现有的 BOM 结果与人工架构覆盖，而不是只显示静态示意图：

- 根据当前 SCALE 与 RA 参考，自动组织 GB300 HAC / Dual、网络支柜、OOB、CDU、Core Pod、HPS/其他服务器。
- **可点击、可拖动**的缩略图：跨行移动机柜，保留稳定 ID 和源 BOM，不改变网络数量本身。
- 详细 view 按机房尺寸计算坐标；标明逐机柜行/列/成员数量、功率、U位和参考来源。
- 支持保存项目、另存版本、JSON 导入/导出、项目恢复、撤销/重做、布局放大图与 SVG 下载。
- 电源、机房长宽、机柜宽度、深度与标准U 都作为项目输入，可编辑。

### 数量与容量校验

系统自动检查：

1. 布局的 GB300 柜数必须等于架构柜数；对应 GPU 总量正确。
2. 每个 HAC 恰有四个 1.3MW CDU。
3. 单排机柜数量上限、成员设备密度和机柜 RU 上限。
4. 机房房间边界、重复坐标与重叠。
5. 站点总规划用电不超过输入 MW，超过 85% 时给出提醒。
6. 每次保存前重新校验，错误会阻止保存，不用旧缓存避开检查。

参考依据与项目参数在文档中分别标注；*Scale* 与 *人工架构节点数量* 使用同一引擎结果，物理排位信息不属于新拓扑数据源。

见 [Part 2 设计、细则与协作计划](docs/collaboration/part2-rack-layout.md) 与 [Rack Layout 验证记录](docs/collaboration/rack-layout-verification.md)。

![Rack 布局缩略图](assets/rack-layout-overview.png)

## 快速开始

无需安装依赖、无需构建、无需联网：

```bash
# 方式 1：直接双击
open index.html

# 方式 2：本地静态服务（推荐）
python3 -m http.server 8765
# 浏览器打开 http://127.0.0.1:8765/
```

页面为纯静态 `HTML + CSS + JavaScript`，可以拷贝到任意 Web 服务器、内网门户或离线电脑。

## B300 BOM：按 HGX 节点独立计算

1. 左侧 **项目 / 集群名称 → 计算平台**：选择 **GB300 NVL72** 或 **HGX B300 NVL8**。
2. 在 **计算网络** 选择 **RoCE · Spectrum-X** 或 **InfiniBand · Quantum-3**；**自定义设计** 独立入口仍与两套 RD 并列。
3. B300 输入**实际 HGX 节点数**，每节点 8 GPU：默认 RoCE 为 **128 节点（1,024 GPU，64 节点/SU）**，IB 为 **144 节点（1,152 GPU，72 节点/SU）**，不使用 GB300 整柜模型。
4. RoCE 可进一步选择 **rail-grouped / rail-isolated**、**液冷8 / 风冷4 节点/柜**；层级和 Shuffle 按 B300 的规则各自解析。IB 可选 **Q3400-RA（AC） / Q3401-RD（DC）**，融合网仍使用以太网 SN5610。
5. 页面只读物理图、CSV、原生 XLSX（Summary / BOM / Link Calc / Calc / Inputs）与 JSON 都使用各自的 RD、版本与节点数据。

**B300 的来源口径**：**Spectrum-X v2** 来自 `NVIS138-NCPRA-B300`，其中 v2 是文件名标签而非页脚版本；**IB v4.1** 来自 `RD-12520-001-V4.1`。引擎同时区分 RD 数字、推导与项目假设，不把未知 OPN、机柜密度或通用线缆数伪造成官方采购值。B300 支持前期概念落位，IB 没有 OEM 工程密度时不会猜定机柜比例。

详细规则、来源页码和验收范围见 [B300 RD Profile 与 BOM 边界](docs/b300-rd-profile.md)。样例工作簿：[RoCE 128 节点](assets/BOM-B300-roce-128nodes.xlsx) · [RoCE English](assets/BOM-B300-roce-128nodes-en.xlsx) · [IB 144 节点](assets/BOM-B300-ib-144nodes.xlsx) · [IB English](assets/BOM-B300-ib-144nodes-en.xlsx)。

## GB300 优先：从 BOM 到前期机房落位

- **打开即看 BOM 推荐落位（新增）**：Rack 布局默认按当前有效 GB300 BOM 立即生成推荐方案，**不用先冻结或填写真实机房**。点`下载可编辑 Excel`，单表 Excel 中四字段分开（机柜编号 / 设备信息 / 额定功率(kW) / PDU功率(kW)，中间热通道列）；设备信息按 SU+角色/型号×数量显示（不带 `NVL72 01 ·` 等前缀），可在同 HAC 内交换四字段换位（设备信息与 PDU 均只读），上传后网页立即重绘；上传草稿保存在本机浏览器（绑定 BOM 源指纹），刷新保留，`重新生成推荐`可清草稿恢复自动建议。
- **冻结 GB300 BOM → Data Hall → 机柜规划**：默认选择 GB300 NVL72，使用其真实整柜、交换机、存储、管理与 CDU 数量运营前期设计。
- **工程参数与校验**：真实机房、Row 台账、配电、液冷能力、机柜规格与设备需求进入统一校验；空白或超限信息不会被静默判为可实施。
- **可编辑与恢复**：可编辑机柜成员、功率、U 位和行列，补填 Data Hall 后重算，保存/恢复本地项目及冻结 revision，支持 SVG 与项目 JSON。
- **明确边界**：属于机柜级前期概念设计，不代替厂商机架图、PDU/CDU、VCM、消防、管路和布线施工图。
- **B300 落位暂缓**：本期先完成 GB300 使用链路；B300 对应的源码与验证保留，后续再开放，不作为当前页面默认交付。

**机柜图按 RD Figure 35/36 改为整块竖放热通道 + 统一柜位长度**：整个热通道及两侧机柜竖着放——左列 / 中间竖向热通道 / 右列机柜，每列从上到下按 `Eth — 行端 OOB — NVL72×7 — Sp-X×2`，每排 11 柜位。**所有热通道块（8 个 HAC + 汇聚层/Core Pod + 存储/服务器/扩容，共 10 块）都用同一个每排柜位长度；8 个 HAC 设计一致，每个 HAC 2×Eth +2×OOB +4×SpX +14×NVL72 +4×CDU（新增5 Eth +6 OOB 网络支撑柜，设备数量不变）**；CDU 位置不在本图（仍 4 台/HAC 计数）。每台机柜以四个独立字段展示：**机柜编号（后端生成的全局唯一 A01…T11）｜设备信息（SU 前缀 + 角色/型号×数量，如 SU1 · 东西向 Leaf · SN5610 ×8 台 / SU1–SU2 · 南北向 TAN Leaf · SN5610 ×8 台 / OOB管理 Leaf · SN2201 ×4台/7台…（每HAC 7台OOB Leaf，标SUx–SUy）；GPU 为 SU1 · GB300 NVL72 ×1；每 HAC=2 SU×7 柜，每14柜配8台 TAN Leaf，HPS/普通服务器 Leaf 与其服务器同柜；共享 Spine 与 OOB Core/Core Pod OOB Spine 放 Q/R 镜像网络汇聚柜，Border Leaf 4台均分到 Q11/R11，且每柜各1台防火墙（共2台双机HA，与SN4700同柜）；OOB管理 Border 不是独立设备，就是共享 Internet Border Leaf SN4700×2（不重复计数）；每 HAC 的 2×OOB Spine +7×OOB Leaf 留 HAC OOB 柜，OOB 设备标 HAC 的 SUx–SUy 范围）｜额定功率（按当前设备逐项加总；SN5610 2.2、SN4700 1.5、SN2201 0.5、HPS 1.25、普通 server 1.125、GPU 135 kW）｜PDU功率（GPU 135 kW 按用户确认；Sp-X 22、Eth 24 kW 按 RD；其余普通机柜额定≤20 kW → PDU21 kW，>20 kW →22 kW；CDU 不排位置不计）**。屏幕预览使用原生 HTML/CSS 竖放卡片、不缩放整图、不重叠；导出 SVG 同步。**推荐态可直接“保存为项目”：自动冻结当前 BOM、建立规划基线 Data Hall 并去掉推荐草稿标记；“下载资产表”可导出设备资产明细（1014台：资产编号/角色/型号/机柜位/HAC-SU，序列号与U位留空待填）+208机柜位置表+汇总说明；导出的 Excel 只保留一张竖放布局表**，每侧四个字段各占一列、中间是纵向合并热通道；可在同 HAC 内交换四字段换位，再上传回写；设备信息、PDU 按 BOM/RD 只读，编号由后端管理。

使用与证据说明：[GB300 推荐落位与 Excel 下载/上传回传](docs/gb300-recommendation-workflow.md) · [Part 2 机柜规划与协作约定](docs/collaboration/part2-rack-layout.md) · [热通道落位与逐柜明细](docs/hot-aisle-planning.md)。

## 主要变化

- **全屏 BOM 工作区**：BOM 工具栏新增“全屏查看”，使用整块视口阅读物料清单，保留搜索、筛选、物料分组和展开/折叠。支持原生全屏及页内回退，`Esc` 或按钮退出并自动恢复焦点、滚动和操作状态；390px 手机端也可用。
- **AOLANI 品牌**：使用公司 logo，整体色板切换为 logo 的薄荷绿 + 紫色 + 深海军蓝。
- **服务器 BOM / 网络 BOM 分离**：BOM 视图可切换“网络 BOM / 服务器 BOM / 全部”。
- **服务器只计数量与端口形态**：HPS 服务器支持 2×400G / 4×400G / 4×200G；其他服务器（CPU / 管理 / 存储等）统一按端口形态进入 BOM，可添加多组。
- **服务器端口形态扩展**：100G×2、200G×2、100G×4、200G×4、100G×8、100G×16。
- **Shuffle 默认直连**：默认“直连多纤 Shuffle”，其他方案保留。**RA 说明**（`roce-rd.txt:368`）：Quad-Plane 通过 **external shuffling layer** 重映射 100G lane，Shuffle 属**机外无源件**；本工具的 `2×2 Shuffle 组件/总成` 数量是按此规则的项目规划假设，不是 RA 表值。
- **RA 风格逻辑拓扑 + 人工编辑**：按 TIER 3 / TIER 2 / TIER 1 / ENDPOINT 分区绘制；支持鼠标与键盘编辑节点，修改前预览 BOM 差值，应用后统一更新拓扑、容量、BOM 与导出；可一键恢复 RA 自动计算。
- **独立架构事务与版本**：每次修改生成新的 `revision`；导出前同步提交未决输入，主图与放大图共享当前状态，不会导出旧 BOM。
- **物理拓扑编辑器 V2**：完整展示 Spine/Core；东西向明确 **Plane ≠ Rail**，顶部汇总各独立 Plane，单 Plane 内按 4 个 GPU Rail 展开 SU（每 Rail 1 Leaf），Shuffle 层单独说明 200G → 4 Plane 的映射；南北向按 Leaf Pair 和服务器端口形态分组。共享设备以虚线 SHARED 引用，不重复计数。支持自定义设备、介质、连接或导入拓扑 JSON，经校验直接生成 BOM。详见 [Physical Network Studio V2](docs/physical-topology-v1.md)。
- **AntV X6 正式交互图**：三域分别查看；同类较多设备展示前 3 台、末台与省略台数，仅作代表性连线示意；Leaf Pair 可逐对切换；支持节点拖动、路径跟随、滚轮/工具栏缩放、小地图、可收起属性面板及当前画布 SVG 导出。与既有 BOM 共用同一份源模型，不从图片推断硬件。旧「逻辑简图」已退役，架构节点编辑现在由物理拓扑节点进入。
- **全屏工作台**：一键展开当前拓扑和完整编辑工作流，保留端口校验、介质、BOM 保存与导出；支持浏览器原生全屏、页面内回退与 `Esc` 退出，不另造项目副本。
- **唯一视图**：经典分层视图与经典 RA 总览已删除，全部信息在物理拓扑内以分组/代表卡呈现（详见“物理拓扑编辑器”一节）。
- **OOB 拓扑细化**：展示 GPU OOB、CPU/HPS/其他服务器、网络设备与存储/PDU/CDU的管理路径：`SN2201_M → SN2201 Leaf → SN4700 Spine → SN5610 Core → Internet Border`。不另建 OOB-for-OOB 网络。
- **原生 XLSX 导出**：导出菜单只提供中文/英文Excel；CSV菜单项已移除。GB300默认仅使用一个 **BOM sheet**，数量列通过同页N:Q参数区的真实单元格引用联动（浅蓝色高亮为可编辑源输入），不把数字常量冒充动态公式；不附带Summary/Calc/Inputs等旁页。
- **物料类型 / 功能域双视图**：默认按交换机、光模块、线缆、Shuffle、服务器等物料类型筛选，可切回 N1–N8 / S1–S4 功能域。共享分类模块同步驱动页面标签、CSV 与 XLSX。
- **网络 BOM 聚焦网络**：交换机、光模块、1:4/1:2 分支、MPO、OOB、Border/网络辅材；机柜排列、电力、CDU、机柜利用率放到下一个 Part。

## 物理拓扑编辑器（V2）

点击首页 **物理拓扑编辑** 或结果页的 **物理拓扑** 页签：

- 支持 Leaf/Spine 型号及数量编辑，节点拖动不影响物料。
- 支持 Leaf–Spine **2×400G 双端口模块**及 **MPO-8 / MPO-12**。
- 明确计算每台设备的真实光学笼位、两端模块、聚合组数量及独立管理口；SN5610 的 `64×800G OSFP` 超额时禁止保存。
- 保存后刷新主 BOM、KPI 和 revision，JSON/CSV/XLSX 同步反映新物料；本机浏览器再次打开时恢复已提交图与 BOM。
- 所有分组卡与代表卡共用同一份设备与数量；共享虚线引用不参与设备统计或生成新物料；页面顶部固定显示 `BOM 合计`，代表卡不逐台展开。
- Converged 的 CI / HPS / Control 显示 **Leaf Pair 与双上联冗余**；端口面板同时展示已用/剩余笼位、使用率、两端接口、模块及 MPO 类型。
- 提供与当前布局一致的 **拓扑 SVG / 拓扑 JSON** 独立导出。

![按 RD 的 Plane、Rail、SLG 与 Core 分组的拓扑工作台](assets/rd-eastwest-review.png)

经典分层展开图：![完整上层设备、SU 与 Leaf Pair 的分级物理拓扑](assets/physical-detailed-fabrics.png)

### 用户自定义拓扑 → BOM

- **入口仅在左侧边栏**：`03 计算网络 → 网络技术` 中 **自定义设计** 与 **RoCE · Spectrum-X**、**InfiniBand · Quantum-3** 并列；选中即进入自定义模式——RD 参数分组（集群规模、平面/层级、服务器接入、Shuffle）自动收起，BOM 范围仍可即时生效，主区域给出“保存后更新”的过渡提示，随后自动跳到拓扑画布。物理工作台不再显示“自定义设计 / 返回 RA”重复按钮。切回 RoCE / IB 一键恢复对应的 RD 图和 BOM 口径，并默认回到 BOM 清单；再次进入可恢复已保存的自定义设计。
- **自定义设计（画布优先）**：左侧设备模板面板可拖出 Spine/Leaf/服务器模板，落在拖放点后确认实际端口规格；画布上端口对端口拖线即建立真实链路（同一节点对同介质不重复计数，自动转为编辑该连接）；带对齐线、框选、小地图与模型级撤销/重做（Ctrl/Cmd+Z）。全部离线——X6 官方插件已 vendor 到 `js/vendor/x6-plugins/`（MIT）。
- **简略 / 详细显示**：默认只画角色色块、设备名称和台数（170×44）；需要时可切回含端口规格的详细前板（240×148）。两种显示都不改设备数量、连接、介质或 BOM。
- **从计算结果生成**：自定义设计可直接从最近一次 RA 计算快照派生（设备按目录 ID 引用、连接逐条迁移、不合规段按类披露），编辑后照常「校验并保存到 BOM」；此后属于用户自定义拓扑，不再代表 RA 视图。
- 仍可继续用 **＋设备 / ＋连线** 表单录入，也可点击 **导入拓扑** 导入 JSON（或在自定义入口选择恢复），再点击保存生成 BOM。示例数据：[自定义 Spine–Leaf 示例](assets/custom-topology-example.json)。
- 结构、接口、端口预算、每单链路模块比例及非法重复连接会被校验。非法输入不会改写最后一份有效 BOM。
- 主清单、JSON/CSV/Excel 与项目导出保留自定义型号与数量，**不按默认 NV RA 再算一次**。重新打开后可在自定义入口明确恢复保存的设计，避免意外覆盖其他项目。

![分层物理拓扑图纸](assets/custom-topology-schematic-v2.png)

计算示例、数据模式和当前边界见 [Physical Network Studio V2](docs/physical-topology-v1.md)；与两份新无水印 RD 的数量、Rail/SLG 结构与 BOM 口径校验见 [RD 对齐说明](docs/rd-alignment.md)。

## 导出文档（原生 XLSX）

导出菜单中的 **Excel（含公式）/ Excel (formulas)** 在当前视图（网络 BOM / 服务器 BOM / 全部）下即时生成 `.xlsx` 文件；中文、英文均可独立导出，无需上传到任何服务器。

**两种报价模式**：默认只导出不带价格的BOM；可选择 **Excel＋参考报价**，在同一sheet增加N:S价格区域。价格来源于 `Source/Aolani_网络物料_独有单价表_20261127.xlsx`（由 `scripts/import-prices.py` 导入本地 `js/pricing-data.js`），当前有价项目全部为USD、不含税，不做汇率换算。实价、第三方、旧批次和估算价分别标注；无匹配型号、无单价、数量待定以及客户自备未拆分线缆不虚构金额。按精确OPN/型号核价，不把适配器等产品误算成相邻连接的交换机价格。小计与汇总公式与同页数量输入联动，不把它们称为正式报价或完整项目总投资。详见 [参考报价与核价规则](docs/reference-pricing.md)。

**N9 备件单元**：网络设备按机型采购量的1%预留，每种至少1台；模块、适配器和线缆按3%向上取整。相同OPN/设备型号跨业务区域合并后计算，随柜附带硬件不另计备件采购，备件不属于物理链路，不改写原始设备、模块或线缆数量。详见 [备件规则](docs/spares.md)。

### 工作表结构

**默认GB300成品仅含 `BOM` 一个工作表**，不再附带摘要、Inputs、Calc和Wiring Map等旁页。其结构如下：

- 行表：分区与业务块、链路组、物料编号、型号/规格、说明、数量、单位、计算依据、PN1/PN2、RA引用及标记。
- **数量与金额：当前配置的静态数值。** 计算依据保留为文字说明，不写Excel公式，也不再放置动态参数侧栏。如需改动配置，请在网页重新计算后导出；修改Excel中的数字不会触发引擎重算。
- 辅助分析 `Link Calc`、Inputs及架构表只在显式请求完整分析格式（`format: 'full'`）时输出，不作为默认交付内容。
- 首行冻结、自动筛选，重点看一条链路两端的模块与对应线缆，不必在多台leaf/spine之间来回查找。

额外数据质量处理：

- CSV 与 XLSX 使用 `CsvBomExport.itemRow` 共享明细模型：前10列（分区、域、ID、类型、型号、说明、数量、单位、计算依据、标记）逐项一致；XLSX 后三列再拆分 `PN1（OPN）`、`PN2（厂家型号）` 和 RA 依据。
- 类型严格区分交换机、光模块、线缆及连接件、服务与软件等，不再将对象值当作字符串写入。
- 为 SN5610、SN4700、SN2201、Q3400，以及指定 800G 双端口模块提供 **OPN（PN1）与厂家型号（PN2）分列**，其他项要求按项目 AVL 确认；表头不使用“参考料号”字样。
- XLSX数量以带缓存的原生公式保存，CSV以数值保存；公式缓存与CSV数量逐项一致。计算说明与采购描述分列，中英文表头、单位和标签各自输出。
- 分组服务器按“端口形态 × 台数 → 400G Leaf 端口 × 分支比”展示，多个端口类型可以并存。

### 物料类型分组

BOM 页面和导出文档共用同一套物料分类，**M 编号代表物料类型而不是网络功能域**：

| 编号 | 物料类型 | 英文类型 |
|---|---|---|
| M1 | 交换机 | Network Switches |
| M2 | 光模块 | Optical Transceivers |
| M3 | 分支模块 | Breakout Modules |
| M4 | 线缆 | Cables & Connectivity |
| M5 | Shuffle / 配线 | Shuffle & Patching |
| M6 | 服务器 | Servers |
| M7 | 电源与辅材 | Power & Accessories |
| M8 | 软件与服务 | Software & Services |
| M9 | 其他 | Other |
| M10 | 待定 / 范围外 | TBD / Out of Scope |

- 页面默认按此类型分组，可点击筛选“M2 · 光模块”，只看模块类物料。
- 型号下面同时显示类型标签与物料编号，支持中英文类型搜索。
- 表格上方 **按物料类型 / 按功能域** 可切换：类型使用 M 编号，功能域继续使用 N1…N8 或 S1…S4。
- Excel 的 **类型** 列与 CSV 的 **物料类型 / Type** 列采用同一映射，不会将对象拼接为 `[object Object]`。
- BOM 数量仍然由架构决定；分组只影响展示方式，不改变物料数量。

### 公式与复算规则

`Calc` 页是复核入口，`Inputs` 页是输入入口，二者通过真实 Excel 公式关联。**并非所有网络设备数量都等同于线性乘法**：分档预置和设计点由引擎计算，防止超出参考设计边界发生错误外推。

重点公式包括：

- RoCE：`SU = ceil(racks / SU size)`；IB：`SU Group = ceil(racks / 16)`。
- `racks = SU × 每 SU 柜数`，`GPUs = racks × 72`。
- `Leaf = 16 × SU`（Dual 或特殊设计点除外）。
- `Leaf-Spine 链路 = Leaf 数量 × 上联因子`，即 `Inputs!B22 × 上联系数`。
- `HPS Leaf 400G 端口 = HPS 服务器数 × 每台 Leaf 端口数`。
- `Control Leaf 所需 400G 端口 = Σ ceil(每组服务器端口 / 分支比)`。
- 每组 Border Leaf → Spine：`16 × 400G = 6.4T`（项目假设；RA 未给该出口数量）。

工作簿保留当前结果作为**公式缓存值**。修改输入时须重新检查全部相关项；正式结果应以网页中重新生成后的结果为准。不是编辑 Inputs 后自动全量调整的通用计算器。

### 链路级计算与物料依据

`Link Calc` 对每条链路按“端点 A 模块 → 端点 B 模块 → 本段线缆”展开。例如 IB 112 柜的 Leaf–Spine：

```text
Leaf 侧：112 × ceil(8,064 / 112 / 2) = 4,032 个 1.6T 双端口 IHS OSFP
Spine 侧：72 × ceil(8,064 / 72 / 2) = 4,032 个 1.6T 双端口 IHS OSFP
线缆：8,064 条 800G 链路 × 1 = 8,064 条 MPO-12/APC SMF
```

RoCE 182 柜 Leaf 侧的取整说明也完整写入物料行：每台 Leaf 平均 63 条400G链路，每个800G双端口模块承载2条400G，故每台 `ceil(63/2)=32` 个，`416×32=13,312`。这不是 Leaf-Spine 两端合计，Spine 侧另有独立物料行。140 柜同一段则为 `320×ceil(20,160/320/2)=10,240`。

- IB 节点侧参考 YCO144 Draft 的单端口 `MMS4A20-XM800 / 980-9IAT0-00XM00`，每 HCA 一个物理模块；Q3400 侧参考 RD v5.1 Table 11 的 1.6T 双端口 IHS。
- CI 的 BF3240 节点侧参考 `MMS1X00-NS400 / 980-9I068-00NM00`，明确 QSFP112；交换机侧参考 NM-T 的 800G / 2×400G 配比。
- 主线缆按 Source 样例标注 MPO-12/APC、1310nm SMF OS2、500m 上限；实际采购长度、极性、准确 OPN 仍须布局和 AVL 确认。
- `NV RD 公开规格`、`Source Draft 采购样例`、`项目规划假设`分开显示。Draft 的绝对数量不直接照抄到 112 柜，RoCE 节点侧单/双端口描述冲突也保留提示，不冒充已签核规格。
- RoCE CI Leaf 下联按 RD 前 6 台 72 条、末 2 台 36 条逐组计算：`8×(6×72/2+2×36/2)=2,016`，不再对 64 台 Leaf 取平均后多算 32 个。

### 样例工作簿

112 柜、HPS 64 台、其他服务器 64 台的样例：

- [RoCE 样例（中文）](assets/BOM-GB300-roce-112racks.xlsx)
- [RoCE 样例（English）](assets/BOM-GB300-roce-112racks-en.xlsx)
- [InfiniBand 样例（中文）](assets/BOM-GB300-ib-112racks.xlsx)
- [InfiniBand 样例（English）](assets/BOM-GB300-ib-112racks-en.xlsx)

摘要页预览：[Excel Summary Preview](assets/bom-summary-preview.png)

CSV 仍用于轻量级纯文本导出；JSON 保留全部输入与计算对象，便于系统间继续处理。

## 输入项

| 输入 | 说明 | 默认 |
|---|---|---|
| 项目/集群名称 | 用于导出文件名与页眉信息 | GB300 NVL72 集群 |
| 计算平台 | **GB300 NVL72** / **HGX B300 NVL8**；分别使用机柜 / HGX 节点口径 | GB300 NVL72 |
| 网络技术 | **RoCE · Spectrum-X** / **InfiniBand · Quantum-3** / **自定义设计**（与两套 NV RD 并列，用于 RD 外补充能力） | RoCE |
| B300 节点数量 | 按真实 HGX B300 节点计算，每节点 8 GPU；**不换算为 NVL72 机柜** | RoCE 128 · IB 144 |
| B300 Rail / 密度 | Rail-grouped / isolated；液冷 8 或风冷 4 节点/柜仅为参考，IB 密度由 OEM/设施输入 | grouped / liquid |
| NVL72 机柜数量 | 所有正整数均生成工程 BOM；公开设计点内按 RD，取整/超范围部分明确标为工程假设 | 112 |
| 平面模式 | 自动 / 四平面 / 双平面 | 自动：**<64柜默认双平面**，≥64柜沿用四平面规则 |
| 计算网层级 | 自动 / 两层 / 三层 | 自动 |
| 融合网层级 | **自动**：按RD块数；**项目两层**：按实际端口配Leaf、共享Spine，不用Core；**项目三层**：使用共享Core；超出预算时保护性回退三层 | 自动 |
| 交换机型号 | SN5610（推荐） / SN5600 | SN5610 |
| HPS 服务器数量 | 64 |
| HPS 服务器端口形态 | 2×400G / 4×400G / 4×200G | 2×400G |
| 其他服务器类型 / 数量 | 可添加多组，每组选择端口形态和数量 | 1 组：200G×2 × 64 |
| 其他服务器端口形态 | 100G×2 / 200G×2 / 100G×4 / 200G×4 / 100G×8 / 100G×16 | 200G×2 |
| Shuffle 方案 | Shuffle Box / 柜内 / 柜间 / 直连 | **直连** |
| BOM 范围 | 光模块 / 线缆 / 软件服务 | 前两项开启 |
| CSV 语言 | 中文 / English（导出下拉） | 中文 |

普通服务器支持“多个输入点”：点击 **+ 添加服务器类型**，可以同时配置例如 `200G×2 × 64 台` 和 `100G×2 × 32 台`。拓扑会显示总数量和类型 chips，网络 BOM 会按类型汇总 1:4 / 1:2 分支与光模块。

## 架构人工编辑与 BOM 联动

点击拓扑右上角的 **✎ 编辑架构 / 完成编辑** 切换编辑模式，再点击带 ✎ 的节点；也可聚焦节点后按 Enter 或空格。

1. **选择编辑对象**：机柜数、HPS 数量与端口形态、普通服务器多组接入、计算 Leaf/Spine/SuperSpine、CI Leaf/Spine/Core、HPS/Control Leaf，以及主要 OOB 设备。
2. **预览影响**：弹窗列出相关物料的旧数量 → 新数量，包括级联变化的链路、光模块、容量与线缆；危险或无效组合不会覆盖上一个有效 BOM。
3. **应用事务**：设备覆盖写入 `architectureOverrides`，并通过同一引擎联动计算；源参数节点回写左侧设计输入。当前网络方案生成新的 revision。
4. **评审与回退**：人工行显示 `MANUAL / 人工覆盖`，同时记录自动值；可筛选人工行。节点弹窗可单独恢复自动值，顶部“恢复 RA 自动”清除当前 RoCE 或 IB 方案的全部人工设备覆盖，不影响另一方案。

这是**有架构语义的节点编辑**，不是无约束自由画图：不能直接篡改独立 BOM 单元格，也不会自动生成没有端口/型号规则的随意节点。容量超限时页面保留人工概念方案但明确告警，不能把告警忽略后当作可实施方案。完整差异与证据见 [NV RA 审计](docs/nv-ra-audit.md)。

## 服务器端口形态与分支

| 形态 | 每台端口 | Control Leaf 侧分支 | 每台占用 400G Leaf 端口 | 说明 |
|---|---:|---|---:|---|
| 100G×2 | 2×100G | 1:4（400G→4×100G） | 0.5 | 两台服务器共享 1 个 400G 下行端口 |
| 200G×2 | 2×200G | 1:2（400G→2×200G） | 1 | 一台服务器占用 1 个 400G 下行端口 |
| 100G×4 | 4×100G | 1:4（400G→4×100G） | 1 | 一台服务器占满 1 个 400G 下行端口 |
| 200G×4 | 4×200G | 1:2 ×2（2×400G→4×200G） | 2 | 一台服务器占用 2 个 400G 下行端口 |
| 100G×8 | 8×100G | 1:4 ×2（2×400G→8×100G） | 2 | 一台服务器占用 2 个 400G 下行端口 |
| 100G×16 | 16×100G | 1:4 ×4（4×400G→16×100G） | 4 | 一台服务器占用 4 个 400G 下行端口 |

计算规则：

```text
100G 形态：400G Leaf 端口 = ceil(服务器数量 × 每台端口数 / 4)
200G 形态：400G Leaf 端口 = ceil(服务器数量 × 每台端口数 / 2)
Control Leaf 数量 = max(自动最小值, ceil(服务器 400G 端口需求 / 120))
```

HPS 服务器：

```text
HPS Server Ports = HPS 服务器数量 × 每台端口数（2/4）
HPS Leaf 400G 端口 = HPS 服务器数量 × 每台占用的 400G Leaf 端口（2/4/2）
HPS Leaf 数量      = max(文档最小 HPS Leaf, ceil(HPS Leaf 400G 端口 / 64))
4×200G 形态在 HPS Leaf 侧使用 1:2 分支
```

## 架构选择规则

### 正整数规模与工程容量恢复

- **所有正整数柜数均可生成工程 BOM**；零、负数、非整数和无穷值仍拒绝。页面不再因可扩容的端口不足而中断导出，也不再超量截断数字输入。
- **设计点预置**：IB 按 16 柜/SU Group 取整，例如输入 140 柜明确显示为 9 SU / 144 柜；RoCE/IB 的公开设计点按表引用，超过公开范围的结果显示复核提醒，而不是冒充标准 RD。
- **容量自动扩展**：RoCE Shared Common Core、IB Control/Common Core 以最小扩容步进调整，直到 128×400G 逻辑端口及 64 OSFP cages 均不超预算。扩容行标 `assumption`，Summary 显示扩容前后数量、容量与 NVIDIA 复核提示。
- **超出模式上限**：Dual 超过 64 柜时显式改 Quad；强制两层超过上限时显式切 Three-Tier；IB 超过 576 柜、RoCE 超过 1,792 柜仍按工程估算生成并标记非公开设计点。
- 例如 **RoCE 140 柜**：20 SU、320 Leaf、252 Spine、10 Compute Blocks，Common Core 从 8 扩到 12 台，每台 59/64 OSFP cages；可正常导出且保留复核提示。

也可选择 **项目两层融合**：RD p.22 的两层上限是8个 Compute Block，因此140柜的两层不是原始RD设计点，而是明确的工程方案。每14柜Pod使用8 Leaf，80 Leaf × 16 × 400G = **1,280条上联到16台Spine**；64台HPS按2×400G配置**2台HPS Leaf**，其他服务器配置**2台OBJ&CP Leaf**，每台使用16×400G = 6.4T上联，合计32条，不再购买Core。Shared Spine 使用90/128逻辑端口、46/64 OSFP笼位。项目两层在预算不足时自动增加Spine；若Leaf侧也超限则回退三层并明示，不假装仍可实施。HPS下联带宽是否达到8.5 Gbps/GPU仍单独告警，不把端口可接当作RD带宽合规。
- `tests/range-generation.test.js` 自动检查自动平面 / 显式 Dual 恢复 / IB 的 1–2000 柜，合计 **6,000 个有效规模场景**；不是只修 140 单点。这里的“可生成”不等于 NVIDIA 认证，HPS、管理节点、OOB 和结构化布线仍需相应深化。
- 角色命名统一为 **TAN Leaf（GPU前端）/ HPS Leaf / OBJ&CP Leaf（对象存储与控制节点）**。两层融合只使用一套 TAN/HPS/OBJ&CP 共用 Spine，不购买专属 HPS Spine / Control Spine；只有三层且需要 Common Core 才保留这些专属Spine。`Link Calc` 同样按此显示端点关系。
- 每台 OBJ&CP Leaf 使用 **16×400G = 6.4T** 上联；模块和MPO按该链路重算。IB 112柜共用Spine由8台扩至12台。三层 Control/Common Core 采用嵌套容量求解，只有全互连确实无解时才使用显式标记的项目稀疏互联，不冒充RD标准连接。

### RD 与项目规则的来源边界

**当前输出不是一份可以整体冒充 NV RD 采购签核的规则集。** 需分开阅读：

1. **直接来自RD**：SU/Pod尺寸、计算 Leaf/Spine/Core与逻辑链路、RD表格里的公开设计点，以及 Spectrum-X v3 Table 4 footnote a。到 **224柜/252 Spine** 不强加额外Leaf–Spine Shuffle；**231柜起/504 Spine，33–64 SU**才显示专项Leaf–Spine Shuffle；三层不把该段误加到 Spine–SuperSpine。
2. **工程推导与容量扩展**：公开表未提供的中间规模、共享Spine/Core的扩容，以及超大或满载互联不可行时的备选结构。这些保留 `assumption` / `reviewRequired`，绝不标为RD表格值。
3. **明确的项目规则**：手动选择“项目两层”（即使超过RD两层8 blocks上限）、按实际HPS/其他服务器端口配置Leaf、OBJ&CP Leaf每台16×400G、用户提供的Draft样例OPN与介质形式。
4. **尚未确定的采购设计**：Shuffle组件、准确线缆条数/长度/极性、精确OPN、AVL兼容性和准确端口分配。33–64 SU的附加Leaf–Spine Shuffle只按逻辑配线段映射展开，不能把数字直接当普通MPO-12采购总量。

所以有：**RD原始规则 + 项目工程假设 + 待深化项**。`Link Calc` 会逐项标来源，不能用“自动模式”或“来自RD”来代替NVIDIA、存储伙伴或结构化布线签核。

HPS/OBJ&CP 默认按实际库存生成，默认 `hpsSizingMode='user'`。64台 HPS、每台2×400G共128个400G下联，按每台Leaf最多64个400G下联且双归属冗余，配置 **2台 HPS Leaf**。64台 OBJ&CP、每台2×200G，经400G→2×200G分支折算，并由实际节点/端口需求与双归属规则决定Leaf，不再按Pod直接多配成4/8台。RD表格中更大的存储池链路目标作为独立容量复核：112柜的512×400G目标与128×400G实际接入之间，明确列出 **384×400G缺口**，不会自动把64台改写成256台，也不会仅凭缺口添加Leaf或服务器。显式选择 `hpsSizingMode='rd'` 才生成更大RD目标规划，并继续标记为规划推导而非库存。

### 计算网 Spectrum-X

- **小部署自动双平面**：自动模式下，**输入 <64 柜时使用 Dual-Plane** 的两层、2 柜/SU、16 柜/Compute Block规则（RD Two-Tier Dual-Plane组件表）。按2柜粒度补齐时明确披露实际部署柜数，不把设计容量当作真实机柜数量。手动指定四平面或双平面仍尊重所选模式；≥64 柜的默认行为不变。`tests/small-dual.test.js`核对 8/16/32/63 柜的 Leaf/Spine/链路组件数，以及63/64柜边界。
- **Quad-Plane**：推荐；7 柜/SU；需要 Shuffle。
- **Dual-Plane**：2 柜/SU；不需要 Shuffle。
- **两层上限**：
  - Quad-Plane：64 SU / 448 柜 / 32,256 GPU；
  - Dual-Plane：32 SU / 64 柜 / 4,608 GPU。
- **三层设计点**：128 SU / 896 柜、256 SU / 1,792 柜。

```text
SU          = ceil(racks / 7)              # Dual-Plane 为 /2
racks       = SU × 7
GPU         = racks × 72
Leaf        = 16 × SU                      # Dual-Plane 为 8 × SU
Tray-Leaf   = 144 × racks                  # 18 托盘 × 8 个 400G 等效端口
Spine       = 按 Table 3/4 分档预置
Leaf-Spine  = Leaf × 63/64（四平面）或 Leaf × 36（双平面）
```

### 计算网 InfiniBand · Quantum-3

- **SU Group = 16 柜 / 288 compute tray / 1,152 GPU**。
- 两层设计点：1 / 2 / 4 / 7 / 8 / 9 SU Group（16–144 柜）。
- 三层设计点：18 / 36 SU Group（288 / 576 柜）。
- 4-rail，ConnectX-8 800G XDR，Q3400-RA Leaf / Spine / Core。
- UFM Appliance 2 台，FNM 4 条链路。

```text
SU Group   = ceil(racks / 16)（按 1/2/4/7/8/9 或 18/36 取整）
racks      = SU Group × 16
GPU        = racks × 72
Leaf       = 16 × SU Group
Node-Leaf  = 1,152 × SU Group（800G）
Leaf-Spine = 1,152 × SU Group（800G）
Spine      = 8/18/36/72（2-Tier）或 288/576（3-Tier）
Core       = 144/288（3-Tier）
```

IB 模式的 Converged / OOB / Border / 服务器 BOM 与 RoCE 模式共用同一套界面，但融合网、OOB 行级数量按 IB 表格重新计算。

### 融合网

融合网独立分层：

- 每 14 柜（Quad）或 16 柜（Dual）为一个 compute block；
- 两层融合网最多 8 个 compute block；
- 超过 8 个 block 后按三层；
- Table 9/10 最小设计点为 16 blocks，9–15 blocks 线性外推。

```text
blocks     = ceil(racks / 14)
CI Leaf    = 8 × blocks
CI Spine   = 4 × blocks（三层）或 4/8/16（两层）
CI Core    = 4 × ceil(0.75 × blocks / 4)   # 4 个断开 core group
HPS Leaf   = max(文档最小, ceil(HPS 端口 / 64))
Control    = max(自动最小值, ceil(服务器 400G 端口 / 120))
```

### HAC / OOB / 管理

```text
HAC          = ceil(racks / 14)            # Dual 为 /16
OOB Leaf     = 7 × HAC                     # SN2201
OOB Spine    = 2 × HAC                     # SN4700
SN2201_M     = 2 × racks
```

## 拓扑展示

拓扑采用参考架构（RA）风格的分层布局：

- **Spectrum-X**：`TIER 3` SuperSpine → `TIER 2` Spine → `TIER 1` Leaf → `ENDPOINT` GB300 NVL72。
- **Converged**：Core → Spine → HPS Leaf / Control Leaf → HPS / 其他服务器。
- **OOB（RoCE）**：**RA 架构**（`roce-rd.txt:976–978`、Figure 21/22）：Quad 每 14 柜、Dual 每 16 柜为 HAC；每柜 2×SN2201_M，每 HAC **7×行末 SN2201 + 2×SN4700 OOB Spine**（RA 给定）。Core Pod 的 2×SN4700 OOB Spine + 2×SN5610 OOB Core 按 RA Figure 22 取 2 台冗余配置。**项目假设（RA 未规定）**：外网Border的选型；**不增设OOB-for-OOB管理网络**：不使用OOB设备自身的管理口增加交换设备和模块；短距TOR上联按DAC规划并从光模块链路中剔除，避免重复计数。
- **OOB（IB）**：**RA 架构**（`ib-rd.txt:1655–1657`、Appendix F）：每 16 柜行 2×SN2201/GB300 柜、**每 HAC 7×行末 SN2201 + 2×SN4700 OOB Spine**（一行 4 leaf + 1 spine、另一行 3 + 1）；Core Pod OOB Spine + SN5610 OOB Core。**项目假设**：外网Border的选型；**不增设OOB-for-OOB管理网络**，OOB设备自满管理开销不另配交换设备或模块。
- **实体管理Leaf与端口上限**：为HPS/OBJ&CP服务器补齐管理Leaf，但**每台接服务器的SN2201端口用量不超过36个**（不是48口满载），下限按冗余对配置；管理Leaf数量按 `ceil((2×HPS + OBJ&CP/控制端口)/36)`（有需求时至少2台）计算。RoCE 112柜示例 `ceil(192/36)=6`；IB将控制节点管理预留计入后 `ceil(202/36)=6`，不自动增加服务器。**不再新增OOB-for-OOB设备/管理Leaf、对应SFP+或100G模块**：普通计算/融合设备的独立管理口接到OOB-Core，OOB自身不再创建自管理链路；Q3400的FNM管理链路保持独立。每Leaf保留 `MMS1V70-CM / 980-9I042-00C000` 2×100G上联，两端分别计模块；36口/台及机柜分组属用户提供规则，具体分配需签核。
- **融合网络分区与链路组编排**：主BOM将 **N2 TAN/CI、N3 HPS、N4 OBJ&CP/控制** 分开显示，不再把所有融合部件混在单一N2区域。各分区有独立标题；共享Spine硬件仅在N2列一次。区块内部继续按 **Leaf侧模块 → Spine侧模块 → 该段线缆** 相邻列出。CSV与GUI也采用相同分区。未增加设备或物料数量。
- **线缆按子节点计算**：原汇总线缆按真实链路段分配，不再只显示一根泛化MPO。以112柜为例，CI `5,056 = 节点→Leaf 4,032 + Leaf→Shared Spine 1,024`；IB CI `4,480 = 节点→Leaf 4,032 + Leaf→Spine 448`；Border的32条拆为专线和Internet各16条。三层的`spine-core`单列；数量为0的Core段不建物料行。`cableParts`保留每段domain、segment、数量及源行引用，分配前后合计不变，分配编号唯一。模块与所属线缆仍在同一个链路组相邻展示。`tests/cable-segments.test.js`校验守恒、ID、UFM及三层分配。
- **主BOM按链路组编排**：相邻列出 **Leaf侧模块 → Spine侧模块 → 该段线缆**；分区列直接写明对应链路，不以单纯物料类型把两个端点分散。分类视图仍可另选，不改变物料ID、数量或PN。OOB段同时连续排列分支线、配线面板和LC跳线，已去除重复描述的同一跳线。
- **Shuffle归属**：GPU↔Leaf的东西向Shuffle组件及线缆归入**计算节点/GPU ↔ 计算 Leaf**链路组，与节点侧模块、Leaf下联模块相邻，不再放进Leaf–Spine上联组。只有明确标为Leaf–Spine Shuffle的独立设计场景仍放在Leaf–Spine组。
- **A→B物理核对表**：Excel新增 **Wiring Map**，逐POD展示 `OOB Spine端口 → MMS1V00-WM（400G DR4）→ MPO→4×LC分支线 → 24口LC配线面板 → LC/UPC-LC/UPC跳线 → MMS1V70-CM（Leaf侧100G）→ Leaf端口`。每行给出本POD数量、全项目数量及物理意义。100G模块只在Leaf端计一次；Spine用独立400G分支模块，不得一侧再乘2套；配线架为无源件，不计入光模块总量。机柜自带TOR与新增管理Leaf分列。
- **POD级分支线材**：MPO-12/APC→4×Duplex LC分支光纤、24端口组LC/LC配线面板，以及LC/UPC-LC/UPC跳线按POD独立计算，而不是“每条逻辑链路一根普通LC线”。RoCE每个14柜POD上行总量为70×100G（7个行级Leaf×2 + 14柜×4），每4个100G上联对应一个400G DR4分支及一条分支光纤：`splitter=ceil(70/4)=18`；配线面板为`ceil(18×4/24)=3`。因此当前112柜为144个分支/24个面板/560条LC跳线；140柜为180个分支/30个面板/700条跳线，不直接照搬182柜示例的180/36/666。IB每个16柜组的联接规模为78×100G，得到每POD 20个分支及4个面板；当前112柜为140个分支、28个面板、554条跳线。Spine分支模块为 `MMS1V00-WM / 980-9I16Y-00W000`，Leaf模块为 `MMS1V70-CM / 980-9I042-00C000`；Core侧400G主干仍独立保留。配线面板、跳线和光模块按端点及类型分别计数，避免面板混入光学模块总量。均为项目配线规划与AVL待签核项。
- **机柜附带与光学上联**：机架内 `SN2201_M` 明确标为 **GB300机柜自带，不新增采购**，但保留部署数用于接口和线缆计算；Summary区分总部署量与新增采购交换设备数。其TOR及OOB Leaf上联统一采用100G模块加LC-LC光缆，不再按DAC计。OOB Spine-Core进一步按端点拆分：SN4700 Spine侧使用 `MMS1V00-WM / 980-9I16Y-00W000` 单端口400G QSFP-DD（112柜RoCE 36个，IB 32个），SN5610 Core侧使用 `MMS4X00-NM-T / 980-9I30G-F4NM00` 双端口800G模块（RoCE 18个，IB 16个），逐台设备向上取整。型号与采购兼容性仍以AVL为准。
- **Border**：**RA 明确 exit switches 属 NCP 外部选型**（`roce-rd.txt:604`：“exit switches are external to the NCP Reference Design”），因此本工具**不把 Border 数量写成 RA 规定**。当前显示的是**项目假设**：专线 Border Leaf（SN5610 2 台）+ 互联网 Border Leaf（SN4700 2 台，Firewall 旁挂，每台 Border Leaf 一对）+ 每组 16×400G = 6.4T 上行，需现场/NCP 确认后才可作为采购依据。
- 每层有独立色带和层标签；HPS/Control Leaf 到 Spine 使用正交总线，端口标签带深色描边，避免与节点重叠。
- 普通服务器的多类型配置会在图下方以 chips 显示，例如 `200G×2 × 64`、`100G×2 × 32`。
- 拓扑支持人工编辑、BOM 差值预览、键盘操作与恢复自动；主图和放大图实时同步。三层融合网明确区分 Common Core 与独立 HPS Spine，共享 Core 只计一次。

## BOM 视图

### 网络 BOM

| 分类 | 内容 |
|---|---|
| N1 | RoCE：Spectrum-X Leaf / Spine / SuperSpine、800G 双端口光模块、MPO、Shuffle；IB：Q3400 Leaf / Spine / Core、800G XDR、MPO、UFM |
| N2 | **融合与服务器接入／出口（TAN / HPS / OBJ&CP / Border / Firewall）**：合并原 N2/N3/N4，以及 Border Leaf、防火墙、Border Leaf-Spine 的线缆与模块；Firewall ↔ Internet Border 明列为2条100G互联与两侧共4个100G模块；原始 `sourceCategory` 保留，`Link Calc` 仍按各链路分别展示算法 |
| N5 | OOB SN2201 / SN4700 / SN5610、OOB for OOB SN4700、SN2201_M、100G/1G 线缆；OOB-Core → Border Leaf 的跨域线缆及模块也在此，按4条400G链路、每端4个模块计算。OOBBorderLeaf即互联网那对SN4700 Border Leaf，已合并去重，不在N5或N2重复购买第二对设备 |
| N6 | 网络辅材、交换机电源线及理线组件；不再放Border设备或跨域线缆 |
| N7 | 软件与服务（可选） |
| N8 | 待定/范围外：存储阵列、外部网络/专线、上游供配电/冷源、布线深化 |

**融合模块与适配器标识**：TAN/HPS/OBJ&CP交换侧按端点列出 `MMS4X00-NM-T / 980-9I30G-F4NM00` 等型号；Internet Border侧使用 `MMS1V00-WM / 980-9I16Y-00W000` 作为400G QSFP-DD候选；200GE对象存储接入候选来自[用户1124 BOM样例](<Source/YCO_Aolani_140_GB300_Aolani_MY 1124.xlsx>)，使用 `MMS1X00-NS400 / 980-9I068-00NM00`（400G QSFP112、200GE工作模式，实际兼容性与分支需AVL确认）。专线Border每台各2个 `EOLO-8HG-PCT-A` OSFP→QSFP-DD适配器和2个100G模块，合计4个适配器、4个模块，见[EOLO说明书](<Source/EOLO-8HG-PCT-A V1.a.pdf>) p.1。适配器单独归“接口适配器”，不计为光模块；内部Border–Spine与外部专线分别标识，不把样例中的4台CP Leaf或140个对象存储模块套成实际缺省数量。

### 服务器 BOM

| 分类 | 内容 |
|---|---|
| S1 | GB300 NVL72 计算整机柜（数量、GPU 数、计算网端口） |
| S2 | HPS 服务器（数量 + 2×400G / 4×400G / 4×200G） |
| S3 | 其他服务器（CPU / 管理 / 存储，数量 + 端口形态） |
| S4 | 服务器端口汇总（400G / 100G / 200G） |

服务器 BOM **不展开** CPU、内存、硬盘、GPU 等内部配置；这些由服务器供应商 BOM 负责。

## 数值校验

默认 112 柜（16 SU、8,064 GPU、HPS 64 台、其他服务器 64 台）与文档 Table 4/7/8 对齐；当前完整视图默认 RoCE 61 行（网络 56 + 服务器 5），IB 72 行（网络 63 + 服务器 9），含独立 Core Pod SN2201 管理角色。UFM 配套、HPS/Control 分支与 OOB 介质的细分会影响行数，不应以行数作为合规标准。

- RoCE 计算网模块为 **32,640 个**：节点侧 8,064，Leaf 下联 8,192，Leaf 上联 8,192，Spine 侧 8,192；逐台设备向上取整，不能全集群直接平均。
- Direct Shuffle 线缆为 **8,064 条 Shuffle Cable + 16,384 条普通 MPO**，不重复生成 2×全网链路的 Shuffle 跳线。
- **Border功能分组与双归属**：专线Border与Internet Border（含FW）分别列组，共享Spine端物料只列一份，不重复归到单个功能组。每台FW各2×100G分别连到两台Internet Border：合计4条链路、4根线缆、两侧共8个100G模块，FW仍为2台设备。
- 默认 RoCE 光模块汇总为 **41,054 个**（含 CI/HPS/Control/OOB/Border；不新增 OOB-for-OOB 网络）。Firewall 采用每台分别到两台 Internet Border 的双归属连接，全组为4条链路、4根线缆、两端共8个100G模块。专线和 Internet Border 各成独立功能组，共享 Spine 端物料单独标记，不重复拨付给某一个功能组。
- 默认 IB 的计算网 **16,128 条 800G 链路**，物理光模块合计 **20,160**（每个 CX-8 单端口自带 OSFP 笼位，主机侧 8,064；Leaf/Spine 按设备取整后合计 12,096）。链路数目不是把两端模块直接相加；主机与交换机物理笼位规则不同。

| 项目 | 本工具 | 文档 |
|---|---:|---:|
| 计算网 Leaf | 256 | 256 |
| 计算网 Spine | 128 | 128 |
| Tray-Leaf 链路 | 16,128 | 16,128 |
| Leaf-Spine 链路 | 16,384 | 16,384 |
| 融合网 CI Leaf | 64 | 64 |
| 融合网 CI Spine | 16 | 16 |
| HPS Leaf | 8 | 8 |
| HPS 400G 端口容量 | 512 | 512 |

896 柜（128 SU、64,512 GPU）与 Table 5 对齐：`2,048 Leaf / 2,048 Spine / 1,024 SuperSpine`，链路 `129,024 / 131,072 / 131,072`。

IB 校验：

| 规模 | SU Group | Q3400 Leaf | Q3400 Spine | Q3400 Core | Node-Leaf 链路（800G） |
|---|---:|---:|---:|---:|---:|
| 112 柜 / 8,064 GPU | 7 | 112 | 72 | — | 8,064 |
| 144 柜 / 10,368 GPU | 9 | 144 | 72 | — | 10,368 |
| 288 柜 / 20,736 GPU | 18 | 288 | 288 | 144 | 20,736 |
| 576 柜 / 41,472 GPU | 36 | 576 | 576 | 288 | 41,472 |

## 文件结构

```text
.
├── index.html                 # 页面结构
├── styles.css                 # AOLANI 视觉系统 / 响应式
├── architecture-editor.css    # 架构编辑、差值预览与弹窗样式
├── topology-editor.css        # 独立物理拓扑画布与属性面板
├── js/
│   ├── topology-catalog.js    # 交换机、真实端口、管理口、模块与线缆目录
│   ├── topology-engine.js     # 物理拓扑、端口预算与 Leaf–Spine → BOM 事务
│   ├── topology-editor.js     # 主画布、编辑、预览、本地持久化、SVG/JSON 导出
│   ├── topology-detail.js     # 完整上层设备、SU、Leaf Pair 与端口形态分级展示
│   ├── custom-fabric.js       # 自定义图校验、端口预算与确定性 BOM 引擎
│   ├── custom-designer.js     # 用户自定义设备、连接、画布、导入、保存与导出
│   ├── custom-renderer.js     # 分层 SVG 拓扑图纸、前板端口、正交连线及导出
│   ├── engine.js              # RoCE / Spectrum-X BOM 引擎
│   ├── engine-ib.js           # InfiniBand / Quantum-3 BOM 引擎
│   ├── architecture.js        # 人工覆盖、级联重算、容量检查、稳定 ID
│   ├── architecture-editor.js # 节点编辑、预览与事务控制
│   ├── architecture-sync.js   # 架构呈现与 BOM 的单源 handoff
│   ├── link-calc-document.js  # Link Calc 分链路、分端点模块/线缆算法与来源
│   ├── csv-bom-export.js      # CSV / XLSX / CSV 风格扁平明细的共享数据模型
│   ├── bom-document.js        # Summary / BOM / Link Calc / Calc / Inputs 文档模型
│   ├── materials.js           # 统一的物料分类与分组（M1–M10）
│   ├── xlsx-writer.js         # 原生 OOXML 工作簿生成器
│   ├── fflate.js              # 本地 fflate ZIP 模块（MIT，见 NOTICE.md）
│   └── app.js                 # UI、拓扑、同一 revision 导出
├── docs/
│   └── collaboration/         # 架构会话与 BOM 的角色、布局和同步约定
├── exchange/                 # 只读交换 JSON、基线快照与协议说明
├── scripts/                  # 原子导出、脚本级结构校验
├── assets/
│   ├── aolani-logo.png        # AOLANI 透明 logo
│   ├── preview-desktop.png    # 桌面预览
│   ├── preview-mobile.png     # 手机预览
│   ├── preview-896.png        # 896 柜三层预览
│   └── preview-ib.png         # IB 模式预览
└── README.md
```

`engine.js` 可以独立在 Node.js 中运行：

```js
require('./js/engine.js');
const result = globalThis.BOMEngine.calculate({
  racks: 112,
  hpsServers: 64,
  appServerGroups: [
    { form: '200Gx2', qty: 64 },
    { form: '100Gx2', qty: 32 }
  ]
});
console.log(result.bom.groups, result.stats);
```

## 验证与回归

```bash
# 双引擎、设计点、光学/线缆、人工覆盖级联
node tests/engine.test.js
node tests/range-generation.test.js # 3 模式 × 1–2000 柜，共 6,000 场景
node tests/shuffle-boundary.test.js    # 224/231/448/896 的 Leaf–Spine Shuffle 分界
node tests/rd-converged.test.js        # HPS最低链路、服务器折算及公开RD边界
node tests/border-oob-scope.test.js     # Border/防火墙归融合网；OOB跨域4链路、8模块
node tests/oob-management.test.js       # HPS/OBJ&CP管理Leaf与36口上限验证
node tests/oob-optics.test.js           # 机柜自带SN2201_M、LC-LC与Spine/Core模块端点
node tests/merged-groups.test.js       # N2/N3/N4 展示合并及416×32公式解释
node tests/project-two-tier.test.js     # 140 项目两层：80 Leaf + 16 Spine + 2+2接入Leaf
node tests/objcp-uplinks.test.js        # OBJ&CP Leaf 每台16×400G、全互连约束与后备标记
node tests/fabric-role-names.test.js    # TAN/HPS/OBJ&CP 与两层共用/三层专属 Spine

# 需要本机已有 Playwright；不需安装应用运行时依赖
python3 tests/browser.test.py
node tests/materials.test.js
python3 tests/accessibility.test.py

# 独立物理拓扑引擎与画布回归
node tests/topology-engine.test.js
python3 tests/topology-browser.test.py
node tests/custom-fabric.test.js          # 21 项自定义图/BOM/导入校验
python3 tests/custom-designer.test.py     # 41 项层级/自定义 UI/Excel 验证
python3 tests/sidebar-custom-entry.test.py # 30 项侧边栏“自定义设计并列入口”检查

# B300 独立 RD、画布、真实导出与全链路浏览器验收
node tests/engine-b300.test.js          # 50 项 HGX 节点、设计点、光学及规则检查
node tests/b300-topology.test.js       # 8 项画布及只读边界检查
node tests/b300-export.test.js         # 47 项真实 XLSX / CSV / JSON / 分类检查
python3 tests/b300-browser.test.py     # 35 项平台切换、来源与下载验收
node tests/b300-layout-planning.test.js  # 12 项概念机柜、余量与保存模型检查
python3 tests/b300-layout-browser.test.py # 26 项冻结→机房→SVG/JSON、保存与恢复（B300启用后执行）
python3 tests/gb300-layout-browser.test.py # 15 项GB300冻结→台账→SVG/JSON、保存与恢复
node tests/hot-aisle-layout.test.js # 7 项 RD 热通道行序、全块等长（含汇聚/服务器）、库存守恒与HTML/SVG检查
python3 tests/hot-aisle-browser.test.py # 23 项 竖放热通道、全局柜号/型号/额定/PDU、无重叠、统一长度、导出和窄屏检查
node tests/layout-recommendation.test.js # 7 项 BOM推荐基线、XLSX结构与回读、改行列长度全体同步与校验
python3 tests/gb300-recommendation-browser.test.py # 34 项默认推荐、单表四字段竖放Excel、柜号/设备信息/额定/RD PDU、换位上传与错误拒绝
python3 tests/bom-fullscreen.test.py  # 17 项全屏、页内回退、键盘与移动端检查

# 生成并验证 6 份中英文 XLSX（含一个人工覆盖样例）
node tests/generate_documents.js
python3 tests/documents.test.py
python3 tests/link-calc.test.py
node tests/source-optics.test.js

# 生成指定规模的工程 BOM 与链路明细（示例：140 柜）
node scripts/generate-scale-bom.js 140         # 自动RD/工程分层，同时生成 XLSX 和配套 CSV
node scripts/generate-scale-bom.js 140 assets two # 项目两层融合：80 Leaf + 16 Spine，无 Core
python3 tests/scale-documents.test.py
python3 tests/project-two-tier-documents.test.py
node tests/architecture-editor-init.test.js # 无旧拓扑锚点时的编辑器初始化/刷新
node tests/generate_export_parity.js
python3 tests/export-parity.test.py       # CSV / XLSX 前10列逐项一致性
python3 tests/part-number-columns.test.py # 参考 PN1（OPN）与 PN2（厂家型号）分列
```

B300 专项验收当前为 **50 项 RD 引擎测试、8 项拓扑测试、47 项实际导出检查、35 项浏览器检查**。B300 前期机房落位另有 **12 项规划模型测试与 26 项浏览器/导出/恢复检查**作为后续启用时的验证储备；当前入口暂缓，GB300 优先的 **15 项专属浏览器验收**已实际通过。B300 Compute 使用 HGX 节点而非 NVL72 机柜；IB 在没有真实 OEM 密度输入时不生成伪机柜数。B300 伪影/数据不会恢复成 GB300 图；自定义拓扑保持独立 `custom` profile。

原有基线为 **25 项引擎测试、6,000 个有效规模生成场景、16 项浏览器检查、40 项物料分类断言、6 份生成样例工作簿检查**，并实测 HTTP / `file://` 两种页面的 CSV 与 XLSX 下载。物理拓扑另有 **6 组引擎测试与 15 项 UI/保存/恢复/导出检查**；分级展示与通用自定义拓扑另有 **21 项数据引擎测试和 41 项端到端测试**，含实际 Excel 物料数量检查；侧边栏 **自定义设计并列入口**（唯一入口、模式切换、参数收起、BOM 范围联动、恢复且不误留旧画布）另有 **30 项检查**。RoCE / IB / 人工覆盖三份额外工作簿经过实际重算。RoCE、IB、编辑弹窗、物理拓扑画布与移动端通过本地 **axe-core 4.14.1** 检查，已知违规为 0；需人工判断的对比度项目单独留档。

插件选型、版本、许可证和应用记录见 [插件与工具评估](docs/plugin-research.md)；第三方许可统一见 [NOTICE.md](NOTICE.md)。XLSX 的离线 ZIP 使用当前 **fflate 0.8.3**，axe-core 仅供本地测试加载，不依赖在线 CDN。原生 XLSX 还使用 `office_recalculate` 验证实际公式执行，并通过 `office_render` 检查 Summary / BOM / Link Calc 布局。测试服务器使用已有的 `http://127.0.0.1:8765/`；直接双击 `index.html` 也可离线运行，所有脚本与导出模块均随项目本地提供。

## 如何扩展

1. 新增服务器端口形态：在 `engine.js` 的 `PORT_FORMS` 增加形态，并更新分支比。
2. 新增拓扑节点：在 `js/app.js` 的 `renderTopology()` 增加节点与坐标，同时登记 `js/architecture.js` 的编辑白名单、级联规则和行标记，不能只做一张图。
3. 新增厂商/代际：在 `js/reference-profiles.js` 注册平台与 RD，增加**独立 profile 引擎、设计点和测试**，不把新机型的节点/机柜参数硬塞进 GB300 分支。
4. 修改 BOM 行：在 `buildBom()` 中调整 `makeItem`。

## 重要限制

- 本工具输出为**概念设计 BOM**，用于规模评估、架构讨论与采购范围对齐，**不替代** NVIDIA 官方配置报价、NCP RD 详细设计或现场结构化布线深化。
- **不包含价格**、税费、运输、备件比例、软件许可费用。
- 服务器 BOM 只表达数量与端口形态，不含服务器内部组件。
- 网络 BOM 中的光模块、1:4/1:2 分支、MPO 数量按链路/端口估算；实际型号、长度、极性需由布线深化确认。
- HPS 存储阵列、防火墙、上游供配电/冷源不在本网络 BOM 范围内。
- 机柜排列、电力、CDU、机柜利用率等设施规划放到下一个 Part。
- 三层 896/1,792 柜、融合网 9–15 blocks 与 >64 blocks 的数量含线性外推，正式项目需 NVIDIA 复核。

## 文档依据

- NVIDIA Cloud Partner Reference Design: **GB300 NVL72 Systems with Spectrum-X**
- 文档编号：`NVIS139-NCPRA-GB300`
- 版本：v3（2026-08）
- B300 详细边界：[B300 RD Profile 与 BOM 边界](docs/b300-rd-profile.md)
- B300 RoCE：[HGX B300 NVL8 + SpectrumX version2](<Source/NCP RD HGX B300 NVL8 with SpectrumX version2_无水印.pdf>)，`NVIS138-NCPRA-B300`
- B300 InfiniBand：[HGX B300 Systems + InfiniBand v4.1](<Source/NVIDIA Cloud Partner Reference Design - HGX B300 Systems with InfiniBand-v4.1_无水印.pdf>)，`RD-12520-001-V4.1`
- 主要表格：Table 3–10；Appendix C/D/F；§Shuffling、§OOB、§Converged
- 参考 BOM 样例：`NCP_98/182 GB300 Spectrum-X`（东西向）、`YCO_Aolani 144Rack BOM`（南北向/OOB）

---

AOLANI BOM Studio · 仅用于架构规划与 BOM 范围对齐。
