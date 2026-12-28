# Part 2：项目持久化与 Rack Layout 协作计划

## 已完成的能力

- 顶层为 **Network Family → 项目开始 → 规划设计**，**BOM Studio** 与 **Rack 布局**并列；最新导航与输入约束见[项目结构协作协议](project-architecture-v2.md)。
- 布局必须先选择冻结 BOM 版本，再填写符合规范的 Data Hall，然后才生成机柜图。不可变源 BOM 和实际机房分开绑定到布局项目上。
- 从 `sourceBomId`、`generatorRevision` 和 `dataHall` 生成机柜预排，不会以 BOM Studio 可变编辑状态覆盖已选源或取代 Data Hall 输入。
- 清晰缩略图：HAC 前后两行、各类型机柜色块、Core Pod 与存储区；可直接点击选择并将机柜拖动到其他行。
- 详细 rack layout：实际机房长宽、行/列、成员数量、电功率、U 位和来源可编辑，支持撤销/重做、SVG 与项目 JSON 导出。
- 保存为项目：保存独立 ID、网络 revision、人工覆盖、全部输入、机柜布局与校验结果；可选择已有项目恢复，也可以导出导入 JSON。
- 电源、机房尺寸和 U 位变化后即时校验，失败时明确显示错误并**阻止保存**。

## BOM 形态与初始落位分配

核心参考：NVIDIA Spectrum-X RD v3 Appendix F / Figures 34–37 / Table 16。

### RA较高层设计

1. **Quad HAC**：14个GB300 NVL72机柜，分成两行 7。Default 112 柜 = 8 HAC = 16 排。
2. **Dual HAC**：16个GB300 NVL72机柜，两行 8。InfiniBand 在引擎中对应的16柜物理分组保持相同处理。
3. 计算网络支持柜与 GPU 柜构成同一物理区域，同时考虑更低的链路时延、端口布线与设备密度。
4. Core Pod 集中上层交换机、Border Leaf 和共享存储/控制节点。
5. 风扇机柜采用风冷，GB300 液冷。每 HAC 设置 **4×1.3MW In-Row CDU（1+1）**，前后两排各配置支持单元。

### 本工具的默认规划项（可调整，不冒充RA标准）

|机柜类型|默认成员/容量|功率来源|
|---|---|---|
|GB300 NVL72|72 GPU / 柜|136 kW MaxP，121 kW MaxQ / 柜，参考 Table 16|
|Spectrum-X switch rack|按当前 Leaf 量平均配置，8 台/柜默认|8台=22kW，16台=44kW；单位设备最大 2.75kW|
|融合 Ethernets|每组两行支持柜，数量与职位受人工节点变化影响|Air-cooled，项目设定24kW|
|OOB / Management|两排管理、Spine 支持位|项目规划，12kW|
|HPS / 其他服务器|16台/柜，余数进入最后一柜|根据实际服务器规格需确认，默认是项目估算|
|Core Pod / Border|当前 Core + SP+2 Border组|项目规划24kW，需机房复核|
|CDU|每 HAC 4×1.3MW，1+1|来源 Appendix F，不计入IT输出|

> 当前工具提供的是概念性机柜级布局，不含厂商精确机柜深度、完整机架 U 位排布、专用供电回路图、消防/抗震及管路施工图，也不宣称布局已通过生产审批。

## 项目数据结构

Schema：`aolani.bom-rack-project/v1`。

```text
project
├─ id / name / createdAt / updatedAt
├─ networkType : 'roce' | 'ib'
├─ source
│  ├─ result : 完整的共享引擎与人工拓扑结果
│  ├─ revision
│  ├─ input
│  ├─ overrides
│  └─ architectureAuto
├─ layout
│  ├─ schema : 'aolani.rack-layout/v1'
│  ├─ backbone : 机柜需求骨架，从引擎产生，不从图中猜
│  ├─ settings : roomName, roomId, dimensions, aisles, sitePowerMw, ruin…
│  ├─ racks[] : id,label,type,member,power,ru,roomId,rowId,position,groupId,source
│  └─ status : errors,warnings,stats
├─ summary
└─ changeLog
```

在 sourceKey 未变的引擎更新下，不会随 BOM 导出或列表筛选就重置已经编辑的机柜落位。真实源输入或设备覆盖改变时，需要重新生成布局以反映新的机柜骨架。

## 双方边界

**架构呈现会话**：

- 保持现有物理拓扑与节点编辑权威。
- 只读该项目的源快照以渲染更详细的网络连接。
- 可以继续把一条链路、节点级 details 与该机柜视图联合起来展示，不必重新计算成员设备数量。
- 若参与纸面布局改进，可使用共享 `layout.geometry(scene)` 的坐标与对象信息。

**布局/BOM会话**：

- 负责机房输入、默认预排、机柜子分配、校验与项目存储。
- 在共享 `source` 存在时尊重节点数量，不向后兼容旧版本时随意覆写。
- 提供 **RackLayoutStudio.getHandoff()** 给架构呈现与采购人员复核，并包含源信息，不只是 SVG。

## 自动校验维度

1. 布局的 GB300 机柜数 = 架构机柜数。
2. GB300 总量 ×72 = GPU 数。
3. 每个 HAC 恰有4台 CDU 支持。
4. 行柜数不超过项目上限，超多后显示错误。
5. 机柜资源 U 位不能超过标准机柜高度。
6. Spectrum-X 每柜建议不超过8台；>16台/按2U限制时报告错误。
7. 行/列不得重叠，机柜不得超出房间边界。
8. 累计规划功率不能超过站点容量；>85%给出余量提醒。
9. 每 HAC GPU 分组与网络支持保持可审查。
10. 保存调用始终重新计算校验，没有旧 `status.valid` 绕过。

## 当前样例

- 112柜 RoCE：225个机柜（含32台 CDU、12个 Eth 柜与10个 OOB 柜按 RD 8台/柜密度，2个可扩展预留位）、20行（每 HAC 两行 + Core Pod/HPS/预留）、16.76MW概估，默认设计检查通过。
- 实际项目定义还应该在项目信息内输入真实空间、配电、冷却等数据。
- 机房尺寸不是 NVIDIA RA 的统一强制值，因此界面明确按项目输入编辑。

## 交付证据

- [默认缩略图](../../assets/rack-layout-overview.png)
- [RoCE Layout SVG](../../assets/BOM-GB300-roce-112racks-rack-layout.svg)
- [项目 JSON 交换样例](../../exchange/latest-rack-project.json)
