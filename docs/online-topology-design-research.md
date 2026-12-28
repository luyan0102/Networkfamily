# 在线网络拓扑设计：网站与开源项目调研报告

> 调研时间：2026-11-24 · 调研人：lead session
> 主题：**具备“自定义设计物理/逻辑网络拓扑”的在线网站，以及可借鉴的开源项目**；重点回答“它们是怎么实现的”。

## 0. 结论速览

1. “在线拓扑设计”在业界分四类：**通用画图 SaaS、网络专用设计/仿真平台、图形引擎/开源库、代码即图（DSL）**。实现方式收敛在少数几种技术上：SVG/DOM 或 Canvas 渲染 + JSON/XML 图模型 + dagre/ELK/物理仿真三类布局。
2. 真正网络专用的“自定义拓扑设计器”，公开可读到完整源码的最佳样本是 **NetBox + netbox-topology-views（Python/Django 后端真值 + vis-network Canvas 前端）**，本报告已下载其 5.0.3 源码逐文件核对。
3. 引擎层：**draw.io（mxGraph 体系，XML 模型）、React Flow（React+zustand，DOM/SVG）、AntV X6（SVG/HTML，本仓已用）、JointJS（SVG+Backbone）、Cytoscape/vis-network（Canvas）** 全部拿到源码级证据，License 均已核实。
4. 布局引擎高度趋同：**dagre（Sugiyama 分层）/ ELK / 力导向**。mermaid 默认 dagre-d3-es、GoJS 内置 LayeredDigraphLayout、Grafana Node Graph 默认分层圆形布局、EVE-NG/NetBox 依赖 vis-network。
5. 对本仓最有价值的 3 项改进（已验证可行）：**X6 官方插件包（stencil 形状面板 / snapline / selection / minimap / history 撤销）可从 npmmirror 直连下载**；**自动布局补 dagre**；**模板库 + 角色图标库**。

---

## 1. 调研方法与网络约束（可核对）

| 约束 | 事实 | 替代通道 |
|---|---|---|
| 工具栏 `web_search` | 返回 HTTP 402（模型供应商搜索接口欠费），3 次尝试均失败 | 改用官方站直读 + 包管理仓库取源码 |
| `github.com` / `raw.githubusercontent.com` | 本网直连超时（jsDelivr /gh 会 301 到 raw，同样不可达） | **npm 镜像（registry.npmmirror.com）下载 tarball**、**PyPI（pypi.org + files.pythonhosted.org）下载 sdist/wheel** |
| Lucid 站（lucidchart.com / lucid.co） | 反爬（"Access Denied"，正文 116 字节） | 标注 ▲，只引公认事实 |
| 可达通道 | drawio.com、app.diagrams.net、gojs.net、reactflow.dev、jointjs.com、js.cytoscape.org、visjs、mermaid.js.org、x6.antv.antgroup.com、zabbix/grafana/librenms 官网文档、eve-ng.net、gns3.com、cloudcraft.co、tldraw.dev、excalidraw.com、creately.com、edrawsoft.cn、cisco.com(CML)、netacad.com、containerlab.dev、pypi.org、registry.npmmirror.com 均实测 200/301 可达 | — |

证据等级标注：**⭐ 下载源码逐文件验证** ｜ **✔ 官网页面直读摘录** ｜ **▲ 公开公认事实，本网未能逐字核（标注原因）**。

---

## 2. 总表：谁在做在线拓扑设计

### 2.1 通用在线绘图（可自定义任意拓扑图）

| 名称 | 类型 | 开源/协议 | 渲染 | 关键实现事实（证据） |
|---|---|---|---|---|
| **draw.io / diagrams.net** | 网页版完全免费 | 引擎 mxGraph **Apache-2.0**（⭐ npm `mxgraph@4.2.2` 源码、LICENSE 核对）；app 仓库本网不可直连 | SVG/DOM（mxGraph view 层） | ✔ 官网：“Your data stays yours—we can't access it”、100M+ 用户、集成 Google Drive/SharePoint/Confluence/Jira/GitHub/VS Code/Notion；模型层 `mxGraphModel/mxCell/mxGeometry`，XML 序列化 `mxCodec*`，形状 `mxShape*` + stencil XML，含 layout/handler/editor 全模块（⭐ 源码目录） |
| **Lucidchart** | 网页 SaaS | 闭源商业 | ▲ 客户端 SVG | ▲ 站点反爬未能直核；公认：模板库 + 实时协同 + 数据链接 + Visio/CSV 导入导出 |
| **亿图 EdrawMax / EdrawMax Online** | 网页+客户端 | 闭源商业 | ✔ 官网导航含“网络拓扑图”产品类别；国区站可达 | ▲ 实现细节未公开；形态同通用白板+模板库 |
| **Creately** | 网页 SaaS | 闭源 | ✔ 官网：visual workspace + 模板库、AI 检查（“What breaks if this database goes down?”） | ▲ |
| **Cloudcraft**（Datadog） | 网页 SaaS，面向云架构 | 闭源 | ✔ 官网：**自动反向建图**——映射 live AWS/Azure/GCP/Oracle/on-prem，“diagram updates itself in real time” | ✔；图与真值双向同步是它与传统画图工具的本质区别 |
| **tldraw** | 网页 + React SDK | **MIT**，npm 可取 | WebGL/Canvas 高性能画布 | ✔ 官网：Infinite Canvas SDK for React，npm 安装；面向开发者做画布类产品 |
| **Excalidraw** | 网页 | MIT | Canvas（roughjs 手绘风） | ✔ 站点可达；代码画布类标杆但无网络语义 |

### 2.2 网络专用 设计 / 仿真 / 真值驱动 平台

| 名称 | 类型 | 开源/协议 | 关键实现事实（证据） |
|---|---|---|---|
| **EVE-NG** | 网页版多厂商仿真的拓扑设计器 | 社区版+商业 | ✔ 官网：**“Full HTML5 User Interface”**、**“Topology designer click and play”**、Lab 为 **XML 文件格式**、配置可导入导出、KVM 硬件加速、多用户 |
| **GNS3** | 桌面为主 + 生态 | GPL（▲） | ✔ 站点可达；▲ topologies 以项目文件组织，web 形态消息未核，不作强断言 |
| **Cisco Modeling Labs (CML)** | 网页管理 + 仿真 | 商业 | ✔ cisco.com 产品页可达；▲ 拓扑在 web UI 编辑、控制器驱动，实现细节未公开 |
| **NetBox + netbox-topology-views 插件** | IPAM/DCIM 真值库 + 拓扑视图 | **Apache-2.0**（⭐ 源码内 LICENSE 确认） | ⭐ 见第 3.1 节全文拆解（本报告最完整的网络专用源码样本） |
| **LibreNMS** | 自动化监控 | GPL | ✔ 官网文档含 Dependency Map 页（JS 渲染壳未能全文直读）；▲ 依赖关系由邻居发现（LLDP/CDP/FDP/XDP）自动构建，只读自动建模 |
| **Zabbix** | 监控 + **人工可编辑**网络地图 | AGPL（▲） | ✔ 官网文档：Network maps 为独立地图对象（元素含 host/host group/图标/图片、link indicators、icon map），支持地图 YAML 导入导出，状态由触发器数据着色 |
| **Grafana Node Graph 面板** | 只读拓扑可视化 | Apache-2.0（▲） | ✔ 官网文档：数据帧（data frame：`id/title/subtitle/mainstat…`）驱动；**默认 layered（分层圆环）布局**；缩放平移；drilldown 导航 |
| **NetBrain / Auvik** | SaaS 自动拓扑 | 闭源商业 | ▲ 未能本网直核样本页；业界公认通过 SNMP/CDP/LLDP/路由协议自动发现建图 |

### 2.3 图编辑引擎（做“自定义拓扑设计器”的积木）

| 库 | 协议（⭐ package.json 核对） | 渲染 | 模型/交互要点 |
|---|---|---|---|
| **mxGraph**（draw.io 前身引擎） | Apache-2.0 | SVG/DOM | `mxCell`（点-边一体：vertex/edge 统一抽象）+ XML codec + handler 完备（连线/框选/移动）；App 位于该引擎之上 |
| **AntV X6**（本仓已用） | **MIT**（⭐ npmmirror `@antv/x6@3.1.8`：“uses SVG and HTML for rendering”；本仓 vendor 内含 5 份 LICENSE 文件） | SVG/HTML | ✔ 官网：基于 SVG/HTML/CSS 的节点定制、注册机制可扩展画布/节点/边/工具；**配套官方插件包：selection/snapline/minimap/scroller/transform/clipboard/keyboard/history/stencil**（⭐ npmmirror 全部实测存在，版本号见第 5.2 节） |
| **React Flow（@xyflow/react 13）** | **MIT**（⭐ dist 核对） | DOM 节点 + SVG 边 | ⭐ src 容器树：`ReactFlow/Pane/Viewport/ZoomPane/NodeRenderer/EdgeRenderer`；状态用 **zustand**；`@xyflow/system` 依赖 **d3-zoom/d3-drag**；节点是 React 组件，handle 即端口 |
| **JointJS** | **MPL-2.0**（⭐ package.json） | SVG（Vectorizer）+ Backbone + jQuery | ⭐ 内置 `joint.layout.DirectedGraph.js`（dagre+graphlib）；端口系统强（element ports） |
| **Cytoscape.js** | MIT（⭐） | Canvas（dist 中 194 处 canvas 痕迹） | ⭐ “graph theory & network visualization”，样式系统类 CSS 选择器；fcose/dagre/cola 是布局扩展 |
| **vis-network** | Apache-2.0 OR MIT（⭐） | Canvas | ⭐ 物理仿真（BarnesHut）+ **hierarchical 分层布局**；DataSet 数据接口；NetBox 插件所选引擎 |
| **GoJS** | **商业闭源** | ▲ Canvas | ✔ Learn 目录直读：核心概念清单 = Models → Data binding → Nodes → **Links** → **Layouts** → Groups → **Transactions and Undo** → 坐标系 → Interactivity；是企业级图编辑交互的事实参照（要付钱） |

### 2.4 代码即图（DSL/基础设施即代码）

| 项目 | 协议 | 证据 |
|---|---|---|
| **mermaid** | **MIT**（⭐ package.json） | ⭐ dist 反查：流程图默认布局 **dagre-d3-es**（168 处引用）+ 可选 **elkjs** + flowchart-x 用 **cytoscape-fcose**；解析器依赖 chevrotain；输出 SVG。⭐ 无画布编辑，**文本与图互为视图** |
| **nwdiag / blockdiag** | PSF（▲） | ⭐ PyPI `nwdiag v3.0.0`：摘要原文 “nwdiag generates network-diagram image from text” |
| **diagrams（mingrammer）** | MIT（▲） | ⭐ PyPI `v0.25.1`：摘要原文 “Diagram as Code”，首页 diagrams.mingrammer.com |
| **containerlab** | BSD（▲） | ✔ containerlab.dev 可达并直读：“Essentially, it is **nodes and links** that constitute the lab topology”，节点 kind/image 定义 YAML 即实验拓扑 |

---

## 3. 重点实现拆解

### 3.1 NetBox + netbox-topology-views 5.0.3（⭐ 网络专用拓扑的真实源码）

**定位**：不做自由绘图，而是**让 NetBox 已录入的真值（设备/线缆/接口/电路/电源）自动成图**，用户只微调与保存坐标。

**后端（Django 插件，源码逐一核对）**：
1. 数据源来自 DCIM：`views.py` 用 devices、circuits、power panels/feeds、cables/terminations、virtual chassis 组装节点；节点 id 带 **模型前缀**（`c{pk}` 设备 / `c{pk}` circuit / `p{pk}` 电源盘 / `f{pk}` feeder），节点正文是 `format_html` 拼的表（Site/Type/Supply/Phase…）。
2. **图标按角色**：模型 `RoleImage` 把 content_type（如 DeviceRole）映射到 SVG 图标，发行包自带 60+ 现成网络角色 SVG（`img/access-switch.svg`、`core-router.svg`、`firewall.svg`、`patch-panel.svg`…）——**一套网络形状库的现成资产**。
3. **坐标持久化**：`Coordinate` / `CoordinateGroup` / `IndividualOptions` 等模型 + 多次 migration 演化出的选项：`save_coords`、`show_neighbors`、分组 by location / virtual chassis、**grid_size**、节点标签字段、是否绘制端接点/线缆标签——即“**画布状态 = 数据库行**”，按用户隔离。
4. 对外 REST API：`/api/plugins/netbox_topology_views/…`，前端经 `fetch` 取数；`xml-export` 端点把拓扑导出 XML。

**前端（24,644 行 esbuild 打包，源码核对）**：
1. 引擎 = **vis-network**（DataSet×4、physics 出现 169 次），含 **hierarchical 分层布局**与物理仿真两种模式；
2. 交互坐标通过 `save-coords` API **回写服务器**（不是仅本地）；
3. 节点悬浮展示富 HTML 表格（后端拼好），图标走 role 解析器。

**对本仓启示**：NetBox 方案 = **真值在库、视图只管摆**；这与本仓“`ArchitectureResult` 单源、画布不造数”的铁律完全同构，可作为跨工程对齐与协作时的最佳实务引用。

### 3. draw.io（mxGraph 体系，⭐ 引擎源码 + ✔ 官网）

1. 图模型是纯 XML：`mxGraphModel` → `mxCell`（**同构点/边**：vertex/edge 都是一个 class）+ `mxGeometry`（位置尺寸/点列）；`mxCodecRegistry` 一套 codec 负责序列化/反序列化。**文件即格式**，所以它宣称 2005 年的文件今天仍可打开（✔ 官网原话）。
2. 形状体系：内建 `mxShape` 家族（椭圆/云/箭头/圆柱…）+ **stencil 形状包（XML 定义的形状库）**，网络设备图标即以形状包形式存在（▲ 具体形状仓本网不可达，仅目录与机制可证）。
3. 交互：`handler/`（`mxGraphHandler` 拖动、`mxConnectionHandler` 拉线、`mxSelectionHandler` 选择、`mxRubberband` 框选）与 `editor/`（`mxEditor` + `mxDefaultToolbar/PopupMenu/KeyHandler` 的配置化 UI）。
4. 存储：**app 本体不存数据**（✔ “we can't access it”），靠第三方存储集成（Drive/SharePoint/Confluence/Jira/GitHub/VS Code/Notion，✔ 官网）。

### 3.2 布局引擎的产业惯例

- **横向分层**是逻辑网络图默认：mermaid→dagre-d3-es（⭐）、GoJS→LayeredDigraphLayout（✔ TOC）、Grafana→layered circular（✔）、vis-network→hierarchical（⭐）、JointJS→DirectedGraph(dagre)（⭐）。
- ELK（eclipse layout kernel）是 dagre 的升级替代（mermaid 已接，⭐）。
- 物理仿真（BarnesHut）出现在自动发现类（netbox 插件、各类“拓扑地图”），更像“省事的分布”，不追求严格层级。

---

## 4. 横向提炼：在线拓扑设计的 9 个实现模式

1. **图模型形态三选**：XML 文档式（mxGraph）、现代化 JSON 对象图（React Flow/X6/vis DataSets）、**真值库驱动**（NetBox/Zabbix：图对象只是外键投影）。本仓 `physical-topology-v1` JSON 属第二类，且已坚持“画布不造数”——行业最佳实践一致。
2. **渲染二分**：SVG/DOM（drawio/X6/ReactFlow/JointJS）胜在样式/事件可定制，Canvas（cytoscape/vis-network/tldraw）胜在千节点级性能。网络设计图通常几百节点内，**SVG 系是主流选择**。
3. **端口即硬约束**：React Flow 的 handle、X6 的 port、drawio 的 connection point 都把“**从哪里连**”变成图模型的一等公民——这也是物理拓扑防呆（不能从机箱背板随便连）的关键模型点。
4. **分层布局 + 人工微调**是标准工作流：自动排布（dagre/ELK）打底，用户拖动覆盖，布局器提供“重新整理”按钮而非强制接管。
5. **交互配套件清单**（成熟产品人手一套）：框选、对齐吸附线、小地图、网格吸附、成组/圈选、撤销重做（事务式）、键盘微调、全屏。X6 把这些做成了**官方插件包**。
6. **形状库/模板库**决定“像不像专业工具”：drawio 的 stencil 形状包、netbox 的 RoleImage 按角色挂图标、EVE-NG 拖出就能跑的节点整套。**先有形状库，才有“设计感”**。
7. **持久化四处落**：文档文件（drawio XML）、localStorage/IndexedDB、**数据库行**（netbox 按用户存坐标）、仓库集成（drawio→GitHub）。单机纯前端方案用本仓的 localStorage + JSON 导出是行业常态，但都在 JSON 之外**保留了可再编辑的结构**（不导出就丢可编辑性的工具活不长）。
8. **真值闭环**：自动发现类（LibreNMS/Auvik/Cloudcraft）图随数据自动刷新；设计类（drawio/X6 系）无真值，靠**人工校验规则**补位。本仓“校验并保存到 BOM→revision+1”相当于把设计类工具做成了带真值纪律的准 IPAM。
9. **入口三选**：面板/画布先（drawio、X6 stencil）、文本先（mermaid/nwdiag/containerlab）、数据先（NetBox）。三者可组合；mermaid 证明**文本入口维护成本最低**，containerlab 证明网络工程界已完全接受“拓扑即 YAML”。

---

## 5. 对本仓（AOLANI BOM Studio 自定义拓扑）的对照与建议

> **落地状态（2026-11-24 更新）**：P0 已实现并全量回归通过（25/25 门禁 + custom-designer 29/29）。
> 已完成：vendor 化官方插件（stencil 2.1.5 / snapline 2.1.7 / selection 2.2.2，`js/vendor/x6-plugins/`）、模板托放面板、端口拖线建链、模型级撤销/重做（非视图级 X6History——理由：视图撤销会与 `state.graph` 脱钩）、RA 视图禁止画布自由连线、sticky CTA 点击穿透修复 target-size 违规。
> 手工小地图保留自研版本（已过无障碍断言），未引入 minimap 插件——替换收益小于回归风险，此为有意取舍。
> 详见 `docs/physical-topology-v1.md` 的「画布优先编辑」一节。

### 5.1 现状对照（对照 `docs/physical-topology-v1.md` 与源码）

| 模式 | 业界通行 | 本仓现状 | 判定 |
|---|---|---|---|
| 模型/视图分离 | 通行 | `state.graph` 单源，X6 只做绘制适配 | ✅ 已达标 |
| 画布不造数 | NetBox 同构 | 有 | ✅ 已达标 |
| 端口级连线 | 一等公民 | X6 端口已用；但自定义连线仍以**表单对话框**为主 | ⚠️ 半达标 |
| 交互配套件 | 官方插件体系 | 自研小地图/缩放；snapline/框选/撤销/模板面板未见 | ⚠️ 差距 |
| 分层自动布局 | dagre/ELK 打底 | 手工拖动 + 固定层级画法 | ⚠️ 差距 |
| 形状库 | 面板拖出即用 | 无图形面板（设备靠“＋设备”表单） | ⚠️ 差距 |
| 校验事务 | 规则校验 | 端口预算/介质兼容校验 + 保存门禁 | ✅ 优秀，超出多数同行 |
| 持久化 | 多路径 | localStorage + JSON 导入导出 + schema 版本 | ✅ 已达标 |
| 大图折叠 | 代表节点+省略组 | “前 3 台+末 1 台+省略组” | ✅ 与 netbox 分组思路一致 |

### 5.2 建议行动（全部经本网 npm 镜像验证可得）

1. **P0 · 引入 X6 官方插件包**（npmmirror 实测版本：`selection 2.2.2`、`snapline 2.1.7`、`minimap 2.0.7`、`scroller 2.0.10`、`transform 2.1.8`、`clipboard 3.0.0`、`keyboard 2.2.3`、`history 2.2.4`、**`stencil 2.1.5` 形状面板**）：一次解决对齐线/框选/撤销栈/复制粘贴/模板面板，替代自研小地图，交互面直接对齐 drawio 级体验。
2. **P1 · 自动布局按钮**：接 `@antv/layout`（dagre）或 elkjs（mermaid 同款备选），按 Border→Spine→Leaf→Server 约束 rank，做“一键分层重排”，拖动坐标仅作覆盖。
3. **P1 · 形状库 = leaf/spine/superspine/OOB/防火墙/服务器图标**（可参考 netbox-topology-views 自带的 60 余张角色 SVG，Apache-2.0 授权允许复用并保留 NOTICE）。
4. **P2 · 文本/DSL入口**：对照 mermaid/nwdiag，给自定义拓扑加一个最小文本片段导入（如 `Leaf x272 -> Spine x128, count=50, media=400G`），成本最低的“高级用户入口”；已有 JSON 导入是正确地基，不动。
5. **P2 · HTML5 仿真实网协作**：若将来要“拖出即跑”，业界方向是 EVE-NG（HTML5 全 Web + XML lab 格式，✔ 官网）——与本仓 BOM/真值定位不冲突，可作为外部对象引用。

---

## 6. 参考链接（经本网实测可达）

**可直接复访**：
- https://www.drawio.com/ ｜ https://app.diagrams.net
- https://reactflow.dev/ ｜ https://x6.antv.antgroup.com/ ｜ https://jointjs.com/ ｜ https://js.cytoscape.org/ ｜ https://visjs.github.io/vis-network/docs/network/ ｜ https://gojs.net/latest/learn/index.html ｜ https://mermaid.js.org/
- https://docs.netbox.dev/ ｜ PyPI：`netbox-topology-views`（sdist 已下载存 `artifacts` 之外的研究目录临时区）
- https://www.zabbix.com/documentation/current/en/manual/config/visualization/maps ｜ https://grafana.com/docs/grafana/latest/visualizations/node-graph/ ｜ https://www.librenms.org/（Dependency Map 页 JS 渲染）
- https://www.eve-ng.net/ ｜ https://www.gns3.com/ ｜ https://www.cisco.com/c/en/us/products/cloud-systems-management/modeling-labs/index.html ｜ https://www.netacad.com/
- https://www.cloudcraft.co/ ｜ https://tldraw.dev/ ｜ https://excalidraw.com/ ｜ https://creately.com/ ｜ https://www.edrawsoft.cn/
- https://containerlab.dev/ ｜ https://pypi.org/project/diagrams/ ｜ https://pypi.org/project/nwdiag/
- npm 镜像：https://registry.npmmirror.com/（mermaid / @xyflow/* / cytoscape / jointjs / mxgraph / @antv/* 实测可达）

**本网不可达（地址供人工核）**（`web_search` 供应商接口欠费）：
- GitHub：`jgraph/drawio`、`netbox-community/netbox-topology-views`、`mermaid-js/mermaid`、`xyflow/xyflow`、`antvis/X6`
- Lucid 站点反爬：https://www.lucidchart.com/ （非网络封锁，返回 Access Denied）

**源码证据归档**：检索到的源码包与页面文本存于 `/tmp/topo-research/`（pkg/ 为 npm 包、src/ 为 PyPI sdist、html/ 为直读页面文本），本报告所有 ⭐ 标注均可在该目录复现。
