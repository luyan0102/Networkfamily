# HGX B300 NVL8 · RD Profile 与 BOM 边界

实现日期：2026-11-24。本文说明独立 B300 计算与物料口径；**不是把 GB300 机柜换成一个标签或比例**。

## 官方来源

| 网络 | 本地 RD | 文档 ID / 版本说明 |
|---|---|---|
| RoCE / Spectrum-X | [NCP RD HGX B300 NVL8 with SpectrumX version2](<../Source/NCP RD HGX B300 NVL8 with SpectrumX version2_无水印.pdf>) | `NVIS138-NCPRA-B300`；文件名标 version2，**正文页脚没有 v2 版号或正式发布日期** |
| InfiniBand | [HGX B300 Systems with InfiniBand v4.1](<../Source/NVIDIA Cloud Partner Reference Design - HGX B300 Systems with InfiniBand-v4.1_无水印.pdf>) | `RD-12520-001-V4.1`；Document History 标 November 2026 |

逐页文本核查：[Spectrum-X 提取](../research/b300-roce-rd.txt)、[InfiniBand 提取](../research/b300-ib-rd.txt)。

## 页面使用

左侧 **项目 / 集群名称 → 计算平台 → HGX B300 NVL8**，再选择 **RoCE · Spectrum-X** 或 **InfiniBand · Quantum-3**。

- 默认 RoCE 为 **128 HGX 节点 / 1,024 GPU，64 节点/SU、四平面、两层**。
- 默认 IB 为 **144 HGX 节点 / 1,152 GPU，72 节点/SU、两层**。
- `racks` 只是旧 DOM 和旧接口名称。B300 **唯一权威规模字段为 `input.servers`**，引擎删除输入的 `input.racks`，不会从机柜倒推 GPU。
- Rail-grouped / rail-isolated 为 RoCE 选项。推荐 SU 是 Dual 32 / Quad 64 节点；Rail-isolated 是 Dual 64 / Quad 128 节点。
- 液冷 8 / 风冷 4 节点/柜是 RoCE 参考布局密度，**不是网络或机柜采购公式**。IB RD 未给固定密度，`arch.racks=null`，不以猜测填满机柜。
- 各模式分别记忆输入，切换平台/技术不会把 GB300 的 112 柜误当 112 个 B300 节点。
- B300 计算图是 **RD 只读快照**；不会套用 GB300 人工架构覆盖、保存草稿或 Rack 落位算法。冻结 Rack 布局按钮在 B300 下明确禁用；现有 GB300 落位项目不受影响。

## RoCE 计算与端口（≠ GB300 公式）

每个 HGX B300 节点 8 GPU + 8 ConnectX-8 OSFP + 1 BF3240 DPU。按节点 `N`：

| 架构 | Leaf / Spine / Core | 每段表值（400G 等效） |
|---|---|---|
| Two-Tier Dual | `N/4` Leaf、`N/8` Spine | `16N` |
| Two-Tier Quad | `N/4` Leaf、`N/8` Spine | `16N` |
| Three-Tier Quad | `N/4` Leaf、`N/4` Spine、`N/8` SuperSpine | `16N` |

原生端口必须分开：

- Dual：每 GPU 每 Plane **400G**，原生链路等于表值；一个 CX-8 OSFP 的两个 MPO 各对应一个 Plane 的 400G。
- Quad：每 GPU 每 Plane **200G=2×100G lane**，原生 200G 端口数为表值 **×2**；每个 CX-8 OSFP 的两个 MPO 合计八条 100G lane。
- 节点侧模块恒为 `8N`。交换侧条件式容量映射为 Dual `ceil(native links / 2)`，Quad `ceil(native 200G / 4)`，按每台独立向上取整。
- RoCE RD 只定义 **DR4 ≤500m**，没有固定收发器 SKU/OPN，不能借用 GB300 的 MMS OPN 冒充 B300 指定采购件。
- Two-Tier Quad 从 **2,048 节点（16,384 GPU）**起，除 Node–Leaf Shuffle 外还需要 **Leaf–Spine Shuffle**；RD 未给统一附加组件采购数量，保持深化待定。
- 三层表为 8,192 / 16,384 节点两个公开设计点；Rail-isolated Figure 32 与正文的 8K/16K 上限冲突必须显式复核。

### 结构化拓扑画法（2026-11-24 修复）

此前“全局 Leaf/Spine Pool + 一张 SU 卡”的表现抹去了 B300 必需的 Rail Group / Plane / SG 关系，并按 NVL72 思路错误套用 SU。现在严格按上述两个原生 RD：

- **RoCE 两层**：展开 **Plane 1 + 4 个 Rail Group**。GPU 接入的两种模式不再写成通用的“每 GPU 一条路”：recommended grouped 为 **1 Leaf / 节点 2 GPU**（每 RG 合并相邻两枚 Rails）；rail-isolated 为 **1 Leaf / 节点 1 GPU**。默认 128 节点 / 2 SU / 4 Plane 时，图面是 SU-1 上每个 RG 一张 Leaf 卡，源总量仍为 32 Leaf / 16 Spine。
- **RoCE 三层**：显示 SuperSpine/Cores，并按 **SG=8 SUs、每个 RG 的 SLG=8 Leaf+8 Spine** 组织。SU 选择器映射至对应 SU Group，而不是把 SU 与整个 4K GPU 组混同。
- **IB 两层**：按 **8 个 rail group / SU**，同-index HCA/GPU 对应同轨 Leaf；不是 RoCE 的 Plane 分组。
- **IB 三层**：按 **SG=4 SUs、288 节点、每 rail-group 4 Leaf+4 Spine** 与四个 Core Groups 展开。
- Quad 达 **2,048 节点**的额外 Leaf–Spine Shuffle 在图上单独出现；其他段不把“必须 Shuffle”错套。
- 原生连接表述采用 CX-8 的 OSFP / 100G lanes。GPU 与 CX-8 是 PCIe 关联，**不是 NVLink = GPU-to-Leaf optical fabric**。

融合网独立于 Compute Plane：

- 每 64 节点 block 两台 CI Leaf；节点链路 `2N`，采用 BF3240 的 2×400G。
- Two-Tier 最大 1,024 节点，Three-Tier 使用 256 节点 SU Group；共享 Spine/Core 只计一次。
- 三层示例 `CI Leaf-Spine=256×组数`，`CI Spine-Core=64×组数`，不遗漏四个独立 Core Group 的总链路。
- HPS 的表格最小 Leaf、48/64 上联、三层 HPS Spine 比例及每 Server 端口按明确标签区分 RD 与项目规划，**不是用户采购 HPS 服务器的强制数量**。

## InfiniBand 计算与端口

- 每节点 8 GPU / 8 单端口 CX-8 HCA；一 SU=72 节点=576 GPU。
- 两层最大 18 SU；三层为 36 / 72 SU。`Leaf=8SU`。
- 两层 Spine 必须查表：1/2/4/8/16/18 SU → 4/8/18/36/72/72。不能统一写成 `4SU`。
- 三层 `Spine=8SU`、`Core=4SU`，Link 总量等于 GPU/HCA 数。
- 光模块来自表10：
  - CX-8 节点侧 **`980-9IAU0-00XM00`**，1.6T 2×DR4、RHS，一个 CX-8 独占一个模块，不按模块总速率改成双端口 HCA。
  - Q3400 交换侧 **`980-9IAH1-00XM00`**，1.6T 2×DR4、IHS，按每台 `ceil(links/devices/2)` 计算。
- 支持 `Q3400-RA`（风冷/AC）与 `Q3401-RD`（DC），IB 的 CI/HPS/Control 仍坚持 **Ethernet SN5610**，不随 Q3400 选型改动。
- Table 2 的 `Link Count (400G)` 表头与正文/硬件 **800G XDR** 冲突。结果保存表头差异说明，技术推导用 800G，不静默改写原文。
- Table 7 的 HPS “Max 400G links per leaf”字段不与每 Leaf 64 下联混读；全 Fabric 总数采用 `18×SU` 与 `16×SU`（36 SU→648/576，72 SU→1296/1152）。
- 每 UFM Pair 为 2 Appliance + 4 NM + 4 NS400 + 4 FNM MPO，以及独立 Cat6A 管理线；均遵守光学/线缆范围开关。

## 未自动伪造为“RD 精确 BOM”的部分

1. **机柜/机房数据**：B300 IB 的节点/机柜固定换算不存在；RoCE 密度仅是参考，Rack Layout 当前仅支持 GB300。
2. **OOB**：RoCE 遵循 64 节点/row、3–4 Compute Leaf + 2 Fabric Leaf。当前简化采用 3+2 基础容量规划。IB 288 节点/12 Leaf 的分组与样例图保持明确区分。Spine/Core 数量、100G/400G 光学及 PDU/CDU 等按 assumption 或 N 未知输出，不声称抄完整 Figure。
3. **Control**：正文 5 节点/tenant + 8 provider 是样例策略，不是唯一采购义务；不与 Appendix E 的 2 BCM + 2 Slurm + 可选 3 K8s 混用。小规模取整、每节点 2×400G 及上联分配为项目假设。
4. **线缆**：逻辑链路、OSFP/MPO、模块、光纤段和 Shuffle 总成不是同一数量。线缆 OPN、极性、长度、分支与现场布线必须 AVL/项目复核；Link Calc 不使用 GB300 的机柜比例和版本号。
5. **非标点/超范围**：允许生成标记 `reviewRequired` 的工程 BOM；非标 SU 容量/步进只作为项目推导，不把保守容量估算冒充公开设计点。

## 验证

```bash
node tests/engine-b300.test.js  # RD 设计点、光学、规则与来源
node tests/b300-export.test.js   # 原生 XLSX / CSV / JSON / 拓扑、分类合计
node tests/b300-topology.test.js # 画布原生链路和只读、兼容 GB300/custom
python3 tests/b300-browser.test.py # 页面与真实下载、输入记忆、来源
```

样例工作簿：

- [RoCE · 128 节点（中文）](../assets/BOM-B300-roce-128nodes.xlsx)
- [RoCE · 128 nodes (English)](../assets/BOM-B300-roce-128nodes-en.xlsx)
- [InfiniBand · 144 节点（中文）](../assets/BOM-B300-ib-144nodes.xlsx)
- [InfiniBand · 144 nodes (English)](../assets/BOM-B300-ib-144nodes-en.xlsx)
