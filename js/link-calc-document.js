/* Link-level, endpoint-specific calculation sheet for NVIDIA RD and custom BOMs.
 * This is a read-only expansion of the BOM, never a second purchase total. */
(function (global) {
  'use strict';
  const C = (value, style, formula) => global.XLSXWriter.dataCell(value, style, formula);
  const S = global.XLSXWriter.NS;
  const fmt = (value) => value === null || value === undefined ? '—' : Number(value).toLocaleString('en-US');
  const isEn = (lang) => lang === 'en';
  const PLANNING = { zh: '规划假设（非 RD 唯一采购配比）', en: 'Planning assumption (not a unique RD ratio)' };
  const DRAFT = { zh: 'Source Draft 采购样例（非签核 AVL）', en: 'Source Draft procurement sample (not signed-off AVL)' };
  const RD = { zh: 'NV RD 公开规格 / 引擎公式', en: 'Published NV RD specification / engine formula' };

  function localName(item, en) {
    return en === 'en' ? ((item.en && item.en.model) || item.model) : item.model;
  }
  function localBasis(item, en) {
    return en === 'en' ? ((item.en && item.en.basis) || item.basis) : item.basis;
  }
  function opticalSource(item, en) {
    const spec = item.lineSpec || {};
    if (spec.reference) {
      const ref = spec.reference;
      return `${en === 'en' ? DRAFT.en : DRAFT.zh} · ${ref.file || spec.file || 'Source'} · ${ref.sheet || ''} ${ref.cell || (ref.row ? `row ${ref.row}` : '')}`;
    }
    return item.tag === 'doc' ? (en === 'en' ? RD.en : RD.zh) : (en === 'en' ? PLANNING.en : PLANNING.zh);
  }
  function opnText(item, en) {
    const spec = item.lineSpec || {};
    if (spec.opn) return `${spec.opn}${spec.mfgModel ? ` / ${spec.mfgModel}` : ''}`;
    return en === 'en' ? 'AVL / vendor confirmation' : 'AVL / 按厂商确认';
  }
  function formulaText(item, en) {
    const spec = item.lineSpec || {};
    return (en === 'en' && spec.calculationEn) || spec.formula || spec.calculation || localBasis(item, en);
  }
  function endpoint(item, en) {
    const spec = item.lineSpec || {};
    return `${spec.device || spec.deviceLabel || (en === 'en' ? 'Endpoint' : '端点')} / ${spec.endpoint || '—'}`;
  }
  function speed(spec) {
    if (spec.displayRate) return spec.displayRate;
    if (!spec.logicalRateGbps) return '—';
    return `${spec.moduleRateGbps || spec.logicalRateGbps}G module / ${spec.logicalRateGbps}G lane`;
  }

  function cableRule(result, entries, en) {
    const first = entries[0].lineSpec || {};
    const domain = first.domain || 'compute';
    const segment = first.segment;
    const cv = result.converged || {};
    const c = result.compute || {};
    const o = result.oob || {};
    const text = (first, second) => {
      // Accept either literal order so long mixed-language notes cannot leak
      // into the selected workbook language.
      const firstZh = /[\u4e00-\u9fff]/.test(first);
      const secondZh = /[\u4e00-\u9fff]/.test(second);
      const zh = firstZh ? first : second;
      const english = !secondZh ? second : first;
      return en === 'en' ? english : zh;
    };
    const rule = (model, qty, formula, source, note, countBasis) => ({ model, qty, formula, source, note, countBasis: countBasis || text('本段线缆单独计一次，不按两端模块数重复计算', 'Count this segment once; do not double it for the two optic ends'), opn: text('CUSTOMER-SUPPLIED / AVL；无统一厂家 OPN', 'CUSTOMER-SUPPLIED / AVL; no universal vendor OPN') });
    if (!result.input.includeCabling) return null;

    if (domain === 'compute') {
      const isIB = result.networkType === 'ib';
      const links = first.segmentLinks || 0;
      if (result.input.platform === 'b300') {
        if (isIB) {
          return rule('MPO-12/APC SMF（800G IB，项目长度与端接待定）', links,
            `${fmt(links)} 条原生 800G IB 链路段；光模块按两端分开计，线缆不翻倍`,
            `${PLANNING[en]} · B300 RD v4.1 Table 10 / p.17–18`,
            text('Table 10 specifies approved endpoint transceiver OPNs, not a universal cable BOM or length list. Node-leaf design limit differs from leaf-spine; Table 2 400G header conflicts with 800G prose and must stay visible for review.', 'Table 10 给出两端光模块参考料号，不是通用线缆数量/长度清单。节点-Leaf≤100m，Leaf-Spine≤500m；Table 2 的400G表头与800G正文差异保留复核。'));
        }
        if (segment === 'node-leaf' && result.compute.shuffleRequired && result.input.shuffleMode === 'direct') {
          return rule('HGX B300 Direct Multifiber Shuffle（2×2，项目结构化组件）', result.arch.servers * 8,
            `${fmt(result.arch.servers)} HGX 节点 × 8 CX-8 = ${fmt(result.arch.servers * 8)}（按节点对、每对两个block的规划归并）`,
            `${PLANNING[en]} · B300 RD §Shuffling Layer / Figures 30–32`,
            text('RD defines lane mapping and two blocks per node pair. Counts shown here are planning consolidation, not a supplier assembly OPN. GB300 tray/rack ratios are not used.', 'RD 定义 lane 映射与每节点对两个 block；此处按 CX-8 数量归并规划，不是供应商总成 OPN，不使用GB300托盘/机柜比例。'));
        }
        if (segment === 'node-leaf' && result.compute.shuffleRequired) {
          return rule('B300 Quad Multifiber Shuffle / Trunk（项目段数）', links,
            `${fmt(links)} 条原生200G端口对应规划光纤段；同一段不按400G等效值重复计数`,
            `${PLANNING[en]} · B300 RD p.13 / §Shuffling Layer`, PLANNING[en]);
        }
        return rule(result.compute.logicalRateGbps === 200 ? 'B300 Quad 200G MPO/Shuffle 段（规划）' : 'B300 Dual 400G MPO 直连段（规划）', links,
          `${fmt(links)} ${result.compute.logicalRateGbps}G native links × 1 planned cable segment`,
          `${PLANNING[en]} · B300 Spectrum-X RD DR4 ≤500m（无唯一线缆 OPN）`, PLANNING[en]);
      }
      if (segment === 'leaf-spine' && c.leafSpineShuffleRequired) {
        return rule('Leaf–Spine Shuffle / Multifiber Assembly（>252 Spine / 33–64 SU；非普通 MPO 主干）', links,
          `${fmt(links)} 条 Leaf-Spine 逻辑链路各自映射为 1 个规划配线段`,
          `${PLANNING[en]} · NV RD v3 Table 4 footnote a`,
          text('RD requires Leaf-Spine shuffle here, but does not define a universal cable OPN or a total procurement count. The shown quantity is a logical-lane allocation for review, not a confirmed MPO-12 purchase quantity.',
            'RD 在该规模要求 Leaf–Spine Shuffle，但没有给出通用线缆 OPN 或总采购条数。此处是按逻辑链路做的规划映射，不是已确定的 MPO-12 采购数量。'),
          text('Count this as shuffle mapping segments, not as ordinary MPO cable purchases.', '按 Shuffle 映射段展示，不按普通 MPO 线缆采购。'));
      }
      if (segment === 'node-leaf' && !isIB && c.shuffleRequired && result.input.shuffleMode === 'direct') {
        return rule('2×2 Direct Multifiber Shuffle Cable / Assembly（4 rail；非普通 MPO）', result.arch.racks * 72,
          `${result.arch.racks} racks × 18 trays × 4 rails × 1 assembly = ${fmt(result.arch.racks * 72)}`,
          `${DRAFT[en]} · NV RD §Shuffling Layer / Figure 25/28`,
          text('Trace-side module MPO and direct shuffle assembly are not counted as ordinary MPO patch cords. Exact supplier assembly definition and length remain AVL items.', '节点侧模块与普通 MPO 分开；Direct Shuffle 不重复计普通跳线。准确供应商总成、长度由 AVL 确认。'));
      }
      if (segment === 'node-leaf' && !isIB && c.shuffleRequired) {
        return rule('MPO-12/APC ↔ MPO-12/APC，1310nm SMF OS2（Shuffle 两侧）', links * 2,
          `2 sides × ${fmt(links)} logical links = ${fmt(links * 2)}`, `${DRAFT[en]} · 项目 Shuffle 方案`,
          text('Non-direct shuffle uses two cable segments. Exact patch panel and polarity design is TBD.', '非 Direct Shuffle 按两侧线段估算；配线架、极性和长度需深化。'));
      }
      if (segment === 'node-leaf' && isIB) {
        return rule('MPO-12/APC ↔ MPO-12/APC，1310nm SMF OS2（800G XDR，RA ≤100m）', links,
          `${fmt(links)} × 1 cable / 800G link = ${fmt(links)}`, `${RD[en]} · v5.1 Table 11 / p.19`,
          text('100m is the link design limit, not a universal purchasing length. FR4/2km is an alternative only after approved design.', '100m 是链路设计上限，不是统一采购长度；选用 FR4/2km 必须另行确认。'));
      }
      return rule('MPO-12/APC ↔ MPO-12/APC，1310nm SMF OS2', links,
        `${fmt(links)} × 1 cable / logical link = ${fmt(links)}`,
        `${isIB ? RD[en] + ' · v5.1 p.19 / Table 11' : DRAFT[en] + ' · NV RD p.40 DR4/500m'}`,
        isIB && segment !== 'node-leaf' ? text('Leaf-Spine / Spine-Core are limited to 500m by the current DR4 plan; actual rack-route length is TBD.', 'Leaf-Spine / Spine-Core 当前 DR4 方案上限 500m；实际长度按机柜路由确认。') : text('500m is a maximum transceiver/cable family capability, not a universal length.', '500m 是最大能力，不代表全部按 500m 采购。'));
    }

    if (domain === 'ci') {
      const links = first.segmentLinks || 0;
      return rule('MPO-12/APC ↔ MPO-12/APC，1310nm SMF OS2（CI 400G）', links,
        `${fmt(links)} × 1 cable / 400G link = ${fmt(links)}`, `${result.input.platform === 'b300' ? PLANNING[en] + ' · B300 BF3240 / SN5610' : `${DRAFT[en]} · YCO144 rows 47–48 / NV RD logical counts`}`,
        text('BF3240 side uses QSFP112; switch side cage sharing follows the Link Calc rows. Exact OPN/length remains AVL.', 'BF3240 侧为 QSFP112；交换侧共享笼位按本页端点公式。准确 OPN 和长度需 AVL。'));
    }
    if (domain === 'hps') {
      if (segment === 'server-leaf') {
        const qty = cv.hpsLeafPorts || 0;
        return rule(cv.hpsBreakouts ? 'MPO-12 + 1:2 MPO 分支套件（400G→2×200G）' : 'MPO-12/APC ↔ MPO-12/APC SMF（HPS 400G）', qty,
          `${fmt(qty)} 400G-equivalent Leaf downlinks × 1 = ${fmt(qty)}`, `${PLANNING[en]}${result.input.platform === 'b300' ? ' · B300 HPS / AVL review' : ' · Source YCO144 HPS rows 52–55'}`,
          text('DAC/ACC alternatives replace rather than duplicate the optical module/fiber. Appliance reach is vendor-specific; HPS downlink bandwidth also requires separate RD review.', 'DAC/ACC 是替代方案，不与光模块/光纤重复采购；HPS 下联带宽另需符合 RD。'));
      }
      const links = first.segmentLinks || 0;
      return rule('MPO-12/APC ↔ MPO-12/APC SMF（HPS fabric 400G）', links,
        `${fmt(links)} × 1 cable / 400G link = ${fmt(links)}`, `${PLANNING[en]}${result.input.platform === 'b300' ? ' · B300 HPS fabric / AVL review' : ' · Source YCO144 HPS fabric example'}`,
        text('Spine-core and leaf-fabric are separate segment rows, never merged into one unallocated total.', 'Leaf-Fabric 与 Spine-Core 在本页分段表示，不合并成无对象总量。'));
    }
    if (domain === 'control') {
      if (segment === 'server-leaf') {
        const qty = cv.cpBreakouts || 0;
        return rule('按服务器端口形态配置 1:2 / 1:4 MPO 分支套件', qty,
          `Σ per group ceil(server ports ÷ breakout ratio) = ${fmt(qty)}`, `${PLANNING[en]} · Inputs server groups`,
          text('The breakout set is shown separately from uplink trunks; whether server-end patch cords are included must be explicit in the supplier package.', '分支套件与上联主干分开；套件是否含服务器端跳线必须由供应商定义。'),
          text('Breakout sets follow leaf 400G-equivalent ports; they are not the number of server-side 100G/200G lanes.', '分支套件按 Leaf 400G 等效端口，不等于服务器 100G/200G 通道条数。'));
      }
      const links = first.segmentLinks || 0;
      return rule('MPO-12/APC ↔ MPO-12/APC SMF（Control fabric 400G）', links,
        `${fmt(links)} × 1 cable / 400G link = ${fmt(links)}`, PLANNING[en], text('Exact downlink breakout cables are separate from these fabric uplinks.', '下联分支与这里的 Fabric 上联主干分开。'));
    }
    if (domain === 'border') {
      if (segment === 'firewall-border') {
        const links = first.segmentLinks || 0;
        return rule('100G短距互联线缆（Firewall ↔ Internet Border；介质与型号待确认）', links,
          `${fmt(links)} × 1条 / 100G链路 = ${fmt(links)}`, PLANNING[en],
          text('Two 100G links connect the firewall pair to the Internet Border pair. Both endpoint optics are separately listed; exact cable type, length and OPN require an approved device AVL.', '防火墙对与互联网Border之间使用2条100G链路，两端模块分别列示；线缆类型、长度和OPN需按已批准设备清单确认。'));
      }
      if (segment === 'border-fabric') return null;
      if (segment === 'leased-wan') {
        const links = first.segmentLinks || 0;
        return rule('100G SR4 MPO多模（Leased-line · 850nm）', links,
          `${fmt(links)} × 1段 / 100G专线 = ${fmt(links)}`, `${DRAFT[en]} · Source/YCO_Aolani_140_GB300_Aolani_MY 1124.xlsx 专线行与EOLO适配器说明`,
          text('EOLO-8HG-PCT-A occupies one OSFP cage per Border Leaf external port. Adapter optics and cables are separate items. Carrier-facing connector, length and bandwidth subscription are not supplied by this design.', '每个专线Border Leaf接口占1个OSFP笼位，EOLO适配器、100G光模块和线缆分开计数。运营商侧连接器、距离与带宽签约不由本设计指定。'));
      }
      const links = first.segmentLinks || 0;
      return rule('MPO-12/APC ↔ MPO-12/APC SMF（Border 400G）', links,
        `${fmt(links)} × 1 cable / 400G link = ${fmt(links)}`, PLANNING[en], text('The shared-spine optic is reported in its own row; this cable covers only this border group and is not counted again.', '共享 Spine 模块单列；本线只对应本 Border 组，不在共享侧再重复计线。'));
    }
    if (domain === 'ufm') {
      if (segment === 'fnm') return rule('MPO-12/APC SMF（UFM FNM）', 4, '2 UFM × 2 FNM links = 4', `${RD[en]} · ${result.input.platform === 'b300' ? 'B300 Table 11 / Appendix G' : 'Appendix G / Table 17'}`, text('Dedicated FNM fibers are not included in compute-fabric link totals.', 'FNM 光纤独立，不重复计入计算网链路。'));
      if (segment === 'ns-control') return rule('Cat6A RJ45（UFM N/S Control）', 2, '2 UFM × 1 N/S link = 2', `${RD[en]} · ${result.input.platform === 'b300' ? 'B300 Table 11 / Appendix G' : 'Appendix G / Table 17'}`, text('10GBASE-T transceiver is required only on the switch side in the current RD connection.', '按 RD 连接，10GBASE-T 仅在交换机侧列模块。'));
    }
    return null;
  }

  function optics(result) {
    const existing = (result.bom.items || []).filter((item) => item.lineSpec && item.lineSpec.kind === 'transceiver');
    const o = result.oob;
    // OOB currently uses a two-end aggregate planning line. Keep that limit visible
    // instead of inventing a per-device allocation that the engine does not know.
    if (o) {
      if (o.optics100 && !existing.some((item) => item.lineSpec.domain === 'oob' && item.lineSpec.segment === 'leaf-spine-100g')) existing.push({ category: 'N5', tag: 'assumption', qty: o.optics100,
        model: `100G QSFP28 光模块（OOB Leaf-Spine，两端合计）`,
        basis: `${o.links100} links × 2 ends = ${o.optics100}`,
        en: { model: '100G QSFP28 (OOB Leaf-Spine, both ends)', basis: `${o.links100} links × 2 ends = ${o.optics100}` },
        lineSpec: { kind: 'transceiver', domain: 'oob', segment: 'leaf-spine-100g', endpoint: 'both-ends', device: 'OOB Leaf + Spine', segmentLinks: o.links100, moduleRateGbps: 100, logicalRateGbps: 100, linksPerModule: 1, opn: '980-9I042-00C000', mfgModel: 'MMS1V70-CM' } });
      if (o.optics400 && !existing.some((item) => item.lineSpec.domain === 'oob' && item.lineSpec.segment === 'spine-core-400g')) existing.push({ category: 'N5', tag: 'assumption', qty: o.optics400,
        model: `400G DR4（OOB Spine/Core内部，两端合计）`,
        basis: `${o.links400} links × 2 ends = ${o.optics400}`,
        en: { model: '400G DR4 (OOB Spine/Core内部, both ends)', basis: `${o.links400} links × 2 ends = ${o.optics400}` },
        lineSpec: { kind: 'transceiver', domain: 'oob', segment: 'fabric-400g', endpoint: 'both-ends', device: 'OOB Spine/Core内部', segmentLinks: o.links400, moduleRateGbps: 400, logicalRateGbps: 400, linksPerModule: 1 } });
    }
    if (o && o.coreBorderLinks && !existing.some((item) => item.lineSpec.domain === 'oob' && item.lineSpec.segment === 'core-border')) {
      existing.push({ category: 'N5', tag: 'assumption', qty: o.coreBorderLinks,
        model: '400G OSFP · OOB-Core侧（至 Border Leaf）',
        basis: `${o.coreBorderLinks}条跨域链路 × OOB-Core侧1个模块 = ${o.coreBorderLinks}个；模块/线缆只归OOB`,
        en: { model: '400G OSFP, OOB-core side to Border Leaf', basis: 'One single-port optic on each OOB-core link end; cable/optics belong to OOB only' },
        lineSpec: { kind: 'transceiver', domain: 'oob', segment: 'core-border', endpoint: 'oob-core', device: 'OOB Core', deviceCount: o.oobCore, segmentLinks: o.coreBorderLinks, moduleRateGbps: 400, logicalRateGbps: 400, linksPerModule: 1 } });
      existing.push({ category: 'N5', tag: 'assumption', qty: o.coreBorderLinks,
        model: '400G OSFP/QSFP-DD · Border Leaf侧（从 OOB-Core）',
        basis: `${o.coreBorderLinks}条跨域链路 × Border Leaf侧1个模块 = ${o.coreBorderLinks}个；设备在融合网，跨域模块仅归OOB`,
        en: { model: '400G OSFP/QSFP-DD, Border Leaf side from OOB-core', basis: 'One single-port optic on each Border Leaf link end; hardware belongs to converged list, cross-domain optics to OOB only' },
        lineSpec: { kind: 'transceiver', domain: 'oob', segment: 'core-border', endpoint: 'border-leaf', device: 'Border Leaf', deviceCount: o.oobBorderLeaf, segmentLinks: o.coreBorderLinks, moduleRateGbps: 400, logicalRateGbps: 400, linksPerModule: 1 } });
    }
    if (result.networkType === 'ib' && !existing.some((item) => (item.lineSpec.domain || '') === 'ufm')) {
      existing.push({ category: 'N1', tag: 'doc', qty: 4,
        model: 'MMS4X00-NM FNM 模块（Q3400 Leaf 侧）', basis: '2 UFM × 2 FNM = 4（RD Appendix G / Table 12）',
        en: { model: 'MMS4X00-NM FNM transceiver (Q3400 Leaf side)', basis: '2 UFM × 2 FNM = 4 (RD Appendix G / Table 12)' },
        lineSpec: { kind: 'transceiver', domain: 'ufm', segment: 'fnm', endpoint: 'leaf-fnm', device: 'Selected Q3400 Leaf FNM', deviceCount: 4, segmentLinks: 4, opn: '980-9I30G-00NM00', mfgModel: 'MMS4X00-NM', moduleRateGbps: 800, logicalRateGbps: 400, linksPerModule: 1 } });
      existing.push({ category: 'N1', tag: 'doc', qty: 4,
        model: 'MMS4X00-NS400 400G FNM 模块（UFM 侧）', basis: '2 UFM × 2 CX-8 ports = 4（RD Appendix G / Table 17）',
        en: { model: 'MMS4X00-NS400 400G FNM transceiver (UFM side)', basis: '2 UFM × 2 CX-8 ports = 4 (RD Appendix G / Table 17)' },
        lineSpec: { kind: 'transceiver', domain: 'ufm', segment: 'fnm', endpoint: 'ufm-cx8', device: 'UFM Appliance', deviceCount: 2, segmentLinks: 4, opn: '980-9I31N-00NM00', mfgModel: 'MMS4X00-NS400', moduleRateGbps: 400, logicalRateGbps: 400, linksPerModule: 1 } });
      existing.push({ category: 'N1', tag: 'doc', qty: 2,
        model: 'SFP+ 10GBASE-T（Control Leaf 侧）', basis: '2 UFM N/S links × 1 switch-side module = 2（RD Appendix G / Table 17）',
        en: { model: 'SFP+ 10GBASE-T (Control Leaf side)', basis: '2 UFM N/S links × 1 switch-side module = 2 (RD Appendix G / Table 17)' },
        lineSpec: { kind: 'transceiver', domain: 'ufm', segment: 'ns-control', endpoint: 'control-leaf-copper', device: 'Control Leaf-1/2', deviceCount: 2, segmentLinks: 2, moduleRateGbps: 10, logicalRateGbps: 1, linksPerModule: 1 } });
    }
    return existing;
  }

  function oobCable(result, entries, en) {
    const first = entries[0].lineSpec;
    if (first.segment === 'oob-fanout-100to400') {
      const plan = result.oob.fanoutPlan && result.oob.fanoutPlan.totals;
      if (!plan) return null;
      return {
        model: 'MPO-12/APC → 4×LC 分支光缆 + LC/LC配线面板 + LC/UPC-LC/UPC跳线',
        qty: plan.splitters,
        formula: `Σ_pod ceil(POD 100G上联/4) = ${fmt(plan.splitters)} 根分支；面板 = Σ_pod ceil(分支×4/24) = ${fmt(plan.panels)}；Leaf侧跳线 = ${fmt(plan.lcPatchCords)} 条`,
        opn: '分支光缆与配线面板：CUSTOMER-SUPPLIED / AVL',
        source: `${PLANNING[en]} · Source/NCP_182_GB300_Aolani_MY v0.9 - Spectrum-X.xlsx · OOB Compute POD r92–95`,
        note: en === 'en' ? 'A 400G DR4 branch carries four 100G management links and is rounded independently per POD. At 140 racks there are 180 branches, and 144 at 112 racks. Panel and Leaf jumper quantities remain separate line items; an ordinary LC jumper is not another identical purchase per branch.' : '每个400G DR4分支承载四个100G管理链路，按POD独立向上取整。140柜RoCE可得180根分支，112柜为144根；面板与Leaf侧跳线分项计数，不按每根分支再增买一根普通LC跳线。',
        countBasis: en === 'en' ? 'Branch cables equal the Spine 400G fanout transceivers. Panels are grouped as 24 duplex LC positions per panel and rounded per POD. LC jumpers are counted as 2x100G links per management Leaf.' : '分支光缆数量=Spine 400G分支模块数量；配线架=ceil(该类分支模块×4/24)，每POD分开取整；LC跳线按每管理Leaf 2条计算。'
      };
    }
    if (first.segment === 'leaf-spine-100g' || first.segment === 'spine-core-400g') {
      const is100g = first.segment === 'leaf-spine-100g';
      return {
        model: is100g ? 'MMS1V70-CM 上联网线 / 100G LC-LC OS2（非DAC）' : 'OOB Spine ↔ Core / 400G MPO-12 APC 单模主干',
        qty: first.segmentLinks,
        formula: `${fmt(first.segmentLinks)}条${is100g ? '100G' : '400G'}链路 × 1段光缆 = ${fmt(first.segmentLinks)}条`,
        opn: is100g ? 'AVL / 按MMS1V70-CM兼容性与路由长度确认' : 'AVL / 按DR4 MPO主干的实际距离确认',
        source: `${PLANNING[en]} · Source/YCO_Aolani_140_GB300_Aolani_MY 1124.xlsx · OOB光纤${is100g ? '100G r82' : 'Spine r76 / Core r73'}`,
        note: en === 'en' ? (is100g ? 'The TOR-to-spine uplinks use optical modules and SMF, not DAC. SN2201_M is rack-included; only optics and fiber are purchased separately.' : 'Spine modules and Core twin-port modules are counted separately at their respective device ends; one MPO cable is counted per link.') : (is100g ? 'TOR到OOB Spine的上联全部使用模块+LC-LC光纤，不使用DAC。SN2201_M随机柜提供，仅光模块和光缆另外采购。' : 'SN4700侧单口400G模块与SN5610侧双口800G模块分别计算；每条链路一段MPO线缆。'),
        countBasis: '每条链路一段光缆，不按两端模块数加倍。'
      };
    }
    if (first.segment === 'oob-mgmt-spine-100g') {
      return {
        model: '100G LC-LC单模跳线（管理Leaf ↔ OOB Spine）',
        qty: first.segmentLinks,
        formula: `${fmt(first.segmentLinks)}条100G上联 × 1段线缆 = ${fmt(first.segmentLinks)}条`,
        opn: 'AVL / 按管理Leaf及距离确认',
        source: `${PLANNING[en]} · Source/YCO_Aolani_140_GB300_Aolani_MY 1124.xlsx · SN2201上联模块行82`,
        note: en === 'en' ? 'Two 100G uplinks per management leaf. Optical modules are counted at each endpoint separately from the 1G server management ports.' : '每台管理Leaf两个100G上联；两端模块单独列示，与服务器1G管理口及旧OOB链路分开。',
        countBasis: en === 'en' ? 'One cable per uplink, not per two optical ends.' : '每条上联1段线缆，不按两端模块数量翻倍。'
      };
    }
    if (first.segment === 'core-border') {
      return {
        model: 'OOB-Core ↔ Border Leaf · 400G MPO/APC 单模跨域线缆',
        qty: first.segmentLinks,
        formula: `${fmt(first.segmentLinks)}条跨域链路 × 1段线缆 = ${fmt(first.segmentLinks)}条`,
        opn: 'AVL / 按实际设备接口确认',
        source: PLANNING[en],
        note: en === 'en' ? 'Border Leaf hardware is in the converged list, but these cross-domain optics and cables are only in OOB.' : 'Border Leaf设备在融合网，但这条跨域链路的两端模块和线缆只列在OOB，不在融合网重复计入。',
        countBasis: en === 'en' ? 'One cable per link; two single-port optic ends counted separately.' : '每条链路1段线缆，两端各1个单端口模块，分别计算。'
      };
    }
    return {
      model: first.segment === 'leaf-spine-100g' ? 'OOB 光纤 / DR4→DR1 分支与 LC patch（需按实际端口闭合）' : 'OOB 400G DR4 MPO/APC SMF（规划）',
      qty: first.segmentLinks,
      formula: `${fmt(first.segmentLinks)} optical links × 1 physical segment = ${fmt(first.segmentLinks)}`,
      opn: en === 'en' ? 'AVL / confirm vendor and breakout construction' : 'AVL / 按厂商和分支结构确认',
      source: PLANNING[en],
      note: en === 'en' ? 'Current OOB optics are aggregate estimates. Exact DR4/DR1 split, cable polarity and termination must be closed before purchase.' : '当前 OOB 模块为汇总估算；DR4/DR1 分支、极性和端接方式必须在采购前闭合。',
      countBasis: en === 'en' ? 'One cable segment per modeled link; not two per optic end.' : '按建模链路计线，不按两端模块数加倍。'
    };
  }

  function buildSheet(result, lang) {
    const en = isEn(lang) ? 'en' : 'zh';
    const items = optics(result);
    const groups = new Map();
    items.forEach((item) => {
      const s = item.lineSpec;
      const key = `${item.category || 'N?'}|${s.domain || 'compute'}|${s.segment || 'unassigned'}`;
      if (!groups.has(key)) groups.set(key, { key, domain: s.domain || 'compute', segment: s.segment || 'unassigned', entries: [] });
      groups.get(key).entries.push(item);
    });

    const rows = [
      [C(en === 'en' ? 'LINK CALCULATION | Endpoint optics and cabling' : '链路计算明细 | 两端模块与线缆', S.title)],
      [C(en === 'en' ? 'Read-only expansion of the same BOM. Link count, physical optic count and cable segments are different quantities.' : '同一份 BOM 的算法展开页；逻辑链路数、物理模块数与线缆段数是不同数量。', S.subtitle)],
      [],
      [C(en === 'en' ? 'RD specifications, Draft sample OPNs and planning assumptions are explicitly separated. Do not add these rows to the BOM totals again.' : 'NV RD 公开规格、Source Draft OPN 与项目规划假设分别标注；本页数量不得再次与 BOM 总量相加。', S.note)],
      [],
      [
        C(en === 'en' ? 'Domain' : '域', S.header), C(en === 'en' ? 'Link' : '链路', S.header), C(en === 'en' ? 'Material / side' : '物料 / 侧别', S.header),
        C(en === 'en' ? 'Device / endpoint' : '设备 / 端点', S.header), C(en === 'en' ? 'Device qty' : '设备数', S.header),
        C(en === 'en' ? 'Logical links / ports' : '逻辑链路 / 端口', S.header), C(en === 'en' ? 'Rate' : '速率', S.header),
        C(en === 'en' ? 'Model / specification' : '型号 / 规格', S.header), C('OPN', S.header),
        C(en === 'en' ? 'Calculation (current snapshot)' : '详细计算过程（当前快照）', S.header), C(en === 'en' ? 'Qty' : '数量', S.header), C(en === 'en' ? 'Unit' : '单位', S.header),
        C(en === 'en' ? 'Cable counting rule' : '线缆计数口径', S.header), C(en === 'en' ? 'Source level' : '依据级别', S.header), C(en === 'en' ? 'Evidence / review note' : '依据 / 复核说明', S.header)
      ]
    ];
    const addOptic = (item) => {
      const spec = item.lineSpec;
      rows.push([
        C(item.category || 'N?', S.alternate), C(spec.segment || '—', S.alternate), C(en === 'en' ? `Optic · ${spec.endpoint || ''}` : `端点模块 · ${spec.endpoint || ''}`, S.alternate),
        C(endpoint(item, en), S.alternate), C(spec.deviceCount ?? spec.devices ?? '—', S.alternate), C(spec.segmentLinks ?? spec.links ?? 0, S.number), C(speed(spec), S.alternate),
        C(localName(item, en), S.alternate), C(opnText(item, en), S.alternate), C(formulaText(item, en), S.alternate), C(item.qty ?? 0, S.number), C(en === 'en' ? 'pcs' : '个', S.alternate),
        C(en === 'en' ? 'See cable row in this link group' : '线缆见本链路组下方独立行', S.alternate), C(opticalSource(item, en), S.alternate),
        C(`${item.tag === 'assumption' ? (en === 'en' ? PLANNING.en : PLANNING.zh) : opticalSource(item, en)} · ${localBasis(item, en)}`, S.alternate)
      ]);
    };
    if (!groups.size) {
      rows.push([C(en === 'en' ? 'No endpoint-specific optical model was supplied. Custom topology quantities remain in BOM.' : '当前未提供分端点光学模型；自定义拓扑数量仍以 BOM 为准。', S.note)]);
    }
    groups.forEach((group) => {
      group.entries.forEach(addOptic);
      const cable = group.domain === 'oob' ? oobCable(result, group.entries, en) : cableRule(result, group.entries, en);
      if (cable) {
        const spec = group.entries[0].lineSpec || {};
        rows.push([
          C(group.entries[0].category || 'N?', S.wrap), C(group.segment, S.wrap), C(en === 'en' ? 'Cable segment' : '本段线缆', S.wrap),
          C(en === 'en' ? 'This connection segment (not per optic end)' : '本连接段整体（不按模块端点重复）', S.wrap), C('—', S.wrap), C(spec.segmentLinks ?? 0, S.number), C(speed(spec), S.wrap),
          C(cable.model, S.wrap), C(cable.opn, S.wrap), C(cable.formula, S.wrap), C(cable.qty, S.number), C(en === 'en' ? 'cables' : '条', S.wrap),
          C(cable.countBasis, S.wrap), C(cable.source, S.wrap), C(cable.note, S.wrap)
        ]);
      }
    });
    return { name: 'Link Calc', rows,
      width: [9, 19, 20, 31, 10, 15, 20, 43, 36, 55, 12, 9, 39, 40, 75],
      autofilter: true, frozen: true,
      rowHeight: (row) => row === 1 ? 32 : row === 2 ? 22 : row === 3 || row === 5 ? 8 : row === 4 ? 34 : row === 6 ? 34 : 68,
      merges: ['A1:O1','A2:O2','A3:O3','A4:O4','A5:O5'] };
  }

  function buildWiringSheet(result, lang) {
    const en = isEn(lang) ? 'en' : 'zh';
    const t = (a, b) => en === 'en' ? a : b;
    const plan = result.oob && result.oob.fanoutPlan;
    if (!plan) return { name: 'Wiring Map', rows: [[C('OOB wiring is not applicable', S.title)]], width: [30] };
    const totals = plan.totals;
    const header = [
      t('Step', '环节'), t('A endpoint', 'A端（起点）'),
      t('Equipment / material (model / OPN)', '设备或物料（型号 / OPN）'),
      t('B endpoint', 'B端（终点）'), t('This POD', '本POD数量'),
      t('Project total', '项目合计'), t('Calculation', '数量如何计算'),
      t('Physical meaning', '接口与物理含义'), t('Purchase / review notes', '采购与核对提醒')
    ].map((label) => C(label, S.header));
    const rows = [
      [C(t('PHYSICAL WIRING MAP | OOB Spine to Leaf', '物理连线与物料核对 | OOB Spine → Leaf'), S.title)],
      [C(t('Spine port → 400G DR4 optic → MPO to four LC branches → LC panel → LC jumper → 100G DR1 optic → Leaf port', 'OOB Spine端口 → 400G DR4模块 → MPO→4×LC分支 → LC配线架 → LC跳线 → 100G DR1模块 → Leaf端口'), S.subtitle)],
      [C(t('Read one physical path from left to right. 100G modules are counted at the Leaf end only; the 400G branch optic at the Spine end is a separate item.', '沿一条物理路径从左向右阅读。100G模块只在Leaf端逐个上联口计数；Spine端另列400G分支模块，不能对同一条100G链路两端再各算一个100G模块。'), S.note)],
      [C(t('Device quantities, link counts, optic modules, cable assemblies and patch panels are different quantities. Each POD is expanded separately.', '设备台数、逻辑链路数、物理模块数、分支线组件和配线面板是不同数量。下方逐个POD展开，而不是把整个集群的一根线硬套给一个POD。'), S.note)],
      [],
      header
    ];
    const merges = ['A1:I1', 'A2:I2', 'A3:I3', 'A4:I4', 'A5:I5'];
    const step = (source, material, target, qty, total, rule, meaning, note, stage) => {
      rows.push([C(stage || '', S.alternate), C(source, S.wrap), C(material, S.wrap), C(target, S.wrap), C(qty, S.number), C(total, S.number), C(rule, S.wrap), C(meaning, S.wrap), C(note || '', S.wrap)]);
    };
    plan.groups.forEach((pod) => {
      const core = pod.corePodLeafQty || 0;
      const leaves = pod.torQty + pod.leafQty + core;
      const paths = pod.lcPatchCords;
      const totalLeaves = totals.torQty + totals.leafQty + (totals.corePodLeafQty || 0);
      const titleNumber = rows.length + 1;
      merges.push(`A${titleNumber}:I${titleNumber}`);
      rows.push([C(t(`POD ${pod.pod} | ${leaves} Leaf units / ${paths} uplinks`, `POD ${pod.pod} | ${leaves}台管理Leaf → ${paths}个100G上联`), S.sectionHead)]);
      step(t('Compute and EOR management leaf hardware in this POD', '本POD的管理设备'),
        t(`${pod.torQty} in-rack TOR + ${pod.leafQty} row Leaf${core ? ` + ${core} Core Pod Leaf` : ''} = ${leaves}`, `${pod.torQty}台机柜内TOR + ${pod.leafQty}台行级Leaf${core ? ` + ${core}台Core管理Leaf` : ''} = ${leaves}台`),
        t('Each has two 100G uplinks', '每台各自出2个100G上联'), leaves, totalLeaves,
        `${pod.torQty} + ${pod.leafQty}${core ? ` + ${core}` : ''} = ${leaves}; ×2 = ${paths} links`,
        t('This is endpoint hardware, not a cable or an optic module.', '这是链路端点设备数，不是线缆或模块数量。'),
        t(`Rack TOR hardware is included in the GB300 rack. Other management Leaf switches are purchased separately.`, `其中机柜内TOR随GB300附带，不另购；其模块和线缆另列。行级管理Leaf另购。`), '0');
      step(t('OOB Spine 400G QSFP-DD port', 'OOB Spine的400G QSFP-DD端口'),
        'MMS1V00-WM / 980-9I16Y-00W000 · 400G DR4 / MPO-12',
        t('400G DR4 MPO optical interface', '400G DR4 MPO光接口'), pod.splitters, totals.splitters,
        t(`ceil(${pod.links} uplinks / 4 per 400G branch) = ${pod.splitters}`, `ceil(${pod.links}个100G上联 ÷ 4条/400G分支) = ${pod.splitters}个`),
        t('One DR4 transceiver at Spine supports four 100G branch channels.', 'Spine端一个400G模块负责4个100G分支通道。'),
        t('Do not buy four separate 100G optics at the Spine for this grouped branch.', '本组分支口不再另外配4个100G模块；与Spine-Core段的400G模块分开核对。'), '1');
      step('400G DR4 / MPO',
        t('MPO-12/APC to 4x Duplex LC/APC splitter cable, SMF OS2', 'MPO-12/APC → 4×Duplex LC/APC分支光缆，SMF OS2'),
        t('4 × duplex LC branch ends', '4个Duplex LC分支端'), pod.splitters, totals.splitters,
        t(`${pod.splitters} 400G branches × 1 assembly = ${pod.splitters}`, `${pod.splitters}个400G分支 ×1根分支组件 = ${pod.splitters}根`),
        t('Each assembly has one MPO input and four duplex LC outputs.', '一根组件是MPO→4个Duplex LC，不是4根独立MPO光缆。'),
        t('Customer-supplied construction. Check LC finish/pinning and length against the selected AVL item.', '客户指定结构；接头端面、极性与实际长度应按所选AVL物料复核。'), '2');
      step(t('Four LC branches from the splitter', '分支线的4个LC端'),
        t('Single-mode LC/LC patch panel (24 duplex LC ports)', 'Single-mode LC/LC配线面板（24 Duplex LC端口）'),
        t('LC/UPC jumper access side', 'LC/UPC跳线接入口'), pod.panels, totals.panels,
        `ceil(${pod.splitters} × 4 / 24) = ceil(${pod.splitters * 4} / 24) = ${pod.panels}`,
        t('Termination and re-routing point for branch cables and LC jumpers.', '提供分支和跳线的端接、转接点。'),
        t('Passive patch panel. It is not a transceiver, and is not added to the total optic module count.', '这是无源配线架，不是光模块，不进入光模块总量。'), '3');
      step(t('LC/LC patch-panel port', 'LC/LC配线面板接口'),
        'LC/UPC-LC/UPC patch cord / duplex LC jumper',
        t('Leaf SN2201 or rack-included SN2201_M LC interface', 'Leaf SN2201、机柜内SN2201_M的LC接口'), pod.lcPatchCords, totals.lcPatchCords,
        t(`${leaves} Leafs × 2 uplinks = ${paths}`, `${leaves}台Leaf × 2个上联口 = ${paths}条`),
        t('One jumper per 100G uplink port path, matching the leaf endpoint budget.', '每个100G上联口对应一根双工跳线，数量跟随Leaf端点，不跟随MPO组件重新加倍。'),
        t('Fiber length and connector finish must be confirmed per rack layout/AVL.', '长度和接头端面按机柜布置与AVL确认。'), '4');
      step(t('Leaf-side 100G port', '本POD管理Leaf的100G端口'),
        'MMS1V70-CM / 980-9I042-00C000 · 100G DR1 / LC',
        t('Landed LC patch cord → Spine 400G fanout through the panel', 'LC跳线 → 面板 → Spine的400G分支'), pod.lcPatchCords, totals.lcPatchCords,
        t(`${paths} Leaf uplink ports × 1 optic = ${paths}`, `${paths}个Leaf上行端口 × 1模块 = ${paths}个`),
        t('One 100G transceiver per Leaf uplink port. No further times-two factor.', '每个Leaf上联端口配一个100G模块，不额外再乘两端。'),
        t('Spine-side module is the separate MMS1V00-WM counted in step 1; both sides are not the same 100G model.', 'Spine端是步骤1里的MMS1V00-WM，不在这里又配一对同型号100G模块。'), '5');
      rows.push([C(t(`POD ${pod.pod} check: ${paths} Leaf-side 100G optics + ${pod.splitters} Spine 400G branch optics = ${paths + pod.splitters} transceivers. Not ${paths * 2 + pod.splitters}.`, `本POD核对：Leaf侧${paths}个100G模块 + Spine侧${pod.splitters}个400G分支模块 = ${paths + pod.splitters}个光学模块；不应算成 ${paths * 2 + pod.splitters}。`), S.note)]);
      merges.push(`A${rows.length}:I${rows.length}`);
    });
    rows.push([], [C(t('Separate path: OOB Spine ↔ OOB Core uses full-port 400G links; do not reuse the 4x100G splitter quantities for that segment.', '另一条独立链路：OOB Spine ↔ OOB Core使用完整400G端口，不沿用这条4×100G分支链上的分路和跳线数量。'), S.note)]);
    merges.push(`A${rows.length}:I${rows.length}`);
    return {
      name: 'Wiring Map', rows, width: [7, 27, 48, 30, 12, 13, 49, 37, 39], merges,
      rowHeight: (row) => row === 1 ? 32 : row === 2 ? 28 : row === 3 || row === 4 ? 42 : row === 5 ? 10 : row === 6 ? 40 : 82,
      frozen: true
    };
  }

  global.LinkCalcDocument = { buildSheet, buildWiringSheet };
})(typeof window !== 'undefined' ? window : globalThis);
