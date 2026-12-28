# RA 符合性审计：超出 / 背离 NV RD 的地方（2026-11-23 20:55）

**判据：** NV RD 是最高要求。BOM、网络架构、页面里的信息与逻辑都**不得超出 RA 范围**；RA 没给的，必须标成项目假设并可见披露；RA 给的，数量/层级/归属必须一致。

**方法：** 逐条把 BOM 行、架构数字、页面分组与 `research/roce-rd.txt`、`research/ib-rd.txt` 对照；凡 `tag:'doc'` 的项必须有 RD 表/图/附录引用，凡 RA 未给的项必须 `assumption` 并在 basis 写明。

---

## 1. 结论

当前默认 112 柜 RoCE：**15 项标 `doc`、29 项 `assumption`、9 项 `derived`、4 项 `input`、4 项 `tbd`**。
其中 **4 项把 RA 之外的采购标成了 `doc`（越界标注）**，**3 处数量在 RA 中不存在却写成推导结果**，**1 处按 RD 表上限当作采购下限（零服务器仍买整套网络）**。182 柜 13 blocks 外推已正确 `valid:false` + warning，属合规但 BOM 仍出采购行，需再标注。

---

## 2. A 类：RA 没有给，却标成 `doc`（必须先修）

| # | BOM 行 | 现 tag | RA 事实 | 应改为 |
|---|---|---|---|---|
| A1 | `Border Leaf - 互联网（SN4700）` | `doc` | `roce-rd.txt:604`：“exit switches are **external to the NCP Reference Design** and can be selected by the NCP” | `assumption`，basis 写明“NCP 选型，RA 不指定” |
| A2 | `SN4700 OOB for OOB` | `doc` | RoCE 文本中**检索不到 “OOB for OOB”**（`grep -in "OOB for OOB" research/roce-rd.txt` 空） | `assumption` |
| A3 | `SN4700 OOB Border Leaf` | `doc` | 同上，OOB 边界由 NCP 决定，RA 未给台数 | `assumption` |
| A4 | `2×2 Shuffle 组件/总成`（basis「9 对托盘 × 2」） | `doc` | `roce-rd.txt:368` 只说 Quad-Plane “via an **external** shuffling layer”，未给托盘对数/型号 | `assumption`，或 `derived` 并在 basis 写清推导链（数量来自哪张图/哪条假设） |

> 注意 A1 与 `Border Leaf - 专线（SN5610）`（已是 `assumption`）互相矛盾：同类外部设备，一个 doc 一个 assumption。

## 3. B 类：数量在 RA 中不存在（要么改数，要么降级披露）

| # | 项 | 现标注 | 问题 | 处理 |
|---|---|---|---|---|
| B1 | `Border Leaf-Spine 400G 链路（2 组 × 6.4T）`，即 2×16×400G | `derived` | RA 只说明 exit 外部可选，**没有 16×400G/组 这个数**；`derived` 会让人以为来自 RD 表 | 改 `assumption`，页面/Excel 同步写明“项目假设，RA 未给” |
| B2 | `400G DR4（OOB Spine/Core/Border）` 40 条链路 / 80 只 | `derived` | RA 给 OOB 架构（2×SN4700/SU、Core Pod 冗余等），**未给 40 条 400G** 这一具体数 | 同上；或把 40 的推导写进 basis（当前只写“2 × 40 条 400G 链路”，来源不明） |
| B3 | **零服务器仍买整套 HPS/Control 网络**：`hpsServers:0, appServerGroups:[{qty:0}]` → `hpsLeaf 8`、HPS 上联光学 512、`cpLeaf 4` | `doc`（HPS Leaf 8）/`assumption` | RD Table 8/10 的 HPS Leaf 是**该 fabric 有服务器时的规模**，`Leafs (Max)` 是最大值列，不是“零服务器也买 8 台”的下限。这直接背离输入 | 二选一：① 按实际服务器数生成（0 台 → 0 交换机/0 光学）；② 保留为“容量预留”，单列 `reserved` 行、**不采购光学**、页面标“预留不采购” |
| B4 | 182 柜 → 13 blocks 三层，`ciCore 12` 仍出采购行 | `doc`/`derived` | RD Table 9/10 的公开最小设计点是 **16 blocks**；13 blocks 是线性外推（warning 已有，`valid:false` 已正确） | BOM 行加 `extrapolated` 标记，Excel/JSON 首屏标“非公开设计点、需 NVIDIA 复核”，禁止按已验证口径引用 |

## 4. C 类：页面 / 文档措辞超出 RA

| # | 位置 | 问题 | 处理 |
|---|---|---|---|
| C1 | 物理拓扑分组与 aria（OOB、Border 分组标注为 RA 数量） | 与 A1–A3 的 tag 不一致，页面看起来像 RA 给的 | 与 tag 联动：`assumption` 项在分组标签加“项目假设”角标 |
| C2 | `docs/physical-topology-v1.md`、`README.md` 中 OOB/Border 数字 | 写成 RD 规定 | 改为“RA 架构 + 项目假设数量”，并给 RA 引用 |
| C3 | 页面已有免责声明（`app.js:1116`：“不替代 NVIDIA 官方配置报价…”） | 方向正确，但**不足以区分单行**；用户仍会以为 Border/OOB for OOB 是 RA | 保留全局声明，另加**行级** `doc/assumption` 角标与筛选 |

## 5. 根因

1. **`doc` 的定义没有被强制**：现在 `doc` 约等于“我能指到一张表/一句话”，但那张表可能是外部范围（border）或示意图（shuffle），于是越界项混进 RA 口径。
2. **RD 表的“Max/最小”被当成采购下限**：HPS `Leafs (Max)` 被用作最小台数，导致零服务器仍采购 8 台 leaf + 512 只上联光学。
3. **外部范围被建模进 NCP BOM**：border、firewall、OOB for OOB、shuffle 属 NCP/现场选择，却以 RA 语气出现在 BOM 与页面。
4. **外推点缺少门禁**：182 柜已 `valid:false`，但 BOM 行仍按 RA 口径外发，没有 `extrapolated` 标记。

---

## 6. 任务拆分（下发执行会话）

| ID | 任务 | 文件 | 验收 |
|---|---|---|---|
| **R1** | 标签纠偏：A1–A4 改 `assumption`；`doc` 只允许引用 `Table N / Figure N / Appendix X` 且 basis 不得含“项目/假设/样例/可选” | `js/engine.js`、`js/engine-ib.js` | 新增测试：所有 `tag==='doc'` 行 basis 必须匹配 `/Table \d+\|Figure \d+\|Appendix [A-Z]/`；A1–A4 全为 `assumption` |
| **R2** | 零服务器不采购：`hpsServers:0` → `hpsLeaf 0`、HPS 光学 0；或改 `reserved` 行且光学为 0；Control 同理 | `js/engine.js`、`js/architecture.js`、`js/engine-ib.js` | 测试：0 台输入时 HPS/Control 交换机与光学均为 0（或 reserved 且光学 0）；112 柜默认值不变 |
| **R3** | 外推门禁：blocks < 16 或 racks 非公开设计点 → `reviewRequired=true` + BOM 行 `extrapolated` + 导出首屏标注 | `js/engine.js`、`js/bom-document.js` | 182 柜结果含 `reviewRequired`、含 `extrapolated` 标记、Excel Summary 首屏可见 |
| **R4** | 外部范围披露：B1/B2 的 40 条 400G、16×400G/组 改 `assumption` 并写来源/假设；页面与 Excel 同步 | `js/engine.js`、`js/bom-document.js` | 行 tag 为 assumption；basis 说明“RA 未给”；Excel 同文案 |
| **R5** | 页面/文档措辞：C1–C3，假设项加角标，`docs/**` 与 `README.md` 数字与措辞改“RA + 项目假设” | `js/app.js`、`js/topology-engine.js`、`js/x6-fabric.js`、`README.md`、`docs/**` | 页面分组标签含“项目假设”；文档不再把外部项写成 RD 规定 |
| **R6** | RA 符合性回归：扫全 BOM，输出 `doc/assumption/derived/input/tbd` 清单与 RA 引用覆盖率，作为门禁 | 新增 `scripts/check-ra-conformance.mjs` | 默认 112 柜：`doc` 项 100% 有 RA 引用；assumption 项 100% 有披露文案；报告入 `artifacts/audit-2026-11-23/` |

**依赖：** R1/R2/R4 在 `engine*.js`，与 T1–T7（拓扑/落位）不冲突但同属 BOM 口径，建议 **先 R1–R2 再 R3–R6**，R6 最后做门禁。

**基线不得回退：** RoCE 112 = `40,980 / 61 行`（R2 只影响 0 台输入，默认 64 台不变）；`scripts/lead-verify.py` 21/21。

---

## 7. 追加：IB 侧同类问题（2026-11-23 21:05，lead 续查）

IB 默认 112 柜：**28 项 `doc`、28 项 `assumption`、6 项 `derived`**。同一条根因在 IB 更明显。

### A5 · `NVIDIA Spectrum SN5610 HPS Leaf` 把 RD 的 `Leafs (Max)` 当采购下限

- basis 原文：`max(RA 最小 8, ceil(128/64) = 2) = 8`，tag `doc`。
- RD 事实：`research/ib-rd.txt:863` 表头写的是 **`Leafs (Max)`**，表体 288 柜=16、576 柜=32（`:865–866`）。这是“最多可接多少”，不是“必须有 8 台”。
- 后果：零 HPS 服务器仍买 8 台 HPS Leaf（与 B3 同一错误，RoCE/IB 都有）。
- 处理：与 B3 同一修法（按实际服务器数，或改 `reserved` 且光学为 0），并把 basis 改成 `Leafs (Max) 上限值，本项目按 N 台服务器收敛`。

### A6 · `IB 控制面 / 数据湖节点（RA 预留）152 台` 是自造公式，且引用错章节

- 行：`S3 · assumption · ceil(5 × 112 / 4 + 12) = 152；RD §Converged Control`。
- RD 事实：**Appendix F（管理节点，`:1787–1800`）给的是逐项明确台数**：
  - `2x BCM nodes with HA`（`:1793`）
  - `2x Slurm Login nodes`（`:1794`）
  - `3x K8s control plane nodes (optional)`（`:1795`）
  - `2x UFM appliances（HA）per cluster`（`:1798`）
  - `3x NMX-M nodes（HA）per cluster`，每增 18K GPU 加 1 台（`:1799–1800`）
- 问题：① 引用的是 §Converged Control（讲链路），不是 Appendix F；② 152 与 Appendix F 的逐项台数对不上；③ `BCM / Slurm Login / K8s / NMX-M` **在 BOM 里根本没有行**（当前 S 行只有 GPU、HPS、普通服务器、控制面/数据湖 152、端口汇总）。
- 处理：按 Appendix F 建行（BCM×2、Slurm Login×2、K8s×3 标 optional、UFM×2 已有、NMX-M×3 + 每 18K GPU 递增），tag `doc` 且引用 Appendix F；152 要么拆解成上述真实型号，要么作为“控制面规模估算”另立一行并说清不是 Appendix F 台数。

### A7 · `border` / `oob` 类在 IB 与 RoCE 同源，同样越界

IB 的 `Border Leaf - 互联网（SN4700）` 也标 `doc`；RD `ib-rd.txt` 同 RoCE 口径（exit 属 NCP 外部）。与 A1 一并修。

### 任务追加

| ID | 任务 | 文件 | 验收 |
|---|---|---|---|
| **R7** | HPS Leaf 按实际服务器数收敛（RoCE+IB 同修），basis 改为 `Leafs (Max)` 语义 | `js/engine.js`、`js/engine-ib.js` | 0 台 HPS → 0 台 HPS Leaf / 0 光学；64 台默认值不变 |
| **R8** | IB 管理节点按 Appendix F 建行（BCM×2 / Slurm Login×2 / K8s×3可选 / UFM×2 / NMX-M×3+18K递增），引用 Appendix F；152 行拆解或改名 | `js/engine-ib.js`、`js/bom-document.js` | 每行 tag `doc` + Appendix F 引用；`serverCount` 含这些节点；152 与拆解后数量关系写清 |
| **R9** | IB border 文案与 tag 同 A1/A5 修法 | `js/engine-ib.js` | 同 A1 验收 |

> 注意 R8 会改 `serverCount` 与 S 行数量，属口径变更：必须同步 `tests/engine.test.js` 的推导与 `README` 服务器行数说明，并保留 112 柜 RoCE 40,980/61 行基线不动。

### A8 · 拓扑连边标签一律挂「（RA）」，把推导/假设也说成 RA

`js/topology-engine.js:61–67` 给**所有**连边 label 加了 `（RA）`（`Tray → Leaf（RA）`、`HPS → Leaf（RA）`、`HPS → Leaf→Spine（RA）`、`Control → Spine（RA）`…）。但：

- `hps-to-leaf` 现在按实际服务器数收敛（R7 之后不再是 RD 表值）；
- `hps-spine`/`control-core` 属三层派生关系；
- `ci-border-*` 是 NCP 外部选型（A1）。

页面上却统一写成 “RA”，等于把假设抬成 RA。**要求**：按行 tag 显示后缀 —— `doc` → `（RA Table N）`；`derived` → `（推导）`；`assumption` → `（项目假设）`；`input` → `（输入）`。

### 任务追加

| ID | 任务 | 文件 | 验收 |
|---|---|---|---|
| **R10** | 拓扑连边/节点标签按 tag 显示 `（RA Table N）/（推导）/（项目假设）/（输入）`；`RA 样例 2 台` 这类 sub 必须能指到 Table/Figure，否则改 `（项目假设）` | `js/topology-engine.js`、`js/app.js` | 抽查 5 条边：RA 段带表号、假设段带“项目假设”；页面不再出现无表号的“（RA）” |
