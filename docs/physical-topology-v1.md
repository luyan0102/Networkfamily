# Physical Network Studio · V2

纯前端、数据驱动的物理网络拓扑与 BOM 工作台。包含两种互不混淆的工作方式：

1. **NV RA 派生设计**：从当前项目 `BOMStudio.getResult()`、RA 参数与 revision 建图，保留原有计算链路。
2. **用户自定义设计**：输入或绘制自己的设备、端口、模块、线缆与连接；依据物理容量、接口与介质兼容关系生成 BOM。此路径不冒充 NVIDIA RA 认证配置。

页面为静态 HTML/CSS/JavaScript，无服务器依赖。`Graph schema` 仍使用兼容的 `physical-topology-v1`，本页 V2 表示交互和功能的增强，不是强制破坏已有存档格式。

当前 Spectrum-X 与 InfiniBand 的图面分组、计算依据和验证记录另见：[新无水印 RD 对齐实现说明](rd-alignment.md)。

## 交互图纸：AntV X6

正式工作台已接入 **AntV X6 2.19.2** 的本地离线库，不需要 CDN、构建工具或联网服务。新图默认进入 X6 模式；**经典分层视图与经典 RA 总览已删除**，不再提供该切换。

### 渲染与数据边界

- `js/x6-fabric.js` 是绘制适配层：关心设备前板、Svg 图像、分组框、连接、方向端口、缩放与小地图。**不创建业务计算结果，不修改原始图或 BOM。**
- `js/x6-integration.js` 把选择、拖动坐标、窗口缩放和当前图纸导出接回现有控制器。选择仍打开原属性检查器；拖动只更新节点 `x/y`。
- 日志、设备数量、可见物料与线缆清单不随分页、域切换、缩放和小地图导航改变。显示复制的单元带原始 `sourceId`，不作为物料源。
- 连接默认使用直线，不依赖额外路由插件；线缆文字与大型汇聚说明框默认隐藏，点击线路后在属性检查器查看描述。
- 按 **Border Leaf → Spine → Leaf → Server** 自上而下组织图形；OOB 也按 Border、Spine/Core、Leaf 及共享管理对象分层。这里调整的是展示层级，不改变原有连接、设备台数或端口计算。
- X6 中同类多台设备采用 **前 3 台、最后一台与省略分组** 表示，并明示省略数量和原始总数量；连接只绘制代表性部分，不作为逐台、逐端口施工分配表。需要核对逐台清单时请用「拓扑 JSON / 拓扑 SVG」导出或用 BOM 明细表；展示缩减不减少实际设备、连接计算或 BOM 数量。
- 生产视图按 **东西向 / Converged / OOB** 分域查看，避免把三个大域同时压缩到一张不可读的图。每个视图均可用滚轮、工具栏、平移与小地图检查细节。
- Converged 的各角色显示清晰的实际 Leaf Pair 示例，CI / HPS / Control 有独立 Pair 选择器，可看全部实际对号。奇数余量只标为待冗余，不自动配齐。
- 同类缩略显示、选中 SU、选中 Pair 与节点坐标只是展示/编辑状态，不增加物料或设备实体。
- **全屏工作台**支持浏览器原生全屏、不支持时的页面铺满回退和 `Esc` 退出；进出都沿用当前 `state.graph`、属性编辑、端口校验与 BOM 事务，不复制独立数据源。
- **拓扑 SVG** 导出当前域与分组、Pair 所见的自包含图纸；**拓扑 JSON、项目 BOM、CSV/XLSX** 始终保留完整源模型与物料数量。

### 画布优先编辑（自定义设计的 P0 增强 · 2026-11-24）

自定义设计接入 **X6 官方插件的离线发行**（`js/vendor/x6-plugins/`，全部 MIT，来源与版本见其 README.txt），RA 派生视图保持只读、不受影响：

- **stencil 设备模板面板**（`@antv/x6-plugin-stencil@2.1.5`）：`#ptStencilPanel` 提供 `交换机·Spine/Core`、`交换机·Leaf`、`服务器/端点` 三个模板，**单列布局**（`columns: 1` + 固定行高，窄面板的自动双列会互相叠压、拖出来的是压在上面的另一块模板）。拖入画布落到拖放点并打开规格补全对话框。**模板不直接注入节点**——实际端口、速率、接口规格仍必须由用户确认后才进模型，与“不猜规格”的既有规则一致。
- **端口拖线建链**：从设备上/下方向端口拖到目标设备端口即创建真实链路。视图层只做手势：临时连线在 `edge:connected` 被移除，模型由 `TopologyDesigner.connectFromCanvas()` 按兼容校验选择首个可用数据介质创建（默认 `count=1`，可在属性面板改数量/介质/线缆）。**同一对节点同介质已存在时不重复计数**，自动转为打开该连接的编辑对话框。
- **稳定视口 + 防叠压落点**：custom 模式不随重绘自动 `fit()`（`options.autoFit=false`），画布不再在鼠标底下移动；模板拖到已占用位置时按对角线让位（`freeDropPoint`），保证新设备不和已有设备叠在一起。需要整体视图时仍可用「适配画布」按钮。
- **snapline 对齐线**（2.1.7）与 **selection 框选**（2.2.2，rubberband + 多选，不代移动节点，移动仍走原 `node:moved` → `x/y` 同步链路）。
- **模型级撤销/重做**（`Ctrl/Cmd+Z` / `Ctrl+Shift+Z` 或工具栏按钮）：快照栈（上限 60）记录**变更后**的 `state.graph`，覆盖设备、连接、介质、导入、删除操作与画布拖线；拖动坐标本身属于展示态、不入栈，保存事务仍以“校验并保存到 BOM”为准。栈底部是进入当前图时的基线；失败/无变化操作不入栈。
- **简略展示（默认）**：自定义画布中的设备缩为 **170×44 的角色色块**，只显示角色、名称和台数，不把端口笼位、模块与管理口等物料元素全画到图上。需要看实际面板时点击图例栏 **简略展示 / 详细前板** 切换；显示切换只重绘 plan，不修改 `graph.nodes`、`graph.links`、介质、坐标或 BOM。设备/链路详情仍在属性面板，完整物料仍在 BOM、JSON/CSV/XLSX。
- RA 视图的 `connecting.validateConnection` 恒为 `false`：**画布不能在 RA 图上新增自由连线**，防止出现不经引擎的临时性边线。
- 侧栏 sticky CTA（`.sidebar-cta`）增加点击穿透（`page-experience.css`）：sticky 覆盖层不再拦截其下输入控件，WCAG 2.2 `target-size` 门禁恢复 0 违规。

### 属性面板（旧的逻辑简图已删除）

- 工具栏「逻辑简图」入口已删除；架构节点改由物理拓扑节点进入编辑，属性面板内可切换「收起属性」。
- 结构编辑入口（`#editTopologyBtn` / 属性面板）不再依赖已删除的逻辑简图，始终可用。
- X6 右侧属性面板可以收起，扩大绘图空间；选择真实节点或链路时恢复属性面板，以继续查看细节或编辑。
- 所有原 `TopologyEngine`、`CustomFabric` 和提交事务保留其权威；X6 不提供第二套估算 BOM。



## RA 派生：分级、清晰的拓扑

### 东西向：完整上层设备 + 一个展开的 SU

#### Rail / Plane 阅读关系（2026-11-24 更新）

参考两份实际项目图：[NCP 98 x GB300 NVL72 v0.2](../Source/NCP%2098%20x%20GB300%20NVL72%20with%20Sp-X%20-%20Aolani%20v0.2.pdf) 与 [NCP 182 x GB300 NVL72 v0.5](../Source/NCP%20182%20x%20GB300%20NVL72%20with%20Sp-X%20-%20Aolani%20v0.5.pdf)，以及 RA `research/roce-rd.txt:344–403`。改画原则：

1. **Rail ≠ Plane**：Plane 是独立网络平面（Quad=4、Dual=2）。Rail #x 是每个 Tray 第 x 张 GPU / CX-8 的固定接入轨道，每 SU 4 Rails；Plane 折叠与 Rail 展开是两种维度，不能混用。
2. 顶部按当前模式展开 **Plane 1–4** 或 **Plane 1–2** 汇总卡，标明各 Plane 的 Spine 数量、每 Rail 跨全部 SU 的 Leaf 数量；只展开 Plane 1 的详细层次，其余不重复造设备。
3. Plane 1 区域按 4 个带色 Rail 框展开：每个 Rail / Plane / SU 都是 **1 台 Leaf**，不再错误画成同 Rail 下的 2 台 Leaf Pair。默认 112 柜为 128 总 Spine / 4 = **32 Spine / Plane**；每个 Rail 有 16 台 Leaf（跨 16 SU），而当前 SU 只画其中 1 台。
4. SU 切换只改变当前展开的 4 台 Rail Leaf 与首尾机柜角色标签，实际 `compute-leaf`、`compute-spine`、`gpu-racks` 数量与 BOM 不变。
5. Quad 单独画出 `Shuffle Plane Map`：每个 OSFP 的 2 个 MPO → 四平面各 200G；block 1 → P1/P2，block 2 → P3/P4（RA `roce-rd.txt:1004–1016`）。Dual 则明确标注两条 400G MPO 直连两个 Plane，无 Shuffle。颜色只区分 Rail，不代表厂商端口属性。

- 四平面 `quad` 场景明确画出 **Rail 1 / Rail 2 / Rail 3 / Rail 4**，按当前 SU 的 Leaf 分配四个分组，分别展示代表性连接。根数量始终来自源模型，展示缩减不影响实际 BOM。视觉回归：[Rail / Plane 分层验证](../tests/rail-plane-browser.test.py)。
- 分组标题使用加大、加深的文字，并通过 X6 `refX/refY` 定位到框顶；不使用与背景相近的示意文字。
- GB300 说明为 **72×800G OSFP 端口 → 双端口模块拆为 144×400G**。多个 Rail 共享同一个实际机柜引用，不增加新的服务器或 GPU 物料。
- 这是按当前 SU 表达的架构示意图，不是对每个实际端口号的施工分配表。详细设备编号与端口预算仍可点击原节点查看。



- 全部 Spine 与 SuperSpine / Core **逐台列出**，不再用一个设备群摘要替代上层网络；Rail / Plane 重构图按每个 Plane 32 Spine 的前 3 台 + 末 1 台代表，并保留原始总数量。
- Converged Spine 与 Common Core 存在时**分别完整显示**。
- Leaf / 机柜采用分级展示：选择一个 SU 后，以 4 个 Rail × 1 Leaf 表述该 SU 在本 Plane 的接入；节点角色不用 `Leaf-97` 一类编号冒充已指定的物理 unit_ID。机柜仅取选择 SU 的首尾两台代表。其他 SU 明确保持现有数量与 RA 规则，可通过选择器切换查看。
- 例如默认 RoCE 示例有 128 个 Spine、每 Rail 16 Leaf（16 SU 共 64 Leaf/Plane）。选择 `SU-7` 时显示 4 张 `P1 · Rail x · SU-7 · Leaf` 及 GB300 R43、R49，而不是复制各 Plane 的设备生成新 BOM。
- SU 选择、展开和示意视图仅为表现层，不修改设备数量、结构或 revision。RoCE Quad 严格显示 7 柜 / 单 SU 分区；如果原始图纸有 `6+1` 机房分区，本项目也保持完整 7 柜的单 SU 含义。

#### Leaf–Spine Shuffle 的阈值

RD v3 Table 4 footnote a（`research/roce-rd.txt:449–455,486–494`）给出实际分界：17–32 SU 使用 252 台 Spine，33–64 SU 使用 504 台。现在 `computeNetwork()` 输出 `leafSpineShuffleRequired = Quad && Two-Tier && spines > 252`，画布在 Spine 与 Rail-Leaf 之间给出独立说明条，链路属性带 `special:'leaf-spine-shuffle'`。这对应两处文献的两层情形；Three-Tier 仍按 `roce-rd.txt:561–563`，不为该段额外添加 Shuffle。

- 33–64 SU / 504 Spine **显示并要求** Leaf–Spine Shuffle；≤252（含 252）不触发。
- `MPO-12` 行的条数继续等于 `compute.leafSpineLinks`（无 SuperSpine 且 direct 时），不虚构新线条或重复计价；变更的是 Shuffle 段落标识和深化提示。

### 南北向：共享 Spine 与双上联（2026-11-24 重构）

按用户附录的 Converged Network Fabric 重画为 **Internet / Lease Border → 共享融合 Spine → TAN / HPS / OBJ&CP 三个接入域**：Internet Border 和 Lease Border 的分类和介质独立可视。按项目术语，GPU/BF3 接入为 **TAN Leaf**（内部 ID 仍为 `ci-leaf`），HPS 为 **HPS Leaf**，其他服务器为 **OBJ&CP Leaf**（内部 ID 仍为 `control-leaf`），只改显示名，不提价、不改 BOM identity。

**两层图中只有一套共享 Spine**（TAN/HPS/OBJ&CP 的全部 Leaf 都双上联它），不存在 HPS Spine 或 Control Spine。`ConvergedTier === 'three'` 且存在 Common Core 时才展示专属 HPS Spine / Control Spine。展示层另外检查节点 `qty > 0`，源图生成也做三层限制，杜绝残留的专属 Spine 回补到两层拓扑。

TAN Leaf Pair、HPS Leaf Pair、OBJ&CP Leaf Pair 展示双上联，数量仍来自当前 BOM，例如默认 112 柜为 16 Shared Converged Spine、64 TAN Leaf、8 HPS Leaf、4 OBJ&CP Leaf、64 HPS与64普通服务器，不抄袭附录的 Max Scale 数值。

GPU/BF3 接入的每对 TAN Leaf 与对应 Compute Block（默认 14 柜 / 1,008 BF3 GPU）按源 `ciLeaf / blocks` 关系联动切换；GPU 机柜是东西向同一 SHARED 引用。HPS / OBJ&CP 的端口规格独立显示。`BOMStudio.applySource()` 输入和项目 revision 不受选 Pair 或选 Tier 影响。


如数量为奇数，提示剩余待冗余的 1 台，不把它自动标为已冗余。

服务器端口形态**分组展示**，不写成一行笼统的“接入了若干服务器”：

- HPS：`2×400G`、`4×400G`、`4×200G`。
- 普通服务器：`200G×2`、`100G×2`、`100G×4`、`100G×8`、`100G×16` 等实际配置。
- 各类数量、Leaf A / B 侧端口数、Leaf 侧 400G 等效与分支规则来自当前引擎的 `hpsSpec`、`appGroups`，而不是在展示层再次猜测。
- GB300 BF3 按 Compute Block 和每 Tray 4×400G（BF3 双上联）说明，不用错误的 63 来折算机柜。

Leaf Pair 的图形化呈现不会额外生成交换机或光模块，也不等同于已经配置好厂商的 MLAG、LACP 或控制面高可用。相关控制面配置仍需专项复核。

### OOB 与 SHARED

| 域 | 主要关系 |
|---|---|
| 东西向 | GPU → Leaf → Spine / Core、UFM，及融合网上联共享引用 |
| 南北向 / Converged | CI/HPS/Control 分组、Leaf Pair、Spine/Core、Border |
| OOB | 机架/行末 SN2201 → OOB Spine/Core → Border（RA Figure 21/22）；OOB for OOB → Firewall 为项目假设 |

虚线 `SHARED` 卡片只表达跨域归属关系，不是新增硬件。当前默认合计 778 台交换机、41,054 个光模块在经典总览、三域和分级展示之间保持一致。

### 线缆 / 模块按需详情

点击 Leaf–Spine 链路或 **查看线缆/模块说明** 后，显示：

- 源/目的设备、逻辑链路数与接口速率；
- 单/双端口模块、同一光学笼位可容纳多少条逻辑链路；
- 源与目的**分别逐台向上取整**的模块数；
- 实际选择的 `MPO-8/APC SMF` 或 `MPO-12/APC SMF`；
- 端口预算、管理口分离范围及布线复核提示。

不会把全部 MPO 参数长期堆在每条线上。颜色只用于分区辅助，不代表链路性能、已确认长度或厂商认证。

## RA 派生：编辑与保存

1. 进入 **物理拓扑** 页签；需要更大工作空间时点 **⛶ 全屏工作台**，可继续编辑并校验保存。需要改架构台数时点节点进属性面板。
2. 编辑计算 Leaf / Spine 的型号与数量，及主 Leaf–Spine 链路数、介质和 MPO。
3. 查看预算和 BOM 预览，点击 **校验并保存到 BOM**。
4. 项目 `revision + 1` 后，主 BOM、KPI、项目 JSON、CSV 和原生 XLSX 使用同一份结果。
5. 同一浏览器再次打开时，已提交的当前 RA 图和 BOM 支持恢复。经典总览仍可拖动位置，而不改变 BOM 数量。

主链路两端独立折算模块；例如 272 台 SN5600 Leaf，每台 50 条 400G，接 128 台 SN5610 Spine：

```text
13,600 条链路
源端模块：ceil(50 / 2) × 272 = 6,800
目的端模块：ceil(13,600 / 128 / 2) × 128 = 6,912
主 Leaf–Spine 模块合计 13,712；MPO = 13,600 条
```

其他 Leaf 下联、SuperSpine 等继承段不被整行清空。非法数量、超额笼位或不兼容模块会阻止保存，不破坏已有 BOM。

## 用户自定义：输入设备与连接即可生成 BOM

### 从当前计算结果生成（RA 快照派生 · 工具栏「从计算结果生成」）

自定义拓扑所需的设备规格与连接关系不必手填：页面在 RA 视图渲染时缓存最近一次**计算快照**（`TopologyEngine.fromResult` 的 20 设备 / 33 连接结构），进入自定义设计后点击 **从计算结果生成**（`#ptCfgFromResult` / `data-action="seed-from-result"`）：

- **设备**：型号按目录 ID 引用（`SN5610/SN4700/SN2201` 等，规范走 `catalog:true`，不复制规格、不覆盖 NVIDIA 目录）；`qty`、坐标与来源随快照迁移。目录缺真值的节点（`GB300NVL72` 机柜、HPS/APP 服务器聚合）与 0 台节点**跳过并披露**，不猜端口语义。防火墙等 `appliance` 类别在其 kind 集合之外，转记为独立 `*-ra` 型号（端口规格原样、来源字段披露原类别）。
- **连接**：逐条迁移且**逐条抵抗失败**——不行就跳过并披露，绝不让单条链路打断整图。跨接口段（OSFP↔QSFP-DD 等）用**派生介质**显式声明两端接口（走 `addLink` 的介质对象通道，由引擎规范化 management 默认值；`supported` 白名单按快照命中的型号登记，声明出处写在 label）。任一端原生速率与介质速率非整倍的段（如 400G 介质对 10G SFP+）与 RA 自环示意**拒绝迁移**。
- **披露即边界**：RA 视图中的 mgmt 星形示意（管理口预算超限）、OOB EOR 笼位冲突（35>32）等与物理端口预算冲突的段会按五类聚合显示在验证区——这些是审计线索，不是被丢弃的错误。
- **语义**：生成后即为用户自定义拓扑（撤销栈以此为基线），编辑后仍须「校验并保存到 BOM」；不再代表 RA 视图，也不会回写 RA 引擎。

### 从零开始

1. 入口仅在 **左侧边栏 → 03 计算网络 → 网络技术 → 自定义设计**（与 RoCE · Spectrum-X、InfiniBand · Quantum-3 并列；RD 参数分组随之收起）。物理工作台不再重复提供该按钮；返回 RD 时直接切换侧边栏的 RoCE / IB，切换后恢复对应 RD 图并显示 BOM 清单。若有以前保存的自定义图，可先确认恢复；也可取消恢复并明确创建空白设计。
2. 从画布左侧 **设备模板面板** 拖入 `交换机 · Spine/Core`、`交换机 · Leaf` 或 `服务器/端点` 模板，节点落在拖放点并打开规格对话框；确认显示名称、型号 ID、数据端口数量、原生速率、接口、独立管理口、电源线和数量后才进模型（也可继续用 **＋设备** 直接录入）。角色可自由填写，不要求名为 NV 的 Leaf / Spine。
3. 在画布上 **从源设备方向端口拖到目标设备端口** 直接建链：默认每源 1 条、自动选择首个兼容的数据介质，属性面板可改数量/介质/线缆。批量链路或自定义介质时用 **＋连线** 选择源/目标、每台逻辑链路数、模块与线缆；支持选择现有 MPO，或在连线的介质框中新增自定义介质。同一对节点同介质已存在时不重复计数，自动转为打开该连接的编辑。
4. 在画布内**拖动节点调整位置**（对齐线、框选、小地图辅助）；`Ctrl/Cmd+Z` 撤销、`Ctrl/Cmd+Shift+Z` 重做设备/连接/介质/导入类图模型变更；点击节点或连接，右侧查看与编辑。
5. 可编辑节点数量与坐标、删除节点及其关联连接、修改或删除链路、选择不同介质。
6. 保存前经过实际端口预算与材料映射校验；保存后生成对应的设备、模块、线缆、电源及端点物料。

**实际硬件规格必须由用户输入**。不会根据“某厂商某型号”的字符串擅自猜出端口、光模块数量或官方兼容性。对未知厂商应保持对应完整定义，需由设计者/AVL 复核。

### 保存和 revision 语义

- **预览、添加、删除、错误编辑**不自动改写最后一份合法项目 BOM。
- 只有合法保存事务才更新原统计、工作表、CSV、Excel 导出和 `BOMStudio` handoff。
- 保存后的来源明确标为 **用户自定义拓扑 / 非 NV RA**，不会显示成 Spectrum-X 或 IB 的来源。
- 相同拓扑内容再次保存不会增加 revision；设备/物料或实际画布坐标变化则属于新提交。
- 被动导出**不会重新调用当前 RA 引擎覆盖自定义 BOM**。
- 恢复行为明确：重新打开网页后，在左侧边栏“网络技术”中选择 **自定义设计**，再选择恢复本地已保存设计或新建空白。不在其他新项目中未经确认地覆盖当前工作。

### 导入拓扑 JSON

点击 **导入拓扑**，选择 JSON 文件（当前上限 2 MB）。可导入完整节点和连接，也可以包装为 `{ graph: {...}, committed: true }` 的本地保存结构。

核心结构：

```json
{
  "schema": "physical-topology-v1",
  "mode": "custom",
  "projectName": "客户自定义网络",
  "sourceInput": {"projectName": "客户自定义网络"},
  "models": {"model-id": {"id": "model-id", "label": "设备名", "kind": "switch", "data": {"count": 32, "nativeRate": 400, "interface": "OSFP", "text": "32×400G OSFP"}, "management": {"count": 1, "interface": "RJ45"}, "powerCords": 2}},
  "media": {"media-id": {"id": "media-id", "label": "模块名", "speed": 400, "linksPerModule": 2, "moduleRatio": 0.5, "cagesPerLink": 0.5, "cables": ["MPO-8/APC SMF"]}},
  "nodes": [{"id": "leaf-a", "label": "Leaf-A", "model": "model-id", "qty": 1, "x": 50, "y": 160}],
  "links": [{"id": "l1", "source": "leaf-a", "target": "spine-a", "count": 8, "mediaId": "media-id", "cable": "MPO-8/APC SMF"}]
}
```

- 相同 ID 不能默默替换为不同设备或介质规格。
- 自定义节点支持 `kind: switch`、`server` 或 `endpoint`。
- `x/y` 是画布坐标；`qty` 是实际设备组数量。
- 默认 `countMode:'per-source'`：`totalLinks = count × sourceQty`；也支持 `total` 表示整组总链路数。
- 源/目的分别按各自每台链路密度与端口模块比值计算，再乘各自数量，不通过整体均值提前取整。
- 同一对节点、同一介质的重复连接会被拒绝，避免重复计数。
- 自定义介质支持单端口与双端口 `1 / 2` 链路/模块、清晰线缆数量定义，以及源/目的独立规格。DAC 不计额外光模块，管理链路不进入数据笼位。
- 若只引用内置介质 ID，可使用其目录定义；自定义介质须提供完整定义。不要用只有一个 `id` 或 `catalog:true` 记号冒充完整规格。
- 不能自环；不能缺节点、缺型号规格、端口超额或接口/模块组合不兼容。非法导入或非法保存保留最后合法结果。

示例：[自定义拓扑 JSON 示例](../assets/custom-topology-example.json) 使用**明确标注的演示型号**，不是采购建议。示例输出：3 台交换机、1 台端点、20 个模块、20 条 MPO，以及对应的电源/附件行。

### 导出可操作的数据与图纸

- **拓扑 JSON**：可再次导入、规范化和重新生成 BOM。
- **拓扑 SVG**：包含自定义设备、端口、连接、位置和说明。
- **项目 JSON / CSV / XLSX**：与实际保存的自定义 BOM 一致，不将设计悄悄改回默认 RA。

## 当前边界

- JSON 是物理拓扑的程序化输入入口；不是模糊图片/OCR 自动建图，也不是自由文本到官方设备规格的推断器。
- 自定义图以真实端口、模块/线缆映射和分组数量为基础；不等于厂商配置生成、控制面协议设计、逐端口号施工表或 AVL 认证。
- 不做 NV RA 之外的 GPU / rack 规模自动推断。若自定义终端包含实际服务器，请明确其型号与数量。
- Converged 的服务器端口形态来自引擎输入，实际 NIC 分配、分支、路由、LACP/MLAG 和布线深化须专项复核。
- 单模草案参考上限 500m 不是实测长度；MPO 极性、订单料号、距离与正式 AVL 仍需项目确认。

## 文件职责

| 文件 | 职责 |
|---|---|
| `js/x6-fabric.js` | AntV X6 绘制适配层、分层设备图、小地图、选择/移动回调和自包含 SVG。 |
| `js/x6-integration.js` | 连接现有控制器的状态、域/Pair/SU 切换、属性面板、缩放与画布导出。 |
| `js/vendor/x6/` | 已验证的 X6 2.19.2 本地发行文件及原材料/依赖许可证。 |
| `js/vendor/x6-plugins/` | X6 官方插件离线发行（stencil/snapline/selection，MIT；版本与来源见目录内 README.txt）。 |
| `js/topology-engine.js` | RA 图、主链路端口与中枢 Leaf–Spine → BOM 事务。 |
| `js/topology-detail.js` | 完整 Spine/Core、SU、Leaf Pair、不同端口形态与独立管理口的展示层。 |
| `js/topology-editor.js` | 主画布、RA 属性、三域与经典视图、保存恢复、SVG/JSON 导出。 |
| `js/custom-fabric.js` | 无 DOM 的任意厂商图模型、schema/资源/介质校验和确定性 BOM 生成。 |
| `js/custom-designer.js` / `custom-designer.css` | 自定义设备/介质/连接表单、画布交互、示意导入、同步提交、显式恢复与导出。 |
| `js/custom-renderer.js` / `custom-renderer.css` | 兼容回退 SVG 图纸：保留原始自定义图画布绘制入口，不替代当前 X6 正式路径。 |
| `js/app.js` | 统一项目 revision、BOM 列表与被动导出；自定义结果不回退 RA。 |

## 验证

```bash
node tests/topology-engine.test.js       # 8 项 RA 物理事务、SU=7 柜与 >252 Spine Shuffle 分界
node tests/custom-fabric.test.js         # 21 项自定义引擎/计算/schema/安全测试
python3 tests/topology-browser.test.py   # 17 项原 RA 编辑/保存/恢复/导出
python3 tests/rail-plane-browser.test.py # Quad/Dual 的 Plane≠Rail、单 Rail 单 Leaf、SU 切换数量守恒
python3 tests/north-south-browser.test.py # Converged 出口/共享 Spine/双上联/端点保真、252→504 Shuffle 分界
python3 tests/custom-designer.test.py    # 41 项：模板面板、端口拖线、同点让位、模型级撤销/重做、RA 快照派生、简略/详细切换 + 原层级、SU、线缆、导出与 Excel 内容测试
python3 tests/sidebar-custom-entry.test.py # 侧栏 segmented 自定义入口与恢复
python3 tests/accessibility.test.py      # 主/IB/编辑/物理/移动视图
```

原 25 项引擎回归与 40 项分类断言继续通过。自定义画布额外运行时异常检查与 axe-core 已知违规为 0；`color-contrast` 的自动无法判断项单独留档，不冒充所有场景都已人工审核。
