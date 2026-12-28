# 独立扫描：当前修订中必须修复的数学和关联问题

## 已确认的合理修正

IB 默认 112 rack 的主机端 8,064 只有一个有效的读法来自 adapter/cage：

- 7个SU：2,016 compute nodes，每 compute node 四张 single-port CX‑8。
- 每个 SuperNIC 实际带有 OSFP cage；不能让两个适配器共用一枚插笼。
- 所选 `980-9IAU0-00XM00` 在 IB Table11是适用于 CX‑8 的2×DR4 1.6T OSFP，支持 DR/500m。它是选择项，不是全系唯一可用品，不能用 "唯一" 语义。

因此计算网络 **16,128 links** 和 **20,160 optics** 并不矛盾：

```
Host:              2016 × 4 = 8064
Leaf down:         112 × ceil(72 / 2) = 4032
Leaf up:           112 × ceil(72 / 2) = 4032
Spine:              72 × ceil(112 / 2) = 4032
Switch subtotal:   12096
Total optics:      20160
```

`tests/engine.test.js` 当前 25/25 通过；`tests/topology-engine.test.js` 的16,128光学断言过期并已失败，但该更新必须在物理模型及输出一致后才视为完成。

## P0：IB Optical by endpoint / cage 运算反推每 Leaf 时必须取整

### 复现（128台自定义计算 Leaf）

每 leaf 的 node-leaf link: `8064 / 128 = 63`。

- 当前 `js/architecture.js` `ceil(c.trayLeafLinks / 2)` result = **4032** leaf down optics。
- 实际按 device： `128 × ceil(63 / 2)` = **4096**。

每条链路有两个物理收发器；一个笼子由一台设备上的两个逻辑port共同使用，但哪个倒出去未满足的整组应当在**每设备取整**后再汇总。当前人工项下学期 leaf Down少64，故 switchOptics 13248 而应到 13312。

### 必须修复

1. `deriveCompute()` 应与自动 `engine-ib.computeNetwork()`使用同一 per‑leaf rounding helper；
2. 计算 down/up/spine/core 时，每个设备分别ceil，不要以总计代替 devices；
3. 覆盖后必须是 `stats total optical rows` 同时一致。

**Gate:** no-op保存与 `computeLeaf=128` 都通过 per device 算法。

## P0：OOB Core Pod SN2201 role 被人工流程遗漏

最新 unchanged物理拓扑回传时，同 conformance baseline measurements：

| 位置 | optic100 | 光学总量 |
| ---|---:|---:|
| `BOMEngineIB.calculate()` | 212 | 31,442 |
| `TopologyEngine.buildResult()` | 196 | 31,426 |

同时 `oob.switchCount` 由 299 掉到 295。

`engine-ib.oobNetwork()` 有 `coreLeaf = 4 + 2 × floor(rows / 8)`，7 rows 时 = 4。

而 `architecture.deriveOob()` 在 `leafTotal` 中只使用 `inRackTor + suMgmtLeaf + oobForOobLeaf`，没有引入 IB 的 Core Pod Leaf。等同于后一条路径少4台 SN2201，连带每 leaf 两条联线与两侧的4个模块共差 16 optics。

### 必须修复

- 保留相同 RA `coreLeaf` 数量；
- InRack TOR / Row OOB leaf / CorePod leaf的概念不可换式混用；
- 明确返回`coreLeaf`（或`corePodLeaf`）字段，OOB BOM row中列出该角色与数量，不要只把它悄悄折进总量里；
- unchanged 拓扑重新计算应保留所有原始 OOB 角色和物理数量。

## 材料 line 解释仍过时

`MMS4X00 twin-port 1.6T OSFP（Q3400 / IHS...）` 的 basis 写出 `(trayLeafLinks +2×leafUplink +2×spineCore)/2`，是整体除二而非各Device ceil；默认112 racks时结果恰好相同，会掩盖人工128 leaf的少64个Leaf下行模块。需要把BOM明细的数学解释改成各 actual设备逐一ceil并和`` `engine-ib.computeNetwork()` `architecture.deriveCompute` 的根本规则保持一致，不能只修主数值连续补交售后参数却保留 Total÷2 看似一致的说明。

## 保存 / Source revision：已由独立 reviewer 具体复现三类缺陷

- `save()` 将 `applied.revision`写回，但保存不等于幂等：RoCE改变SN5600 Leaf=272/edge=50第二次保存会使总模块从41924增加45620。
- 任意readonly node的override都被”手动`graph.nodes.forEach`“纳入graph.baseResult架构覆盖，可生成低capacity HPS-Control设备选型。
- 取消rebuild草稿后允许旧source按旧 hps server quantity写入，推翻新的当前输入；应在**提交前**的origin conflict边界拒绝或显式rebase。进度已经记录在exchange/audit-status.json。

## 文档不一致（已证实）

- README与 `docs/nv-ra-audit.md` 还有旧16,128 /4,032 host optical足以误导；
- `docs/rd-alignment.md` 写新 20,160的主机侧 8064。
- 最新高清X6 Primary Rail / SLG 关系相对之前的伪 end‑to‑end连线已改善，不应该后退到依照spines[rail] 匹配会员的已知错误做法。
- 9 份原生工作簿通过结构/公式ref检查，**这不等于内容 16,128,20,160 或 OOB 212 已经一致合规**。
