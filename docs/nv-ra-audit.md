# NV RA 差异复核与修复记录

日期：2026-11-22　范围：GB300 NVL72 · Spectrum-X v3 与 Quantum-3 InfiniBand v5.1。

## 审查对象与方法

- 目标会话：`session-2660e568-df68-43b1-a917-9eccf1fcf5bf`；读取会话历史并整合其 RoCE / IB 与原生 XLSX 工作。
- Spectrum-X：`NVIS139-NCPRA-GB300 v3`，重点 Table 3–10、Figure 19–22、OOB / Shuffling / Multitenancy 章节。
- InfiniBand：`RD-12505-001-V5.1`，重点 Table 3、Table 5–7、Table 11–12、Appendix F/G；已提取文本见 [ib_source.txt](../ib_source.txt)。
- 参考采购样例：[182 柜 Spectrum-X BOM](<../Source/NCP_182_GB300_Aolani_MY v0.9 - Spectrum-X.xlsx>) 和 [144 柜 XDR BOM](<../Source/YCO_Aolani -144Rack-BomList-v0.4.xlsx>)。样例只用于佐证端口/物料口径，不能替代新版 RA。
- 检查方式：按设计点计算、设备/链路逐端复核、真实浏览器交互，以及原生 XLSX 结构检查与实际重算。

## 已修复的实质性差异

| 问题 | 原实现 | 修复与依据 |
|---|---|---|
| IB 光模块速率与数量 | 旧实现把单个 node-side twin-port 模块错误分给两张 NIC | 已按 adapter/pluggable cage 使用；112 柜为 ConnectX-8 侧 8,064，各选择对应 DR4/500m OSFP（RD Table 11）。交换机端按设备实际逻辑port cage向上取整，Q3400侧12,096，总20,160。112 柜 16,128 links不等于16,128 个物理模块。 |
| UFM 配套 | 泛化成一条 800G FNM 行，遗漏控制/OOB/HA 物料 | Appendix G：Q3400 侧 MMS4X00-NM 4 个、UFM 侧 NS400 4 个；FNM 光纤 4 条、10GBASE-T 2 个、N/S 控制 Cat6A 2 条、OOB/BMC Cat6A 4 条、DRBD 1 条。 |
| IB 服务器输入不起作用 | 普通服务器不改变 Control 容量，也缺其光模块；HPS 超额不扩 Leaf | RA 控制节点单独预留容量，普通服务器按组另加；支持服务器侧光模块和 1:2 / 1:4 分支。HPS Leaf = max(RA 最小值, ceil(实际 400G 端口 / 64))。 |
| 强制 IB 两层会向下截断 | 超过 144 柜可回到 9 SU | 超过两层公开上限时拒绝生成并提示改三层，不再静默缩小设计规模。 |
| RoCE 双端口模块全局取平均 | 计算网模块 = 全网链路数，漏掉 Quad Leaf 的 63 个等效端口余数 | 每设备、每段逐端 `ceil(local 400G links / 2)`；含 Leaf 下/上联、Spine 两侧与 SuperSpine 一侧。默认 112 柜为 **32,640**；14 柜 4,080；896 柜 **392,192**。节点侧与交换机侧拆行。 |
| Direct Shuffle 线缆重复 | 普通全网 MPO + 72 条 Shuffle Cable/柜 + 2×全网 Shuffle MPO | Direct 为 Tray→Leaf 直连，不用中间配线架；112 柜为 **8,064 Shuffle Cable + 16,384 普通 MPO = 24,448 条**，而不是合计 105,600 条。其他 Shuffle 模式仍标布线深化假设。 |
| RoCE 三层 HPS / Control 漏项 | 漏 HPS Spine、HPS Spine-Core、Control Spine-Core | 按 Table 10 与 Figure 19/20 补：16-block 样例 12 HPS Spine、576 HPS Spine-Core、8 Control Spine-Core。其他规模的比例推导必须标规划假设，不能冒充公开表格。 |
| IB 三层漏链路 + 共享 Core 重复 | 缺 HPS Spine-Core 与 Control Spine-Core；hpsCore 与 ciCore 重复计入 | Table 7 与 In-band Management 章节补齐；288 柜为 576 + 48 条。Common Core 只计一次，288 柜融合网设备计数由重复口径改为 270。 |
| RoCE OOB 分组/行末数量 | 固定 14 柜 HAC，误用 5+1 台行末 Leaf | Quad=14 柜、Dual=16 柜；每 HAC 7 行末 SN2201 + 2 SN4700；每柜 2 SN2201_M。Core Pod OOB Spine 对另计。 |
| OOB DAC 与模块双计 | 同批机架 TOR 上联同时计 DAC 和两端 100G 模块 | 短距 TOR 按 DAC 的规划选择，从 optical links 扣除；其余 Leaf 才计光模块。**DAC 不是 RA 强制介质**，仍需布线深化。 |
| 光模块统计与范围开关 | 漏 OOB 400G、Border；HPS 分支漏计；关闭线缆仍有部分电源线 | 按当前 BOM 范围完整汇总并统一范围开关，不把统计指标与清单相分离。 |
| 页面/导出状态与身份 | 可导出未提交旧值；IB profile 错标 Spectrum-X；页面与 CSV 行号不同 | 导出前同步提交，统一 revision、IB profile 和当前 BOM 视图；引擎生成稳定 `itemUid`；JSON 记录人工覆盖与容量检查。 |
| 中文 XLSX 的实际内容 | 语言代码被当成布尔值，明细型号/说明进入英文分支 | 显式传布尔语言标志；实际读取单元格断言中/英文文本，不只检查表头。 |

## 人工架构编辑边界

- 支持有明确语义的源输入和设备数量覆盖，不直接编辑 BOM 单元格。
- 覆盖先写入 `architectureOverrides`，同一引擎重算相关网络、统计、拓扑和导出；应用前显示 BOM 差值。
- 覆盖行使用 `manual` 来源，保留对应自动值；支持逐节点恢复以及按网络方案清除全部覆盖。
- 页面、CSV、XLSX、JSON 使用同一次计算结果，生成新的 design revision。
- 未实现无约束自由拖线/任意节点绘制；新增设备型号、速率和端口规则需要引擎白名单与计算来源，不能靠画布凭空生成。

## 仍需 NVIDIA / 工程深化确认的 UNKNOWN

1. **RoCE 三层共享 Common Core 端口预算**：Table 9 的 16-block CI 已经有 1,536 条 Spine-Core；Figure 19/20 再加 HPS、Control 与 Border，在 128×400G 逻辑端口口径下可能超过初始 Common Core。最新规则保留 `autoCiCore` 作为初始 RA 推导值，按四个 Core Group 为步进自动扩容，同时验证 128×400G 逻辑端口和 64 OSFP cages；扩容行明确标 `assumption` 并要求 NVIDIA 复核，不能据此宣称公开 RD 认证。
2. **OOB 介质与端口分配**：RA 只规定 100G 聚合及 100–400G Core/Spine 范围，没有完整的 DAC/光模块和 1:4 拆分 BOM。以当前双上联模型估算可能超过 SN4700 的物理端口数，必须深化上联分配、增加 Spine 或选用拆分方案。
3. **非公开设计点外推**：Quad 1 SU、Dual 小 SU、融合网 9–15 blocks、超大层级 HPS/Control 等只能标规划推导，不能当认证参考配置。
4. **共享 Spine 容量**：动态 HPS 扩容可能超过 128×400G 上限；编辑器显示容量告警，不会仅扩 Leaf 就宣称网络可实施。
5. **Border**：固定两组 6.4T 是项目规划，不是 RA 对 Every Scale 的固定采购物料。外部出口速率与数量需按带宽、租户和运营商条件选定。
6. **材料细节**：长度、极性、防火等级、准确 OPN、备用比例、价格/许可证与服务合同不在本工具自动决确定范围。

## 验证基线

- `node tests/engine.test.js`：25 项，含 IB Table 3 全设计点、RoCE 两层/三层逐端光学、Direct Shuffle、双模式 OOB、共享 Core 和人工级联更新。
- `python3 tests/browser.test.py`：16 项，运行于既有 `http://127.0.0.1:8765/` 与本机 Playwright；检查主图/放大图编辑、恢复、键盘、移动端、revision 和最新导出。
- `node tests/materials.test.js`：30 项分类断言，确保带 OSFP 的交换机、光模块、DAC/MPO 线缆、UFM 和服务器不串类。
- `node tests/generate_documents.js` + `python3 tests/documents.test.py`：6 份中英工作簿，校验真实 XLSX、公式引用、稳定 ID、人工覆盖与实际物料语言。
- RoCE / IB / 人工覆盖 IB 三份样例通过 `office_recalculate`，读取重算后的 SU、柜数、GPU、Leaf 与 Leaf-Spine 数值，与引擎一致；渲染检查了 Summary 和 BOM 版式。

- `python3 tests/accessibility.test.py`：本地 axe-core 4.14.1 检查四类视图，已修复标签、对比度、拓扑嵌套交互与键盘滚动问题；当前已知违规为 0，自动无法判断的对比度项目保留人工复核记录。

补充的官方工具调研、fflate 0.8.3 升级和 axe-core 应用记录见 [插件与工具评估](plugin-research.md)。

> 本修复让概念设计计算、交互和文档可追踪、可复核；不是 NVIDIA 认证或生产网实施方案签核。
