# OOB Core 与 Border Leaf 的跨域连接

## 选择的接口与物料

此次按实际选择的OSFP方案处理。Border Leaf保留为SN4700 / QSFP-DD，Border侧需要转换适配器，不把端侧原生接口误写成直接OSFP：

| 角色/零件 | 数量 | 说明 |
|---|---:|---|
| OOB-Core端光模块 MMS4X00-NM-T | 4个 | 2×OOB-Core × 2条完整400G链路，OOB-Core侧每条配1个OSFP模块，OPN `980-9I30G-F4NM00` |
| Border Leaf侧同型号模块 | 4个 | 2×SN4700 × 2条400G链路。Border侧使用同一个800G OSFP型号，通过适配器转QSFP-DD，不使用通用的`400G OSFP/QSFP-DD`表述 |
| EOLO-8HG-PCT-A | 4个 | 每条400G链路在Border Leaf侧使用1个 **800G OSFP→QSFP-DD** 适配器，和模块分开列示、单独核价 |
| MPO-12/APC单模光纤 | 4条 | 每个400G直连链路一根完整单模光纤，与两端光模块配对，不按照两端模块数量翻倍计数 |

这几条按4条完整400G互连计算，不把800G双通道模块硬拆成额外两条400G采购链路。两端光模块数量仍按原来的OOB域内分配，归到 `OOB Core ↔ Border Leaf` 组，不与OOB Leaf的分支光缆、LC配线面板或Spine-Core内部400G链路重复计算。

连接元数据 `moduleRateGbps=800`、`logicalRateGbps=400` 和 `linksPerModule=2` 保持在各自的 lineSpec 中。线缆只做400G直接连接，按用户确认列入MPO-12/APC单模光纤组。EOLO适配器只做OSFP→QSFP-DD封装转换，**不额外计入光模块总量**。

## 兼容性与报价

供应商文档 `Source/EOLO-8HG-PCT-A V1.a.pdf` 明确列出800G OSFP-to-QSFP-DD适配能力。它只能支持转换器作为方案入口，**不能用来替代特定MMS4X00-NM-T+SN4700或module/firmware/光纤距离、功耗及接头/极性调试**。这些认证仍按厂商AVL与工程验证，不称为NVIDIA或厂家原生组合保证。

这批组合的价格按源价点名目核实：8个模块 × USD1,320 + 4个EOLO适配器 × USD170 = **11,240 USD**（对应4条跨域链路）。线缆不明确厂家、OPN或长度时只列数量，不编造其采购单价。

## 验证内容

`tests/oob-core-border.test.js` 对RoCE和IB均检查：4+4 OSFP模块、4适配器、4根MPO-12/APC光纤、各自PN和逻辑速率，以及11,240 USD组内带价金额。RoCE和IB原有光模块总量基线保持为41054、28010，新的适配器并不按光模块加入其中。

查看连接请参考 [OOB骨干与Border连接说明](docs/oob-core-border.md)。
