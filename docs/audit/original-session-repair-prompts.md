# 三个原会话的修复指令（直接复制）

日期：2026-11-23  
工作目录：`/Users/luyan/Desktop/TT/NetworkFamily`

## 使用方式

1. 每个原会话保持 **Standard + 启用智能体团队协作**，不要改成 Coding/PTC 来绕过 preset 限制。
2. 将下面相应的完整代码块发送到**对应的原有 Session**。
3. 让原会话自行读取最新文件、修改和运行验证。不同原会话不要修改对方文件。
4. 完成后把完成结果发回当前会话；lead 会用原 Session 新增消息和代码差异再次独立复验。

共同约束：

- 原始差异清单：`docs/audit/rd-bom-web-review-2026-11-23.md`；协作范围：`docs/audit/repair-assignments-2026-11-23.md`。
- 当前代码可能已有其他会话改动，**先重新读取**，不要整文件覆写，不要按旧描述假定仍是原版。
- 不要修改原审查报告。每个原会话只写指定的完成记录和测试证据。
- RD给的是links/ports而没有唯一模块采购配比时，保留“规划假设”标注，不冒充NVIDIA唯一官方配置或生产认证。
- 不启动替代DSH GUI/Web服务。项目既定的本地测试服务器和现有测试脚本可以使用。
- 任何修改后测试失败都要报告实际错误，不能仅调旧断言来制造绿灯。

---

## A. 发送到原文本：`session-2660e568-df68-43b1-a917-9eccf1fcf5bf`

```text
继续你在 NetworkFamily 的 BOM / 物料 / Excel 工作。请实际修复、运行验证并保存报告，不要只审查，不要把历史会话里的测试绿灯当成当前正确性。任务标识：ORIGINAL_TASK_BOM_2026_11_23。

工作目录：/Users/luyan/Desktop/TT/NetworkFamily
先读：docs/audit/rd-bom-web-review-2026-11-23.md 和 docs/audit/repair-assignments-2026-11-23.md。

写入范围仅：
- js/engine.js
- js/engine-ib.js
- js/architecture.js
- js/bom-document.js
- tests/engine.test.js、tests/documents.test.py、tests/generate_documents.js
- scripts/generate-rd-audit-workbooks.js、scripts/check-rd-export-recalculation.py
- 你新增的BOM专项测试、artifacts/repair/original/bom/**
不得修改 app.js、topology-*、layout-*、样式、index或其它会话的文件。需要Office时加载office/office-xlsx skill。

特别重要：另一个已经暂停的代理在 js/engine.js 留下了一个未完成的中间态。它不是你的原提交。请先检查当前代码，决定保留可证实的部分还是精确回退；不要把未完成件当成正确结果。参考 artifacts/repair/bom/baseline-scenarios.json 和 artifacts/repair/bom/baseline-engine-tests.txt。当前其他职责方不能再改上述文件。

按优先级完成：

1. IB三层计算网光学：
   - opticsBreakdown 同时覆盖 host、Leaf下行、Leaf上联、Leaf-Spine的Spine侧、Spine-Core的Spine上端、Core侧。
   - 每个设备独立ceil，不使用全网提前相除的均值。
   - switchOptics=leafDownOptics+leafUpOptics+spineOptics+spineUpOptics+coreOptics；optics=hostOptics+switchOptics。
   - 保持公开设计点链路数。288/576柜应为72,576/145,152个计算网物理模块，分别补回10,368/20,736个漏掉的Spine端。
   - 同时更新统计、BOM明细、Excel和给拓扑侧消费的公共helper，不能只改总KPI。

2. Converged光学和物理笼位：
   - 区分服务器端/交换机端、逻辑链路、物理模块和笼位，CI/HPS/Control/Border均需可追溯的segment×endpoint模型。
   - 当前默认RoCE CI每台79、IB CI每台80、HPS每台80个单口笼位，超过SN5610的64 OSFP。请依据现有双通道介质目录及RD约束建立一致的规划映射并显式标注假设；不能仅把所有光模块机械除以2。
   - 逐设备验证笼位限制，保留每端ceil与本地奇数余量；人工覆盖derive后也必须重新生成相同模型。
   - 给拓扑侧一个可复用输出/接口，不另造一套不同算法。

3. Shuffle：
   - 非Direct不能只按totalLinks及2×totalLinks重复把Leaf-Spine/Spine-SuperSpine计入Shuffle两侧。
   - 依据段语义修正普通MPO与Shuffle两段；Direct保持既有正确结果（112柜8,064条 Shuffle Cable + 16,384普通MPO）。

4. 输入与边界：
   - 显式appServerGroups=[]或qty=0不能偷偷恢复64台；RoCE/IB一致。
   - hpsLeaf=-9、computeLeaf=0、computeSpine=0等非法/不可用架构要返回结构化错误，不能负值变合法0、valid=true、Infinity或uncaught RangeError。
   - Common Core超容量（如224 RoCE 2,120/1,536）不能仍声称是已验证可采购/可实施方案。可以保留审查用计算，但必须明确非合规状态，不得伪造扩容。
   - HPS Table7的Max不能写成RA minimum；允许按参考容量预置，但与用户实际需求/最小可行配置分开表述，不擅自改成旧BOM的数量。
   - RoCE机架内SN2201_M/DC busbar与IB的SN2201分开。IB CorePod Leaf加入电源线统计。
   - Border/OOB介质、推导小SU和IB >16SU联系NVIDIA复核要准确披露；把RA自动控制的节点/服务器范围说明清楚，不能无源地向用户转嫁隐含服务器采购。

5. Excel / JSON / BOM文档：
   - 非设计点公式不能简单ROUNDUP后产生另一架构。允许输入IB 48: 引擎64柜、4SU、4,608GPU；IB 145: 288柜、18SU、20,736GPU；RoCE 449: 896柜、128SU、64,512GPU。生成后用真实Excel/LibreOffice重算也必须一致。
   - 自定义拓扑必须走独立custom文档模型，不再套NVIDIA/Spectrum-X来源，不产生NaN/undefined。公式必须有效，保留实际设备/介质/链路/计算依据。
   - app.js/ArchitectureSync由lead处理，不能跨界修改。

6. 做真实验证，不只检查字符串：
   - node tests/engine.test.js 及你新增的边界/不变量测试；现有失败要分辨实际回归和过期断言。
   - 98/182 SPX与144 XDR计算网样例保持对齐；IB两层已有正确量不得破坏。
   - 对生成工作簿实际调用office_recalculate，缓存值与公式结果均比较保存到证据文件。
   - 检查每个segment的双端模块、笼位、stats/BOM/导出及人工覆盖后的一致性。

完成后写 artifacts/repair/original/bom/completion.md：改动文件、实际修复值、公式和光学假设、执行的命令及退出码、真实重算产物路径、未完成边界。报告任何未验证问题，不能直接宣称NVIDIA生产认证。
```

## B. 发送到原会话：`session-1e52753f-9126-4d33-ab5a-2c2461a23e3b`

```text
继续你在 NetworkFamily 的拓扑呈现、物理设备、编辑事务和X6工作。请实际修复并验证，不只是审查。任务标识：ORIGINAL_TASK_TOPOLOGY_2026_11_23。

工作目录：/Users/luyan/Desktop/TT/NetworkFamily
先读：docs/audit/rd-bom-web-review-2026-11-23.md 与 docs/audit/repair-assignments-2026-11-23.md。

独占写入：
- js/topology-*.js、js/x6-*.js、js/architecture-editor.js
- js/custom-fabric.js、js/custom-designer.js、js/custom-renderer.js
- tests/topology-engine.test.js、tests/topology-browser.test.py、tests/custom-designer.test.py、tests/custom-fabric.test.js、tests/supervision-browser.test.py
- 新增的拓扑测试、artifacts/repair/original/topology/**
不得修改engine*.js、architecture.js、app.js、bom-document.js、layout-*、index/CSS。

另一个原会话2660正在统一计算引擎。它的公开helper应包含spineUpOptics等完整光学段；你可以读取并使用这些结构化输出，但不得改其文件或另建独立BOM。若遇到它尚未收尾的中间态，先做不依赖新字段的图/状态修复，测试时再读最新稳定接口。

必须解决：

1. 真实三层图：补齐HPS Spine、Control Spine及Common Core的实际节点。Leaf不能绕过它们直接连CI spine/common core；HPS/Control的Spine-Core段要来自真正的spine。IB的CorePod Leaf也要进入实体图。共享实体引用不能重复计设备/物料。
2. 单位语义：不能把“总链路/对端数量”误填为per-source。使用显式total/per-target或真实端点。57.6/0.5条物理链路、rack-leaf及CI/HPS/app-control的错误来源密度都要清除。GPU机柜速率区分RoCE与IB，不硬套一套常数。
3. 状态一致性：保存图后修改HPS、普通服务器组、项目输入等，完整且确定性的输入fingerprint不一致时必须rebase或明确拒绝。不能仍显示旧值却把graph.sourceRevision改成新revision。连续保存应幂等且不污染最后有效BOM。
4. 光学编辑：使用权威helper重新生成编辑后compute所有光学分解，确保compute、stats、BOM、JSON/CSV/XLSX一致；不能只修RoCE，不能只修总数。
5. 自定义设备：same model ID需比较完整规格，包括数据端口、管理、电源、接口等。有任何不兼容定义都拒绝，不能静默丢弃后者定义导致采购错误。自定义自环/介质错误的错误信息必须在当前可见模态框内，不能只写至其后方。
6. X6：实际交互图元支持Tab焦点、Enter/Space选择、正确的role/name/焦点样式；不得把axe零违规当作完整的键盘验收。
7. 当前custom-fabric存在旧文案精确断言与新模块名不同步（20/21）。修正为检查稳定介质ID/OPN及真实物理属性，保留必要展示文案约定，正常功能测试不得删除凑通过。
8. 增加三层关系、没有小数链路的组关系、连续保存/源冲突、IB光学分解、自定义全规格冲突、模态框错误和键盘操作回归，并运行现有拓扑/自定义浏览器测试。

完成后写 artifacts/repair/original/topology/completion.md：改动文件、图关系及事务语义、实际命令/退出码、截图或浏览器证据、仍存兼容性问题。不要扩展为全量RD认证，也不要修改原审查报告。
```

## C. 发送到原会话：`session-435db13f-7bda-437d-8337-565ccec19d14`

```text
继续你在 NetworkFamily 的页面、Rack/Data Hall工作流、布局状态和浏览器验证。请实际修复并验证，不只写设计建议。任务标识：ORIGINAL_TASK_RACK_UX_2026_11_23。

工作目录：/Users/luyan/Desktop/TT/NetworkFamily
先读：docs/audit/rd-bom-web-review-2026-11-23.md 和 docs/audit/repair-assignments-2026-11-23.md。

独占写入：
- js/layout-*.js、js/data-hall*.js、js/project-store.js、js/workspace-navigation.js
- index.html、styles.css、page-experience.css、rack-layout.css、js/page-experience.js
- tests/layout.test.js、tests/layout-browser.py、tests/page-experience.test.py、tests/accessibility.test.py
- 新增的Rack/UX测试、artifacts/repair/original/rack/**
不得修改app.js、engine*.js、topology-*、原审查报告。

请完成这些已复现的问题：

1. 设备集合先于排布：
   - 112 RoCE Eth Leaf 是76不是80；CI/HPS/Control Spine要真实落位。
   - 896 Common Core只有48个实体，不能ciCore+hpsCore重复；core总资产应为1,076而不是1,124；融合网Spine308个也不能漏。
   - OOB不能按每柜固定满载生成。Eth/SPX/设备先与源BOM数量闭合，再允许项目机柜密度。
   - Dual参考为16台/SPX柜，Quad为8台/柜；若选别的密度须标项目选择。

2. 源版本与保存：
   - 重新分只能使用当前选定的冻结sourceBomId的result，不能换用实时BOM后仍声称来自旧冻结源。禁止“源112柜、布局14柜却valid=true”以及RoCE源绑IB布局。
   - 项目保存前校验networkType、result input、revision/backbone与源内容fingerprint；代码变动不能仅凭存在同ID本地BOM就视为相同。
   - 保存失败必须保留dirty/draft，不能把非法未保存结果导出为正式版。

3. 机位、行与真实实例：
   - 不能在碰撞校验前自动重排position吞掉重复slot；rack ID须全布局唯一，不只是每行唯一。
   - Data Hall声明的Row及row.maxRacks要约束预排，不能自行生成数字Row却不与台账关联；896不能造72柜单行非法布局。
   - DataHallExcel导出再导入必须保留space.maxRacksPerRow=16，不能退回1；在Rows读取后计算缺失默认。
   - 实盘Cabinets/Components不能全部标custom再沿用只懂gpu/cdu的检查。请映射实际组件角色，或在无法与源BOM对账时明确阻断，不能把缺112 GPU的2柜场景当可用。

4. 功率、冷却与证据：
   - 所有参与容量计算的数值必须finite且满足物理范围；负功耗/NaN不能把总功耗变负仍valid=true。
   - Components功耗与PDU“供电能力”语义分开，不能把容量直接当设备需求或悄悄忽略组件功耗。
   - 冷却能力必须参与阻断/复核状态。0.001MW却默认valid=true不得继续。若真实液冷比例/CDU降额/冗余未知，明确“未核算”并阻止合格项目保存，不编造LRH参数。
   - JSON/表单/Excel三种Data Hall输入均需勘测人、日期、确认人及非template来源；草稿只能保持草稿，不能绕过正式证据门槛。Rows JSON格式错误在表单中可见，不抛无提示pageerror。

5. 安全：JSON导入到SVG的所有属性（特别data-rack-id等）都正确转义，并对ID做白名单。实际浏览器验证不会执行恶意 onfocus/onload，未触发只测字符串是不够的。

6. 导航与体验：
   - 修复“返回物理拓扑”无可见结果的工作区切换，修复重复的导出说明ID和includeOptics=true仍读“未纳入BOM”的状态。
   - 移动端提供可折叠次要输入和持续可见的结果入口，不满足于“没有横向溢出”。
   - lead已经在app.js提供BOMStudio.ensureXLSX():Promise，支持缓存和失败重试。可以移除index中的xlsx.full.min.js同步加载；在Data Hall XLSX.read之前await该接口并显示失败提示。不要修改app.js、不要假定X6已是lazy，保留原生离线导出。
   - 不要重写app.js/引擎/拓扑来绕过工作流缺口。

验收：扩展现有layout.test.js覆盖非GPU设备闭合、共享Core、重复slot/跨行ID、冻结源配对、invalid finite数值、Excel往返/实盘柜、冷却情况。再跑真实浏览器的保存/重生成/返回、非法输入显示、JSON→SVG恶意fixture与移动/ARIA验证。保存截图和输出JSON，既有测试失败须如实报告。

完成后写 artifacts/repair/original/rack/completion.md：改动文件、实际数值、命令与退出码、截图/安全证据、尚未覆盖的工程限制。不要改app.js，也不要把机柜参考参数说成NVIDIA认证值。
```

---

## 完成后的二次复验（由当前 lead 执行）

1. 检查三个原会话新增的真实消息，确认身份和指令来源，不用新子代理完成情况代替旧会话。
2. 按当前文件重新审查修改范围，特别是光学接口、图事务、保存源和XLSX，不直接信任自报结果。
3. 复算原始BOM、IB 288/576、CI/HPS笼位、RoCE224 Common Core、Direct/非Direct Shuffle、零值与非法输入。
4. 实际生成并重算非设计点Excel和自定义工作簿。
5. 进行测试：引擎、自定义图、修改保存revision冲突、X6键盘、浏览器、Rack布局、Data Hall Excel往返、恶意JSON/SVG，以及源指纹/快照一致性。
6. 报告通过的修复、仍然失败的事项及必须由现场/NVIDIA决定的工程未知量。没有原会话变更和复验证据，不宣称全部完成。
