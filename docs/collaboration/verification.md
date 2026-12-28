# 联合验证记录

## 1. 单源协议与结构

- handoff schema：`aolani.network-architecture/handoff`，版本 1。
- RoCE / IB 两种网络类型都生成真实计算输入与 BOM 包。
- `revisionKey` 按 `<networkType>:<revision>` 生成，防止两种方案混合使用上一种模式的编号。
- 组合包带 `validation.valid`、`errors`、`architectureAuto`、`overrides`、`capacityChecks`、`warnings`，没有因为翻译/分类丢失状态或人工值。
- [RoCE handoff](../../exchange/latest-architecture-roce.json)、[IB handoff](../../exchange/latest-architecture-ib.json)、[RoCE BOM 包](../../exchange/latest-bom-package-roce.json)、[IB BOM 包](../../exchange/latest-bom-package-ib.json) 均可直接读取。

验证命令：

```bash
node scripts/sync-handoff.mjs
node scripts/check-handoff.mjs
```

联检输出通过：schema、revisionKey、有效状态、稳定材质 ID、数量汇总、呈现目标会话与权威对象约束。

## 2. 引擎与物料单元测试

- `node tests/engine.test.js`：**25/25 通过**。覆盖 IB 各设计点、RoCE Quad / Dual、UFM 配套、三层 Common Core、Direct Shuffle、人工拓扑级联和恢复。
- `node tests/materials.test.js`：**30/30 通过**。交换机/含 OSFP 的外壳、光模块、DAC/MPO、UFM 与服务器不被错误归类。
- `node tests/topology-engine.test.js` 的 RA Leaf-Spine 检查已通过。

这些测试直接基于当前引擎计算结果和实际物料数量，不把绘制示例或静态估计硬编码为 BOM 期望值。

## 3. 真实浏览器验证

- `file://` 页面可运行；检查脚本与资源无 `ERR_FILE_NOT_FOUND`。
- `BOMStudio.getHandoff()` 存在，返回 network-architecture-input、源输入、完整 `computeNetwork`、`convergedNetwork`、`oobNetwork`、容量检查和 revision。
- 导出菜单 **架构 JSON（共享）** 实际下载 `latest-architecture.json`，路径为 [浏览器实测快照](../../exchange/latest-browser-architecture.json)。
- 下载快照中的 `revision` 与页面当前计算一致；Leaf/Spine/HPS 数量匹配。不会因呈现刷新错误而替换为另一数量的架构。
- XLSX 与 CSV 的 `types`、物料数量、revision 与页面一致。表单、选择器、变量绑定和下载路径已回归。
- 呈现回调已隔离到异常告警，不让单个检查器中断共享对象或导出；异常在页面与日志里保留，不静默屏蔽。

## 4. 留给呈现会话的明确事项

本次以单源对象 / handoff 为边界，不重写对方的 renderer；当前页面加载与导出均通过。

`tests/topology-engine.test.js` 的“编辑节点数与链路数”总光学量断言仍有差异：期望 41924、实际 41956。它与本 BOM 会话的单源 handoff/协议校验不同，属于物理拓扑编辑模块的既有统计断言及源基数选择。已保留为独立审阅项，不修改结果迎合测试，也不宣称全部旧测试均通过。呈现会话可依据 [topology-engine.test.js](../../tests/topology-engine.test.js) 判断是否更新预期还是修正合并映射。

`docs/collaboration/README.md` 明确了布局、责任、交换文件、同域 revision 与验证接受条件，避免将旧版图与新 BOM 混用。

## 5. 文档及导航

- [协作与布局约定](README.md)
- [交换目录说明](../../exchange/README.md)
- 浏览器 API 中的 `getResult()`、`getForm()`、`getHandoff()` 与 `exportArchitectureJson()`。
- 示例脚本：[原子交换生成器](../../scripts/sync-handoff.mjs)、[结构校验器](../../scripts/check-handoff.mjs)。
