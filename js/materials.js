/* Shared material taxonomy for the browser table and XLSX/CSV exporters. */
(function (global) {
  'use strict';

  const TYPES = {
    switch:   { id: 'M1', cn: '交换机', en: 'Network Switches', color: '#58f0b8' },
    optic:    { id: 'M2', cn: '光模块', en: 'Optical Transceivers', color: '#d17bff' },
    breakout: { id: 'M3', cn: '分支模块', en: 'Breakout Modules', color: '#80b4ff' },
    adapter:  { id: 'M11', cn: '接口适配器', en: 'Port Adapters', color: '#84aff4' },
    patchPanel: { id: 'M13', cn: '光纤配线面板（无源分支附件）', en: 'Passive Fiber Patch Panels', color: '#7ce6d2' },
    cable:    { id: 'M4', cn: '线缆', en: 'Cables & Connectivity', color: '#74ceff' },
    shuffle:  { id: 'M5', cn: 'Shuffle / 配线', en: 'Shuffle & Patching', color: '#b19cff' },
    server:   { id: 'M6', cn: '服务器', en: 'Servers', color: '#62c6a5' },
    power:    { id: 'M7', cn: '电源与辅材', en: 'Power & Accessories', color: '#ffc46b' },
    software: { id: 'M8', cn: '软件与服务', en: 'Software & Services', color: '#c1ccdc' },
    other:    { id: 'M9', cn: '其他', en: 'Other', color: '#93a4b8' },
    spares:   { id: 'M12', cn: '备件物料', en: 'Spare units', color: '#f9bd67' },
    tbd:      { id: 'M10', cn: '待定 / 范围外', en: 'TBD / Out of Scope', color: '#ff8eab' }
  };
  const ORDER = ['switch', 'optic', 'breakout', 'adapter', 'patchPanel', 'cable', 'shuffle', 'server', 'power', 'software', 'other', 'spares', 'tbd'];

  function classify(item) {
    if (!item) return TYPES.other;
    if (item.typeKey && TYPES[item.typeKey]) return TYPES[item.typeKey];
    if (item.lineSpec && item.lineSpec.kind === 'patch-panel') return TYPES.patchPanel;
    if (item.lineSpec && item.lineSpec.kind === 'cable') return TYPES.cable;
    if (item.lineSpec && item.lineSpec.kind === 'adapter') return TYPES.adapter;
    if (item.lineSpec && item.lineSpec.kind === 'transceiver') return TYPES.optic;
    if (item.tag === 'tbd') return TYPES.tbd;
    const model = String(item.model || '');
    const description = String(item.description || '');
    const text = `${model} ${description}`.toLowerCase();

    // Logical link rows are not switch purchases even though their names
    // contain Leaf/Spine. Keep them in the connectivity material class.
    if (/Border\s+Leaf-Spine\s+400G\s+(?:链路|Links?)/i.test(model)) return TYPES.cable;
    if (/(?:BCM 控制节点|Slurm Login 节点|K8s 控制面节点|NMX-M 节点|NMC 节点)/i.test(model)) return TYPES.server;

    // Known switch models are hardware even when their descriptions contain
    // OSFP cages / ports. Do not classify the switch as an optical module.
    if (/电源线|power\s*-?\s*cord/i.test(model)) return TYPES.power;
    if (/^Firewall\b/i.test(model)) return TYPES.switch;
    if (/^NVIDIA\s+(?:Spectrum|Quantum-3)\b/i.test(model) && !/光模块|Transceiver|电源线|power\s*-?\s*cord|线缆|Cable|跳线/i.test(text)) return TYPES.switch;
    if (!item.lineSpec && /EOLO-|适配器|\badapter\b/i.test(text)) return TYPES.adapter;
    if (/shuffle/i.test(model)) return TYPES.shuffle;
    if (/1\s*:\s*[24]|breakout|分支|split/.test(model)) return TYPES.breakout;
    if (!/transceiver|光模块|分支模块|patch panel|配线架/i.test(text) && /MPO|LC-LC|LC\/(?:UPC|APC)-LC\/(?:UPC|APC)|patch cord|光缆|跳线|铜缆|jumper/i.test(text)) return TYPES.cable;
    if (/\b(?:DAC|AOC)\b|铜缆|Cat6(?:A)?\b/i.test(model)) return TYPES.cable;
    if (/MPO|fiber cable|optical cable|铜缆|主干|跳线|cable|patch cable/i.test(model)) return TYPES.cable;
    if (/transceiver|光模块|\bdr4\b|\bosfp\b|\bqsfp|\bsfp\+?\b|模块（.*侧|mms4|mma1b|q3400 fnm/i.test(text)) return TYPES.optic;
    if (/配线架|patch panel|ODF|ob paired|ob paired/i.test(text)) return TYPES.shuffle;
    if (/电源架|电源线|power[- ]?cord|power[- ]?supply|power[- ]?shelf|\bPSU\b|\bPDU\b|\bCDU\b|漏液检测|机柜漏液/.test(text)) return TYPES.power;
    if (/software|subscription|enterprise support|nv(_?)?ex|nva|nvis|软件|订阅|企业支持|服务与软件|NMVA/.test(text)) return TYPES.software;
    if (/server|rack|\bufm\b.*\bappliance\b|nvidia gb300|gb300 server|nvl72 server|hps|控制节点|服务器/i.test(model)) return TYPES.server;
    if (/switch|leaf|spine|router|tor/i.test(model)) return TYPES.switch;
    if (/cable|mpo|lc-lc|fiber|线缆|连接件|光缆/.test(text)) return TYPES.cable;
    if (/module|光模块|模块/.test(text)) return TYPES.optic;
    return TYPES.other;
  }

  // A physical-link presentation is orthogonal to the procurement category.
  // It only attaches provenance and orders existing rows; it never adds,
  // removes or changes the quantity of a sold item.
  const LINK_LABELS = {
    'compute|leaf-spine': ['计算 Leaf ↔ Spine', 'Compute Leaf ↔ Spine'],
    'compute|node-leaf': ['计算节点/GPU ↔ 计算 Leaf（含 Shuffle）', 'GPU / Compute node ↔ Compute Leaf (including Shuffle)'],
    'ci|leaf-spine': ['TAN Leaf ↔ Shared Spine', 'TAN Leaf ↔ Shared Spine'],
    'ci|node-leaf': ['CI 节点 ↔ TAN Leaf', 'CI node ↔ TAN Leaf'],
    'hps|leaf-fabric': ['HPS Leaf ↔ Shared Spine', 'HPS Leaf ↔ Shared Spine'],
    'hps|server-leaf': ['HPS 服务器 ↔ HPS Leaf', 'HPS server ↔ HPS Leaf'],
    'control|leaf-fabric': ['OBJ&CP Leaf ↔ Shared Spine', 'OBJ&CP Leaf ↔ Shared Spine'],
    'control|server-leaf': ['OBJ&CP服务器 ↔ OBJ&CP Leaf', 'OBJ&CP server ↔ OBJ&CP Leaf'],
    'border|border-fabric-lease': ['专线 Border ↔ Shared Spine', 'Leased-line Border ↔ Shared Spine'],
    'border|border-fabric-internet': ['Internet Border（含防火墙） ↔ Shared Spine', 'Internet Border (incl. firewall) ↔ Shared Spine'],
    'border|border-fabric': ['共享 Spine ↔ 专线 / Internet Border（共用端点）', 'Shared Spine ↔ leased-line and Internet Border (shared endpoints)'],
    'border|firewall-border': ['Internet Border（含防火墙双归属上联）', 'Internet Border (firewall dual-homed uplinks)'],
    'border|leased-wan': ['Border ↔ 外部专线', 'Border ↔ external leased line'],
    'border|firewall-border': ['Firewall ↔ Internet Border', 'Firewall ↔ Internet Border'],
    'compute|spine-core': ['计算 Spine ↔ Super Spine / Core', 'Compute Spine ↔ Super Spine / Core'],
    'ci|spine-core': ['TAN Spine ↔ Common Core', 'TAN Spine ↔ Common Core'],
    'hps|spine-core': ['HPS Spine ↔ Common Core', 'HPS Spine ↔ Common Core'],
    'control|spine-core': ['Control Spine ↔ Common Core', 'Control Spine ↔ Common Core'],
    'ufm|fnm': ['Leaf FNM ↔ UFM', 'Leaf FNM ↔ UFM'],
    'ufm|ns-control': ['UFM N/S 控制 ↔ OBJ&CP Leaf', 'UFM N/S control to OBJ&CP Leaf'],
    'ufm|oob-bmc': ['UFM ↔ OOB / BMC 管理', 'UFM to OOB / BMC management'],
    'ufm|drbd': ['UFM 双机 DRBD / HA 同步', 'UFM HA DRBD synchronization'],
    'oob|oob-fanout-100to400': ['OOB 管理Leaf/机柜内TOR ↔ OOB Spine（4×100G）', 'OOB management Leaf / rack TOR ↔ OOB Spine (4x100G)'],
    'oob|oob-server-management': ['服务器/OBJ&CP ↔ 管理Leaf（1G下联）', 'HPS / OBJ&CP servers ↔ SN2201 management Leaf (1G downlinks)'],
    'oob|oob-mgmt-spine-100g': ['普通服务器管理Leaf ↔ OOB Spine', 'Server-management Leaf ↔ OOB Spine'],
    'oob|spine-core-400g': ['OOB Spine ↔ OOB Core（完整400G）', 'OOB Spine ↔ OOB Core (full-port 400G)'],
    'oob|core-border-400g': ['OOB Core ↔ Border Leaf', 'OOB Core ↔ Border Leaf']
  };

  function physicalLink(item) {
    if (item.spare || item.tag === 'spare') return null;
    const s = item.lineSpec || {};
    const m = item.model || '';
    // Do not turn switch/equipment role IDs into unsupported link groups.
    // The SN2201 server-management device intentionally stays with its 1G access bundle.
    if (s.kind === 'switch' && s.segment !== 'oob-server-management' && s.domain !== 'border') return null;
    let key = '';
    if (s.segment) {
      const domain = s.domain || (item.category === 'N1' ? 'compute' : 'other');
      let segment = s.segment;
      if (domain === 'oob' && segment === 'leaf-spine-100g') segment = 'oob-fanout-100to400';
      if (domain === 'border' && segment === 'firewall-border') segment = 'border-fabric-internet';
      key = `${domain}|${segment}`;
    }
    if (!key && m.startsWith('Border Leaf - 专线')) key = 'border|border-fabric-lease';
    if (!key && m.startsWith('Border Leaf - 互联网')) key = 'border|border-fabric-internet';
    if (!key && /^Firewall\b/.test(m)) key = 'border|border-fabric-internet';
    if (!key && item.category === 'N1' && (/UFM|FNM/i.test(m))) {
      if (/MMS4X00.*FNM|MPO-12.*FNM|FNM.*UFM/i.test(m)) key = 'ufm|fnm';
      else if (/N\/S/i.test(m)) key = 'ufm|ns-control';
      else if (/DRBD|HA Sync/i.test(m)) key = 'ufm|drbd';
      else if (/OOB|BMC/i.test(m)) key = 'ufm|oob-bmc';
    }
    if (!key && /400G OSFP.*OOB-Core.*Border Leaf|400G .*Border Leaf.*OOB-Core/.test(m)) key = 'oob|core-border-400g';
    // GPU↔Leaf east-west shuffle is access cabling, not a Leaf–Spine uplink.
    // Keep the distinct Leaf–Spine Shuffle variant on its own physical link.
    if (!key && /Leaf[–-]Spine.*Shuffle/i.test(m)) key = 'compute|leaf-spine';
    if (!key && /2[×x]2\s+Shuffle/i.test(m)) key = 'compute|node-leaf';
    const assignments = [
      ['compute|leaf-spine', /MPO-12.*计算网/],
      ['ci|leaf-spine', /MPO-12.*CI 融合网/],
      ['hps|server-leaf', /MPO-12.*HPS 服务器/],
      ['hps|leaf-fabric', /MPO-12.*HPS 上联/],
      ['control|server-leaf', /400G.*2.*200G/],
      ['control|leaf-fabric', /MPO-12.*Control 上联/],
      ['oob|oob-fanout-100to400', /100G LC-LC.*机柜内 SN2201_M/],
      ['oob|oob-mgmt-spine-100g', /100G LC-LC单模跳线.*管理Leaf/],
      ['oob|spine-core-400g', /400G MPO.*OOB 内部/],
      ['oob|core-border-400g', /400G MPO.*Border Leaf/],
      ['border|border-fabric-internet', /100G 短距互联线缆/],
      ['border|leased-wan', /100G SR4 MPO.*外部专线/],
      ['border|border-fabric', /MPO-12.*Border Leaf-Spine/]
    ];
    assignments.forEach(([target, pattern]) => { if (!key && pattern.test(m)) key = target; });
    if (!key) return null;
    const labels = LINK_LABELS[key] || [key, key];
    return { key, title: labels[0], titleEn: labels[1] };
  }

  function linkSideOrder(item) {
    const spec = item.lineSpec || {};
    if (/^Border Leaf -|^Firewall\b/.test(item.model)) return 0;
    if (spec.kind === 'switch' && spec.segment === 'oob-server-management') return 0;
    if (spec.kind === 'patch-panel' || /patch panel/i.test(item.model)) return 31;
    if (/patch cord|跳线/i.test(item.model)) return 32;
    if (spec.kind === 'cable' || (spec.kind !== 'transceiver' && /MPO|Cable|线缆|光缆/.test(item.model))) return 30;
    if (spec.kind === 'adapter') return 29;
    if (/OOB-Core/.test(item.model) && /Border Leaf/.test(item.model)) return 10;
    const end = spec.endpoint || '';
    if (/^(node|server|server-200G|compute-node|leaf|leaf-uplink|leaf-downlink|border-leaf|firewall)$/.test(end)) return 10;
    return 20;
  }

  function organizeLinkRows(groups) {
    const output = [];
    (groups || []).forEach((group) => {
      const pairs = new Map();
      const hardware = [];
      const allocatedIds = new Set(group.items.map((item) => item.itemUid).filter(Boolean));
      let nextAllocationId = 900;
      const allocatedUid = (item, part) => {
        if (part.uid) return part.uid;
        const prefix = item.category || group.id.split(' · ')[0];
        while (allocatedIds.has(`${prefix}-${nextAllocationId}`)) nextAllocationId++;
        const uid = `${prefix}-${nextAllocationId++}`;
        allocatedIds.add(uid);
        return uid;
      };
      group.items.forEach((item, index) => {
        // If one purchased cable row genuinely covers two fabric segments,
        // allocate its quantity into separate readable link bundles for display.
        // Segment quantities sum to the source quantity; they do not double it.
        const candidates = Array.isArray(item.cableParts)
          ? item.cableParts.filter((part) => Number(part.qty) > 0).map((part, partIndex) => Object.assign({}, item, {
            itemUid: allocatedUid(item, part),
            sourceItemUid: item.sourceItemUid || item.itemUid,
            qty: part.qty,
            description: part.description || `${part.domain}/${part.segment}：${item.description}`,
            basis: part.basis || `${item.basis || ''}；按链路用途分配 ${part.segment} = ${part.qty}，不是新增采购。`,
            lineSpec: Object.assign({}, item.lineSpec, { kind: 'cable', domain: part.domain, segment: part.segment, segmentLinks: part.qty }),
            cableParts: undefined,
            originalItemOrder: index + partIndex / 100,
            en: Object.assign({}, item.en, {
              description: part.descriptionEn || `${part.domain}/${part.segment}: ${item.en?.description || item.description}`,
              basis: part.basisEn || `Allocated by physical segment: ${part.segment} = ${part.qty}; same aggregate cable budget, no extra purchase.`
            })
          }))
          : [item];
        candidates.forEach((candidate) => {
          const relation = physicalLink(candidate);
          if (!relation) {
            hardware.push(Object.assign({}, candidate, { originalItemOrder: candidate.originalItemOrder || index }));
            return;
          }
          const [domain, segment] = relation.key.split('|');
          const type = classify(candidate).id;
          const kind = candidate.lineSpec?.kind || (type === 'M2' ? 'transceiver' : (type === 'M11' ? 'adapter' : (type === 'M1' ? 'switch' : (type === 'M13' ? 'patch-panel' : null))));
          const isHardware = type === 'M1' || type === 'M6' || kind === 'switch' || kind === 'appliance' || /^Firewall\b/i.test(String(candidate.model || ''));
          const cableLike = kind === 'cable' || kind === 'patch-panel' || (!candidate.lineSpec && /MPO|Cable|线缆|铜缆|跳线|光缆/i.test(candidate.model));
          if (!isHardware && (cableLike || !candidate.lineSpec?.domain || !candidate.lineSpec?.segment)) {
            candidate = Object.assign({}, candidate, {
              lineSpec: Object.assign({}, candidate.lineSpec, {
                kind: kind || 'cable', domain: candidate.lineSpec?.domain || domain,
                segment: candidate.lineSpec?.segment || segment,
                segmentLinks: candidate.lineSpec?.segmentLinks ?? candidate.qty
              })
            });
          }
          if (!pairs.has(relation.key)) pairs.set(relation.key, []);
          pairs.get(relation.key).push(Object.assign({}, candidate, { linkGroup: relation.title, linkGroupEn: relation.titleEn, originalItemOrder: candidate.originalItemOrder || index }));
        });
      });
      if (!pairs.size) {
        output.push(group);
        return;
      }
      if (hardware.length) output.push(Object.assign({}, group, { items: hardware }));
      const sequence = Object.keys(LINK_LABELS);
      const rank = (key) => {
        const index = sequence.indexOf(key);
        return index < 0 ? sequence.length : index;
      };
      [...pairs.entries()].sort((a, b) => rank(a[0]) - rank(b[0])).forEach(([key, entries]) => {
        entries.sort((a, b) => linkSideOrder(a) - linkSideOrder(b) || a.originalItemOrder - b.originalItemOrder);
        const tag = group.id.split(' · ')[0];
        const title = entries[0].linkGroup;
        output.push(Object.assign({}, group, {
          id: group.id,
          name: `${tag} · ${title}`,
          nameEn: `${tag} · ${entries[0].linkGroupEn}`,
          items: entries,
          linkGroupKey: key
        }));
      });
    });
    return output;
  }

  function groupByMaterial(groups) {
    const entries = new Map(ORDER.map((key) => [key, { key, items: [], domain: 'network' }]));
    groups.forEach((group) => {
      const domain = group.domain || 'network';
      group.items.forEach((item) => {
        const typed = classify(item);
        if (domain === 'server' || typed.id === 'M6') {
          entries.get(typed === TYPES.server ? 'server' : ORDER.find((key) => TYPES[key] === typed)).domain = 'server';
        }
        entries.get(ORDER.find((key) => TYPES[key] === typed)).items.push(Object.assign({}, item, { typeKey: ORDER.find((key) => TYPES[key] === typed) }));
      });
    });
    return ORDER.filter((key) => entries.get(key).items.length).map((key) => {
      const entry = entries.get(key);
      const type = TYPES[key];
      const isSpareGroup = key === 'spares' || entry.items.every((item) => item.spare || item.tag === 'spare' || item.category === 'N9');
      return {
        id: type.id,
        name: `${type.id} · ${type.cn}`,
        nameEn: `${type.id} · ${type.en}`,
        domain: entry.domain,
        items: entry.items,
        color: key === 'breakout' ? 'cyan' : key === 'optic' ? 'purple' : key === 'power' ? 'amber' : key === 'tbd' ? 'rose' : 'mint',
        typeKey: key,
        isSpareGroup: isSpareGroup || undefined
      };
    });
  }

  function typeOf(item) { return TYPES[classify(item).id.replace(/^M/, '').toLowerCase()] || classify(item); }

  // Presentation-only consolidation. Computational domains and original line
  // provenance stay intact; this merely avoids three purchasing groups.
  function mergeConvergedGroups(groups) {
    const targets = new Set(['N2', 'N3', 'N4']);
    const selected = (groups || []).filter((group) => targets.has(group.id));
    if (selected.length < 2) return groups || [];
    const first = selected[0];
    const items = selected.flatMap((group) => group.items);
    const merged = {
      id: 'N2',
      name: 'N2 · 融合与服务器接入／出口（TAN / HPS / OBJ&CP / Border / Firewall）',
      nameEn: 'N2 · Converged & Server Access / Border (TAN / HPS / OBJ&CP / Firewall)',
      domain: 'network', color: first.color,
      items: items.map((item, index) => Object.assign({}, item, {
        sourceCategory: item.sourceCategory || item.category,
        sourceItemUid: item.sourceItemUid || item.itemUid,
        itemUid: `N2-${String(index + 1).padStart(3, '0')}`
      }))
    };
    let inserted = false;
    const output = [];
    (groups || []).forEach((group) => {
      if (targets.has(group.id)) {
        if (!inserted) output.push(merged);
        inserted = true;
      } else output.push(group);
    });
    return output;
  }

  global.Materials = { TYPES, ORDER, classify, groupByMaterial, typeOf, mergeConvergedGroups, organizeLinkRows };
})(typeof window !== 'undefined' ? window : globalThis);
