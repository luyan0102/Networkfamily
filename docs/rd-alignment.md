# RD 对齐实现说明

本版按用户提供的两份原始、无水印 RD 重建图纸，不再把不同网络协议的 Rail / Plane / SLG 混成同一个星座图。

## 数据来源

- `NCP RD GB300 NVL72 with SpectrumX version3_2026-11-19_无水印.pdf`：64 页。
- `NVIDIA Cloud Partner Reference Design - GB300 NVL72 Systems with InfiniBand-v5.1_无水印.pdf`：69 页。

已核对原始图及表格，不仅复用标题与配色。这些文档说明 Rail 对应 GPU index；Rail 与 Plane 不等价，不能互相硬指派代表 Spine 为真实端口/成员。

## 分组对接

| 模式 | 结构与展示关系 |
|---|---|
| RoCE Quad 两层 | 每 SU 7 柜 → 4 Plane × 4 Rail → 16 Leaf。每个 Plane 中该 SU 的全部 Leaf 与本 Plane 的共享 Spine 池是组级逻辑关系；外部 Shuffle 是明显下降层。 |
| RoCE Quad 三层 | SLG 是本 Rail SU Group 内一组 8 Leaf + 8 Spine。Leaf 对该组每个 Spine 为 8×400G；8 个 SuperSpine Group 按所在 SLG 的 Spine 编号关联，非全局全连接。支持首组与末组非计数型概览。 |
| RoCE Dual 两层 | 2 Plane × 4 Rail，2 柜/SU、8 Leaf/SU；没有 Shuffle 层。 |
| IB 两层 | 每个 SU Group 16 柜、288 nodes、1152 GPU；4 Rail，每 Rail 4 Leaf。Leaf 与 Spine 是原始组级 full-mesh，不能冒充 RoCE 的 2 Plane。 |
| IB 三层 | 每个 Rail 的 SLG 为 4 Leaf + 4 Spine；四个对应 Core Group。18 SU 示例每组 36 Core，36 SU 每组 72 Core。没有 Spectrum Shuffle 或 144×400G 文案。 |
| Converged | Internet / Lease Border → 共享融合 Spine → TAN / HPS / OBJ&CP Leaf Pair → 服务器。TAN=GPU/BF3 接入、HPS=高性能存储、OBJ&CP=对象与控制面。两层只有一套共享 Spine；需要 Common Core 的三层才设置 HPS Spine / Control Spine。TAN Pair 与对应 Compute Block 联动，端点数量不作为展示编号重算。 |
| OOB | Border → Spine/Core → Leaf / TOR / EOR → 实际服务器与管理对象；独立管理接口不与业务笼位合计。 |

## 计数的权威边界

- 图纸根数据仍来自 `TopologyEngine.fromResult()` 和 `root.state.graph`，不是从导出的图片或 HTML 标签倒推数量。
- 同一设备组的显示缩略、共享引用和 Pair / Rail 卡片**不创建新增节点、设备或物料**。
- 清理实例代表与真实 Rail 成员的强行绑定：除非源模型明确定义真实 unit，维护离开/组级关系，在提示中明确“非逐端口施工分配”。未得到证实的真实机组/port 连接一律不猜测。
- 原节点 `sourceId`、原 leaf/spine 的数量、原 links 与 `applyTopologyResult`、编辑和 BOM 提交继续沿用一个根路径。

## 光模块与线缆

- **RoCE**：GPU 的 OSFP 双 MPO 与外部 Shuffle 展示独立，不把 `72×400G` 写成其原生端口形式。原生 800G OSFP → 双端口 144×400G 才是 Quad 的端口关系。
- **IB**：每台 CX-8 的 single-port 800G 使用 1 个 OSFP，不能 Node-Leaf/2；每 Tray 为 4×800G、4 Rail。Q3400 每对 800G 链按其实际端口/2 独立向上取模。上层模块分别按其 Leaf、Spine、Core 的实际每台上联除以 2 后取整，再乘实际数量。
- 在 112 柜 RoCE 中，模块为 32,640；在 7 SU IB 的两层中，普通计算模块为 20,160 = 8,064 主机侧 + 12,096 交换机端。UFM、FNM、Converged 光模块另计；禁止把普通计算模块量暗示为整项目总数。
- IB `source / destination` 计算发生在 `computeNetwork()` 和 `architecture.js` 的覆盖结果中，避免自动/手动覆盖又回到 `optics=totalLinks` 的旧假设。
- MPO 连接器数、模块数和线缆段数是三个字段。配抻级多模件映射、长度与极性深化仍需要专项施工确认，不能仅把图形称为完整采购 CBL。
- **>252 Spine 的两层 Quad**：`compute.leafSpineShuffleRequired = a.plane === 'quad' && computeTier === 'two' && compute.spines > 252`。RD Table 4 footnote a 在 33–64 SU / 504 Spine 要求 Shuffle，252（17–32 SU）无需该层。画布和链路属性据此标识，MPO 行保留原有 Leaf-Spine 条数，不因说明新增重复物料。

## 文档更新、交互与 SVG

- 图纸只包含 Root diagram 的结构化可编辑节点/关系，不需再依赖 RD 的静态图片。
- 提供原生全屏、页面内回退、Esc 退出、属性检查器、SU 选择、连线点击说明，以及可拖动节点。默认把线说明隐藏在属性检查器，不在图面堆放文字。
- 上传自定义 Design 时严格执行 schema，保持原 device count、port power、接口和介质，不作 NV RA 认证推断。
- SVG 由实际节点与结构化关系生成，可编辑后再导出，不是附加一张不可编辑的 RD 位图。代表卡片的坐标、平移与缩放可影响当前视图；重新生成 RD 布局时，仍按当前 profile、Plane、Tier 与 SU 的规则布局，不把代表卡片位置冒充各真实设备或实际端口的施工位置。
- RoCE / IB 使用各自的分层规则；大量同类设备用代表节点和缩略框保持可读性，需要逐台完整清单时用拓扑 JSON/SVG 或 BOM 明细表。 

## 验证

- `node tests/engine.test.js`、`node tests/custom-fabric.test.js`、`python3 tests/browser.test.py`、 `python3 tests/topology-browser.test.py`、`python3 tests/custom-designer.test.py`、`python3 tests/accessibility.test.py`、`python3 tests/rd-alignment.test.py`。
- 实际核对 RoCE 两层/三层、Dual 和 IB 两/三层布局、显示 device count、真实回跳选择和SVG导出，以及结点修改保存 revision 与实际应用 revision 一致。

注意：文档版次可能影响数量、允许的互联方式与介质说明。请以你提供的这两份文件为准，不套用旧资料或未经证实的型号、单位、端口或网络。页面输出是可编辑的概念设计与估算清单，不等同于 NVIDIA 的生产配置认证，也不代替逐设备施工分配审查。
