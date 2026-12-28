/* Physical topology graph and auditable Leaf-Spine -> BOM transaction. */
(function (global) {
  'use strict';
  const C = global.TopologyCatalog;
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const ceil = Math.ceil;
  const sum = (items, fn) => items.reduce((total, item) => total + fn(item), 0);
  const escId = (text) => String(text).replace(/[^a-zA-Z0-9_-]/g, '-');
  function profileKey(r) { return global.ReferenceProfiles ? global.ReferenceProfiles.resultKey(r) : r.networkType; }
  function isB300(r) { return r.input && r.input.platform === 'b300'; }

  function fromResult(result) {
    const r = clone(result);
    const ib = r.networkType === 'ib';
    const b300 = isB300(r);
    const model = ib ? (b300 && r.input.switchModel === 'Q3401-RD' ? 'Q3401-RD' : 'Q3400') : (r.input.switchModel || 'SN5610');
    const media = ib ? 'xdr800_duo' : 'twin400_mpo';
    const nodes = [];
    const add = (id, label, modelId, quantity, x, y, category, overrideKey, editable = false, note = '') => {
      const device = C.device(modelId);
      nodes.push({
        id, label: label || id, model: modelId, qty: Number(quantity) || 0, x, y,
        category: category || 'N1', overrideKey: overrideKey || null,
        kind: device ? device.kind : 'endpoint', editable, note,
        source: device ? device.source : 'RA endpoint / project group'
      });
    };
    const a = r.arch, c = r.compute, cv = r.converged, o = r.oob;
    const oobSpineModel = b300 ? 'SN5610' : 'SN4700';
    add('compute-spine', ib ? 'Q3400 Spine' : '计算 Spine', model, c.spines, 92, 235, 'N1', 'computeSpine', !b300);
    add('compute-leaf', ib ? 'Q3400 Leaf' : '计算 Leaf', model, c.leaves, 405, 235, 'N1', 'computeLeaf', !b300);
    if (c.superspines) add('super-spine', ib ? 'Q3400 Core' : 'SuperSpine', model, c.superspines, 92, 65, 'N1', 'superSpine');
    add('gpu-racks', b300 ? 'HGX B300 NVL8 节点' : 'GB300 NVL72', b300 ? 'HGXB300NVL8' : 'GB300NVL72', b300 ? a.servers : a.racks, 760, 235, 'S1', null, false,
      b300 ? `${ib ? '72' : a.nodesPerSU || (a.plane === 'dual' ? 32 : 64)} 节点/SU · ${ib ? '8×800G IB' : '8×ConnectX-8 OSFP + BF3240'} · 8 GPU/节点`
        : `${ib ? '288 nodes/SU · 72×800G per rack' : '72 GPU/SU · 72×800G → 144×400G per rack'}`);
    if (ib) add('ufm', 'UFM 4.5 Appliance', 'UFM4.5', c.ufm || 2, 875, 58, 'N1', null, false, 'HA pair · 4 FNM links');
    const convergedSwitchModel = b300 ? 'SN5610' : (r.input.switchModel || 'SN5610');
    add('ci-spine', ib ? '融合网 Spine' : (a.convergedTier === 'two' ? '融合网 Spine（TAN/HPS/OBJ&CP 共用）' : '融合网 Spine / Core'), convergedSwitchModel, cv.ciSpine, 92, 435, 'N2', 'ciSpine');
    if (cv.ciCore) add('ci-core', '融合网 Common Core', convergedSwitchModel, cv.ciCore, 390, 65, 'N2', 'ciCore', false, 'CI / HPS / Control 共享，不重复采购');
    add('ci-leaf', b300 ? 'CI Leaf' : 'TAN Leaf', convergedSwitchModel, cv.ciLeaf, 405, 435, 'N2', 'ciLeaf');
    add('hps-leaf', 'HPS Leaf', convergedSwitchModel, cv.hpsLeaf, 700, 435, 'N3', 'hpsLeaf');
    if (cv.hpsSpine && a.convergedTier === 'three') add('hps-spine', 'HPS Spine', convergedSwitchModel, cv.hpsSpine, 700, 300, 'N3', null, false, '三层 HPS 独立 Spine，上连共享 Common Core');
    add('hps-servers', 'HPS 服务器', 'HPS', cv.hpsQty, 995, 435, 'S2', 'hpsServers', false, cv.hpsSpec.label);
    add('control-leaf', b300 ? 'Control Leaf' : 'OBJ&CP Leaf', convergedSwitchModel, cv.cpLeaf, 405, 665, 'N4', 'controlLeaf');
    if (cv.cpSpine && a.convergedTier === 'three') add('control-spine', 'Control Spine', convergedSwitchModel, cv.cpSpine, 240, 665, 'N4', null, false, '三层控制面/数据湖 Spine');
    add('app-servers', '其他服务器', 'APP', cv.appQty, 700, 665, 'S3', 'appServers', false, `${cv.appGroups.length} 类端口形态`);
    add('oob-core', 'OOB Core (SN5610)', 'SN5610', o.oobCore, 92, 875, 'N5', 'oobCore', false, '独立 OOB 管理，不占用业务 OSFP');
    add('oob-spine', 'OOB Spines（每组/行）', oobSpineModel, o.perSuSpine, 405, 875, 'N5', b300 ? null : 'oobSpine');
    add('oob-tor', b300 ? 'SN2201（计算节点管理）' : 'SN2201_M（机架 TOR · 随柜附带，不另购）', 'SN2201', o.inRackTor, 700, 875, 'N5', b300 ? null : 'oobInRackTor', b300 ? undefined : false, 'GB300机柜附带，不作为新增交换机采购；上联为100G模块 + LC-LC单模光缆');
    add('oob-eor', 'SN2201（行末 OOB）', 'SN2201', o.suMgmtLeaf, 995, 875, 'N5', b300 ? null : 'oobMgmtLeaf', false, b300 ? (ib ? '每 288 节点 12 台计算管理 Leaf' : '每 64 节点 row 基础 3–4 + 2 台') : `${a.plane === 'dual' ? '16' : '14'} 柜/HAC / IB 16 柜行`);
    add('oob-other-spine', 'OOB Spines（Core Pod）', oobSpineModel, o.otherSpine, 700, 1015, 'N5', b300 ? null : 'oobOtherSpine');
    if (ib && o.coreLeaf) add('oob-coreleaf', 'SN2201（Core Pod 管理 Leaf）', 'SN2201', o.coreLeaf, 860, 1015, 'N5', null, false, 'Core Pod OOB 管理角色，参与 OOB 光学上联');
    if (o.managementPlan) {
      if (o.managementPlan.serverLeafQty) add('server-mgmt-leaf', 'SN2201 · 服务器/OBJ&CP管理Leaf', 'SN2201', o.managementPlan.serverLeafQty, 995, 1015, 'N5', null, false,
        `HPS ${o.managementPlan.hpsPorts}口 + OBJ&CP/控制节点 ${o.managementPlan.objectAndControlPorts}口；每台最多36个服务器口，2×100G上联`);
    // No OOB-for-OOB hardware is drawn or bought for OOB's own management.
    }
    // OOB Core links to border-internet; that shared device is not drawn or bought twice.
    // oob-for-oob is intentionally absent; the standard OOB spine/core is used.
    // Two HA firewalls, each dual-homed to both Internet Border Leafs.
    // `attached` keeps them out of the switch cage budget.
    add('fw-1', 'Firewall · 旁挂 #1', 'FORTINET-FW', 1, 980, 570, 'N2', null, false, '双归属旁挂 #1：分别连两台 Internet Border · Fortinet 假设 · 非 inline');
    add('fw-2', 'Firewall · 旁挂 #2', 'FORTINET-FW', 1, 980, 730, 'N2', null, false, '双归属旁挂 #2：分别连两台 Internet Border · Fortinet 假设 · 非 inline');
    add('border-lease', 'Border Leaf · 专线', 'SN5610', cv.border.lease, 995, 570, 'N2', null, false, `${cv.border.uplinksPerGroup}×400G / group · 项目假设`);
    add('border-internet', 'Border Leaf · 互联网', 'SN4700', cv.border.internet, 995, 730, 'N2', null, false, `${cv.border.uplinksPerGroup}×400G / group · 项目假设`);

    const links = [];
    const link = (id, source, target, category, refs = {}, editable = false) => links.push({
      id, source, target, category, countMode: 'per-source', count: refs.count || 1,
      mediaId: refs.mediaId || media, editable, readonly: !editable,
      kind: refs.kind || 'data', label: `${refs.label || ''}${refs.ref || ''}`, special: refs.special || null
    });
    link('rack-leaf', 'gpu-racks', 'compute-leaf', 'N1', { count: c.trayLeafLinks / c.leaves, label: b300 ? 'HGX → Leaf（400G等效）' : ib ? 'Node → Leaf' : 'Tray → Leaf', ref: b300 ? (ib ? '（B300 Table 2/3）' : '（B300 Tables 2–4）') : ib ? '（RA Table 3）' : '（RA Table 4）', special: r.input.shuffleMode === 'direct' ? 'direct-shuffle' : null });
    link('leaf-spine', 'compute-leaf', 'compute-spine', 'N1', { count: b300 ? c.leafSpineLinks / c.leaves : c.leafUplinkFactor, mediaId: media, label: c.leafSpineShuffleRequired ? 'Leaf → Spine · Shuffle（33–64 SU / 504 Spine）' : 'Leaf → Spine', ref: b300 ? (ib ? '（B300 Table 2/3）' : '（B300 Tables 2–4）') : ib ? '（RA Table 3）' : c.leafSpineShuffleRequired ? '（RA Table 4 footnote a：需 Leaf-Spine Shuffle）' : '（RA Table 4）', special: c.leafSpineShuffleRequired ? 'leaf-spine-shuffle' : null }, !b300);
    if (c.superspines) link('spine-super', 'compute-spine', 'super-spine', 'N1', { count: c.spineSuperLinks / c.spines, label: 'Spine → SuperSpine', ref: ib ? '（RA Table 3）' : '（RA Table 5）' });
    link('gpu-ci-leaf', 'gpu-racks', 'ci-leaf', 'N2', { count: cv.ciTrayLeaf / cv.ciLeaf, mediaId: 'twin400_mpo', label: 'BF3 → CI Leaf', ref: ib ? '（RA Table 6）' : '（RA Table 7）' });
    link('ci-leaf-spine', 'ci-leaf', 'ci-spine', 'N2', { count: cv.ciLeafSpine / cv.ciLeaf, label: 'CI Leaf → Spine', ref: ib ? '（RA Table 6）' : '（RA Table 7）' });
    if (cv.ciCore) link('ci-spine-core', 'ci-spine', 'ci-core', 'N2', { count: cv.ciSpineCore / cv.ciSpine, label: 'Spine → Common Core', ref: ib ? '（RA Table 6）' : '（RA Table 9）' });
    link('hps-to-leaf', 'hps-servers', 'hps-leaf', 'N3', { count: Math.ceil(cv.hpsLeafPorts / cv.hpsLeaf), label: 'HPS → Leaf', ref: '（推导：按实际 HPS 服务器数）' });
    if (cv.hpsSpine) {
      link('hps-spine', 'hps-leaf', 'hps-spine', 'N3', { count: Math.ceil(cv.hpsUplinks / cv.hpsLeaf), label: 'HPS Leaf → HPS Spine', ref: '（推导）' });
      if (cv.hpsSpineCore) link('hps-core', 'hps-spine', 'ci-core', 'N3', { count: Math.ceil(cv.hpsSpineCore / cv.hpsSpine), label: 'HPS Spine → Common Core', ref: '（推导）' });
    } else {
      link('hps-spine', 'hps-leaf', 'ci-spine', 'N3', { count: Math.ceil(cv.hpsUplinks / cv.hpsLeaf), label: 'HPS Leaf → Spine', ref: '（推导）' });
      if (cv.hpsSpineCore) link('hps-core', 'hps-leaf', 'ci-core', 'N3', { count: Math.ceil(cv.hpsSpineCore / cv.hpsLeaf), label: 'HPS → Common Core', ref: '（推导）' });
    }
    link('app-control', 'app-servers', 'control-leaf', 'N4', { count: Math.ceil(cv.requiredCpPorts / cv.cpLeaf), label: '普通服务器 → Control', ref: '（推导：按实际服务器数）' });
    if (cv.cpSpine) {
      link('control-spine', 'control-leaf', 'control-spine', 'N4', { count: Math.ceil(cv.cpUplinks / cv.cpLeaf), label: 'Control Leaf → Control Spine', ref: '（推导）' });
      if (cv.cpSpineCore) link('control-core', 'control-spine', 'ci-core', 'N4', { count: Math.ceil(cv.cpSpineCore / cv.cpSpine), label: 'Control Spine → Common Core', ref: '（推导）' });
    } else {
      link('control-spine', 'control-leaf', 'ci-spine', 'N4', { count: Math.ceil(cv.cpUplinks / cv.cpLeaf), label: 'Control → Spine', ref: '（推导）' });
      if (cv.cpSpineCore) link('control-core', 'control-leaf', 'ci-core', 'N4', { count: Math.ceil(cv.cpSpineCore / cv.cpLeaf), label: 'Control → Common Core', ref: '（推导）' });
    }
    link('ci-border-lease', 'ci-spine', 'border-lease', 'N2', { count: cv.border.uplinksPerGroup, label: '6.4T Border', ref: '（项目假设：NCP 外部选型）' });
    link('ci-border-internet', 'ci-spine', 'border-internet', 'N2', { count: cv.border.uplinksPerGroup, label: '6.4T Border', ref: '（项目假设：NCP 外部选型）' });
    link('oob-spine-core', 'oob-spine', 'oob-core', 'N5', { count: 2, mediaId: ib ? 'qsfp400' : 'qsfp400', label: 'OOB Spine → Core', ref: '（RA Figure 22 / Appendix F）' });
    link('oob-tor-spine', 'oob-tor', 'oob-spine', 'N5', { count: 2, mediaId: 'qsfp100', label: '机架 TOR → Spine', ref: '（100G模块 + LC-LC光缆；不使用DAC）' });
    link('oob-eor-spine', 'oob-eor', 'oob-spine', 'N5', { count: 2, mediaId: 'qsfp100', label: '行末 → Spine', ref: '（RA 7 leaf + 2 spine/HAC）' });
    link('oob-other-core', 'oob-other-spine', 'oob-core', 'N5', { count: 2, mediaId: 'qsfp400', label: 'Core Pod OOB', ref: '（RA Figure 22）' });
    if (ib && o.coreLeaf) link('oob-coreleaf-spine', 'oob-coreleaf', 'oob-other-spine', 'N5', { count: 2, mediaId: 'qsfp100', label: 'Core Pod 管理 Leaf → OOB Spine', ref: '（RA Appendix F）' });
    link('oob-core-border', 'oob-core', 'border-internet', 'N5', { count: 2, mediaId: 'qsfp400', label: 'OOB Core → Border', ref: '（RA Figure 22）' });
    // No separate OOB-for-OOB firewall link; standard management remains via OOB Core.
    if (o.managementPlan) {
      if (o.managementPlan.serverLeafQty) link('hps-server-mgmt', 'hps-servers', 'server-mgmt-leaf', 'N5', { count: 2, kind: 'management', mediaId: 'cat6_mgmt', label: '每HPS节点2个1G管理口' });
      if (o.managementPlan.serverLeafQty) link('objcp-server-mgmt', 'app-servers', 'server-mgmt-leaf', 'N5', { count: 1, kind: 'management', mediaId: 'cat6_mgmt', label: '每OBJ&CP/普通服务器1个管理口；控制节点分层接入' });
      if (o.managementPlan.serverLeafQty) link('server-mgmt-spine', 'server-mgmt-leaf', 'oob-spine', 'N5', { count: 2, mediaId: 'qsfp100', label: '每Leaf 2×100G到OOB Spine' });
      // No separate OOB-for-OOB management-spine network.
    }
    link('border-fw-1', 'border-internet', 'fw-1', 'N2', { count: 2, kind: 'attached', mediaId: 'qsfp100', label: '双归属：分别到两台 Border，各1条100G · 不占交换笼位' });
    link('border-fw-2', 'border-internet', 'fw-2', 'N2', { count: 2, kind: 'attached', mediaId: 'qsfp100', label: '双归属：分别到两台 Border，各1条100G · 不占交换笼位' });

    // Each switch has a separate management endpoint. It is never treated as a data optic.
    const standardMgmtSwitches = new Set(['compute-spine', 'compute-leaf', 'ci-spine', 'ci-core', 'ci-leaf', 'hps-spine', 'hps-leaf', 'control-leaf', 'control-spine', 'border-lease', 'border-internet']);
    nodes.filter((node) => node.kind === 'switch' && node.model !== 'Q3400' && standardMgmtSwitches.has(node.id)).forEach((node) => {
      links.push({ id: `mgmt-${node.id}`, source: node.id, target: 'oob-core', category: 'N5', countMode: 'per-source', count: 1, mediaId: 'cat6_mgmt', kind: 'management', editable: false, readonly: true, label: '独立 OOB 管理口 → OOB Core（不额外配置 OOB-for-OOB）' });
    });
    nodes.filter((node) => node.kind === 'appliance').forEach((node) => {
      links.push({ id: `mgmt-${node.id}`, source: node.id, target: 'oob-core', category: 'N5', countMode: 'per-source', count: 1, mediaId: 'cat6_mgmt', kind: 'management', editable: false, readonly: true, label: '防火墙管理口 → OOB Core（标准OOB管理路径）' });
    });
    if (ib) links.push({ id: 'mgmt-ufm', source: 'ufm', target: 'compute-leaf', category: 'N1', countMode: 'per-source', count: 2, mediaId: 'fnm400', kind: 'management', editable: false, readonly: true, label: 'UFM FNM（XDR-Lite 400G）' });

    // Assigned to the OOB(OOB) management branch, not a duplicate OOB core.
    return {
      schema: C.schemaVersion, profile: profileKey(r),
      sourceRevision: r.revision || 0, sourceInput: clone(r.input),
      baseResult: r, nodes, links,
      templateRef: r.templateRef || null,
      title: `${r.input.projectName || 'GB300 NVL72'} · ${ib ? 'Quantum-3' : 'Spectrum-X'}`
    };
  }

  function nodeById(graph, id) { return graph.nodes.find((node) => node.id === id); }
  function primaryLink(graph) { return graph.links.find((edge) => edge.id === 'leaf-spine'); }

  function endDetail(graph, edge, side) {
    const peerId = side === 'source' ? edge.target : edge.source;
    const selfId = side === 'source' ? edge.source : edge.target;
    const self = nodeById(graph, selfId);
    const peer = nodeById(graph, peerId);
    const media = C.media(edge.mediaId);
    if (!self) {
      return { node: null, peer, media, selfId, logicalOnThis: 0, cages: 0, modules: 0, modulesPerUnit: 0, links: 0 };
    }
    const sourceNode = nodeById(graph, edge.source);
    const sourceQty = Number(sourceNode?.qty) || 0;
    const selfQty = Number(self.qty) || 0;
    const logical = edge.countMode === 'total' ? (selfQty > 0 ? edge.count / selfQty : 0) : edge.count;
    const sourceTotal = edge.countMode === 'total' ? edge.count : edge.count * sourceQty;
    const logicalOnThis = side === 'source' ? logical : (selfQty > 0 ? sourceTotal / selfQty : 0);
    const modulesPerUnit = ceil(logicalOnThis * media.moduleRatio);
    return {
      node: self, peer, media, selfId, logicalOnThis,
      cages: ceil(logicalOnThis * media.cagesPerLink),
      modules: modulesPerUnit * selfQty,
      modulesPerUnit,
      links: sourceTotal
    };
  }

  function validation(graph) {
    const errors = [], warnings = [], budgets = [];
    const edge = primaryLink(graph);
    if (!edge) return { valid: false, errors: ['缺少 Leaf–Spine 主链路'], warnings, budgets };
    const source = endDetail(graph, edge, 'source');
    const target = endDetail(graph, edge, 'target');
    if (!Number.isInteger(edge.count) || edge.count <= 0) errors.push('Leaf–Spine 每台源 Leaf 的链路数必须是大于 0 的整数。');
    [source, target].forEach((detail) => {
      if (!detail.node || detail.node.qty <= 0) {
        const node = detail.node || nodeById(graph, detail.selfId);
        errors.push(`${node ? node.label : (detail.selfId || '未知节点')} 的数量必须大于 0。`);
      }
    });
    if (!source.node || !target.node) return { valid: false, errors, warnings, budgets };
    if (source.media.family !== target.media.family) errors.push('链路两端的介质/速率不匹配，请选择同一网络技术族的模块。');
    [source, target].forEach((detail) => {
      const model = detail.node.model;
      if (!detail.media.supported.includes(model) && detail.node.kind === 'switch') {
        errors.push(`${detail.node.label} 不支持 ${detail.media.label}；请调整设备型号或介质。`);
      }
      const device = C.device(model);
      if (device) {
        const otherDataLoad = graph.links.filter((edge) => edge.kind !== 'management' && edge !== primaryLink(graph))
          .filter((other) => other.source === detail.node.id || other.target === detail.node.id)
          .reduce((used, other) => {
            const peerMedia = C.media(other.mediaId) || source.media;
            return used + (other.count * peerMedia.cagesPerLink);
          }, 0);
        const totalCages = otherDataLoad + detail.cages;
        const mgmtUsed = detail.node.qty > 0 ? 1 : 0;
        const budget = {
          nodeId: detail.node.id, model, qty: detail.node.qty,
          dataUsed: totalCages, dataCapacity: device.data.count, dataText: device.data.text, interface: device.data.interface,
          mgmtUsed, mgmtCapacity: device.management.count, mgmtText: device.management.text,
          moduleCount: detail.modules
        };
        budgets.push(budget);
        if (detail.node.editable && totalCages > device.data.count) {
          errors.push(`${detail.node.label}：端口需求 ${totalCages} > ${device.data.count} 个笼位（${device.data.text}）。当前 ${detail.cages} 个用于 Leaf–Spine，其他数据链路约 ${otherDataLoad} 个；请减少链路或拆分设备。`);
        }
        if (mgmtUsed > device.management.count) errors.push(`${detail.node.label}：OOB 管理口需求 ${mgmtUsed} > ${device.management.count}。`);
      }
    });
    if (source.media.id === 'twin400_mpo' && (source.node.qty <= 0 || target.node.qty <= 0)) errors.push('Leaf 和 Spine 必须同时存在才能使用 2×400G 上联。');
    if (edge.mediaId === 'twin400_mpo' && source.cages + target.cages === 0) errors.push('2×400G 模块链路不能为零。');
    return { valid: errors.length === 0, errors, warnings, budgets, source, target };
  }

  function quantityOf(graph, nodeId) { return Number(nodeById(graph, nodeId)?.qty) || 0; }
  function findBom(result, key, category) {
    return result.bom.items.find((item) => item.category === category && key.test(item.model));
  }
  function sumTransceivers(bom) {
    const included = (bom.items || []).filter((item) => item.unit === '个' && (!item.lineSpec || item.lineSpec.kind === 'transceiver') && !/分支|Breakout/.test(item.model) && !/patch panel/i.test(item.model));
    return included.reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
  }

  function modelBomLine(node) {
    const device = C.device(node.model);
    const ib = device.area === 'ib';
    const leaf = /Leaf/.test(node.label) ? 'Leaf' : /Spine|SuperSpine/.test(node.label) ? 'Spine' : node.label;
    const role = leaf === 'Leaf' ? '计算 Leaf' : '计算 Spine';
    return {
      model: ib ? `NVIDIA Quantum-3 Q3400-RA ${leaf}` : `${device.label} ${role}`,
      modelEn: `${device.label} ${leaf}`,
      description: `${device.data.text}；${device.management.text}；${device.powerCords} 根电源线/台（按目录）`,
      descriptionEn: `${device.data.text}; ${device.management.text}; ${device.powerCords} power cords/unit (catalog)`
    };
  }

  function buildResult(graph) {
    const rawBase = graph && graph.baseResult;
    if (rawBase && isB300(rawBase)) {
      return {
        valid: false,
        error: 'B300 拓扑落位暂缓',
        errors: ['B300 平台暂不支持物理拓扑编辑器落位与 BOM 回写，请返回 B300 BOM / 导出流程。'],
        topology: graph
      };
    }
    const check = validation(graph);
    if (!check.valid) return { valid: false, error: '拓扑校验未通过', errors: check.errors, topology: graph };
    const base = clone(graph.baseResult);
    const ib = base.networkType === 'ib';
    const engine = ib ? global.BOMEngineIB : global.BOMEngine;
    const overrides = Object.assign({}, base.input.architectureOverrides || {});
    // A saved graph includes read-only topology roles too. Only actual editable
    // device overrides belong here; readonly HPS/Control/OOB must scale with the
    // current validated input rather than locking an old snapshot's quantities.
    graph.nodes.filter((node) => node.editable && node.overrideKey)
      .forEach((node) => { overrides[node.overrideKey] = node.qty; });
    const result = engine.calculate(Object.assign({}, base.input, { architectureOverrides: overrides, topologyCapacityDeferred: true }));
    if (!result.valid) return { valid: false, error: '计算引擎拒绝当前规模组合', errors: result.errors, topology: graph };

    const edge = primaryLink(graph);
    const source = endDetail(graph, edge, 'source');
    const target = endDetail(graph, edge, 'target');
    const media = source.media;
    const totalLinks = source.links;

    graph.nodes.filter((node) => node.editable).forEach((node) => {
      const pattern = node.id === 'compute-leaf' ? /计算 Leaf|Q3400-RA Leaf/ : /计算 Spine|Q3400-RA Spine/;
      const black = modelBomLine(node);
      const existing = findBom(result, pattern, 'N1');
      if (existing) {
        existing.model = black.model;
        existing.qty = node.qty;
        existing.description = black.description;
        existing.basis = `物理拓扑 ${node.id}：${node.qty} × ${deviceText(node)}；独立管理口 ${C.device(node.model).management.text}`;
        existing.tag = 'manual';
        existing.manualKey = node.overrideKey || node.id;
        existing.en = Object.assign({}, existing.en, { model: black.modelEn, description: black.descriptionEn, basis: `Physical topology ${node.id}: ${node.qty} units; separate OOB management`, unit: 'switches' });
      } else if (node.qty > 0) {
        result.bom.items.push({
          category: 'N1', model: black.model, description: black.description, qty: node.qty, unit: '台',
          basis: `物理拓扑新增节点 ${node.id} · ${deviceText(node)}`, tag: 'manual', manualKey: node.id,
          itemUid: `N1-${node.id === 'compute-leaf' ? 'T01' : 'T02'}`,
          en: { model: black.modelEn, description: black.descriptionEn, basis: `Custom physical topology node ${node.id}`, unit: 'switches' }
        });
      }
    });

    // Match the split physical rows by lineSpec. Keep the two physical ends
    // as two rows so a save does not add a third aggregate line; the old
    // regex matched neither split row and appended a duplicate 16,384 line.
    const oldOpticsRows = result.input.includeOptics
      ? result.bom.items.filter((item) => item.category === 'N1'
        && item.lineSpec && item.lineSpec.segment === 'leaf-spine'
        && item.lineSpec.endpoint !== 'manual-link')
      : [];
    const opticQty = source.modules + target.modules;
    const rowFor = (endpoint) => oldOpticsRows.find((item) => item.lineSpec.endpoint === endpoint) || null;
    const updateOpticRow = (row, qty, endpoint, labelEn) => {
      if (!row) return false;
      row.qty = qty;
      row.model = `${media.module}（Leaf ↔ Spine，${labelEn === 'leaf' ? 'Leaf端' : 'Spine端'}）`;
      row.description = `${media.description}；${labelEn === 'leaf' ? 'Leaf' : 'Spine'} 侧，每台独立向上取整。`;
      row.basis = `${labelEn === 'leaf' ? quantityOf(graph, edge.source) + ' Leaf' : quantityOf(graph, edge.target) + ' Spine'} × ceil(${totalLinks} / ${labelEn === 'leaf' ? quantityOf(graph, edge.source) : quantityOf(graph, edge.target)} / ${media.linksPerModule}) = ${qty}`;
      row.tag = 'manual';
      row.manualKey = 'leaf-spine-media';
      row.lineSpec = Object.assign({}, row.lineSpec, { segment: 'leaf-spine', endpoint, modules: qty, segmentLinks: totalLinks });
      row.en = Object.assign({}, row.en, { model: `${media.moduleEn} (Leaf-Spine, ${labelEn} side)`, description: `${media.description} ${labelEn} side; rounded per device.`, basis: row.basis, unit: 'pcs' });
      return true;
    };
    if (result.input.includeOptics) {
      const leafRow = rowFor('leaf-uplink');
      const spineRow = rowFor('spine-downlink');
      const updatedLeaf = updateOpticRow(leafRow, source.modules, 'leaf-uplink', 'leaf');
      const updatedSpine = updateOpticRow(spineRow, target.modules, 'spine-downlink', 'spine');
      if (!updatedLeaf && !updatedSpine) {
        result.bom.items.push({
          category: 'N1', model: `${media.module}（Leaf ↔ Spine）`,
          description: `${media.description}；源端 ${source.modules} + 目的端 ${target.modules}。`,
          qty: opticQty, unit: '个',
          basis: `${quantityOf(graph, edge.source)} Leaf × ceil(${edge.count}/${media.linksPerModule}) + ${quantityOf(graph, edge.target)} Spine × ceil(${(totalLinks / quantityOf(graph, edge.target)).toFixed(4)}/${media.linksPerModule})`,
          tag: 'manual', manualKey: 'leaf-spine-media', itemUid: 'N1-T03',
          lineSpec: { kind: 'transceiver', segment: 'leaf-spine', endpoint: 'manual-link', modules: opticQty, segmentLinks: totalLinks, source: 'physical-topology' },
          en: { model: `${media.moduleEn} (Leaf-Spine)`, description: `${media.description} Source ${source.modules} + target ${target.modules}`, basis: 'Calculated independently at both ends from logical link counts', unit: 'pcs' }
        });
      }
    }
    const oldCable = findBom(result, /MPO-12 单模主干\/跳线（计算网）|MPO-12 APC 单模主干|MPO-12 单模主干（CI）|MPO-12 单模主干（HPS）|MPO-12 单模主干（Control 上联）/, 'N1');
    const newCable = {
      category: 'N1', model: `${edge.cable || media.cables[0]}（Leaf ↔ Spine）`,
      description: `与 ${media.module} 匹配的 ${edge.cable || media.cables[0]}；每条逻辑链路一条，不与 Shuffle 特殊线缆重复。`,
      qty: totalLinks, unit: '条',
      basis: `${quantityOf(graph, edge.source)} Leaf × ${edge.count} 条/Leaf = ${totalLinks} 条`,
      tag: 'manual', manualKey: 'leaf-spine-cable', itemUid: oldCable ? oldCable.itemUid : 'N1-T04',
      en: { model: `${edge.cable || media.cables[0]} (Leaf-Spine)`, description: `Matched with ${media.moduleEn}; one cable per logical link`, basis: `${totalLinks} physical logical links`, unit: 'cables' }
    };
    if (result.input.includeCabling) {
      if (oldCable) Object.assign(oldCable, newCable);
      else result.bom.items.push(newCable);
    }

    result.compute.leafSpineLinks = totalLinks;
    result.compute.totalLinks = result.compute.trayLeafLinks + totalLinks + result.compute.spineSuperLinks;
    if (result.input.includeOptics) {
      result.compute.leafUpOptics = source.modules;
      result.compute.spineOptics = target.modules;
      result.compute.optics = (result.compute.hostOptics || 0) + (result.compute.leafDownOptics || 0)
        + source.modules + target.modules
        + (result.compute.spineUpOptics || 0) + (result.compute.superSpineOptics || 0) + (result.compute.coreOptics || 0);
      result.stats.totalOptics = sumTransceivers(result.bom);
    }
    result.manualBomLines = result.bom.items.filter((item) => item.tag === 'manual').length;
    result.bom.groups = result.bom.groups.map((group) => Object.assign({}, group, { items: result.bom.items.filter((item) => item.category === group.id) }));
    result.stats.networkLines = result.bom.items.filter((item) => item.category.startsWith('N')).length;
    result.stats.serverLines = result.bom.items.filter((item) => item.category.startsWith('S')).length;
    result.stats.lines = result.bom.items.length;
    result.notes = (result.notes || []).concat([{ title: '物理拓扑编辑器', body: `Leaf–Spine：${totalLinks} 条 ${media.speed}G 链路；${media.module}，源/目的模块 ${source.modules}/${target.modules}，${edge.cable || media.cables[0]}。端口校验按光学笼位与独立 OOB 管理口计算。` }]);
    result.topology = { schema: graph.schema, graph, validation: check };
    return { valid: true, result, graph, validation: check };
  }

  function deviceText(node) {
    const device = C.device(node.model);
    return device ? `${device.data.text} · ${device.management.text}` : node.model;
  }

  const NETWORK_LAYOUTS = [
    {
      id: 'eastwest', title: '东西向计算网络', english: 'EAST–WEST · COMPUTE FABRIC', accent: 'mint',
      nodes: ['gpu-racks', 'compute-spine', 'super-spine', 'compute-leaf', 'ufm'],
      links: ['rack-leaf', 'leaf-spine', 'spine-super', 'mgmt-ufm'],
      shared: [
        { id: 'ci-spine', role: 'Converged Spine（共享引用）', from: 'converged', relation: '共享上联资源 / VRF' }
      ],
      note: 'GPU-to-GPU · Rail-optimized · Leaf/Spine 及模型、端口和介质均可追溯。'
    },
    {
      id: 'converged', title: '南北向 · Converged Network', english: 'NORTH–SOUTH · CONVERGED FABRIC', accent: 'purple',
      nodes: ['ci-spine', 'ci-core', 'ci-leaf', 'hps-leaf', 'hps-servers', 'control-leaf', 'app-servers', 'border-lease', 'border-internet'],
      links: ['gpu-ci-leaf', 'ci-leaf-spine', 'ci-spine-core', 'hps-to-leaf', 'hps-spine', 'hps-core', 'app-control', 'control-spine', 'control-core', 'ci-border-lease', 'ci-border-internet'],
      shared: [
        { id: 'gpu-racks', role: 'GB300 NVL72（共享端点）', from: 'eastwest', relation: '同一物理 GPU 机柜，不新增设备' },
        { id: 'oob-core', role: 'OOB Core（共享引用）', from: 'oob', relation: '管理与融合网络的边界关联' }
      ],
      note: 'CI / HPS / Control 使用共享上层资源；Border Leaf 的实体设备在本域计数。'
    },
    {
      id: 'oob', title: 'OOB 管理网络', english: 'OUT-OF-BAND · MANAGEMENT', accent: 'amber',
      nodes: ['oob-core', 'oob-spine', 'oob-tor', 'oob-eor', 'oob-other-spine', 'server-mgmt-leaf', 'firewall'],
      links: ['oob-spine-core', 'oob-tor-spine', 'oob-eor-spine', 'oob-other-core', 'oob-core-border', 'hps-server-mgmt', 'objcp-server-mgmt', 'server-mgmt-spine'],
      shared: [
        { id: 'hps-servers', role: 'HPS服务器（共享管理端点）', from: 'converged', relation: '接入服务器管理Leaf，不重复计服务器节点' },
        { id: 'app-servers', role: 'OBJ&CP服务器（共享管理端点）', from: 'converged', relation: '接入服务器管理Leaf，不重复计服务器节点' },
        { id: 'compute-leaf', role: '计算 Leaf（共享管理对象）', from: 'eastwest', relation: '独立管理口 → OOB，不重复计设备' },
        { id: 'compute-spine', role: '计算 Spine（共享管理对象）', from: 'eastwest', relation: '独立管理口 → OOB，不重复计设备' },
        { id: 'ci-core', role: 'Converged Common Core（共享引用）', from: 'converged', relation: '共享 Core / VRF · 不重复采购' },
        { id: 'border-lease', role: '专线 Border Leaf（共享引用）', from: 'converged', relation: '已在 Converged 计数 · 虚线引用' },
        { id: 'border-internet', role: '互联网 Border Leaf（共享引用）', from: 'converged', relation: '已在 Converged 计数 · 虚线引用' }
      ],
      note: '实线为本域 OOB 设备；虚线为其他域的共享设备/引用，不重复计算 BOM。'
    }
  ];

  function networkSections(graph) {
    return NETWORK_LAYOUTS.map((layout) => ({
      ...layout,
      nodes: layout.nodes.map((id) => nodeById(graph, id)).filter(Boolean),
      links: graph.links.filter((edge) => layout.links.includes(edge.id)),
      shared: layout.shared.map((ref) => ({ ...ref, node: nodeById(graph, ref.id) })).filter((ref) => ref.node)
    }));
  }

  function nodePresentation(node) {
    const paired = ['ci-leaf', 'hps-leaf', 'control-leaf', 'border-lease', 'border-internet', 'oob-for-oob'].includes(node.id);
    if (!paired) return { title: node.label, count: node.qty, unit: '台', pairText: '', note: node.note || '按 RA 汇总', paired: false };
    const completePairs = Math.floor(node.qty / 2);
    const remainder = node.qty % 2;
    const groups = remainder ? `${completePairs}组 + 1台待冗余` : `${completePairs}组双Leaf`;
    return {
      title: `${node.label} Pair`,
      count: completePairs,
      unit: remainder ? '对 + 1余量' : '对',
      pairText: `${groups} · ${node.qty} 台`,
      note: `${completePairs}组双Leaf · 双上联冗余接入${remainder ? '；1台未配对' : ''}`,
      pairCount: completePairs,
      paired: true,
      incomplete: Boolean(remainder)
    };
  }

  function nodeBudget(graph, id) {
    const node = nodeById(graph, id);
    const device = node && C.device(node.model);
    if (!device) return null;
    const dataUsed = Math.ceil(graph.links
      .filter((edge) => edge.kind !== 'management' && (edge.source === id || edge.target === id))
      .reduce((used, edge) => used + edge.count * C.media(edge.mediaId).cagesPerLink, 0));
    return {
      nodeId: id, model: node.model, qty: node.qty,
      dataUsed, dataCapacity: device.data.count, dataText: device.data.text, interface: device.data.interface,
      mgmtUsed: node.qty > 0 ? 1 : 0, mgmtCapacity: device.management.count, mgmtText: device.management.text,
      aggregated: true
    };
  }

  global.TopologyEngine = { fromResult, primaryLink, nodeById, endDetail, validation, buildResult, deviceText, networkSections, nodePresentation, nodeBudget };
})(typeof window !== 'undefined' ? window : globalThis);
