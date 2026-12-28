# Network Family：项目与 BOM/Rack 两部分协作

## 已调整的架构

```text
Network Family
  Project Start / 项目开始
    Project & Site
  Planning & Design / 规划设计
    BOM Studio
      源表单 -> 引擎 -> 网络拓扑 -> BOM 分类 / XLSX
      保存为 BOM 版本（不可变快照）
    Rack 布局
      选择冻结 BOM 版本
      实际 Data Hall 输入
      验证输入，生成预排
      缩略图 / 详细图编辑
      校验 / 保存项目
  后续阶段
    实施 / 验收 / 运维
```

关键点：BOM Studio 与 Rack 布局是**并列模块**，不是单个工具下层层嵌套的步骤。

## 三个数据对象

| 对象 | Schema | 授权者 | 说明 |
|---|---|---|---|
| 冻结 BOM 版本 | `aolani.bom-version/v1` | BOM Studio 与网络架构呈现会话 | 当前算得出的 BOM、输入、人工覆盖、关系与数量一次冻结。 |
| Data Hall | `aolani.data-hall/v1` | 用户/现场工程师或实际机房数据文件 | 实际机房身份、尺寸、每行柜数约束、机柜规格、可用电力和冷却、证据确认人。 |
| Rack 项目 | `aolani.bom-rack-project/v1` | 布局项目编辑与校验器 | `sourceBomId` + `dataHall` + editable layout。 |

## 事件流

1. BOM Studio 生成 BOM；确认需要落地的一版。
2. 点击左栏 **冻结 BOM 版本**。
3. 切换到顶层 **Rack 布局**，选择冻结 BOM 版本。
4. 在 **录入 Data Hall** 写实际站点、机房标识、空间、Rows（排）、机柜 U 位等数据，或导入 JSON。
5. 模板、缺测量/确认人、结构不合法时不得进入落位。
6. 模型按两输入进行预排；拖动属于位置操作，不修改源 BOM。
7. 对机房边界、RU、每行数量、GPU 与机柜总量、CDU、规划功率进行即时校验。
8. 通过检查后保存到项目库，支持 revision、SVG 和大 JSON 导出、导入。

## 字段与量纲

Data Hall 的基层字段配置见 [schema.json](../data-hall/schema.json)。`widthMm` / `depthMm` 使用毫米，电力与冷却使用 MW，机柜高度使用 U。每行有独立 `id`、`maxRacks`、`zone`、`status`，而不是只有一个总体房间尺寸和统一柜位上限。

用户必须提供实际名称、站点、机房 ID 和 Rows 定义。还必须有 data/确认人与 measuring person。

## 从已保存项目打开

上层 **项目** workspace 展示项目阶段与布局件列表。已保存项目必须包括 `sourceBomId` 和 `dataHall`，返回后不是反推当前 BOM，而是读取冻结结果并保存 pairing。

## 参考合理性声明

预排依据 RA Appendix F / Figures 34–37 和 Table 16：Quad HAC 14、Dual HAC 16、风冷网络柜、液冷 GPU 和每 HAC 四台 1.3 MW CDU（1+1）。机房长宽、制冷/配电和实际柜数容量以用户输入的 Data Hall 为准，不是 RA 为所有项目提供的固定实施数字。

这是概念规划入图，不是施工图；必须另外经过厂家和现场对设备尺寸、电路、消防、抗震、管路和专业机架图复核。
