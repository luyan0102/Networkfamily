# HGX B300 NVL8 集成验收记录

日期：2026-11-24

## 已完成

- 平台与网络二维输入：GB300 / B300 × Spectrum-X / InfiniBand；自定义设计独立入口不使用 RD 推导。
- B300 使用 `input.servers`，每个 HGX 节点 8 GPU。RoCE rail-grouped/isolated、液冷/风冷参考密度以及两/三层设计点独立实现，无 GB300 数量覆盖。
- RoCE 保留 400G 等效数量与 Dual 400G / Quad 200G 原生端口差别；包含 2,048 节点起的 Leaf–Spine Shuffle 提示和深化边界。
- IB 72 节点/SU，Q3400-RA 与 Q3401-RD 可选；Converged 以太网固定 SN5610，不与计算 Q 系列混淆。
- Compute 光模块由标准端点独立推导，光学与线缆各自受 BOM 范围开关控制；Q3400 电源线归入 M7，不重复计交换机。
- RD 与自定义拓扑 profile、草稿键、恢复输入完整隔离；GB300 `roce` / `ib` 及自定义 `custom` 键保持兼容。
- B300 图为只读。页面上不沿用 GB300 编辑保存/人工架构覆盖、托盘与整柜模型。
- 输出为节点 BOM + 网络 BOM，包含真实下载的 CSV、XLSX（Summary/BOM/Link Calc/Calc/Inputs）和 JSON；Summary 记录正确 RD 文档 ID、范围以及不可混淆的来源性质。
- 机柜布局专项仍只支持 GB300。IB `arch.racks=null`，在 OEM/设施输入缺失时不臆算采购机柜数；RoCE 的冷量密度只作规划参考。

权威依据：`NVIS138-NCPRA-B300`（本地文件名标 version2，正文页脚没有明确 v2 标识）与 `RD-12520-001-V4.1`。更详细规则见 [B300 RD Profile](../b300-rd-profile.md)。

## 实测通过

| 范围 | 记录 |
|---|---|
| `tests/engine.test.js` | 25/25 原有 GB300 引擎用例通过 |
| `tests/engine-b300.test.js` | 50/50 B300 设计点、输入、光学与环境判断通过 |
| `tests/b300-topology.test.js` | 8/8 画布、原生链路、只读与兼容边界通过 |
| `tests/b300-export.test.js` | 47/47 真实 XLSX、CSV、JSON、分类合计、profile 隔离通过 |
| `tests/b300-browser.test.py` | 35/35 页面输入、视图、真实下载、定制往返通过，无 JavaScript 运行时错误 |
| `tests/custom-designer.test.py` | 41/41 自定义画布与 BOM 回归通过 |
| `tests/sidebar-custom-entry.test.py` | 30/30 自定义唯一入口及切换通过 |
| `tests/shared-app-contract.test.py` | 共享源码、导出及 lazy Excel 组件契约通过 |
| `tests/page-experience.test.py` | 12/12 页面呈现通过 |
| 其余 | materials 40 断言、custom-fabric 21、topology-engine/chassis、source-optics 均通过；`js/*.js` 全部通过 `node --check`；`node scripts/check-doc-consistency.mjs` 通过 |

样例：[RoCE 128 节点](../assets/BOM-B300-roce-128nodes.xlsx)、[RoCE English](../assets/BOM-B300-roce-128nodes-en.xlsx)、[IB 144 节点](../assets/BOM-B300-ib-144nodes.xlsx)、[IB English](../assets/BOM-B300-ib-144nodes-en.xlsx)。四份样例均用 `office_render` 或 openpyxl 复核结构、来源、数值类型与物料分类。RoCE 工作簿另经 `office_recalculate` 验证可重新计算并保留节点与 RD 字段。

## 不应误读为“已由 RD 直接给出的值”

- B300 **没有统一的每柜服务器数或完整通用线缆采购清单**。RoCE 密度只属布局参考；IB 密度必须由 OEM/设施确认。
- OOB、HPS、管理节点、上联/光学的部分分配仍是明确标记的项目规划，PDU/CDU 等保持 N 未知；不把部分分组按整组采购的近似当成 RD 原值。
- RoCE 光学只有 DR4、OSFP、MPO 与 lane 结构，未确定唯一 OPN。IB Table 10 的 OPN 不等于通用线缆 BOM；OPN、长度、极性、长度/库存和 AVL 仍须项目采购闭合。
- IB Table 2 的 400G 表头与正文 800G XDR 端口矛盾明确披露；HPS “per leaf” 列名与整 Fabric 总数按原始表值及冲突说明分别处理。
- 超出公开表档或部分分组的工程 BOM 继续标 `reviewRequired`，不经过 NVIDIA / OEM / 采购 AVL 复核不应作为生产采购包。

## 独立旧用例差异（不属于 B300 计算路径）

本轮发现的下列三处 **GB300 旧测试与当前 GB300 引擎行为分歧**，未为了通过测试而改写其产品逻辑或隐藏告警。它们在进入 B300 工作前就已随 GB300 的容量扩容、非标规模扩展等改动出现，需在 GB300 专项中单独处理：

1. `tests/browser.test.py:111` 仍断言 IB 输入 1,792 柜应被 UI 钳到 576，而现有 UI / 引擎的公开边界外工程输入处理已不再钳住该数。
2. `tests/accessibility.test.py` 等待 `#ptInvalidNotice` 的旧超额输入，在当前容量扩展后可保留有效工程 BOM，原固定 scenario 不再产生该提示。
3. `tests/layout.test.js:57`：896 柜 RoCE 旧期望 `coreSwitch=1,076`，当前结果为 **1,100**；24 台差值对应 GB300 shared-common-core 的容量扩容。需要对应 RD、Core Group 容量及 Rack 计数共同复核，不能用“每个平台比例缩放”代替判断。

上述三项未阻断 B300 独立引擎、页面、原生导出和自定义拓扑验收，且不应当在最终采购说明中省略其各自需要复核的性质。
