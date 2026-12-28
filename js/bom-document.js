/* Structured, review-friendly BOM document builder for RoCE and InfiniBand profiles. */
(function (global) {
  'use strict';

  const C = (value, style, formula) => global.XLSXWriter.dataCell(value, style, formula);
  const S = global.XLSXWriter.NS;
  const fmt = (n) => (n === null || n === undefined ? '—' : Math.round(Number(n)).toLocaleString('en-US'));
  const planets = (result) => result.networkType === 'ib'
    ? { cn: 'InfiniBand · Quantum-3', en: 'InfiniBand · Quantum-3' }
    : result.arch.plane === 'dual'
      ? { cn: 'Spectrum-X · Dual-Plane', en: 'Spectrum-X · Dual-Plane' }
      : { cn: 'Spectrum-X · Quad-Plane', en: 'Spectrum-X · Quad-Plane' };
  const tier = (result, en, type) => {
    const v = type === 'compute' ? result.arch.computeTier : result.arch.convergedTier;
    return v === 'two' ? (en ? 'Two-Tier' : '两层') : (en ? 'Three-Tier' : '三层');
  };
  const today = () => new Date();
  const TAGS = {
    zh: { doc: '文档表格', derived: '公式推导', input: '用户输入', assumption: '规划假设', optional: '可选', tbd: '待定', included: '机柜自带', spare: '备件预留' },
    en: { doc: 'Document', derived: 'Derived', input: 'Input', assumption: 'Assumption', optional: 'Optional', tbd: 'TBD', included: 'Included in rack', spare: 'Spare plan' }
  };
  const UNITS = { '台': 'servers/switches', '柜': 'racks', '个': 'pcs', '条': 'cables', '套': 'sets', '端口': 'ports', '批': 'lot', '待定': 'TBD' };
  const zones = { network: { zh: '网络', en: 'Network' }, server: { zh: '服务器', en: 'Server' } };

  function quantityCell(item) {
    // Purchasing export: plain engine quantities, not live re-evaluation formulas.
    if (item.qty === null || item.qty === undefined) return C(item.qty, S.wrap);
    return C(item.qty, S.number);
  }

  function itemName(item, en) {
    return en ? (item.en && item.en.model) || item.model : item.model;
  }
  function itemDescription(item, en) {
    return en ? (item.en && item.en.description) || item.description : item.description;
  }
  function itemBasis(item, en) {
    return en ? (item.en && item.en.basis) || item.basis : item.basis;
  }
  function itemUnit(item, en) {
    return en ? (item.en && item.en.unit) || UNITS[item.unit] || item.unit : item.unit;
  }
  function referenceOPN(item) {
    if (item.lineSpec && item.lineSpec.kind === 'adapter') {
      return `CUSTOMER-SUPPLIED / ${item.lineSpec.opn || item.lineSpec.mfgModel || 'Adapter'} / ${item.lineSpec.mfgModel || 'Port adapter'}`;
    }
    if (item.lineSpec && item.lineSpec.kind === 'switch' && item.lineSpec.opn) {
      return `${item.lineSpec.opn} / ${item.lineSpec.mfgModel || 'SN2201'}`;
    }
    if (item.lineSpec && item.lineSpec.kind === 'transceiver') {
      const spec = item.lineSpec;
      if (spec.opn) return `${spec.opn} / ${spec.mfgModel || 'Optical transceiver'} · ${spec.moduleRateGbps}G (${spec.linksPerModule}×${spec.logicalRateGbps}G)`;
      return 'AVL / 按厂商确认（光模块）';
    }
    const model = item.model || '';
    if (/SN5610/i.test(model) || /SN5600/i.test(model)) return '920-9N42F-00RI-3C1 / MSN5610';
    if (/SN4700/i.test(model)) return '920-9N301-00RB-0C0 / MSN4700-WS2RC';
    if (/ConnectX-8/.test(model) && /1.6T/.test(model)) return '980-9IAU0-00XM00 / twin-port 1.6T OSFP, RHS';
    if (/Q3400/.test(model) && /1.6T/.test(model)) return '980-9IAH1-00XM00 / twin-port 1.6T OSFP, IHS';
    if (/MMS4X00-NM FNM/.test(model)) return '980-9I30G-00NM00 / MMS4X00-NM';
    if (/MMS4X00-NS400/.test(model)) return '980-9I31N-00NM00 / MMS4X00-NS400';
    if (/ConnectX-8 侧/.test(model)) return '980-9I301-00NM00 / MMS4X00-NM-FLT';
    if (/800G 双端口 OSFP/.test(model)) return '980-9I30G-F4NM00 / MMS4X00-NM-T';
    if (/Q3400/.test(model)) return 'Q3400-RA / 144×800G XDR';
    if (/SN2201/i.test(model)) return 'NVIDIA SN2201';
    return 'AVL / 按厂商确认';
  }
  function referenceParts(item) {
    const text = referenceOPN(item);
    if (!text.includes(' / ') || text.startsWith('AVL /')) return [text, '—'];
    const [pn1, ...rest] = text.split(/\s+\/\s+/);
    const pn2 = rest.join(' / ').split('·')[0].split(',')[0].trim();
    return [pn1.trim(), pn2 || '—'];
  }
  function itemKind(item, en) {
    return global.Materials.classify(item)[en === 'en' ? 'en' : 'cn'] || (en === 'en' ? 'Other' : '其他');
  }
  function tag(item, lang) { return (item.tag === 'manual' ? (lang === 'en' ? 'Manual override' : '人工覆盖') : (TAGS[lang][item.tag] || item.tag)); }
  /* Each sold row states where it comes from: a published RD table/figure for
   * `doc`, an explicit project assumption otherwise. Readers must be able to tell
   * RA-mandated quantities from project choices without opening the source PDF. */
  const RA_POINTER = /(Table|Figure|Appendix)\s*[0-9A-Z]+/;
  function raRef(item, en) {
    const text = `${item.basis || ''} ${item.description || ''}`;
    if (item.tag === 'spare') return en ? 'Project spare reserve; not an RD mandate' : '项目备件预留（非RD强制比例）';
    if (item.tag === 'doc') {
      const hit = text.match(RA_POINTER);
      return hit ? hit[0].replace(/\s+/, ' ') : (en ? 'RA table reference missing — treat as unverified' : 'RA 引用缺失，需复核');
    }
    if (item.tag === 'assumption') return en ? 'Project assumption — outside the RD scope' : '项目假设——RA 未规定';
    if (item.tag === 'derived') return en ? 'Derived by engine formula' : '引擎公式推导';
    if (item.tag === 'input') return en ? 'Customer input' : '客户输入';
    if (item.tag === 'tbd') return en ? 'Out of scope / TBD' : '范围外 / 待定';
    return item.tag || '';
  }

  function sourceMix(r, en) {
    const counts = (r.bom.items || []).reduce((acc, item) => {
      const key = item.tag || 'unknown';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});
    const order = ['doc', 'derived', 'assumption', 'input', 'tbd'];
    return order.filter((key) => counts[key]).map((key) => `${key} ${counts[key]}`).join(' · ')
      + (en ? ' — rows tagged assumption are outside the RD scope' : '——assumption 行属 RA 范围外，需项目确认');
  }

  function qtyText(qty) { return qty === null || qty === undefined ? (lang => '')() : Number(qty).toLocaleString('en-US'); }

  function summaryHeight(row, cells) {
    if (row <= 2) return row === 1 ? 34 : 22;
    if (row === 5 || row === 6) return 20;
    const content = String((cells && cells[1] && cells[1].value) || (cells && cells[0] && cells[0].value) || '');
    const width = Array.from(content).reduce((total, character) => total + (/[^\u0000-\u00ff]/.test(character) ? 1.65 : 1), 0);
    return Math.min(120, Math.max(19, Math.ceil(width / 82) * 18));
  }

  const isCustom = (r) => r && (r.networkType === 'custom' || (r.profile && r.profile.vendor === 'User-defined'));
  const safeText = (value, fallback = '—') => (value === undefined || value === null || (typeof value === 'number' && !Number.isFinite(value)) ? fallback : value);

  function customSummarySheet(r, groups, lang) {
    const en = lang === 'en';
    const rows = [
      [C('NetworkFamily | User-defined Physical Topology', S.title)],
      [C(en ? 'Custom fabric · review snapshot, not an NVIDIA reference design' : '自定义拓扑 · 评审快照，不是 NVIDIA 参考设计', S.subtitle)],
      [],
      [C(en ? 'SOURCE MIX (doc = RA-mandated, assumption = project choice)' : '来源构成（doc=RA 规定，assumption=项目假设）', S.sectionHead)],
      [C(en ? 'Rows by tag' : '按标签统计行数'), C(sourceMix(r, en), S.highlight)],
      [C(en ? 'DOCUMENT INFORMATION' : '文档信息', S.sectionHead)],
      [C(en ? 'Project / Cluster' : '项目 / 集群', S.label), C(safeText(r.input.projectName, 'Custom topology'), S.highlight)],
      [C(en ? 'Profile' : '配置', S.label), C('User-defined physical topology', S.value)],
      [C(en ? 'Reference design' : '参考设计', S.label), C(en ? 'User-supplied device, port, media and link definitions; not an NVIDIA RD derivation' : '用户自有设备/端口/介质/连边定义；不是 NVIDIA RD 推导', S.wrap)],
      [C(en ? 'Generated at' : '生成时间', S.label), C(r.generatedAt || today().toLocaleString('zh-CN'), S.value)],
      [],
      [C(en ? 'CURRENT TOPOLOGY' : '当前拓扑摘要', S.sectionHead)],
      [C(en ? 'Switches' : '交换机', S.label), C(fmt(r.stats.totalSwitchCount || 0), S.value)],
      [C(en ? 'Servers / endpoints' : '服务器 / 端点', S.label), C(fmt(r.stats.serverCount || 0), S.value)],
      [C(en ? 'Logical data links' : '逻辑数据链路', S.label), C(fmt(r.compute.totalLinks || 0), S.value)],
      [C(en ? 'Optical modules' : '光模块', S.label), C(fmt(r.stats.totalOptics || 0), S.value)],
      [C(en ? 'Cables' : '线缆', S.label), C(fmt((r.bom.items || []).filter((item) => item.typeKey === 'cable').reduce((sum, item) => sum + (Number(item.qty) || 0), 0)), S.value)],
      [],
      [C(en ? 'REVIEW NOTES' : '复核提示', S.sectionHead)]
    ];
    rows.push([C(en ? 'Scope' : '范围', S.label), C(en ? 'This document is a snapshot of the current user-defined topology. It does not represent an NVIDIA reference design, an approved vendor list or a production configuration.' : '本文档是当前自定义拓扑的快照；不代表 NVIDIA 参考设计、AVL 或生产配置。', S.wrap)]);
    rows.push([C(en ? 'Recalculation' : '复算方式', S.label), C(en ? 'Regenerate in BOM Studio after changing nodes, links or media; the workbook is a snapshot and is not a general calculator.' : '修改节点、链路或介质后请在 BOM Studio 重新生成；工作簿是快照，不是通用计算器。', S.wrap)]);
    (r.warnings || []).forEach((w) => rows.push([C(en ? 'Warning' : '提醒', S.warning), C(w, S.wrap)]));
    if (r.reviewRequired) {
      const note = (r.errors && r.errors[0]) || (r.warnings && r.warnings[0]) || (en ? 'Engineering review required' : '需工程复核');
      rows.push([C(en ? 'Review required' : '需复核', S.warning), C(note, S.wrap)]);
    }
    return { name: 'Summary', rows, width: [32, 96], autofilter: false, rowHeight: summaryHeight, merges: ['A1:B1','A2:B2'] };
  }

  function customCalcSheet(r, lang) {
    const en = lang === 'en';
    const rows = [
      [C(en ? 'CALCULATION SNAPSHOT | User-defined topology' : '计算快照 | 自定义拓扑', S.title)],
      [C(en ? 'Static engine results; this profile has no NVIDIA design-point tables.' : '引擎静态结果；该配置没有 NVIDIA 设计点表。', S.subtitle)],
      [],
      [C(en ? 'Metric' : '指标', S.header), C(en ? 'Value' : '值', S.header), C(en ? 'Note' : '说明', S.header), C(en ? 'Source' : '来源', S.header)],
      [C(en ? 'Switches' : '交换机', S.label), C(fmt(r.stats.totalSwitchCount || 0), S.number), C(en ? 'Data + management roles' : '数据与管理角色', S.value), C(en ? 'User graph' : '用户图', S.value)],
      [C(en ? 'Servers / endpoints' : '服务器 / 端点', S.label), C(fmt(r.stats.serverCount || 0), S.number), C(en ? 'Configured nodes' : '已配置节点', S.value), C(en ? 'User graph' : '用户图', S.value)],
      [C(en ? 'Logical data links' : '逻辑数据链路', S.label), C(fmt(r.compute.totalLinks || 0), S.number), C(en ? 'Sum of validated link counts' : '校验后的连边合计', S.value), C(en ? 'User graph' : '用户图', S.value)],
      [C(en ? 'Optical modules' : '光模块', S.label), C(fmt(r.stats.totalOptics || 0), S.number), C(en ? 'Per-device ceiling at both ends' : '两端逐设备向上取整', S.value), C(en ? 'Engine' : '引擎', S.value)],
      [C(en ? 'Cables' : '线缆', S.label), C(fmt((r.bom.items || []).filter((item) => item.typeKey === 'cable').reduce((sum, item) => sum + (Number(item.qty) || 0), 0)), S.number), C(en ? 'One per data link/media rule' : '按链路/介质规则', S.value), C(en ? 'Engine' : '引擎', S.value)],
      [],
      [C(en ? 'No NVIDIA design-point snapping, SU/rack table or HPS/Control fabric is applied to this profile.' : '该配置不套用 NVIDIA 设计点吸附、SU/机柜表或 HPS/Control 融合网。', S.note)]
    ];
    return { name: 'Calc', rows, width: [26, 12, 48, 40], rowHeight: (row) => row <= 2 ? (row === 1 ? 32 : 22) : 28, merges: ['A1:D1','A2:D2'] };
  }

  function customInputsSheet(r, lang) {
    const en = lang === 'en';
    const rows = [
      [C(en ? 'INPUTS | User-defined topology snapshot' : '输入参数 | 自定义拓扑快照', S.title)],
      [C(en ? 'Read-only snapshot. Edit the graph in BOM Studio and regenerate.' : '只读快照；请在 BOM Studio 修改图后重新生成。', S.subtitle)],
      [C(en ? 'Parameter' : '参数', S.label), C(en ? 'Value' : '值', S.header), C(en ? 'Unit / Type' : '单位 / 类型', S.header), C(en ? 'Source' : '来源', S.header)],
      [C(en ? 'Project' : '项目', S.label), C(safeText(r.input.projectName, 'Custom topology'), S.wrap), C('text'), C(en ? 'User input' : '用户输入')],
      [C(en ? 'Include optics' : '包含光模块', S.label), C(r.input.includeOptics ? 'yes' : 'no', S.value), C('boolean'), C(en ? 'User input' : '用户输入')],
      [C(en ? 'Include cabling' : '包含线缆', S.label), C(r.input.includeCabling ? 'yes' : 'no', S.value), C('boolean'), C(en ? 'User input' : '用户输入')],
      [C(en ? 'Configured node groups' : '配置节点组', S.label), C((r.topology && r.topology.graph && r.topology.graph.nodes ? r.topology.graph.nodes.length : 0), S.number), C('groups'), C(en ? 'User graph' : '用户图')],
      [C(en ? 'Validated links' : '已校验连边', S.label), C((r.topology && r.topology.graph && r.topology.graph.links ? r.topology.graph.links.length : 0), S.number), C('links'), C(en ? 'User graph' : '用户图')],
      [C(en ? 'Optical modules' : '光模块', S.label), C(fmt(r.stats.totalOptics || 0), S.number), C('pcs'), C(en ? 'Engine' : '引擎')],
      [C(en ? 'No NVIDIA table values are referenced by this sheet.' : '本页不引用任何 NVIDIA 表格值。', S.note)]
    ];
    return { name: 'Inputs', rows, width: [28, 40, 22, 42], rowHeight: (row) => row <= 2 ? (row === 1 ? 32 : 22) : 26, merges: ['A1:D1','A2:D2'] };
  }

  function isB300Result(r) { return !!(r && r.input && r.input.platform === 'b300'); }

  function b300SummarySheet(r, groups, lang) {
    const en = lang === 'en';
    const ib = r.networkType === 'ib';
    const source = global.ReferenceProfiles.get('b300', r.networkType).source;
    const c = r.converged;
    const rows = [
      [C('NetworkFamily | HGX B300 NVL8 Network & Node BOM', S.title)],
      [C(`${ib ? 'Quantum-3 InfiniBand' : 'Spectrum-X'} · ${en ? 'HGX B300 reference profile' : 'HGX B300 独立参考设计'}`, S.subtitle)],
      [],
      [C(en ? 'DOCUMENT / PLATFORM' : '文档与平台', S.sectionHead)],
      [C(en ? 'Project' : '项目', S.label), C(r.input.projectName, S.highlight)],
      [C(en ? 'Reference design' : '参考设计', S.label), C(`${source.title} · ${source.id}${ib ? '' : ' (v2 from file name; no footer version in RD)'}`, S.wrap)],
      [C(en ? 'HGX B300 compute nodes' : 'HGX B300 计算节点', S.label), C(`${fmt(r.arch.servers)} ${en ? 'nodes' : '节点'} / ${fmt(r.arch.gpus)} GPU`, S.highlight)],
      [C(en ? 'SU / Nodes per SU' : 'SU / 每 SU 节点数', S.label), C(`${fmt(r.arch.su)} / ${fmt(r.arch.nodesPerSU || (ib ? 72 : r.arch.plane === 'dual' ? 32 : 64))}`, S.value)],
      [C(en ? 'Compute Leaf / Spine / Core' : '计算 Leaf / Spine / Core', S.label), C(`${fmt(r.compute.leaves)} / ${fmt(r.compute.spines)} / ${fmt(r.compute.superspines || 0)}`, S.value)],
      [C(en ? 'CI Leaf / Spine / Core (shared)' : 'CI Leaf / Spine / 共享 Core', S.label), C(`${fmt(c.ciLeaf)} / ${fmt(c.ciSpine)} / ${fmt(c.ciCore || 0)}`, S.value)],
      [C(en ? 'HPS Leaf / OBJ&CP Leaf' : 'HPS Leaf / OBJ&CP Leaf', S.label), C(`${fmt(c.hpsLeaf)} / ${fmt(c.cpLeaf)}`, S.value)],
      [C(en ? 'Server groups' : '服务器接入', S.label), C(`${c.hpsSpec.label} × ${fmt(c.hpsQty)} · ${fmt(c.appQty)} ${en ? 'ordinary servers' : '台普通服务器'}`, S.value)],
      [C(en ? 'Total switches / optical modules' : '网络交换机 / 光模块合计', S.label), C(`${fmt(r.stats.totalSwitchCount || 0)} / ${fmt(r.stats.totalOptics || 0)}`, S.value)],
      [C(en ? 'Rack boundary' : '机柜边界', S.label), C(en ? 'No fixed HGX-node-per-rack procurement factor. Liquid 8 / air 4 nodes per rack are RoCE layout references only, and IB rack counts are facility/OEM inputs; this export does not imply GB300 rack sizing.' : '不将 HGX 节点换算成固定 NVIDIA 机柜数。液冷 8 / 风冷 4 节点/柜仅为 RoCE 布局参考，IB 机柜数由 OEM/机房条件决定；本导出不代表 GB300 机柜模型。', S.wrap)],
      [C(en ? 'Media / AVL boundary' : '介质与 AVL 边界', S.label), C(ib
        ? (en ? 'RD Table 10 identifies twin-port 1.6T OSFP OPNs for CX-8/Q3400; optical counts are derived separately at both ends. Cable lengths, coding and procurement require validation; ConnectX-8 remains single-port HCA.' : 'RD Table 10 给出 CX-8/Q3400 的 1.6T 双端口 OSFP 参考料号；两端分别推导模块数，不改变 CX-8 单端口 HCA 属性。线缆长度、编码与采购数量仍需项目复核。')
        : (en ? 'B300 Spectrum-X specifies DR4 up to 500 m, OSFP/MPO/lane rules, not a unique transceiver SKU or cable OPN. Optical modules are conditional endpoint mappings, not a certified purchasing AVL.' : 'B300 Spectrum-X RD 只规定 DR4（≤500m）、OSFP/MPO/lane 规则，未指定唯一收发器 SKU 或线缆 OPN。模块为条件式端点映射，不冒充认证采购 AVL。'), S.wrap)],
      [],
      [C(en ? 'REVIEW NOTES' : '复核提示', S.sectionHead)]
    ];
    (r.warnings || []).forEach((warning) => rows.push([C(en ? 'Warning' : '提醒', S.warning), C(warning, S.wrap)]));
    return { name: 'Summary', rows, width: [32, 98], autofilter: false, rowHeight: summaryHeight, merges: ['A1:B1', 'A2:B2'].concat(rows.map((row, i) => row.length === 1 && i > 2 ? `A${i + 1}:B${i + 1}` : null).filter(Boolean)) };
  }

  function b300CalcSheet(r, lang) {
    const en = lang === 'en';
    const a = r.arch, c = r.compute, cv = r.converged;
    const values = [
      ['HGX node quantity', a.servers, 'Actual HGX B300 server count; not NVL72 racks'],
      ['GPU quantity', a.gpus, '8 GPUs per HGX B300 node'],
      ['Scalable Units', a.su, `${a.nodesPerSU || (r.networkType === 'ib' ? 72 : a.plane === 'dual' ? 32 : 64)} nodes per SU for this rail mode`],
      ['Planning rack reference', a.racks, a.racks === null || a.racks === undefined ? 'Facility/OEM input; not generated from GB300 rules' : 'RoCE cooling reference only, not an RD fixed rack quantity'],
      ['Compute Leaf / Spine / Core', `${c.leaves} / ${c.spines} / ${c.superspines || 0}`, 'B300-specific RD design points; independent engine'],
      ['Node–Leaf links', c.trayLeafLinks, r.networkType === 'ib' ? '800G XDR; published 400G header conflict retained in review notes' : '400G-equivalent table count'],
      ['Native physical links', c.nativeNodeLeafLinks || c.trayToLeafPhysicalLinks || c.nodeLeafPhysicalLinks || c.trayLeafLinks, r.networkType === 'ib' ? '800G per HCA/rail' : (a.plane === 'dual' ? '400G MPO links' : '200G ports; twice the 400G equivalent table count')],
      ['Compute optical modules', c.optics, r.networkType === 'ib' ? 'A twin-port OSFP does not make ConnectX-8 a dual-port HCA; each link end is resolved independently' : 'Conditional module/cage mapping, exact optics and AVL still need procurement review'],
      ['CI Leaf / Spine / Core', `${cv.ciLeaf} / ${cv.ciSpine} / ${cv.ciCore || 0}`, 'Shared upper tier is counted once across CI / HPS / control'],
      ['HPS Leaf / OBJ&CP Leaf', `${cv.hpsLeaf} / ${cv.cpLeaf}`, 'User port demand meets its own minimum, shared top tier remains unique'],
      ['B300 sources', global.ReferenceProfiles.get('b300', r.networkType).source.id, 'See RD tables and warnings on the Summary sheet']
    ];
    const rows = [
      [C(en ? 'CALCULATION | HGX B300 NVL8 profile' : '计算逻辑 | HGX B300 NVL8 独立参考设计', S.title)],
      [C(en ? 'Static engine results with original RD references; no GB300 arithmetic substitutes.' : 'B300 引擎静态结果与原始 RD 依据；不套用 GB300 算法。', S.subtitle)],
      [],
      [C(en ? 'Parameter' : '参数', S.header), C(en ? 'Value' : '值', S.header), C(en ? 'RD / calculation disclosure' : 'RD / 推导与复核说明', S.header)]
    ];
    values.forEach(([label, value, note]) => rows.push([C(label, S.label), C(typeof value === 'number' ? value : String(value ?? '—'), typeof value === 'number' ? S.number : S.wrap), C(note, S.wrap)]));
    return { name: 'Calc', rows, width: [32, 28, 96], rowHeight: (row) => row <= 2 ? (row === 1 ? 32 : 22) : 30, merges: ['A1:C1', 'A2:C2'] };
  }

  function b300InputsSheet(r, lang) {
    const en = lang === 'en';
    const rows = [
      [C(en ? 'INPUTS | HGX B300 NVL8 source parameters' : '输入参数 | HGX B300 NVL8 源输入', S.title)],
      [C(en ? 'Engine snapshot. B300 network results differ from rack-driven GB300 results.' : '引擎快照；B300 使用节点与专属 RD，不等同于机柜驱动的 GB300。', S.subtitle)],
      [C('Parameter', S.header), C('Value', S.header), C('Unit / Type', S.header), C('Source', S.header)],
      [C('Platform', S.label), C('HGX B300 NVL8'), C('platform'), C(global.ReferenceProfiles.get('b300', r.networkType).source.id)],
      [C('Compute nodes', S.label), C(r.input.servers, S.number), C(en ? 'nodes' : '节点'), C(en ? 'User input (8 GPUs / node)' : '用户输入（8 GPU/节点）')],
      [C('Rail grouping', S.label), C(r.input.railGrouping || 'grouped'), C('topology option'), C(en ? 'RoCE only; grouped default / isolated optional' : 'RoCE：推荐 grouped，可选 isolated')],
      [C('Cooling reference', S.label), C(r.input.coolingMode || 'liquid'), C('planning reference'), C(en ? 'RoCE liquid=8, air=4 nodes/rack; not fixed purchase counts' : 'RoCE 液冷 8 / 风冷 4 节点/柜，仅为参考布置')],
      [C('Plane / Compute tier / Converged tier', S.label), C(`${r.arch.plane} / ${r.arch.computeTier} / ${r.arch.convergedTier}`), C('tier labels'), C(en ? 'Independent B300 resolver' : 'B300 独立层级解析')],
      [C('Switch model', S.label), C(r.input.switchModel), C('device'), C(en ? 'User selection within current RD' : '当前 RD 内的用户选择')],
      [C('HPS servers / port form', S.label), C(`${r.converged.hpsQty} × ${r.converged.hpsSpec.label}`), C(en ? 'servers / port form' : '台 / 端口形态'), C(en ? 'User input; not fixed by SU' : '用户输入；不随 SU 固定')],
      [C('Other server groups', S.label), C(r.converged.appGroups.map((group) => `${group.spec.label}×${group.qty}`).join(' + '), S.wrap), C('server groups'), C(en ? 'User input' : '用户输入')],
      [C('Management planning nodes', S.label), C(r.converged.controlNodes || 0, S.number), C(en ? 'planning nodes' : '规划节点'), C(en ? 'Documented sample assumption; not a universal mandatory buy' : 'RD 样例假设；非所有项目强制采购量')],
      [C('Rack-layout support', S.label), C('GB300 only'), C('scope boundary'), C(en ? 'B300 BOM generation/export is supported; GB300-only physical rack placement is not inferred' : '支持 B300 BOM 与导出，不推导 GB300 专属的物理机柜落位')]
    ];
    return { name: 'Inputs', rows, width: [30, 36, 28, 62], rowHeight: (row) => row <= 2 ? (row === 1 ? 32 : 22) : 28, merges: ['A1:D1', 'A2:D2'] };
  }

  function summarySheet(r, groups, lang) {
    if (isCustom(r)) return customSummarySheet(r, groups, lang);
    if (isB300Result(r)) return b300SummarySheet(r, groups, lang);
    const en = lang === 'en';
    const rows = [
      [C('NetworkFamily | GB300 NVL72 Network BOM', S.title)],
      [C(`${planets(r)[en ? 'en' : 'cn']} · ${en ? 'Design Review & Procurement Planning' : '设计评审与采购规划'}`, S.subtitle)],
      [],
      [C(en ? 'SOURCE MIX (doc = RA-mandated, assumption = project choice)' : '来源构成（doc=RA 规定，assumption=项目假设）', S.sectionHead)],
      [C(en ? 'Rows by tag' : '按标签统计行数'), C(sourceMix(r, en), S.highlight)],
      [],
      [C(en ? 'DOCUMENT INFORMATION' : '文档信息', S.sectionHead)],
      [C(en ? 'Project / Cluster' : '项目 / 集群', S.label), C(r.input.projectName, S.highlight)],
      [C(en ? 'BOM view' : 'BOM 视图', S.label), C(en ? ({ network: 'Network BOM', 'Network BOM': 'Network BOM', server: 'Server BOM', 'Server BOM': 'Server BOM', all: 'Network + Server BOM', 'All BOM': 'Network + Server BOM' }[r.exportView] || r.exportView) : r.exportView, S.value)],
      [C(en ? 'Network technology' : '网络技术', S.label), C(planets(r)[en ? 'en' : 'cn'], S.value)],
      [C(en ? 'Compute / Converged' : '计算网 / 融合网', S.label), C(`${tier(r, en, 'compute')} / ${tier(r, en, 'converged')}`, S.value)],
      [C(en ? 'Design basis / RD' : '设计依据 / RD', S.label), C(r.networkType === 'ib'
        ? 'NVIDIA Cloud Partner Reference Design — GB300 NVL72 with Quantum-3 InfiniBand · RD-12505-001-V5.1'
        : 'NVIDIA Cloud Partner Reference Design — GB300 NVL72 with Spectrum-X · NVIS139-NCPRA-GB300 v3', S.wrap)],
      [C(en ? 'Generated at' : '生成时间', S.label), C(r.generatedAt || today().toLocaleString('zh-CN'), S.value)],
      [C(en ? 'Revision' : '文档版本', S.label), C(r.exportRevision || 'v1.0', S.value)],
      [],
      [C(en ? 'CURRENT DESIGN' : '当前规模与架构摘要', S.sectionHead)],
      [C(en ? 'GPU racks / GPUs' : 'NVL72 机柜 / GPU 数量', S.label), C(`${fmt(r.arch.racks)} ${en ? 'racks' : '柜'} / ${fmt(r.arch.gpus)} GPUs`, S.highlight)],
      [C(en ? 'SU / SU Group' : 'SU / SU Group', S.label), C(`${fmt(r.arch.su)} ${r.networkType === 'ib' ? '× 16' : `× ${r.arch.racksPerSU}`} ${en ? 'racks' : '柜'}`, S.value)],
      [C(en ? 'Compute Leaf / Spine / SuperSpine' : '计算 Leaf / Spine / SuperSpine', S.label),
        C(`${fmt(r.compute.leaves)} / ${fmt(r.compute.spines)} / ${fmt(r.compute.superspines || 0)}`, S.value)],
      [C(en ? 'Converged TAN Leaf / Shared Spine / Core' : '融合 TAN Leaf / 共用 Spine / Core', S.label),
        C(`${fmt(r.converged.ciLeaf)} / ${fmt(r.converged.ciSpine)} / ${fmt(r.converged.ciCore || 0)}`, S.value)],
      [C(en ? 'Switches (compute / converged / OOB)' : '交换机（计算 / 融合 / OOB）', S.label),
        C(`${fmt(r.compute.switchCount)} / ${fmt(r.converged.switchCount)} / ${fmt(r.oob.switchCount)}`, S.value)],
      [C(en ? 'Additional switches to purchase (rack-native TOR excluded)' : '新增采购交换机（不含随柜TOR）', S.label),
        C(`${fmt(r.stats.purchaseSwitchCount)} ${en ? 'units' : '台'}；${en ? `${fmt(r.oob.inRackTor)} rack-native SN2201_M TORs are already provided with GB300 racks and excluded from new purchases` : `其中${fmt(r.oob.inRackTor)}台SN2201_M机架内TOR随机柜附带，不计入新增采购`}`, S.wrap)],
      [C(en ? 'HPS servers / HPS Leaf' : 'HPS 服务器 / HPS Leaf', S.label),
        C(`${fmt(r.converged.hpsQty)} (${r.converged.hpsSpec.label}) / ${fmt(r.converged.hpsLeaf)}`, S.value)],
      ...(r.converged.rdSizingMode === 'rd' ? [[C(en ? 'HPS sizing / RD baseline' : 'HPS 端口 / RD 最低规划', S.label), C(`${en ? 'RD baseline ' : 'RD 最低 '}${fmt(r.converged.hpsLeaf)} leaf × 64 = ${fmt(r.converged.hpsLeaf * 64)} downlinks · ${fmt(r.converged.hpsQty)} planned nodes (${r.converged.hpsSpec.label}) · ${en ? 'original input' : '原始输入'} ${fmt(r.converged.requestedHpsQty)}`, S.wrap)]] : []),
      [C(en ? 'HPS leaf 400G ports used / capacity' : 'HPS Leaf 400G 端口（已用 / 可用）', S.label), C(`${fmt(r.converged.hpsLeafPorts)} / ${fmt(r.converged.hpsCapacity)}`, S.value)],
      [C(en ? 'Other servers / OBJ&CP Leaf' : '其他服务器 / OBJ&CP Leaf', S.label), C(`${fmt(r.converged.appQty)} (${r.converged.appGroups.length} ${en ? 'types' : '类'}) / ${fmt(r.converged.cpLeaf)}`, S.value)],
      [C(en ? 'OBJ&CP Leaf ports used / capacity' : 'OBJ&CP Leaf 端口（已用 / 可用）', S.label), C(`${fmt(r.converged.requiredCpPorts)} / ${fmt(r.converged.cpCapacity)}`, S.value)],
      [C(en ? '800G / 400G links' : '800G / 400G 计算网链路', S.label), C(`${fmt(r.compute.totalLinks)} ${en ? (r.networkType === 'ib' ? '×800G' : '×400G eq.') : (r.networkType === 'ib' ? '×800G' : '×400G 等效')}`, S.value)],
      [],
      [C(en ? 'BOM COVERAGE' : 'BOM 范围与统计', S.sectionHead)],
      [C(en ? 'Network BOM lines' : '网络 BOM 行数', S.label), C(r.stats.networkLines || 0, S.value)],
      [C(en ? 'Server BOM lines' : '服务器 BOM 行数', S.label), C(r.stats.serverLines || 0, S.value)],
      [C(en ? 'Total optics' : '光模块总量', S.label), C(fmt(r.stats.totalOptics || 0), S.value)],
      [C(en ? 'Breakout modules / cables' : '分支模块 / 线缆', S.label), C(fmt(r.stats.totalBreakouts || 0), S.value)],
      [C(en ? 'Border Leaf uplinks' : 'Border Leaf 上联', S.label), C('2 groups × 16 × 400G = 2 × 6.4T', S.value)],
      [],
      [C(en ? 'REVIEW NOTES' : '复核提示', S.sectionHead)]
    ];
    const appRows = r.converged.appGroups.filter((g) => g.qty > 0).map((g) =>
      [C(en ? 'Ordinary server group' : '其他服务器分组', S.label), C(`${g.spec.label} × ${g.qty} → ${fmt(g.leaf400)} 400G ports (${g.spec.breakout})`, S.value)]
    );
    rows.push(...appRows);
    (r.warnings || []).forEach((w) => rows.push([C(en ? 'Warning' : '提醒', S.warning), C(w, S.wrap)]));
    if (r.reviewRequired) {
      const note = (r.errors && r.errors[0]) || (r.warnings && r.warnings[0]) || (en ? 'Engineering review required' : '需工程复核');
      rows.push([C(en ? 'Review required' : '需复核', S.warning), C(note, S.wrap)]);
    }
    rows.push([C(en ? 'Scope / next phase' : '范围与下一阶段', S.label), C(en ? 'This document covers network BOM and server quantities/port forms. Rack placement, power, CDU and facility layout belong to the next phase.' : '本文档仅覆盖网络 BOM 与服务器数量/端口形态。机柜落位、排列、电力、CDU 与机房设施规划在下一阶段完成。', S.wrap)]);
    rows.push([C(en ? 'Pricing / commodity' : '价格与商务项', S.label), C(en ? 'No pricing, tax, freight or spare-parts margin is included. Part numbers marked AVL must be validated against the approved vendor list.' : '本文档不含价格、税费、运费或备件比例；标注 AVL 的料号请按项目批准的供应商清单核对。', S.wrap)]);
    rows.push([C(en ? 'How to recalculate' : '复算方式', S.label), C(en ? 'The “Inputs” sheet holds source inputs and formula references. “Calc” contains the engine’s current results and a traceable formula explanation. “Link Calc” expands each connection into both optic ends and cable segments with quantities, formulas, OPNs and source levels. Out-of-range design-point snapping remains engine-controlled.' : '“Inputs” 保存源输入与关键公式引用；“Calc” 保存本工具当前计算结果及公式说明；“Link Calc” 按链路分别展开两端模块、线缆数量、详细算法、OPN 和依据级别。超出区间的设计点取整仍由计算引擎控制。', S.wrap)]);
    return { name: 'Summary', rows, width: [32, 96], autofilter: false, rowHeight: summaryHeight, merges: ['A1:B1','A2:B2'].concat(rows.map((row, i) => row.length === 1 && i > 2 ? `A${i + 1}:B${i + 1}` : null).filter(Boolean)) };
  }

  function detailHeight(row, cells) {
    if (row <= 2) return row === 1 ? 32 : 22;
    if (row === 4) return 24;
    if (row === 6) return 30;
    // Endpoint-specific optical rows carry a full specification, OPN and
    // source formula. Their explanation must remain readable, not clipped.
    const content = cells ? cells.map((cell) => String(cell && cell.value || '')).join(' ') : '';
    if (/MMS4X00/i.test(content)) return /描述存在冲突|Source rows 13\/38 conflict/.test(content) ? 156 : 104;
    return 42;
  }

  function attachLiveInputs(sheet, model, lang) {
    if (!model) return sheet;
    const en = lang === 'en';
    // All source and link cells live beside the purchasing rows on this sheet.
    sheet.rows[0][13] = C(en ? 'LIVE PARAMS | blue-highlighted inputs → linked quantities' : '动态参数 | 浅蓝色高亮输入 → 数量公式联动', S.sectionHead);
    sheet.rows[0][16] = C(en ? 'Same BOM sheet · review topology changes' : '同一BOM页内引用；改变设计点须复核', S.sectionHead);
    sheet.merges.push('N1:Q1');
    sheet.width = sheet.width.slice(0, 13).concat([26, 14, 12, 42]);
    while (sheet.rows.length < model.layout.lastRow) sheet.rows.push([]);
    model.rows.forEach((entry) => {
      const cells = sheet.rows[entry.row - 1];
      if (!cells) throw new Error(`Dynamic input row ${entry.row} has no BOM row`);
      const style = entry.type === 'group' ? S.sectionHead : (entry.editable ? S.highlight : S.number);
      const label = entry.label && (entry.label[lang] || entry.label[en ? 'en' : 'zh']);
      cells[13] = C(label || entry.key, entry.type === 'group' ? S.sectionHead : S.label);
      if (entry.type === 'group') {
        cells[14] = C('', S.sectionHead);
        cells[15] = C('', S.sectionHead);
        cells[16] = C('', S.sectionHead);
      } else {
        cells[14] = C(entry.value, style, entry.formula || null);
        cells[15] = C(entry.unit, style);
        cells[16] = C(en ? entry.noteEn : entry.noteZh, S.wrap);
      }
    });
    return sheet;
  }

  function pricingRow(price, en) {
    const priced = Number.isFinite(price.unitPrice);
    const subtotal = Number.isFinite(price.subtotal);
    const statusText = {
      quoted: en ? 'Quoted source price' : '源价表实价',
      estimate: en ? 'Estimated unit price' : '估算单价',
      'third-party': en ? 'Third-party quote' : '实价（第三方）',
      'older-price': en ? 'Older 10-28 quote' : '10-28旧批次实价',
      included: en ? 'Included with rack, not purchased separately' : '随柜附带 / 不另购',
      'customer-supplied': en ? 'Customer supplied / unallocated' : '客户自备 / 未拆单价',
      'quantity-tbd': en ? 'Quantity TBD' : '数量待定',
      'family-split': en ? 'Family total priced by OPN' : '同系列OPN分项合计',
      tbd: en ? 'RFQ / not priced' : '待询价'
    };
    return [
      C(price.status === 'family-split' ? (en ? 'Priced by OPN' : '按OPN分项') : (priced ? price.unitPrice : (price.status === 'quantity-tbd' ? (en ? 'Qty TBD' : '数量待定') : (en ? 'RFQ' : '待询价'))), price.status === 'family-split' ? S.wrap : priced ? S.number : S.wrap),
      C(price.currency || '—', S.wrap),
      C(subtotal ? price.subtotal : '—', S.number),
      C(statusText[price.status] || price.status, price.status === 'tbd' ? S.warning : S.wrap),
      C(price.source ? `${price.quoteDate || '未定日期'} · ${price.quoteNo || '—'} · ${price.source}` : '—', S.wrap),
      C(price.note || '', S.wrap)
    ];
  }

  function attachPricing(sheet, pricing, lang) {
    const en = lang === 'en';
    const labels = en ? ['Unit price','Currency','Line total','Price type / status','Source / date','Pricing notes']
      : ['参考单价','币种','参考小计','报价类型 / 状态','报价来源 / 日期','核价说明'];
    labels.forEach((label, i) => { sheet.rows[5][13 + i] = C(label, S.header); });
    sheet.width = sheet.width.concat([14, 8, 18, 18, 36, 30]);
    sheet.rows[0][13] = C(en ? 'REFERENCE ESTIMATE | customer-provided rates' : '参考报价 | 来源为您的价目表，非厂商保证价格', S.sectionHead);
    sheet.merges.push('N1:S1');
    const count = pricing.countStatus;
    const coverage = en ? `${pricing.pricedCount}/${pricing.quotes.length} lines priced; ${count.tbd} to quote; ${count['quantity-tbd']} quantities TBD; ${count.included} included hardware. Unknown prices and unallocated cables are excluded.`
      : `已报价 ${pricing.pricedCount}/${pricing.quotes.length} 行；${count.tbd} 行待询价；${count['quantity-tbd']} 行数量待定；${count.included} 行随柜附带。缺价、未确定数量及未拆分包价不计入总价。`;
    sheet.rows[2][13] = C(coverage, S.note);
    sheet.merges.push('N3:S3');
    pricing.byCurrency.forEach((total, i) => {
      const r = 4 + i;
      sheet.rows[r - 1][13] = C(en ? 'Estimated subtotal' : '已报价物料小计', S.label);
      sheet.rows[r - 1][14] = C(total.currency, S.wrap);
      sheet.rows[r - 1][15] = C(total.amount, S.number);
      sheet.rows[r - 1][16] = C(en ? 'Excluding taxes/unpriced lines' : '未税、缺价及数量待定项不计入', S.wrap);
      sheet.rows[r - 1][17] = C(`${global.BOMPricing.formatMoney(total.quoted, total.currency)} ${en ? 'quoted' : '实价类'} + ${global.BOMPricing.formatMoney(total.estimate, total.currency)} ${en ? 'estimated' : '估算部分'}`, S.wrap);
      sheet.rows[r - 1][18] = C(en ? 'Reference estimate; confirm discounts, taxes, shipping and payment terms' : '仅参考估算；折扣、税费、运费及付款条件仍需确认', S.wrap);
    });
    return sheet;
  }

  function detailSheet(groups, lang, includePricing) {
    const en = lang === 'en';
    const rows = [
      [C(en ? 'BOM DETAIL | Network & Server Areas' : 'BOM 明细 | 网络与服务器分区', S.title)],
      [C(en ? 'Separated sections: N2 TAN / N3 HPS / N4 OBJ&CP. Within each section, this connection’s optics and cable stay together. Shared Spine hardware is listed only in N2.' : '融合网络分开显示：N2为TAN/CI、N3为HPS、N4为OBJ&CP与控制；每段Link的两侧模块和线缆相邻。共享Spine硬件仅在N2列一次，不按业务分区重复采购。', S.subtitle)],
      [],
      [C(en ? 'Static purchasing snapshot. Quantities and amounts are numeric values. Calculation logic is retained as text, not live Excel formulas.' : '静态采购清单：数量、单价与小计均为数值；计算逻辑保留在说明列，不使用Excel自动重算公式。含报价时N:S为连续的报价列。', S.note)],
      [],
      [
        C(en ? 'Section' : '分区', S.header),
        C(en ? 'Domain' : '域', S.header),
        C(en ? 'Item ID' : '物料编号', S.header),
        C(en ? 'Type' : '物料类型', S.header),
        C(en ? 'Model / Specification' : '型号 / 规格', S.header),
        C(en ? 'Description' : '说明', S.header),
        C(en ? 'Qty' : '数量', S.header),
        C(en ? 'Unit' : '单位', S.header),
        C(en ? 'Calculation basis' : '计算依据 / 公式逻辑', S.header),
        C(en ? 'Source tag' : '标记', S.header),
        C('PN1（OPN）', S.header),
        C(en ? 'Manufacturer PN2 / Model' : 'PN2（厂家型号）', S.header),
        C(en ? 'RA reference / disclosure' : 'RA 引用 / 假设披露', S.header)
      ]
    ];
    const headings = {
      N2: ['TAN / CI 融合网络', 'TAN / CI converged fabric'],
      N3: ['HPS 存储接入', 'HPS storage access'],
      N4: ['OBJ&CP / 控制接入', 'OBJ&CP / control access'],
      N5: ['OOB 管理网络', 'OOB management network'],
      N9: ['备件物料（设备1%，模块与线缆3%）', 'Spare units (equipment 1%, modules and cables 3%)']
    };
    const merges = ['A1:M1','A2:M2','A3:M3','A4:M4','A5:M5'];
    const seenHeadings = new Set();
    const pricing = includePricing ? global.BOMPricing.summarize(groups, global.BOM_PRICE_DATA) : null;
    const priceByItem = new Map();
    if (pricing) pricing.quotes.forEach((entry) => priceByItem.set(entry.item, entry.price));
    groups.forEach((group, gi) => {
      if (group.spareSection) {
        rows.push([C(en ? group.nameEn : group.name, S.sectionHead), ...Array.from({ length: 12 }, () => C('', S.sectionHead))]);
        const spareHeaderRow = rows.length;
        merges.push(`A${spareHeaderRow}:M${spareHeaderRow}`);
        if (pricing) merges.push(`N${spareHeaderRow}:S${spareHeaderRow}`);
      }
      const area = group.id.split(/\s/)[0];
      const heading = headings[area];
      if (heading && !seenHeadings.has(area)) {
        seenHeadings.add(area);
        rows.push([C(`${area} | ${heading[en ? 1 : 0]}`, S.sectionHead), ...Array.from({ length: 12 }, () => C('', S.sectionHead))]);
        merges.push(`A${rows.length}:M${rows.length}`);
      }
      group.items.forEach((item, index) => {
        const shared = global.CsvBomExport.itemRow(group, item, index, lang);
        const cells = shared.map((value, column) => column === 6 ? quantityCell(item) : C(value, gi % 2 ? S.wrap : S.alternate));
        const [pn1, pn2] = referenceParts(item);
        cells.push(C(pn1, gi % 2 ? S.wrap : S.alternate));
        cells.push(C(pn2, gi % 2 ? S.wrap : S.alternate));
        cells.push(C(raRef(item, en), gi % 2 ? S.wrap : S.alternate));
        if (pricing) {
          const price = priceByItem.get(item);
          if (!price) throw new Error(`报价映射缺失：${item.itemUid || item.model}`);
          pricingRow(price, en).forEach((cell, i) => { cells[13 + i] = cell; });
        }
        rows.push(cells);
      });
    });
    const sheet = { name: 'BOM', rows, width: [26, 8, 12, 14, 28, 42, 9, 9, 32, 13, 23, 29, 30], autofilter: true, frozen: true, rowHeight: detailHeight, merges };
    return pricing ? attachPricing(sheet, pricing, lang) : sheet;
  }

  function calcSheet(r, lang) {
    if (isCustom(r)) return customCalcSheet(r, lang);
    if (isB300Result(r)) return b300CalcSheet(r, lang);
    const en = lang === 'en';
    const rows = [
      [C(en ? 'CALCULATION LOG | Current engine output and formula text' : '计算逻辑 | 引擎当前输出与公式文本', S.title)],
      [C(en ? 'Linked to Inputs. Values are cached results of the current configuration.' : '与 Inputs 关联；数值为当前配置的引擎计算缓存结果。', S.subtitle)],
      [],
      [C(en ? 'Parameter' : '参数', S.header), C(en ? 'Current value' : '当前值', S.header), C(en ? 'Excel formula' : 'Excel 公式', S.header), C(en ? 'Explanation / source rule' : '推导说明 / 来源规则', S.header)],
      []
    ];
    const calcRows = [
      ['SU / SU Group', '=ROUNDUP(Inputs!B4/Inputs!B5,0)', `CEILING(${r.input.racks}/${r.arch.racksPerSU}) = ${r.arch.su}`],
      ['Design racks', '=Inputs!B6*Inputs!B5', `SU × ${r.arch.racksPerSU} = ${fmt(r.arch.racks)}`],
      ['GPU quantity', '=Inputs!B7*72', `${fmt(r.arch.racks)} × 72 = ${fmt(r.arch.gpus)}`],
      ['Compute Leaf', '=Inputs!B22', `=16 × SU (${r.networkType === 'ib' ? 'IB SU Group' : 'RoCE SU / Dual variant'})`],
      ['Compute Spine', '=Inputs!B21', `${r.compute.spineProvision || 'Document scaling rule'} = ${fmt(r.compute.spines)}`],
      ['Node/Tray-Leaf links', '=Inputs!B23', `${fmt(r.arch.racks)} racks × ${Math.round(r.compute.trayLeafLinks / r.arch.racks)}`],
      ['Leaf-Spine links', '=Inputs!B24', `${fmt(r.compute.leaves)} × ${r.compute.leafUplinkFactor || 0} = ${fmt(r.compute.leafSpineLinks)}`],
      ['HPS server quantity', '=Inputs!B9', `User input: ${fmt(r.converged.hpsQty)}`],
      ['HPS leaf 400G ports', '=Inputs!B11', `${fmt(r.converged.hpsQty)} × ${r.converged.hpsSpec.leafPorts} = ${fmt(r.converged.hpsLeafPorts)}`],
      ['HPS Leaf', 'RA minimum vs server port demand; see Inputs', `max(document-min / required) = ${fmt(r.converged.hpsLeaf)}`, `max(document-min / required) = ${fmt(r.converged.hpsLeaf)}`],
      ['Other server quantity', '=Inputs!B12', `${fmt(r.converged.appGroups.length)} groups = ${fmt(r.converged.appQty)}`],
      ['OBJ&CP Leaf 400G ports required', '=Inputs!B14', `${fmt(r.converged.requiredCpPorts)} ports; group total of ceil(total ports / breakout)`],
      ['OBJ&CP Leaf', 'RA minimum and required port capacity', `max(document-min, CEILING(required / 120)) = ${fmt(r.converged.cpLeaf)}`],
      ['OOB group', '=Inputs!B16', `ceil(racks / ${r.arch.oobRacksPerSU || 14}) = ${fmt(r.oob.oobSU)}`],
      ['In-rack SN2201 TOR', '=Inputs!B17', `2 × ${fmt(r.arch.racks)} = ${fmt(r.oob.inRackTor)}`],
      ['OOB management leaf', '=Inputs!B18', `${fmt(r.oob.suMgmtLeaf)} switches`],
      ['OOB Spine total', '=Inputs!B19', `${fmt(r.oob.perSuSpine)} + ${fmt(r.oob.otherSpine)} = ${fmt(r.oob.oobSpine)}`],
      ['Border Leaf-Spine 400G links', '=Inputs!B20', `2 groups × 16 × 400G = 2 × 6.4T (32 links)`],
      ['800G compute optics', r.networkType === 'ib' ? 'Quantum-3 XDR / Table 11' : 'Spectrum-X DR4 / endpoint cages', `${fmt(r.compute.optics)} transceivers; Speed and count are package-specific, see BOM and Link Calc detail.`]
    ];
    const snapped = !!r.arch.designPointAdjusted;
    calcRows.forEach(([name, formula, explanation], i) => {
      let value;
      if (i === 0) value = r.arch.su;
      else if (i === 1) value = r.arch.racks;
      else if (i === 2) value = r.arch.gpus;
      else if (i === 3) value = r.compute.leaves;
      else if (i === 4) value = r.compute.spines;
      else if (i === 5) value = r.compute.trayLeafLinks;
      else if (i === 6) value = r.compute.leafSpineLinks;
      else if (i === 7) value = r.converged.hpsQty;
      else if (i === 8) value = r.converged.hpsLeafPorts;
      else if (i === 9) value = r.converged.hpsLeaf;
      else if (i === 10) value = r.converged.appQty;
      else if (i === 11) value = r.converged.requiredCpPorts;
      else if (i === 12) value = r.converged.cpLeaf;
      else if (i === 13) value = r.oob.oobSU;
      else if (i === 14) value = r.oob.inRackTor;
      else if (i === 15) value = r.oob.suMgmtLeaf;
      else if (i === 16) value = r.oob.oobSpine;
      else if (i === 17) value = r.converged.border.groups * r.converged.border.uplinksPerGroup;
      else value = r.compute.optics;
      rows.push([
        C(name, S.label),
        C(value, S.number, (!snapped || i > 2) && formula.startsWith('=') ? formula : null),
        C(formula, S.formula),
        C(explanation, S.wrap)
      ]);
    });
    rows.push([]);
    rows.push([C(en ? 'FORMULA HANDLING' : '公式处理说明', S.sectionHead)]);
    rows.push([C('Source vs. formulas', S.label), C(en ? 'Input-driven quantities use workbook formulas where meaningful. Table-provisioned values (e.g. spine tiers, converged tiers and IB three-tier topology) stay as current engine-derived values with textual rule references to avoid invalid extrapolation.' : '规模类输入相关数量使用 Excel 公式；分档预置值（Spine 阶梯、融合分层、IB 三层设计点等）保持引擎结果并附文字规则，避免无依据外推。', S.wrap)]);
    rows.push([C('Recalculation', S.label), C(en ? 'If you edit Inputs, review all affected cells before using this document as a pricing reference. The definitive result is obtained by regenerating in BOM Studio.' : '如修改 Inputs，请先用 BOM Studio 重算并复核全部受影响单元格；最终以网页工具重新生成为准。', S.wrap)]);
    if (snapped) rows.push([C('Design-point snap', S.warning), C(en ? 'This run was snapped to a published three-tier design point. SU / design racks / GPU cells are static snapshots and must not be recalculated from the raw rack input alone.' : '本次结果吸附到公开三层设计点。SU / 设计机柜 / GPU 单元格为静态快照，不能只按原始机柜输入重算。', S.wrap)]);
    return { name: 'Calc', rows, width: [26, 12, 28, 82], rowHeight: (row) => row <= 2 ? (row === 1 ? 32 : 22) : 28, merges: ['A1:D1','A2:D2'] };
  }

  function inputsSheet(r, lang) {
    if (isCustom(r)) return customInputsSheet(r, lang);
    if (isB300Result(r)) return b300InputsSheet(r, lang);
    const manual = (key) => r.architectureOverrides && r.architectureOverrides[key] !== undefined;
    const en = lang === 'en';
    const rows = [
      [C(en ? 'INPUTS | Source parameters and editable calculation references' : '输入参数 | 源参数与可编辑公式引用', S.title)],
      [C(en ? 'Edit only where the architecture allows it. Always validate after changes.' : '仅修改架构允许的输入项；修改后必须重新校验。', S.subtitle)],
      [C(en ? 'Parameter' : '参数', S.label), C(en ? 'Value' : '值', S.header), C(en ? 'Unit / Type' : '单位 / 类型', S.header), C(en ? 'Source' : '来源', S.header)],
      [C('NVL72 rack count'), C(r.input.racks, S.number), C(en ? 'racks' : '柜'), C(en ? 'User input' : '用户输入')],
      [C('Racks per SU'), C(r.arch.racksPerSU, S.number), C('racks/SU'), C(r.networkType === 'ib' ? '16' : (r.arch.plane === 'dual' ? '2' : '7'))],
      [C('SU / SU Group'), C(r.arch.su, S.number, r.arch.designPointAdjusted ? null : '=ROUNDUP(B4/B5,0)'), C(r.networkType === 'ib' ? 'IB Group' : 'RoCE SU'), C(r.networkType === 'ib' ? 'IB SU Group = ceil(racks/16)' : 'SU = ceil(racks / SU size)')],
      [C('Design racks'), C(r.arch.racks, S.number, r.arch.designPointAdjusted ? null : '=B6*B5'), C(en ? 'racks' : '柜'), C(r.arch.designPointAdjusted ? 'Three-tier design point; static snapshot' : 'Snapped by SU size')],
      [C('GPU quantity'), C(r.arch.gpus, S.number, r.arch.designPointAdjusted ? null : '=B7*72'), C('GPU'), C('72 GPUs / rack')],
      [C('HPS servers'), C(r.converged.hpsQty, S.number), C(en ? 'servers' : '台'), C(r.converged.rdSizingMode === 'rd' ? (en ? `RD baseline; original input ${r.converged.requestedHpsQty}` : `RD 最低规划（原始输入 ${r.converged.requestedHpsQty} 台）`) : (en ? 'User input' : '用户输入'))],
      [C('HPS port form'), C(r.converged.hpsSpec.label), C('Port form'), C(en ? 'User input' : '用户输入')],
      [C('HPS leaf 400G ports'), C(r.converged.hpsLeafPorts, S.number, `=B9*${r.converged.hpsSpec.leafPorts}`), C('400G ports'), C(en ? `${r.converged.hpsSpec.leafPorts} leaf ports per HPS server` : `每台 ${r.converged.hpsSpec.leafPorts} 个 400G Leaf 端口`)],
      [C('Other servers'), C(r.converged.appQty, S.number), C(en ? 'servers' : '台'), C(en ? 'User input (sum)' : '用户输入合计')],
      [C('Other server groups'), C(r.converged.appGroups.map((g) => `${g.spec.label}×${g.qty}`).join(' + '), S.wrap), C('Port forms'), C(en ? 'Multiple groups supported' : '支持多个端口分组')],
      [C('OBJ&CP Leaf required 400G ports'), C(r.converged.requiredCpPorts, S.number), C('400G ports'), C(en ? 'Group ceiling by breakout' : '按各组端口 / 分支比向上取整后汇总')],
      [C('HPS Leaf / OBJ&CP Leaf'), C(`${r.converged.hpsLeaf} / ${r.converged.cpLeaf}`), C('Count'), C(en ? 'Sizing result' : '自动规模推导')],
      [C('OOB group'), C(r.oob.oobSU, S.number, `=ROUNDUP(B7/${r.arch.oobRacksPerSU || 14},0)`), C(en ? `per ${r.arch.oobRacksPerSU || 14}-rack group` : `每 ${r.arch.oobRacksPerSU || 14} 柜一组`), C(en ? 'IB row or RoCE SU' : 'IB 按行 / RoCE 按 SU')],
      [C('In-rack SN2201 TOR'), C(r.oob.inRackTor, S.number, '=B7*2'), C(en ? 'switches' : '台'), C(en ? '2 switches per NVL72 rack' : '每 GB300 柜 2 台')],
      [C('OOB management leaf'), C(r.oob.suMgmtLeaf, S.number, `=7*B16`), C(en ? 'switches' : '台'), C(en ? 'Seven end-of-row leaves per IB row / RoCE HAC' : '每个 IB 行 / RoCE HAC 配置 7 台行末 OOB Leaf')],
      [C('OOB Spine total'), C(r.oob.oobSpine, S.number, manual('oobSpine') || manual('oobOtherSpine') ? null : `=2*B16+${r.oob.otherSpine}`), C(en ? 'switches' : '台'), C(en ? 'Per-group + other pod OOB Spine' : '每组 OOB Spine + 其他 Pod')],
      [C('Border Leaf-Spine 400G links'), C(r.converged.border.groups * r.converged.border.uplinksPerGroup, S.number, '=2*16'), C('400G links'), C(en ? 'Each border group ≥ 6.4T' : '每组 ≥6.4T')],
      [C('Compute Spine'), C(r.compute.spines, S.number), C(en ? 'switches' : '台'), C(r.compute.spineProvision || 'Document step value')],
      [C('Compute Leaf'), C(r.compute.leaves, S.number, manual('computeLeaf') ? null : `=B6*${r.arch.plane === 'dual' ? 8 : 16}`), C(en ? 'switches' : '台'), C(r.networkType === 'ib' ? '16 per IB SU Group' : '16 per quad SU / 8 per dual SU')],
      [C(r.networkType === 'ib' ? 'Node-Leaf 800G links' : 'Tray-Leaf 400G-equivalent links'), C(r.compute.trayLeafLinks, S.number, `=B7*${Math.round(r.compute.trayLeafLinks / r.arch.racks)}`), C(r.networkType === 'ib' ? '800G links' : '400G-equivalent links'), C(en ? 'Per rack constant' : '按每柜端口数量')],
      [C('Leaf-Spine 400G-equivalent links'), C(r.compute.leafSpineLinks, S.number, manual('computeLeaf') ? null : `=B22*${r.compute.leafUplinkFactor || 0}`), C(r.networkType === 'ib' ? '800G links' : '400G-equivalent links', S.wrap), C(en ? 'Leaf x uplink factor' : 'Leaf × 上联系数')],
      [],
      [C('Other server port groups', S.sectionHead)]
    ];
    r.converged.appGroups.forEach((group) => {
      rows.push([
        C(`${group.spec.label} × ${group.qty}`, S.label),
        C(group.leaf400, S.number, `=ROUNDUP(${group.qty * group.spec.ports}/${group.spec.speed === 100 ? 4 : 2},0)`),
        C('400G leaf ports'),
        C(`${fmt(group.ports)} ${en ? 'ports' : '端口'} · ${group.spec.breakout} · ${group.spec.ports} ${en ? 'ports/server' : '端口/台'}`)
      ]);
    });
    const overrideRows = Object.entries(r.architectureOverrides || {});
    if (overrideRows.length) {
      rows.push([], [C(en ? 'MANUAL ARCHITECTURE OVERRIDES' : '人工架构覆盖', S.sectionHead)]);
      overrideRows.forEach(([key, value]) => {
        const label = global.BOMArchitecture && global.BOMArchitecture.NODES[key] ? global.BOMArchitecture.NODES[key].label : key;
        rows.push([C(label, S.warning), C(value, S.number), C(en ? 'Fixed manually' : '人工固定'), C(`${en ? 'Automatic value' : '自动值'}: ${r.architectureAuto[key]}`)]);
      });
    }
    if ((r.capacityChecks || []).length) {
      rows.push([], [C(en ? 'CAPACITY CHECKS - REVIEW REQUIRED' : '容量检查（需复核）', S.sectionHead)]);
      r.capacityChecks.forEach((check) => rows.push([C(check.id, check.used > check.capacity ? S.warning : S.label), C(check.used, S.number), C(check.unit), C(`${en ? 'Capacity' : '容量'}: ${check.capacity}`)]));
    }
    if ((r.converged.opticalCageChecks || []).length) {
      rows.push([], [C(en ? 'OPTICAL CAGE BUDGET - 64 OSFP / 32 QSFP-DD' : '光学笼位预算（64 OSFP / 32 QSFP-DD）', S.sectionHead)]);
      r.converged.opticalCageChecks.forEach((check) => rows.push([
        C(`${check.deviceKey} (${check.deviceLabel || ''})`, check.valid ? S.label : S.warning),
        C(check.used, S.number),
        C(check.unit),
        C(`${en ? 'Capacity' : '容量'}: ${check.capacity}${check.valid ? '' : (en ? ' · OVER BUDGET' : ' · 超预算')}`)
      ]));
    }
    return { name: 'Inputs', rows, width: [28, 14, 22, 62], rowHeight: (row) => row <= 2 ? (row === 1 ? 32 : 22) : 26, merges: ['A1:D1','A2:D2'] };
  }

  function build(r, groups, lang, viewLabel, options) {
    const opts = options || {};
    // GB300 default: one purchasing-facing BOM sheet with static numeric values.
    const onlyBom = opts.singleSheet || (opts.format !== 'full' && !isB300Result(r));
    const includePricing = opts.pricing === 'reference' || opts.includePricing === true;
    if (includePricing && (!global.BOMPricing || !global.BOM_PRICE_DATA)) {
      throw new Error('缺少已导入的参考价目表，无法生成报价；请加载pricing-data.js与pricing-engine.js。');
    }
    // Dynamic-BOM formula linking is intentionally omitted from the static export.
    r.exportPresentation = 'static numbers; no Excel formulas; excludes N8 pending/out-of-scope';
    r.exportRevision = `design rev.${r.revision || 1} · XLSX v1.6`;
    r.exportView = viewLabel || (lang === 'en' ? 'Current BOM' : '当前 BOM');
    r.generatedAt = today().toLocaleString('zh-CN');
    const isSpareItem = (item) => !!(item && (item.spare || item.tag === 'spare' || item.category === 'N9'));
    const purchasingGroups = (groups || [])
      .filter(group => !/^N8(?:$|[-\s·])/.test(String(group.id)))
      .map(group => {
        if (!group || group.isSpareGroup) return group;
        const items = group.items || [];
        if (!items.some(isSpareItem)) return group;
        return Object.assign({}, group, { items: items.filter(item => !isSpareItem(item)) });
      })
      .filter(group => group && (group.isSpareGroup || (group.items || []).length));
    const linked = global.Materials.organizeLinkRows(purchasingGroups);
    const hasSpareGroup = linked.some((group) => group.isSpareGroup
      || /^N9(?:$|[-\s·])/.test(String(group.id))
      || ((group.items || []).length > 0 && group.items.every(isSpareItem)));
    if (global.BOMSpares && !hasSpareGroup) {
      const spareGroup = global.BOMSpares.makeGroup(r, linked);
      if (spareGroup) linked.push(spareGroup);
    }
    // Keep N2 / N3 / N4 as human-readable business sections.
    // Link grouping is within each section; shared Spine hardware is not copied.
    const detailGroups = global.BOMSpares ? global.BOMSpares.groupSections(linked) : linked;
    const sheets = onlyBom ? [detailSheet(detailGroups, lang, includePricing)]
      : [summarySheet(r, groups, lang), detailSheet(detailGroups, lang), global.LinkCalcDocument.buildSheet(r, lang), calcSheet(r, lang), inputsSheet(r, lang)];
    if (!onlyBom && r.oob && r.oob.fanoutPlan) sheets.splice(1, 0, global.LinkCalcDocument.buildWiringSheet(r, lang));
    return global.XLSXWriter.makeWorkbook(sheets, {
      title: `${r.input.projectName} - ${isB300Result(r) ? `${r.arch.servers} HGX B300 nodes` : `${r.arch.racks} racks`} BOM`,
      description: `${planets(r)[lang === 'en' ? 'en' : 'cn']} · Network and server quantity/port-form BOM`
    });
  }

  global.BomDocument = { build };
})(typeof window !== 'undefined' ? window : globalThis);
