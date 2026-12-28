# NV BOM / Architecture supervision acceptance

`session-1e52753f-9126-4d33-ab5a-2c2461a23e3b` 当前仍在修正物理拓扑。完整验收要在当前回转完成后执行，不仅听其完成声明。

## 证据要求

必须同时满足：

1. 规格型式单第一部分与变体编码互一致（Topo Source → Builder → Validation → Final BOM → Xls / JSON）。
2. 真正渲染后的节点、link / endpoint、unit、Tag与 BOM 结果一致，不把预览设备或代表节点误计为采购数量。
3. specify各 profile / plane / tier 不被混图：RoCE Quad、Dual / IB Rail，Computer SuperSpine vs Converged Core / Query-for-t产地等不混用。
4. Display relation 数量 or 端点被真实标注为逻辑组关系时，不捏造逐设备连线 / rail position。
5. Source revision 和在应用侧生成后的 revision 关系明确、提交前 CUS check、有旧版本数据隔离。
6. 保存/加载对已编辑 RUs / placement 依照来源闭合；只在当前视图节点移动时不能改写 BOM equipment。

## 审查清单

| 维度 | 必须验证的 detail |
|---|---|
| Node identity | 19 逻辑节点 ≠ 19 台。对应 compute leaf/spine/rack提供共享端点，在展现与 BOM 中不混淆。CoreType separated，不可把 Converged Common Core 合并成 Compute Core。 |
| Group definitions | RoCE Quad: 16 leaf/SU, 7 rack/SU, 144×400G eq. RoCE Dual: 8 leaf/SU,36 up, no arbitrary three-tier. IB: 16 nodes per SU and appropriate 1.6T optics / UFM. |
| Optics | Source/target per-device rounding only; twin400 & XDR are distinct. Non-business management ports must not be added as data cages or data optics. |
| Link direction | Preserve actual `edge.source` and `edge.target`. Only draw representative named device unit when source has proof and label, not `Slice(4)` or representative-grid coincidence. |
| 已知 bug 监督轨迹 | Only legitimate group relation should draw once if a source-level promise lacks exact unit/lane mappings. `Rail(*4)` as member group cannot be viewed as evidence for four distinct numbered rail switches. |
| Revision and overrides | `sourceRevision` 不能在应用 revision 之前随意用一空值。人工覆写字段与修正后的 BOM 不能按旧值复用。父母应用的换版保持 FindByVar 意义明确。 |
| Persistence and imports | 有 sourceFilesを参照する freeze / load. Edits of counts and unit location must survive reload, not overwrite with default recalc. |
| Scope of media | Cable / optical Module / DAC / branded part numbers not double counted; transceiver as hardware yin parity correctly avoids 'double endpoints' overcount. |
| Presentation | Selected SU/group clone/sample doesn't affect total BOM. Frame / Clone marker explicit. Node positions separate semantic location from metadata changes. |

## 风险观察（已确认部分仍在干活）

- 代表 Spine 不能直接落到 `spines[rail]` 作为某个真 rail assigned unit: `front 4 only` + '第N-last' doesn't prove that unit was assigned.
- 仅对每 rail 的前两 Leaf 绘边与全部 SU Leaf count 矛盾。整组多对多关系优于推测的单-unit 接口。
- `graph.sourceRevision` 必须待应用返回新 revision 后才能对应 last commits. 自定义提交变体需要同等的代码或显式取证。
- Rack / CI / HPS `countMode: 'per-source'` 的来源却按目标 Leaf 平均总线。不能把这种平均 divisor 用成验证 renal RA port evidence。
- InfiniBand 不应与 Spectrum-X 套用同一层级或速率文案。Converged Common Core、Quantum Core 与 RoCE SuperSpine 必须分别说明，不可同义混用。

## 新增量化证据（正向进程，但引入的缺口需继续监督）

- IB / 112 柜的基础计算已被对方调整为：hostOptics **8064**、leafDown **4032**、leafUp **4032**、spine **4032**，合计 **20160**。这是**新的可疑计量变化**，不是已经验收正确的模块计数。旧的 16128 baseline 与新 20160 目前冲突，尚未由我方批准为事实。

根据 RD optical list/tier: **每 800G transceiver 不能盲目等同每 logical port 就独占一台**。`single-port ConnectX-8` 仅表示适配器接口；若 twin-port OSFP 的两个子通道实际作为逻辑 800G，另一个包含两DR4端点的封装如何满足实际组合，必须先给清楚的 SKU、lane、rate 分配。更不能由纯名称推断 1 个sw具体物料就被一个port独占。新增 `hostOptics = nodeLeafLinks` thus must be reviewed with source evidence, possibly rejected instead of adopted.
- `js/architecture.js` 中人工 `deriveCompute()` 仍保留 `trayLeafLinks / 2` 和其他端子统一除 2 的旧公式，尚与 `BOMEngineIB.computeNetwork()` 新结果不同。该问题会**在手动修改拓扑值后把已修好的数量覆盖回旧口径**，必须两边同时修复。
- 原英文 specs及图表上下文需要考据 `single-port ConnectX-8` 和 QSFP OSFP包封装，而不把一个node-leaf或多个fabric链数换算成同样的模块个数。UFM coupler继续散列而不是纳入 compute twins。

## 后续保证进项

下一次用正式测试结果控制，重点不是让测试显示绿灯，而是让原始参数与该证据一致。First, verify per-endpoint module sharing from actual data sheet; not replace test constant just because receiver revision moves the data to higher or lower values.

- 检查 official `twin port 2×DR4` subscribers 与 `single-port` CPU_ids是否会通过 1:2 breakout simple strategy。若 fact permits connector_interconnect sharing or two logical links served by one product package, primary optics should not be overwritten into full per-port count.
- `js/architecture.js` still manually recomputes `/2`午面 API equivalence; differentiate sie core and declass compute values are currently incompatible pending光 update。Checks first actual test attributes before modifying `topology-engine`regression expected fields.
- Web research unavailable on this instance; no external evidence invented. Basis must be the local RDA reference tables and NCP types explicitly tied to runtime outputs.

## OOB 与 GMO optics 独立差异

直接比较 `BOMEngineIB.calculate` 和 `TopologyEngine.buildResult`：

- compute optical totals 20160 相同 但 source-side模块被物理编辑路径拆分后既保留合法引用，也还附带 OOB="" percentage flagged concern。
- `oob.optics100` 是 **212** in engine vs **196** after physical editor build(): total **16 optics**差。
- `engine-ib.oobNetwork` 使用 `leafTotal = inRackTor + rowLeaf + coreLeaf`；在二进制 source 子流程 `deriveOob()` 使用 `inRackTor+suMgmtLeaf+oobForOobLeaf`,遗漏 IB `coreLeaf`。本例相当于 `leaf= 64-224+8+8=56 vs64`，从而 links=104 vs112，2optic per link→差16。需以源输出为特区 corner role，按 IB RA exact role统一，不要简单用 "light ob=minus"掩盖。

### Next gating assertions（待实现无偏验证）

1. default IB-112: calculate and `BOMArchitecture.apply` must use identical raw computed defaults + optics.
2. Edit compute leaf/specific SU → compute chips ports scale with both unique opt SKUs, not mix host model vs fabric model; can not fall back previous one blade gcps cache.
3. Endpoint source-target roles affect total only twice if physically paired as logic pending validation. Check pure traffic logical numbers cannot with doubling both ends cause three-dimensional counting inconsistency.
4. Family `200G lane eq` and `single-port` terminology must not silently substitute physical fibre map. Add baseline fixture with per-device rounding and shortfall supplier confirmed OPN.

## 现阶段量化证据

- 现有 engine type definitions `[rack-leaf]` 由 total `trayLeafLinks / c.leaves` 决定，而 `per-source` 字面不能直接解释为 rack 的physical iface count；QuickModelhash后检验设备端接与逻辑快照不能混淆。
- `app-control` 所需 `converged.requiredCpPorts / cpLeaf` 可为 RA reserved ports而非“用户输入每台服务器全部”：普通服务器端口 base_input ≠ 所有管理 base。Result profile 里没有记得区分 numerator 时，不得盲目通过累计穿透成长形状的推测来决定采购。
- `gpu-ci-leaf` 同理 DIV-based on `ciLeaf`，是用于 group allocation 而不是每GPU主机上的全部共享网口。这些 average per-source fragments需要追溯到quantity role入口，再委托 sourceDefinitions定稿。

- 默认 RoCE 112柜、Quad 两层：16 SU / 8,064 GPU；本组默认 16 Leaf（每 SU）和 4 Rail（每 SU）展开。
- 浏览器 DOM 中实际发现 `leaf-spine/rail-1-0` TO `rail-4-1`，每个 rail 只有 2 条 Leaf–Spine 映射，合计 **8 条**而**不是 16 条**，有清晰漏连。
- `Builder.grid(representative)` 只生成“前3台＋末1台”。不能读取这样生成的 spine 列表以为 Rail0–3 的角色已戒指数据化。
- Edge helper 应以后基于 Node.Group.shared opposite Quality 判定补偿或由数据源明确给到 provenance。优先保留 **Builder.wire()/relation() 组级多对多关系**，而不是向用户展示没有真实 port provenance 的一致性复制。
- 在对方完工状态前继续检测：每 Rail 出数 16 Leaf、四组不同 Profile 的图片含名以及布局不是图；考虑 `spine-super` 接于 Sources 上层不可漏端。凡 Rail model unit index 生成时必须明确是逻辑代表法 ≠ 原值。
