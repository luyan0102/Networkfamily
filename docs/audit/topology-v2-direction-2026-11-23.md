# 物理拓扑化简方向（2026-11-23 20:15）

用户方向：物理拓扑要像 NV RD 文档那样**归纳 + 汇聚**，不逐台罗列；东西向只画一个平面，其他平面折叠；删掉「经典 RA 总览」「逻辑简图」；不同型号交换机外观要不同；Internet Border 侧两台防火墙（飞塔假设）要画出来并进 BOM；示例 BOM 里的互联分配规则要存下来复用。

## 1. 已完成（本轮）

| 项 | 结果 |
|---|---|
| 删除「经典 RA 总览」 | 工具栏入口已移除（`#ptFlatLayout` 不再渲染）；内部渲染器保留给自动化回归，不再有用户入口 |
| 删除「逻辑简图」 | 工具栏入口已移除（`#legacyTopologyButton`）；`tests/topology-browser.test.py` 新增「两个入口必须不存在」断言 |
| 工具栏重命名 | 「三域视图」→「分组卡片」，「X6 图纸」→「物理图纸」，避免与已删除视图混淆 |
| 互联分配规则入库 | 新增 `scripts/extract-bom-templates.py` → `js/connection-templates.js` + `artifacts/rd-review/connection-templates.json`：从 98 / 182 Spectrum-X 与 144 InfiniBand 三份样例 BOM 逐行提取公式（如 `=E12*18*4`、`=63*4`、`=E20*64/2`）与数量，并算出每柜系数；`ConnectionTemplates.find({fabric, racks})` 选最近样例，`scale(template, racks)` 按比例复算 |

验证：`node tests/topology-browser.test.py` 16/16、`page-experience` 12/12、`accessibility` 通过。

## 2. 归纳 / 汇聚规则（部分实现：平面已折叠，SU/Leaf Pair/HAC 归组待做）

目标：一张图能读懂，细节可展开，不丢数量。

1. **东西向只画 Primary Plane 1**；Plane 2–4 收成一条折叠条：`Plane 2–4 · 同构 4 平面 · 每平面 N Spine / M Leaf / K 链路 · 已折叠`，点击展开。折叠条本身计入汇总数字，不新增硬件。
2. **机柜按 SU Group 归纳**：一组 7（Quad）/ 8（Dual）/ 16（IB）柜显示为一张卡，卡上写「7 柜 · 504 GPU · 136 kW」，展开才逐柜。
3. **Leaf Pair 成对**：每个 SU 的一对 Leaf 画成一张「Leaf Pair」卡，链路数按对汇总。
4. **收敛网按 HAC 行归纳**：每 HAC 的 Eth / OOB 支撑柜挂在该 HAC 卡下，不再单独排队成 26 行。
5. **OOB 折叠机架 TOR**：机架内 2×SN2201 不逐个画，收成「每柜 2×SN2201 · 共 224 台」。
6. 每张折叠卡右上角显示 `设备数 / 链路数 / 光模块数`，与 BOM 同源（读 `stats` 与 `converged.opticalModel`），可点击展开到单台。

验收：112 柜 RoCE 首屏可见节点 ≤ 12 个（现在 19 个 + 展开态上百个），且 `卡片内数字之和 === BOM 合计`。

## 3. 交换机外观按型号区分（待实现）

现在所有交换机共用同一套 240×148 机箱图，只靠颜色区分角色。改为按机型渲染（`js/x6-fabric.js` `deviceSvg`）：

| 型号 | 机箱 | 端口画法 | 电源 | 备注 |
|---|---|---|---|---|
| SN5610 | 2U，高 2 格 | 64×OSFP，4 列 ×16 | 4 | 双口 800G 模块，每笼 2×400G |
| SN5600 | 2U | 64×OSFP | 4 | 同上 |
| SN4700 | 1U | 32×QSFP-DD 单排 | 2 | Border / OOB Spine |
| SN2201 | 1U | 48×1G RJ45 分组 + 4×100G 上联 | 2 | 管理交换机，端口画法明显不同 |
| Q3400 | 4U | 72×OSFP，6 列 ×12 | 8 | IB 交换 |
| GB300 NVL72 | 整柜 | 现有柜式卡 | — | 不动 |

实现要点：机箱高度按 U 数比例（1U:2U:4U = 1:2:4 格），面板端口阵列按真实列数，电源模块数量按 catalog `powerCords`，型号角标颜色按域。`topology-catalog.js` 已有 `data.count/interface/powerCords`，直接驱动即可，不新造规格。

验收：同一张图里 SN5610 / SN4700 / SN2201 三者的卡片高度与端口阵列肉眼可区分，且 aria-label 仍含型号与端口规格。

## 4. 防火墙（待实现）

现状：BOM 里有 2 台 `Firewall（旁挂 Internet Border）`（tag `optional`）；拓扑里有单个 `firewall` 节点，但只连 OOB for OOB，没连 Internet Border。

要求：
1. **拓扑**：Internet Border 侧 2 台防火墙，**每台 Border Leaf 旁挂一台**：
   - 节点 `fw-1`、`fw-2`（`kind:'appliance'`，Fortinet 假设，非交换机外观）；
   - 连边 `border-internet#1 ↔ fw-1`、`border-internet#2 ↔ fw-2`，`kind:'attached'`（虚线、不占 OSFP 笼位预算、不计入交换端笼位校验）；
   - 保留现有 `oob-for-oob → firewall` 管理链路，改为连到 `fw-1/fw-2` 的 HA 管理口。
2. **BOM**：`Firewall` 行 tag 从 `optional` 改为 `assumption`，basis 写明「厂商示例 Fortinet（飞塔），RD 未指定型号；双机旁挂，非 inline 串接」；补电源线与旁挂链路介质（10G/1G，按项目假设）。
3. **Excel/JSON**：同步出现该行与说明。

验收：拓扑节点含 2 台防火墙且分别与 2 台 Internet Border Leaf 相连、链路为 attached 且不进笼位预算；BOM/Excel 有 2 台防火墙行且 tag=assumption。

## 5. 示例 BOM 分配规则复用（已入库，待接入）

`js/connection-templates.js` 已提供：

```js
ConnectionTemplates.find({ fabric: 'spectrum-x', racks: 200 })   // → gb300-spx-182
ConnectionTemplates.scale(template, 224)                          // → 按每柜系数复算的明细
```

接入点：
- BOM 生成时若输入 shape（platform / fabric / GPU-per-rack）匹配样例，在 `item.basis` 追加 `命中样例 gb300-spx-182 · 公式 =E12*18*4 · 每柜 72`，做到可追溯；
- 拓扑保存/导出时把命中的模板 id 写进 `topology.graph.templateRef`；
- 不匹配时明确写「无同构样例，按引擎规则推导」，不得假装命中。

验收：98/182/144 三个规模的 BOM 行 basis 能指回对应样例与公式；224 柜等非样例规模写出「按样例系数缩放」并给出来源样例 id。

## 6. 实施顺序与文件归属

| 阶段 | 内容 | 文件 | 冲突风险 |
|---|---|---|---|
| A（已完成） | 删除两个视图入口、重命名切换、分配规则入库 | `js/topology-editor.js`、`tests/topology-browser.test.py`、`scripts/extract-bom-templates.py`、`js/connection-templates.js` | 无 |
| B | 归纳/折叠卡片 | `js/x6-fabric.js`、`js/topology-engine.js` | **与正在改 topology-engine 的会话冲突**，需它先交回 |
| C | 型号外观 | `js/x6-fabric.js`、`js/topology-catalog.js` | 低 |
| D | 防火墙节点/连边 + BOM 文案 | `js/topology-engine.js`、`js/engine.js`、`js/engine-ib.js`、`js/bom-document.js` | 与 B 同源，同批做 |
| E | 模板接入 basis / 导出 | `js/engine*.js`、`js/bom-document.js` | 同 D |
| F | 彻底删除遗留逻辑简图卡与 `#topoZoom`、`renderTopology` | `index.html`、`js/app.js`、`js/page-experience.js` | 低（当前仅隐藏，已无入口） |

> 当前 `js/topology-engine.js` 正被 `session-eb5c69ee` 修改（20:10 已有 110 行改动），B/D/E 必须等它交回后由我接管，避免互相覆盖。

---

## 7. 实施进度（2026-11-23 20:35）

| 项 | 状态 | 证据 |
|---|---|---|
| 删除「经典 RA 总览」「逻辑简图」入口 | ✅ | `tests/topology-browser.test.py` 断言两个选择器 count==0 |
| 其他平面折叠 | ✅ | `x6-fabric.js` `otherPlaneCards()` 改为单条 `planes-folded` 汇总条（`Plane 2–4 · 已折叠 3 个平面 · 合计 N Spine 同构，不新增硬件`），不再逐平面列卡 |
| 型号外观区分 | ✅ | `x6-fabric.js` `CHASSIS` 表 + `tests/chassis.test.js` 6 项：SN5610 2U/62px/4PSU、SN4700 1U/46px/2PSU、SN2201 1U RJ45 48 口、Q3400 4U/84px/8PSU、未知型号仍拒绝编造 |
| 防火墙 | ✅ | `topology-catalog.js` 加 `FORTINET-FW`（appliance）＋ `x6-fabric.js` FortiGate 1U 外观；`topology-engine.js` 改为 `fw-1`/`fw-2` 两个节点 + 两条 `kind:'attached'` 旁挂链路（1:1 对应 2 台 Internet Border Leaf）；BOM 两引擎 tag 由 `optional` → `assumption`，写明 Fortinet 示例、非 inline；`tests/topology-firewall.test.js` 5 项（含"旁挂不增加光学/不占笼位、保存前后 40,980 与 61 行不变"） |
| 样例分配规则入库 | ✅ 数据层 | `js/connection-templates.js`（98/182/144 三份样例，公式 + 每柜系数，`find`/`scale`） |
| 规则接入 basis/导出 | ⏳ 待做 | 见 HANDOFF-QUEUE Q4 |
| 全部旧视图代码彻底删除 | ⏳ 待做 | 见 HANDOFF-QUEUE Q5（当前仅无入口） |
| SU Group / Leaf Pair / HAC 行归组 | ⏳ 待做 | 见 Q1 剩余部分 |

`python3 -B scripts/lead-verify.py`：**21/21 门禁通过**（新增 chassis、topology-firewall 两道）。
