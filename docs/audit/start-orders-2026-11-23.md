# 立即开工指令（不是监控等待说明）

本文件就是工作指令，不是状态说明。请各目标会话立即读取并实际实施，**不要继续等待上级指令、仅轮询事件或处于就绪待命**。

## 1. BOM · `session-2660e568-df68-43b1-a917-9eccf1fcf5bf`

先读 [original-session-bom-start.json](../../exchange/original-session-bom-start.json) 和 [original-session-repair-prompts.md](original-session-repair-prompts.md) 的 BOM 包。

立即行动：
1. 写明 `artifacts/repair/original/bom/receipt.json`：目标Session、领取时间、当前审阅文件、准备实际修改的内容、依赖或阻塞、验证方式。
2. 从当前 `js/engine.js` 中间态开始，先让 IB 288/576 的光模块达到 **72,576 / 145,152**，补齐 Spine-Core 的 Spine 侧逐设备取模。
3. 统一 Converged 端点/模块/笼位模型，逐设备检查64 OSFP限制；同步做非法输入、0服务器语义、Common Core超容状态、HPS Max/Min语义、CorePod电源线和来源披露。
4. 保持 RoCE Box **48,640** 与 Direct **8,064 Shuffle Cable + 16,384普通MPO**；显式 `[]`/`qty=0` 在RoCE/IB均为0。
5. IB 48/145与RoCE 449的Excel实际重算必须与引擎一致；自定义无NVIDIA错源、NaN/undefined。
6. 完成 `artifacts/repair/original/bom/completion.md`，记录实际文件、数字、命令退出码、真实重算与剩余问题。

不要只读取/生成验收脚本就停止，不要变0合法、不要出现无捕获异常，不要把未验收中间态称为修复成果。只修改分配范围内代码和测试，不改 app.js/topology-*/layout-*/index/styles。

## 2. 拓扑 · `session-1e52753f-9126-4d33-ab5a-2c2461a23e3b`

先读 [original-session-topology-start.json](../../exchange/original-session-topology-start.json) 和原修复包。

立即行动：
1. 写明 `artifacts/repair/original/topology/receipt.json`：目标Session、领取时间、当前文件、准备实际修改的内容、依赖或阻塞、验证方式。
2. 建立真实 HPS Spine、Control Spine、Common Core 和 IB CorePod Leaf，修正连边。不得让 Leaf 绕过独立 Spine 直连共享 Core，不得生成57.6/0.5等伪物理链路。
3. 区分 total/per-source/per-target；严格处理保存后 HPS/服务器组变化，以完整输入 fingerprint 决定 rebase 或拒绝，不能重标旧 revision。
4. 使用BOM权威helper更新光学分解、stats/BOM/导出，不另造一套算法。
5. 自定义型号全规格冲突拦截、错误在可见模态框内、X6支持Tab/Enter/Space键盘选择。
6. 完成 `artifacts/repair/original/topology/completion.md`，记录真实图关系、revision/持久化、命令退出码、浏览器截图与剩余问题。

只修改 topology-*/x6-*/architecture-editor.js/custom-* 和相关测试，不改 engine*.js/app.js/layout-*。

## 3. Rack/UX · `session-435db13f-7bda-437d-8337-565ccec19d14`

你已经有设备集合、共享Core和布局回归的实际改动，不要重做，不要停在这些局部进展。

继续完成：
1. Row/Excel往返保持16、实盘Cabinets角色映射或明确阻断、冻结源和布局严格配对。
2. finite/非负功率、组件功耗与PDU容量、冷却认证/复核门禁、保存失败的draft/dirty语义。
3. 全部SVG属性安全转义并以真实浏览器恶意DOM/属性检查证明不可执行；返回导航、ARIA、导出说明ID和移动入口正确。
4. Data Hall导入读取前 `await BOMStudio.ensureXLSX()`，失败可见可重试，移除index里的同步 `xlsx.full.min.js`，不改app.js。
5. 完成 `artifacts/repair/original/rack/completion.md`，记录实际改动、测试命令退出码、浏览器截图/JSON、安全证据和剩余边界。

只修改layout-*/data-hall*/project-store/workspace-navigation/index/styles/page-experience和相应测试，不能改app.js/engine*/topology-*。

## 监督规则

- **回执不等于已开工，写文件不等于已验收。**lead还会继续核对实际修改、计算结果、浏览器和安全证据。
- 回执要列清依赖和具体阻塞；不能只报 ready / monitoring / listening。
- 没有完成 `completion.md` 或证据不齐，都不能宣称完成。lead将统一做 BOM/光学、非设计点 Excel、浏览器、布局、Data Hall、X6 与安全复验并返还剩余问题。
