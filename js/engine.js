/* ============================================================================
   AOLANI BOM Studio — NVIDIA NCP RD GB300 NVL72 + Spectrum-X v3
   Pure calculation engine. No DOM dependencies.

   Two BOM domains:
     - network: switches, optics, breakouts, cabling, OOB, border/accessories
     - server : server quantities and port forms only (HPS / ordinary)
   ========================================================================== */
(function (global) {
  'use strict';

  const PROFILE = {
    id: 'nvidia-ncp-rd-gb300-spx-v3',
    vendor: 'NVIDIA',
    title: 'NCP RD · GB300 NVL72 + Spectrum-X',
    version: 'v3',
    sourceDoc: 'NVIDIA Cloud Partner Reference Design: GB300 NVL72 Systems with Spectrum-X (NVIS139-NCPRA-GB300, v3)',
    constants: {
      gpusPerRack: 72,
      traysPerRack: 18,
      gpusPerTray: 4,
      switchesPerSpectrumXRackQuad: 8,
      switchesPerSpectrumXRackDual: 16,
      switchPowerKw: 2.75,
      sn4700PowerKw: 1.5,
      sn2201PowerKw: 0.5,
      sn2201mPowerKw: 0.3,
      cduMw: 1.3,
      cduPerHac: 4,
      maxP: 136,
      maxQ: 121,
      hpsLeafDownlinks: 64,
      controlLeafDownlinks: 120,
      hpsLeafUplinksTwo: 64,
      hpsLeafUplinksThree: 48,
      // RD control uplinks used only by the project two-tier override; RD baseline uses 4.
      controlLeafUplinks: 16
    }
  };

  const DEFAULTS = {
    projectName: 'GB300 NVL72 集群',
    racks: 112,
    hpsServers: 64,
    hpsPortForm: '400Gx2',
    hpsSizingMode: 'user',
    appServers: 64,
    appPortForm: '200Gx2',
    appServerGroups: [{ form: '200Gx2', qty: 64 }],
    planeMode: 'auto',
    tierMode: 'auto',
    switchModel: 'SN5610',
    convergedTierMode: 'auto',
    shuffleMode: 'direct',
    includeOptics: true,
    includeCabling: true,
    includeSoftware: false
  };

  const HPS_PORT_FORMS = {
    '400Gx2': { id: '400Gx2', ports: 2, speed: 400, leafPorts: 2, breakout: 0, label: '2×400G' },
    '400Gx4': { id: '400Gx4', ports: 4, speed: 400, leafPorts: 4, breakout: 0, label: '4×400G' },
    '200Gx4': { id: '200Gx4', ports: 4, speed: 200, leafPorts: 2, breakout: 2, label: '4×200G' }
  };

  const PORT_FORMS = {
    '100Gx2': { id: '100Gx2', ports: 2, speed: 100, breakout: '1:4', label: '100G×2' },
    '200Gx2': { id: '200Gx2', ports: 2, speed: 200, breakout: '1:2', label: '200G×2' },
    '100Gx4': { id: '100Gx4', ports: 4, speed: 100, breakout: '1:4', label: '100G×4' },
    '200Gx4': { id: '200Gx4', ports: 4, speed: 200, breakout: '1:2', label: '200G×4' },
    '100Gx8': { id: '100Gx8', ports: 8, speed: 100, breakout: '1:4', label: '100G×8' },
    '100Gx16': { id: '100Gx16', ports: 16, speed: 100, breakout: '1:4', label: '100G×16' }
  };

  // --------------------------------------------------------------------------
  // Helpers
  // --------------------------------------------------------------------------
  const ceilDiv = (a, b) => Math.ceil(a / b);
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const n0 = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const posInt = (v) => Math.max(0, Math.round(n0(v)));
  const formatInt = (n) => (n === null || n === undefined ? '—' : Math.round(n).toLocaleString('en-US'));
  const MAX_INPUT_COUNT = 1000000;

  function validateServerInput(rawInput, hpsForms, portForms) {
    const errors = [];
    const source = rawInput && typeof rawInput === 'object' ? rawInput : {};
    const has = (key) => Object.prototype.hasOwnProperty.call(source, key);
    const checkQty = (label, value) => {
      const empty = value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
      const num = empty ? NaN : Number(value);
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0 || num > MAX_INPUT_COUNT || /[a-zA-Z]/.test(String(value))) {
        errors.push(`${label}必须为 0–${MAX_INPUT_COUNT} 的整数；当前为“${String(value)}”。`);
      }
    };
    if (has('hpsServers')) checkQty('HPS 服务器数量', source.hpsServers);
    if (has('hpsPortForm') && !hpsForms[source.hpsPortForm]) {
      errors.push(`HPS 服务器端口形态无效：“${String(source.hpsPortForm)}”。可选：${Object.keys(hpsForms).join(' / ')}。`);
    }
    if (has('appPortForm') && !portForms[source.appPortForm]) {
      errors.push(`普通服务器端口形态无效：“${String(source.appPortForm)}”。可选：${Object.keys(portForms).join(' / ')}。`);
    }
    if (has('appServerGroups')) {
      if (!Array.isArray(source.appServerGroups)) errors.push('普通服务器分组 appServerGroups 必须是数组。');
      else source.appServerGroups.forEach((group, index) => {
        const label = `普通服务器第 ${index + 1} 组`;
        if (!group || typeof group !== 'object') { errors.push(`${label}配置必须为对象。`); return; }
        if (!portForms[group.form]) errors.push(`${label}端口形态无效：“${String(group.form)}”。可选：${Object.keys(portForms).join(' / ')}。`);
        checkQty(`${label}数量`, group.qty);
      });
    } else if (has('appServers')) {
      checkQty('普通服务器数量', source.appServers);
    }
    return errors;
  }

  function divisors(n) {
    const out = [];
    for (let i = 1; i <= n; i++) if (n % i === 0) out.push(i);
    return out;
  }
  function smallestDivisorAtLeast(n, target) {
    for (const d of divisors(n)) if (d >= target) return d;
    return n;
  }

  function portSpec(form) {
    return PORT_FORMS[form] || PORT_FORMS['200Gx2'];
  }

  /*
   * Converged-fabric media is a declared planning choice, not an NVIDIA-unique
   * procurement ratio. SN5610 exposes 64 physical OSFP cages / 128x400G logical
   * lanes. Switch endpoints therefore use two 400G channels per 800G module;
   * server endpoints retain their native 100G/200G/400G single-lane modules.
   * Every switch endpoint is rounded independently on every device.
   */
  const CONVERGED_MEDIA_PLAN = {
    id: 'sn5610-800g-dual-400g-planning-v1',
    switchModuleRateGbps: 800,
    switchLogicalRateGbps: 400,
    switchLinksPerModule: 2,
    cagesPerSwitch: 64,
    tag: 'assumption',
    disclosure: '规划介质假设：交换端采用 800G 双通道（2×400G）OSFP；不是 RD 唯一采购配比。'
  };

  function opticalEndpoint(options) {
    const links = Math.max(0, Number(options.links) || 0);
    const devices = Math.max(0, Number(options.devices) || 0);
    const dual = options.dual !== false;
    const modules = !links ? 0 : Number.isFinite(options.modules) ? options.modules : dual
      ? (devices > 0 ? devices * Math.ceil(links / devices / 2) : 0)
      : links;
    const linksPerDevice = devices > 0 ? links / devices : null;
    const cagesPerDevice = Number.isFinite(options.cagesPerDevice) ? options.cagesPerDevice : (links && devices > 0 ? Math.ceil(linksPerDevice / (dual ? 2 : 1)) : null);
    return Object.assign({}, options, {
      kind: 'transceiver', links, devices, dual,
      moduleRateGbps: dual ? 800 : options.logicalRateGbps,
      linksPerModule: dual ? 2 : 1,
      modules, cages: modules, linksPerDevice, cagesPerDevice,
      calculation: options.calculation || null,
      rounding: options.rounding || (dual ? 'per-device: devices × ceil(segment links / devices / 2)' : 'one module per server lane'),
      unresolved: links > 0 && devices <= 0,
      tag: CONVERGED_MEDIA_PLAN.tag
    });
  }

  function buildConvergedOpticalModel(result) {
    const cv = result.converged;
    const a = result.arch;
    const three = a.convergedTier === 'three';
    const segments = { ci: [], hps: [], control: [], border: [] };
    const endpoint = (domain, options) => {
      const row = opticalEndpoint(Object.assign({ domain, logicalRateGbps: 400 }, options));
      segments[domain].push(row);
      return row;
    };

    const quadCiDownlinkPlan = a.plane === 'quad' ? {
      // Each 14-rack block has 6 leaves at 72 downlinks and the final pair at 36.
      // Average-based rounding would incorrectly make every leaf 63 downlinks.
      modules: cv.blocks * (6 * 36 + 2 * 18),
      cagesPerDevice: 36,
      calculation: `${cv.blocks} blocks × [6×ceil(72/2) + 2×ceil(36/2)] = ${cv.blocks * 252}`,
      rounding: 'per-block endpoint allocation: 6×72 + 2×36 downlinks per 14-rack block'
    } : {};
    endpoint('ci', { segment: 'node-leaf', endpoint: 'node', deviceKey: 'ci-node', deviceLabel: 'GB300 CI endpoint (BF3240)', interface: 'QSFP112', devices: a.racks * 18, links: cv.ciTrayLeaf, dual: false });
    endpoint('ci', Object.assign({ segment: 'node-leaf', endpoint: 'leaf-downlink', deviceKey: 'ciLeaf', deviceLabel: 'TAN Leaf', devices: cv.ciLeaf, links: cv.ciTrayLeaf }, quadCiDownlinkPlan));
    endpoint('ci', { segment: 'leaf-spine', endpoint: 'leaf-uplink', deviceKey: 'ciLeaf', deviceLabel: 'TAN Leaf', devices: cv.ciLeaf, links: cv.ciLeafSpine });
    endpoint('ci', { segment: 'leaf-spine', endpoint: 'spine-downlink', deviceKey: 'ciSpine', deviceLabel: 'Shared Spine（TAN/HPS/OBJ&CP）', devices: cv.ciSpine, links: cv.ciLeafSpine });
    if (three) {
      endpoint('ci', { segment: 'spine-core', endpoint: 'spine-uplink', deviceKey: 'ciSpine', deviceLabel: 'CI Spine', devices: cv.ciSpine, links: cv.ciSpineCore });
      endpoint('ci', { segment: 'spine-core', endpoint: 'core-downlink', deviceKey: 'commonCore', deviceLabel: 'Shared Common Core', devices: cv.ciCore, links: cv.ciSpineCore });
    }

    endpoint('hps', { segment: 'server-leaf', endpoint: 'server', deviceKey: 'hps-server', deviceLabel: 'Configured HPS server', devices: cv.hpsQty, links: cv.hpsServerPorts, dual: false, logicalRateGbps: cv.hpsSpec.speed });
    endpoint('hps', { segment: 'server-leaf', endpoint: 'leaf-downlink', deviceKey: 'hpsLeaf', deviceLabel: 'HPS Leaf', devices: cv.hpsLeaf, links: cv.hpsLeafPorts });
    endpoint('hps', { segment: 'leaf-fabric', endpoint: 'leaf-uplink', deviceKey: 'hpsLeaf', deviceLabel: 'HPS Leaf', devices: cv.hpsLeaf, links: cv.hpsUplinks });
    endpoint('hps', { segment: 'leaf-fabric', endpoint: 'fabric-downlink', deviceKey: three ? 'hpsSpine' : 'ciSpine', deviceLabel: three ? 'HPS Spine' : 'Shared Spine（TAN/HPS/OBJ&CP）', devices: three ? cv.hpsSpine : cv.ciSpine, links: cv.hpsUplinks });
    if (three) {
      endpoint('hps', { segment: 'spine-core', endpoint: 'spine-uplink', deviceKey: 'hpsSpine', deviceLabel: 'HPS Spine', devices: cv.hpsSpine, links: cv.hpsSpineCore });
      endpoint('hps', { segment: 'spine-core', endpoint: 'core-downlink', deviceKey: 'commonCore', deviceLabel: 'Shared Common Core', devices: cv.ciCore, links: cv.hpsSpineCore });
    }

    // IB RA control nodes are capacity reservations only. They remain in leaf
    // sizing, but do not silently create server, server-optic or breakout buys.
    [100, 200].forEach((speed) => {
      const qty = cv.appGroups.filter((g) => g.spec.speed === speed).reduce((n, g) => n + g.qty, 0);
      const ports = cv.appGroups.filter((g) => g.spec.speed === speed).reduce((n, g) => n + g.ports, 0);
      endpoint('control', { segment: 'server-leaf', endpoint: `server-${speed}G`, deviceKey: `app-server-${speed}`, deviceLabel: `Configured ordinary server ${speed}G`, devices: qty, links: ports, dual: false, logicalRateGbps: speed });
    });
    if (cv.controlNodes) {
      endpoint('control', { segment: 'server-leaf', endpoint: 'control-node', deviceKey: 'control-node', deviceLabel: 'RA control/data-lake node', devices: cv.controlNodes, links: cv.controlNodes * 2, dual: false, logicalRateGbps: 200 });
    }
    endpoint('control', { segment: 'server-leaf', endpoint: 'leaf-downlink', deviceKey: 'controlLeaf', deviceLabel: 'OBJ&CP Leaf (RA control + configured servers)', devices: cv.cpLeaf, links: cv.requiredCpPorts || cv.appLeaf400 });
    endpoint('control', { segment: 'leaf-fabric', endpoint: 'leaf-uplink', deviceKey: 'controlLeaf', deviceLabel: 'OBJ&CP Leaf', devices: cv.cpLeaf, links: cv.cpUplinks });
    endpoint('control', { segment: 'leaf-fabric', endpoint: 'fabric-downlink', deviceKey: three ? 'controlSpine' : 'ciSpine', deviceLabel: three ? 'Control Spine' : 'Shared Spine（TAN/HPS/OBJ&CP）', devices: three ? cv.cpSpine : cv.ciSpine, links: cv.cpUplinks });
    if (three) {
      endpoint('control', { segment: 'spine-core', endpoint: 'spine-uplink', deviceKey: 'controlSpine', deviceLabel: 'Control Spine', devices: cv.cpSpine, links: cv.cpSpineCore });
      endpoint('control', { segment: 'spine-core', endpoint: 'core-downlink', deviceKey: 'commonCore', deviceLabel: 'Shared Common Core', devices: cv.ciCore, links: cv.cpSpineCore });
    }

    // The two border groups are not one interchangeable SN5610 pool: the
    // leased-line pair uses OSFP, while the internet pair is SN4700/QSFP-DD.
    const borderLinks = cv.border.groups * cv.border.uplinksPerGroup;
    endpoint('border', { segment: 'border-fabric-lease', endpoint: 'border-leaf', deviceKey: 'borderLeaseLeaf', deviceLabel: 'Leased-line Border SN5610 · 内部Border–Spine', devices: cv.border.lease, links: cv.border.uplinksPerGroup });
    endpoint('border', { segment: 'leased-wan', endpoint: 'border-leaf', deviceKey: 'borderLeaseLeaf', deviceLabel: 'Leased-line Border · 外部专线100G（OSFP需适配器）', devices: cv.border.lease, links: cv.border.lease * 2, dual: false, logicalRateGbps: 100, interface: 'QSFP28',
      calculation: `${cv.border.lease}台专线Border Leaf × 2个外部专线接口/台 = ${cv.border.lease * 2}个100G光模块；另有同数EOLO适配器，非同一物品`,
      calculationEn: 'Two 100G leased-line transceivers per Border Leaf, one EOLO adapter per OSFP cage; transceiver and adapter are distinct line items' });
    endpoint('border', { segment: 'border-fabric-internet', endpoint: 'border-leaf', deviceKey: 'borderInternetLeaf', deviceLabel: 'Internet Border SN4700 QSFP-DD', devices: cv.border.internet, links: cv.border.uplinksPerGroup, dual: false, interface: 'QSFP-DD' });
    endpoint('border', { segment: 'border-fabric', endpoint: 'fabric', deviceKey: three ? 'commonCore' : 'ciSpine', deviceLabel: three ? 'Common Core侧（Border上联）' : 'Spine侧（Border上联）', devices: three ? cv.ciCore : cv.ciSpine, links: borderLinks });
    // Firewall-to-internet-border uses 100G, explicitly modeled at both ends.
    // Each firewall has two 100G uplinks, one to each Internet Border Leaf.
    // Both FW and Border sides therefore carry four transceivers in total.
    const firewallBorderLinks = cv.border.firewall * cv.border.internet;
    endpoint('border', { segment: 'firewall-border', endpoint: 'firewall', deviceKey: 'firewall', deviceLabel: 'Firewall · 100G接口侧', devices: cv.border.firewall, links: firewallBorderLinks, dual: false, logicalRateGbps: 100, interface: 'QSFP28',
      calculation: `${cv.border.firewall}台FW × 2个100G上联/台 = ${firewallBorderLinks}个；分别接入两台Internet Border，双归属非单台LAG；仅计防火墙侧`, calculationEn: `${cv.border.firewall} firewalls × two dual-homed 100G uplinks = ${firewallBorderLinks}; one to each Internet Border leaf per FW`, rounding: 'Two 100G transceivers per firewall for two independent Border Leaf uplinks' });
    endpoint('border', { segment: 'firewall-border', endpoint: 'border-leaf', deviceKey: 'borderInternetLeaf', deviceLabel: 'Internet Border · 100G接口侧', devices: cv.border.internet, links: firewallBorderLinks, dual: false, logicalRateGbps: 100, interface: 'QSFP-DD',
      calculation: `${firewallBorderLinks}条双归属上联 × Border侧1个100G模块 = ${firewallBorderLinks}个；两台FW各有的两条上联分别到两台Border，仅计Border侧`, calculationEn: `${firewallBorderLinks} dual-homed links, one 100G optic per Border end, separated from the firewall-side optic`, rounding: 'One transceiver per Border Leaf link end' });

    const cageGroups = new Map();
    // Only switch endpoints have OSFP/QSFP-DD cages. Server/tray endpoints are
    // adapter ports and must not be validated against a 64-cage switch budget.
    const switchEndpoints = new Set(['ciLeaf', 'ciSpine', 'hpsLeaf', 'hpsSpine', 'controlLeaf', 'controlSpine', 'commonCore', 'borderLeaseLeaf', 'borderInternetLeaf']);
    Object.values(segments).flat().forEach((row) => {
      if (!switchEndpoints.has(row.deviceKey)) return;
      const isQsfppd = row.deviceKey === 'borderInternetLeaf';
      if (!cageGroups.has(row.deviceKey)) cageGroups.set(row.deviceKey, { deviceKey: row.deviceKey, deviceLabel: row.deviceLabel, devices: row.devices, capacity: isQsfppd ? 32 : CONVERGED_MEDIA_PLAN.cagesPerSwitch, interface: isQsfppd ? 'QSFP-DD' : 'OSFP', endpoints: [] });
      const group = cageGroups.get(row.deviceKey);
      group.devices = row.devices;
      group.endpoints.push({ segment: row.segment, endpoint: row.endpoint, links: row.links, modules: row.modules, cagesPerDevice: row.cagesPerDevice });
    });
    const cageChecks = Array.from(cageGroups.values());
    cageChecks.forEach((check) => {
      check.used = check.endpoints.reduce((n, row) => n + (row.cagesPerDevice || 0), 0);
      check.unit = `${check.interface || 'OSFP'} cages per device`;
      check.valid = check.devices > 0 && check.used <= check.capacity;
    });

    const totals = Object.fromEntries(Object.entries(segments).map(([domain, rows]) => [domain, rows.reduce((n, row) => n + row.modules, 0)]));
    cv.opticalModel = { mediaPlan: CONVERGED_MEDIA_PLAN, segments, cageChecks, totals };
    cv.ciOptics = totals.ci;
    cv.hpsOptics = totals.hps;
    cv.cpOptics = totals.control;
    cv.borderOptics = totals.border;
    cv.optics = totals.ci + totals.hps + totals.control;
    cv.opticalCageChecks = cageChecks;
    cv.opticalUnresolvedEndpoints = Object.values(segments).flat().filter((row) => row.unresolved).map((row) => `${row.domain}:${row.segment}:${row.endpoint}`);
    return cv.opticalModel;
  }

  function convergedOpticalItems(result, domain) {
    const model = result.converged.opticalModel;
    if (!model || !model.segments[domain]) return [];
    return model.segments[domain].filter((row) => row.modules > 0).map((row) => {
      const lane = `${row.logicalRateGbps}G`;
      const genericModelName = row.dual
        ? `800G双通道OSFP（2×400G，${domain} · ${row.segment} · ${row.deviceLabel}）`
        : `${lane} 单通道${row.interface ? ` ${row.interface}` : ''}光模块（${domain} · ${row.segment} · ${row.deviceLabel}）`;
      const formula = row.calculation || (row.dual
        ? `${row.devices} × ceil(${row.links} / ${row.devices} / 2) = ${row.modules}`
        : `${row.links} 条 ${lane} ${row.interface === 'QSFP-DD' ? 'SN4700' : '服务器'}通道 × 1 = ${row.modules}`);
      const formulaEn = row.calculationEn || row.calculation || (row.dual
        ? `${row.devices} × ceil(${row.links} / ${row.devices} / 2) = ${row.modules}`
        : `${row.links} ${lane} server lanes × 1 module = ${row.modules}`);
      const ycoReference = { file: 'Source/YCO_Aolani -144Rack-BomList-v0.4.xlsx', sheet: 'Sheet2', status: 'Draft' };
      const sampleSheet = result.networkType === 'ib' ? 'YCO144 Racks GB300 BOM - IB' : 'YCO140 Racks GB300 BOM - Roce';
      const sample = { file: 'Source/YCO_Aolani_140_GB300_Aolani_MY 1124.xlsx', sheet: sampleSheet, version: '1124', status: '客户提供BOM样例，不替代AVL' };
      const fromSample = (opn, mfgModel, row, note) => ({ opn, mfgModel, reference: Object.assign({ row, cell: `E${row}`, note }, sample) });
      let mediaReference = {};
      if (row.dual) {
        mediaReference = fromSample('980-9I30G-F4NM00', 'MMS4X00-NM-T, NVIDIA twin-port 800G / 2×400G', result.networkType === 'ib' ? 66 : 63, 'Switch-side twin-port module; source row proves module identity, not per-project quantities');
      } else if (row.deviceKey === 'ci-node') {
        mediaReference = fromSample('980-9I068-00NM00', 'MMS1X00-NS400, single-port 400G QSFP112', 24, 'BF3240 / TAN endpoint');
      } else if (row.deviceKey === 'app-server-100') {
        mediaReference = fromSample('980-9I149-00CS00', 'MMA1B00-C100D, 100G QSFP28 SR4 / MPO / 850nm', result.networkType === 'ib' ? 41 : 38, '服务器侧100G模块候选，借用所给样例的器件型号；兼容性与长度由AVL确认');
      } else if (row.deviceKey === 'app-server-200' || row.deviceKey === 'ci-server-200') {
        mediaReference = fromSample('980-9I068-00NM00', 'MMS1X00-NS400, QSFP112 400G（200GE工作模式）', result.networkType === 'ib' ? 73 : 70, '200GE对象存储候选模块；Source型号实际为400G QSFP112，兼容性和端口分支需AVL确认');
      } else if (row.deviceKey === 'hps-server') {
        mediaReference = fromSample('980-9I31N-00NM00', 'MMS4X00-NS400, single-port 400G OSFP', 60, 'HPS storage endpoint media candidate');
      } else if (row.deviceKey === 'borderInternetLeaf' && row.logicalRateGbps === 400) {
        mediaReference = fromSample('980-9I16Y-00W000', 'MMS1V00-WM, 400G QSFP-DD MPO / DR4', result.networkType === 'ib' ? 39 : 36, 'Internet Border native QSFP-DD endpoint');
      } else if (row.segment === 'leased-wan') {
        mediaReference = fromSample('980-9I149-00CS00', 'MMA1B00-C100D, 100G QSFP28 SR4 / MPO / 850nm', result.networkType === 'ib' ? 33 : 30, 'External leased-line optic; separate EOLO-8HG-PCT-A adapter is required for SN5610 OSFP cage');
      } else if (row.logicalRateGbps === 100 && row.deviceKey === 'firewall') {
        mediaReference = { opn: null, mfgModel: '100G QSFP28（Firewall兼容件，AVL待定）', reference: { note: '必须使用与选定防火墙厂商兼容的100G模块，不能强行套用NVIDIA OPN' } };
      } else if (row.logicalRateGbps === 100 && row.deviceKey === 'borderInternetLeaf') {
        mediaReference = fromSample('980-9I149-00CS00', 'MMA1B00-C100D, 100G QSFP28 SR4 / MPO / 850nm', result.networkType === 'ib' ? 41 : 38, 'Internet Border 100G interconnect candidate; interface compatibility subject to AVL');
      }
      const modelName = row.dual
        ? `NVIDIA MMS4X00-NM-T · 800G双通道OSFP（2×400G，${domain} · ${row.segment} · ${row.deviceLabel}）`
        : (mediaReference.mfgModel || genericModelName) + `（${domain} · ${row.segment} · ${row.deviceLabel}）`;
      return {
        category: domain === 'ci' ? 'N2' : domain === 'hps' ? 'N3' : domain === 'control' ? 'N4' : 'N2',
        model: modelName,
        description: `${row.deviceLabel}；${row.segment}/${row.endpoint}；${row.modules} 个物理模块 = ${row.cages} 个 ${row.interface || 'OSFP'} 笼位。${row.segment === 'firewall-border' ? `本段是项目要求的100G互联，单端口100G模块；具体介质、OPN和FW/SN4700接口兼容性需AVL确认。不能与800G双端口混称。` : CONVERGED_MEDIA_PLAN.disclosure}`,
        qty: row.modules, unit: '个',
        basis: `${formula}；每端、每设备独立取整；区别于 ${row.links} 条逻辑通道`,
        tag: 'assumption',
        en: {
          model: row.dual ? `800G dual-channel OSFP (2x400G, ${domain} / ${row.segment} / ${row.deviceLabel})` : `${lane} single-lane ${row.interface ? `${row.interface} ` : ''}optic (${domain} / ${row.segment} / ${row.deviceLabel})`,
          description: `${row.modules} physical modules / ${row.cages} ${row.interface || 'OSFP'} cages. Planning media choice; not a unique RD procurement ratio.`,
          basis: `${formulaEn}; independently rounded at each endpoint and device`, unit: 'pcs'
        },
        lineSpec: Object.assign({
          kind: 'transceiver', domain, segment: row.segment, endpoint: row.endpoint,
          device: row.deviceLabel, deviceKey: row.deviceKey, deviceCount: row.devices,
          segmentLinks: row.links, logicalRateGbps: row.logicalRateGbps,
          moduleRateGbps: row.moduleRateGbps, linksPerModule: row.linksPerModule,
          modules: row.modules, cages: row.cages, cagesPerDevice: row.cagesPerDevice,
          calculation: row.calculation || formula, calculationEn: formulaEn,
          interface: row.interface || 'OSFP', rounding: row.rounding, source: 'planning-assumption', mediaPlanId: CONVERGED_MEDIA_PLAN.id
        }, mediaReference)
      };
    });
  }

  function leaseLineAdapterItem(result) {
    const cv = result.converged;
    const qty = cv.border.lease * 2;
    const ib = result.networkType === 'ib';
    const sheet = ib ? 'YCO144 Racks GB300 BOM - IB' : 'YCO140 Racks GB300 BOM - Roce';
    const row = ib ? 34 : 31;
    return {
      category: 'N2',
      model: 'Eoptolink EOLO-8HG-PCT-A · SN5610 OSFP→QSFP-DD（专线侧适配器）',
      description: `每台专线Border Leaf使用2个适配器，合计 ${qty} 个；每个占1个OSFP笼位，用于转换到QSFP-DD/QSFP接口。说明书支持800G OSFP→QSFP-DD以及向400/200/100G接口迁移；目标光模块功耗需 <16W。适配器本身不含光模块和线缆，连接对象须由运营商与AVL确认。`,
      qty, unit: '件',
      basis: `Source 140 RoCE r31 / IB r34同为4件：${cv.border.lease}台 × 2个适配器/台。EOLO说明书p.1（EOLO-8HG-PCT-A V1.a）；非NV供货，具体后端模块兼容性由项目AVL确认`,
      tag: 'assumption',
      en: {
        model: 'Eoptolink EOLO-8HG-PCT-A · OSFP to QSFP-DD Adapter (Leased Line)',
        description: `Two adapters per leased-line Border Leaf, ${qty} total. One per OSFP cage; does not include a transceiver or cable. Rear module compatibility must be AVL-validated.`,
        basis: `Source example: ${qty} adapters for ${cv.border.lease} Border Leaf switches; non-NVIDIA supply; manufacturer product EOLO-8HG-PCT-A`,
        unit: 'pcs'
      },
      lineSpec: {
        kind: 'adapter', domain: 'border', segment: 'leased-wan', endpoint: 'adapter',
        device: 'Leased-line Border Leaf', deviceKey: 'borderLeaseLeaf',
        deviceCount: cv.border.lease, segmentLinks: cv.border.lease * 2,
        cages: qty, cagesPerDevice: 2,
        opn: 'EOLO-8HG-PCT-A', mfgModel: 'Eoptolink OSFP to QSFP-DD Adapter (EOLO-8HG-PCT-A)',
        reference: { file: 'Source/YCO_Aolani_140_GB300_Aolani_MY 1124.xlsx', sheet, row, status: 'User-supplied example / non-NVIDIA supply', note: 'See Source/EOLO-8HG-PCT-A V1.a.pdf p.1; one 800G OSFP adapter per cage, rear transceiver not included' }
      }
    };
  }

  function quadSpineInfo(su) {
    if (su <= 2) return { count: 16, range: '1–2 SU / 7–14 柜' };
    if (su === 3) return { count: 28, range: '3 SU / 21 柜' };
    if (su === 4) return { count: 32, range: '4 SU / 28 柜' };
    if (su <= 8) return { count: 64, range: '5–8 SU / 35–56 柜' };
    if (su <= 10) return { count: 84, range: '9–10 SU / 63–70 柜' };
    if (su <= 16) return { count: 128, range: '11–16 SU / 77–112 柜' };
    if (su <= 32) return { count: 252, range: '17–32 SU / 119–224 柜' };
    return { count: 504, range: '33–64 SU / 231–448 柜' };
  }

  function quadLeafUplinks(su) {
    if (su === 1) return 63;
    if (su === 2) return 64;
    if (su === 3) return 63;
    if (su >= 4 && su <= 8) return 64;
    if (su >= 9 && su <= 10) return 63;
    if (su >= 11 && su <= 16) return 64;
    return 63;
  }

  function planeLabel(p) { return p === 'quad' ? 'Quad-Plane 四平面' : 'Dual-Plane 双平面'; }
  function tierLabel(t) { return t === 'two' ? 'Two-Tier 两层' : 'Three-Tier 三层'; }
  function switchName(model) { return model === 'SN5600' ? 'SN5600' : 'SN5610'; }

  function normalizeAppGroups(input) {
    // Explicit [] and explicit qty=0 mean zero servers; neither may revive the
    // legacy 64-server default. Only an omitted groups field uses the legacy form.
    let raw;
    if (Object.prototype.hasOwnProperty.call(input, 'appServerGroups') && Array.isArray(input.appServerGroups)) {
      raw = input.appServerGroups;
    } else if (input.appServers !== undefined) {
      raw = [{ form: input.appPortForm, qty: input.appServers }];
    } else {
      raw = DEFAULTS.appServerGroups;
    }
    return raw.map((g) => ({ form: g.form, qty: Number(g.qty) }));
  }

  // --------------------------------------------------------------------------
  // Architecture resolution
  // --------------------------------------------------------------------------
  function resolveArchitecture(input) {
    const errors = [];
    const warnings = [];
    const req = Math.max(1, Math.round(n0(input.racks) || DEFAULTS.racks));

    const autoSmallDual = input.planeMode === 'auto' && req < 64;
    // Small deployments: use the RD Dual-Plane two-tier path by default.
    // Explicit plane selections remain explicit non-default/custom choices.
    let plane = autoSmallDual ? 'dual' : (input.planeMode === 'auto' ? 'quad' : input.planeMode);
    if (plane !== 'quad' && plane !== 'dual') plane = 'quad';
    if (autoSmallDual) {
      warnings.push(`RD 小规模部署：输入 ${req} 柜（<64）自动选择 Dual-Plane，按 2 柜/SU、16 柜/Compute Block、两层网络计算。`);
    }

    let computeTier = input.tierMode;
    if (computeTier !== 'two' && computeTier !== 'three') computeTier = 'auto';

    let racksPerSU = plane === 'quad' ? 7 : 2;
    let su = Math.max(1, ceilDiv(req, racksPerSU));
    if (plane === 'dual' && su > 32) {
      warnings.push(`Dual-Plane 的公开上限为 64 柜；输入 ${req} 柜已改用 Quad-Plane 工程方案继续生成，规模按 7 柜/SU 取整，不是 Dual-Plane 标准 RD。`);
      plane = 'quad';
      racksPerSU = 7;
      su = ceilDiv(req, 7);
    }

    if (plane === 'dual') {
      if (computeTier === 'three') {
        warnings.push('v3 文档未提供 Dual-Plane 三层组件表；本工具不生成该组合，已按 Dual-Plane 两层计算。');
      }
      computeTier = 'two';
    } else if (computeTier === 'auto') {
      computeTier = su * racksPerSU <= 448 ? 'two' : 'three';
    }

    let designPointAdjusted = false;
    const maxTwoTierSU = plane === 'quad' ? 64 : 32;
    if (computeTier === 'two' && su > maxTwoTierSU) {
      computeTier = 'three';
      warnings.push(`Two-Tier 已超过公开上限；已自动切换 Three-Tier 继续生成，而不是返回空 BOM。`);
    }
    if (computeTier === 'three') {
      if (su < 128) {
        su = 128;
        designPointAdjusted = true;
        warnings.push('Three-Tier 的最小公开设计点为 128 SU / 896 柜；本 BOM 已按 896 柜设计点生成，上架利用率见架构页。');
      } else if (su <= 128) {
        su = 128;
      } else if (su <= 256) {
        su = 256;
        designPointAdjusted = true;
        warnings.push('v3 的三层组件表仅给出 128 SU（896 柜）与 256 SU（1,792 柜）两个设计点；输入已按 256 SU 预置。');
      } else {
        designPointAdjusted = true;
        warnings.push('已超过 1,792 柜的公开 RD 范围；当前按同一 4-rail SLG 规则生成外部工程估算，不是标准 NV RD，需定制设计复核。');
      }
    }

    const racks = su * racksPerSU;
    if (racks !== req) {
      designPointAdjusted = true;
      warnings.push(`机柜数按 ${plane === 'dual' ? 'Dual-Plane 的 2 柜/SU' : 'Quad-Plane 的 7 柜/SU'} 粒度补齐：输入 ${req} 柜，按 ${racks} 柜部署容量生成。`);
    }
    const gpus = racks * PROFILE.constants.gpusPerRack;
    const blockRacks = plane === 'quad' ? 14 : 16;
    const blocks = ceilDiv(racks, blockRacks);
    const convergedTier = input.convergedTierMode === 'two' || input.convergedTierMode === 'three'
      ? input.convergedTierMode : (blocks <= 8 ? 'two' : 'three');
    const projectTwoTier = convergedTier === 'two' && blocks > 8;
    if (projectTwoTier) {
      warnings.push(`融合网按项目两层生成：${blocks} 个 Compute Block 已超过 RD 两层上限（8 blocks）。CI 保留每 Pod 8 Leaf、共享 Spine 全互连；不使用 Core。Leaf 按实际主机端口需求配置，本设计需 NVIDIA/网络工程师复核，不能标成原始 RD 设计点。`);
    }
    if (convergedTier === 'three' && blocks < 16) {
      warnings.push('融合网超过 8 个 compute block 后需要三层；Table 9 的最小公开设计点为 16 blocks，本规模按线性规则外推。');
    }
    if (blocks > 64) {
      warnings.push('融合网 Table 9/10 的公开数据止于 64 个 compute block（896 柜 Quad-Plane）；本规模按线性规则外推，需 NVIDIA 复核。');
    }

    const hacRacks = plane === 'quad' ? 14 : 16;
    const hacs = ceilDiv(racks, hacRacks);
    return {
      plane,
      computeTier,
      convergedTier,
      projectTwoTier,
      blockRacks,
      blocks,
      su,
      racksPerSU,
      oobRacksPerSU: plane === 'dual' ? 16 : 14,
      requestedRacks: req,
      automaticSmallDual: autoSmallDual,
      racks,
      gpus,
      hacRacks,
      hacs,
      rows: hacs * 2,
      du: computeTier === 'three' ? ceilDiv(racks, 56) : 0,
      designPointAdjusted,
      errors,
      warnings
    };
  }

  // --------------------------------------------------------------------------
  // Compute network
  // --------------------------------------------------------------------------
  function computeOpticsBreakdown(compute) {
    const c = compute;
    if (!c.leaves) return { hostOptics: 0, leafDownOptics: 0, leafUpOptics: 0, spineOptics: 0, spineUpOptics: 0, superSpineOptics: 0, switchOptics: 0, optics: 0 };
    const perSwitch = (links, count) => count ? count * Math.ceil(links / count / 2) : 0;
    const hostOptics = c.trayLeafLinks / 2;
    const leafDownOptics = perSwitch(c.trayLeafLinks, c.leaves);
    const leafUpOptics = perSwitch(c.leafSpineLinks, c.leaves);
    const spineOptics = perSwitch(c.leafSpineLinks, c.spines);
    const spineUpOptics = perSwitch(c.spineSuperLinks, c.spines);
    const superSpineOptics = perSwitch(c.spineSuperLinks, c.superspines);
    const switchOptics = leafDownOptics + leafUpOptics + spineOptics + spineUpOptics + superSpineOptics;
    return { hostOptics, leafDownOptics, leafUpOptics, spineOptics, spineUpOptics, superSpineOptics, switchOptics, optics: hostOptics + switchOptics };
  }

  function computeNetwork(arch, input) {
    const { plane, computeTier, su, racks, gpus } = arch;
    const warnings = [];
    let autoLeaves, autoSpines, autoSuperspines = 0;
    let trayLeafLinks, autoLeafSpineLinks, spineSuperLinks = 0;
    let spineProvision = '';
    let spineProvisionEn = '';
    let leafUplinkFactor = 0;

    if (plane === 'quad') {
      autoLeaves = 16 * su;
      trayLeafLinks = 144 * racks;
      if (computeTier === 'two') {
        const sp = quadSpineInfo(su);
        autoSpines = sp.count;
        spineProvision = sp.range;
        spineProvisionEn = sp.range.replace(/柜/g, 'racks');
        leafUplinkFactor = quadLeafUplinks(su);
        autoLeafSpineLinks = autoLeaves * leafUplinkFactor;
      } else {
        autoSpines = 16 * su;
        autoSuperspines = 8 * su;
        spineProvision = `${su} SU / ${su * 7} 柜`;
        spineProvisionEn = `${su} SU / ${su * 7} racks`;
        leafUplinkFactor = 64;
        autoLeafSpineLinks = 1024 * su;
        spineSuperLinks = 1024 * su;
      }
    } else {
      autoLeaves = 8 * su;
      trayLeafLinks = 144 * racks;
      const spinePerPlane = smallestDivisorAtLeast(36, Math.ceil(1.125 * su));
      autoSpines = 2 * spinePerPlane;
      spineProvision = `${spinePerPlane} / plane × 2 planes`;
      spineProvisionEn = spineProvision;
      leafUplinkFactor = 36;
      autoLeafSpineLinks = autoLeaves * 36;
    }

    const leaves = autoLeaves;
    const spines = autoSpines;
    const superspines = computeTier === 'three' ? autoSuperspines : 0;

    const leafSpineLinks = leaves * leafUplinkFactor;
    const totalLinks = trayLeafLinks + leafSpineLinks + spineSuperLinks;
    const opticCounts = computeOpticsBreakdown({ leaves, spines, superspines, trayLeafLinks, leafSpineLinks, spineSuperLinks });
    const optics = opticCounts.optics;
    /* RD v3 Table 4 footnote a: 33–64 SU (504 spines) requires Leaf–Spine shuffling.
       At 252 (17–32 SU) it is not required. This changes connection semantics and
       disclosure only; the RD supplied link/optic counts must not be invented again. */
    const leafSpineShuffleRequired = plane === 'quad' && computeTier === 'two' && spines > 252;
    if (leafSpineShuffleRequired) {
      warnings.push(`Two-Tier Quad 已达到 ${spines} 台 Spine（>252，33–64 SU）：按 RD Table 4 footnote a，Leaf–Spine 也需要 Shuffle。Leaf-Spine 的 ${formatInt(leafSpineLinks)} 条 MPO 已在原 MPO 行中计数，不另行重复添加；具体 Shuffle 分线/型号须深化确认。`);
    }

    return {
      plane,
      computeTier,
      su,
      racks,
      gpus,
      autoLeaves,
      autoSpines,
      autoSuperspines,
      leaves,
      spines,
      superspines,
      trayLeafLinks,
      leafSpineLinks,
      spineSuperLinks,
      totalLinks,
      optics,
      ...opticCounts,
      leafUplinkFactor,
      spineProvision,
      spineProvisionEn,
      shuffleRequired: plane === 'quad',
      nodeLeafShuffleRequired: plane === 'quad',
      leafSpineShuffleRequired,
      switchCount: leaves + spines + superspines,
      warnings
    };
  }

  // --------------------------------------------------------------------------
  // Out-of-band management
  // --------------------------------------------------------------------------
  function oobNetwork(arch) {
    const { racks } = arch;
    // RD v3 Figure 21/22 and Multitenancy: 14-rack HAC for Quad, 16 for Dual.
    const oobSU = ceilDiv(racks, arch.plane === 'dual' ? 16 : 14);
    const inRackTor = 2 * racks;
    const suMgmtLeaf = 7 * oobSU;              // 7 end-of-row OOB leaves per HAC
    const oobForOobLeaf = 0;                   // no separate per-HAC OOB(OOB) leaf in RA
    const perSuSpine = 2 * oobSU;
    const otherSpine = 2;                      // Core Pod OOB spine pair; other leaf count varies
    const oobSpine = perSuSpine + otherSpine;
    const oobCore = 2;
    const oobBorderLeaf = 2;
    const oobForOob = 0;
    const firewall = 2;
    const leafTotal = inRackTor + suMgmtLeaf + oobForOobLeaf;

    // Project selection: TORs and other OOB leafs use 100G optical modules and SMF.
    // No DAC is used for uplinks; in-rack SN2201_M hardware is rack-included.
    const inRackDac = 0;
    const opticalLeafs = leafTotal - inRackTor;
    const links100 = 2 * leafTotal;
    // One 100G transceiver per Leaf uplink port, not two-ended 100G counts.
    // The Spine uses separate 400G DR4 fanout modules, four channel ports each.
    const optics100 = links100;
    const coreBorderLinks = 4; // 2 OOB cores ×2 links to border leaves, preserving the full-mesh plan.
    const coreBorderOptics = coreBorderLinks * 2;
    const links400 = (2 * oobSpine + 4) - coreBorderLinks;
    const coreTwinPortOptics = oobCore * Math.ceil(links400 / oobCore / 2);
    const spineSinglePortOptics = links400;
    const optics400 = spineSinglePortOptics + coreTwinPortOptics;
    const oobForOobOptics = 0;                // No OOB-for-OOB management plane or extra optics.
    return {
      oobSU, inRackTor, suMgmtLeaf, oobForOobLeaf, perSuSpine, otherSpine, oobSpine,
      oobCore, oobBorderLeaf, oobForOob, firewall, opticalLeafs, oobForOobOptics,
      leafTotal, links100, optics100, links400, optics400, coreTwinPortOptics, spineSinglePortOptics, coreBorderLinks, coreBorderOptics, inRackDac,
      switchCount: leafTotal + oobSpine + oobCore + oobForOob
    };
  }

  function buildOobFanoutPlan(result) {
    const size = result.arch.plane === 'dual' || result.networkType === 'ib' ? 16 : 14;
    const totalRacks = Number(result.arch.racks) || 0;
    const groups = Math.max(1, result.oob.oobSU || Math.ceil(totalRacks / size));
    const allocate = (total, index) => {
      const count = Math.max(0, Math.round(Number(total) || 0));
      return Math.floor(count / groups) + (index < count % groups ? 1 : 0);
    };
    return Array.from({ length: groups }, (_, index) => {
      const torQty = allocate(result.oob.inRackTor, index);
      const leafQty = allocate(result.oob.suMgmtLeaf, index);
      const corePodLeafQty = allocate(result.oob.coreLeaf, index);
      const links = (torQty + leafQty + corePodLeafQty) * 2;
      const splitters = Math.ceil(links / 4);
      const panels = Math.ceil(splitters * 4 / 24);
      return {
        pod: index + 1, rackCount: Math.min(size, Math.max(0, totalRacks - index * size)),
        torQty, leafQty, corePodLeafQty, links, splitters, panels, lcPatchCords: links
      };
    });
  }

  function oobFanoutItems(result) {
    const plan = buildOobFanoutPlan(result);
    const totals = plan.reduce((sum, row) => {
      Object.keys(row).forEach((key) => {
        if (key !== 'pod' && typeof row[key] === 'number') sum[key] = (sum[key] || 0) + row[key];
      });
      return sum;
    }, {});
    const items = [
      {
        category: 'N5', model: 'MMS1V00-WM · 400G DR4 / OOB Spine fanout',
        qty: totals.splitters, unit: '个',
        description: `每个14柜POD 70个100G上联，每4个100G上联对应1个400G MPO-DR4分支口；按POD独立向上取整。`,
        basis: `Σ_pod ceil((每个POD的行级Leaf ×2 + 机架内TOR ×2 /4) = ${totals.splitters}个。模块MMS1V00-WM / 980-9I16Y-00W000；源样例r92：splitter = transceiver，panel=ceil(splitter×4/24)。`,
        tag: 'assumption',
        en: { model: 'MMS1V00-WM / 400G QSFP-DD fanout transceiver on OOB Spine', description: 'Each 400G DR4 port supports four100G physical links via MPO to four Duplex LC; rounding is per POD.', basis: `${totals.splitters} 400G fanout transceivers with 4x100G lanes each`, unit: 'pcs' },
        lineSpec: { kind: 'transceiver', domain: 'oob', segment: 'oob-fanout-100to400', endpoint: 'spine-fanout', device: 'SN4700 OOB Spine', deviceCount: result.oob.oobSpine, segmentLinks: totals.lcPatchCords, opn: '980-9I16Y-00W000', mfgModel: 'MMS1V00-WM', moduleRateGbps: 400, logicalRateGbps: 400, linksPerModule: 4, interface: 'QSFP-DD', displayRate: '400G DR4 / 4×100G DC fanout', reference: { file: 'Source/NCP_182_GB300_Aolani_MY v0.9 - Spectrum-X.xlsx', sheet: 'GB300 BOM - SPX', row: 92, cell: 'E92', status: 'User-supplied BOM example / not universal quantities', note: 'Spine400G fanout to four100G management links; splitter quantity derives per-pod link distribution' } }
      },
    ];
    if (result.input.includeCabling && totals.splitters > 0) {
      items.push({ category: 'N5', model: 'MPO-12/APC → 4×Duplex LC/APC 分支光缆',
        qty: totals.splitters, unit: '条',
        description: `每根MPO→4×Duplex LC分支光纤对应1个Spine侧400G DR4分支，再接入LC/LC配线面板；POD级数量，不把560/554条100G链路当一根普通LC缆。`,
        basis: `${totals.splitters}个400G DR4分支 × 1根组件/分支 = ${totals.splitters}条。源样例r93，1310nm SMF OS2，100m为介质上限而非统一采购长度。`,
        tag: 'assumption',
        en: { model: 'MPO-12/APC to 4x Duplex LC splitter cable, 1310nm SMF OS2', description: 'One MPO-to-four-duplex-LC assembly per 400G fanout module; feeds LC patch panels, not one ordinary LC cable per logic link', basis: `${totals.splitters} fanout branches`, unit: 'cables' },
        lineSpec: { kind: 'cable', domain: 'oob', segment: 'oob-fanout-100to400' }
      });
      items.push({ category: 'N5', model: 'Single-mode LC/LC patch panel（24端口组）',
        qty: totals.panels, unit: '个',
        description: `每个POD按实际100G上联分配MPO→LC分支，接24端口组配线面板；配线面板承担分支与跳线间转接。`,
        basis: `${totals.splitters}条分支 × 4 Duplex LC / 每面板24Duplex LC = ${totals.panels}个。源样例r94，按POD数量与盒口分布计算。`,
        tag: 'assumption',
        en: { model: 'Single-mode LC/LC patch panel (24 ports)', description: 'LC/LC patch panels between MPO fanout trunk and 100G LC-LC management jumpers', basis: `${totals.splitters} branches × 4 duplex LC / 24 ports each = ${totals.panels}`, unit: 'panels' },
        lineSpec: { kind: 'patch-panel', domain: 'oob', segment: 'oob-fanout-100to400', countBasis: '4 Duplex LC per splitter, 24-per-panel' }
      });
      items.push({ category: 'N5', model: 'LC/UPC-LC/UPC patch cord（管理Leaf侧）',
        qty: totals.lcPatchCords, unit: '条',
        description: `配置在配线面板或模块之间的LC/UPC-LC/UPC跳线，Leaf侧配MMS1V70-CM（100G DR1）；不把原始100G上联逻辑链路当成与模块相同的物理跳线数量。`,
        basis: `每个管理Leaf 2×100G：${totals.torQty + totals.leafQty}台Leaf → ${totals.lcPatchCords}条逻辑跳线；源样例r95为必要端点之和，精确接入端口仍需机柜配线深化。`,
        tag: 'assumption',
        en: { model: 'LC/UPC-LC/UPC patch cord for OOB Leaf', description: 'One duplex LC patch lead per 100G leaf uplink, used together with MPO fanout cabling and patch panels', basis: `${totals.lcPatchCords} management endpoints after per-POD allocation`, unit: 'cables' },
        lineSpec: { kind: 'cable', domain: 'oob', segment: 'oob-fanout-100to400' }
      });
    }
    result.oob.fanoutPlan = { groups: plan, totals, policy: 'Per-POD fanout: 4x100G per 400G DR4 branch; panels 24 Duplex LC. No generic 1-link/1-cable substitute.' };
    return items;
  }

  // --------------------------------------------------------------------------
  // Converged network + server access
  // --------------------------------------------------------------------------
  function buildOobManagementPlan(result) {
    const cv = result.converged;
    const o = result.oob;
    const hpsPorts = cv.hpsQty * 2;
    const objectAndControlPorts = cv.appQty + (cv.controlNodes || 0);
    // OOB switches themselves must not create an OOB-for-OOB management network.
    // Only ordinary compute/converged/border endpoints belong to this review.
    const switchPorts = result.compute.switchCount + cv.switchCount
      + cv.border.lease + cv.border.internet + (cv.border.firewall || 0);
    // Server-facing SN2201s are capped at 36 RJ45 connections per leaf.
    const serverLeafQty = hpsPorts + objectAndControlPorts > 0
      ? Math.max(2, Math.ceil((hpsPorts + objectAndControlPorts) / 36)) : 0;
    const switchLeafQty = 0;
    const leafQty = serverLeafQty + switchLeafQty;
    return {
      hpsPorts, objectAndControlPorts, switchPorts, serverLeafQty, switchLeafQty,
      downlinkPorts: hpsPorts + objectAndControlPorts,
      leafQty, uplinkLinks: leafQty * 2, uplinkOptics: leafQty * 4,
      switchCount: leafQty, powerCords: leafQty * 2,
      policy: 'No OOB-for-OOB: RD compute/converged switch management goes to OOB Core. Server-facing SN2201 capped at 36/leaf; not an RD fixed allocation',
      oobForOobRequired: false
    };
  }

  function oobManagementItems(result) {
    const m = result.oob.managementPlan;
    if (!m) return [];
    const items = [];
    if (m.serverLeafQty) items.push({
      category: 'N5', model: 'NVIDIA Spectrum SN2201 · 服务器/OBJ&CP管理Leaf',
      description: `HPS管理口 ${m.hpsPorts} + OBJ&CP/控制节点 ${m.objectAndControlPorts} = ${m.hpsPorts + m.objectAndControlPorts}个1G管理口；每台SN2201只用不超过36个服务器管理端口，避免以48口满载推算；节点数量按现有输入，未自动增加服务器采购。`,
      qty: m.serverLeafQty, unit: '台',
      basis: `ceil((${m.hpsPorts} HPS口 + ${m.objectAndControlPorts} OBJ&CP/控制口) / 36) = ${m.serverLeafQty}台；用户规则：每台接服务器不超过36个，另加2×100G上联；这不是RD固定设备数量`, tag: 'assumption',
      en: { model: 'SN2201 server/OBJ&CP management leaf', description: `${m.hpsPorts + m.objectAndControlPorts} management endpoints; maximum36 server-facing ports per SN2201`, basis: 'Capacity planning by actual HPS and object/control endpoints; no invented server purchases', unit: 'switches' },
      lineSpec: { kind: 'switch', domain: 'oob', segment: 'oob-server-management', opn: '920-9N110-00R1-0C0', mfgModel: 'MSN2201-CB2RC' },
      reference: { file: 'Source/YCO_Aolani_140_GB300_Aolani_MY 1124.xlsx', sheet: 'YCO140 Racks GB300 BOM - Roce', row: 81, status: 'User-supplied BOM sample' }
    });
    if (result.input.includeCabling && m.serverLeafQty) items.push({
      category: 'N5', model: 'Cat6/6A 1G RJ45管理下联（HPS / OBJ&CP服务器 → 管理Leaf）',
      description: `服务器管理口到SN2201管理Leaf的1G RJ45铜缆：HPS ${m.hpsPorts}口 + OBJ&CP/控制 ${m.objectAndControlPorts}口 = ${m.downlinkPorts}条。下联为电口，不再计100G光模块。`,
      qty: m.downlinkPorts, unit: '条',
      basis: `2×HPS服务器管理口 ${m.hpsPorts} + 其他OBJ&CP/控制端口 ${m.objectAndControlPorts} = ${m.downlinkPorts}个管理端口，每口1条铜缆；从总Cat6/6A汇总分配，不新增采购。`,
      tag: 'assumption',
      en: { model: 'Cat6/6A 1G RJ45 server downlink to management Leaf', description: `${m.downlinkPorts} one-gigabit copper server-management links. No 100G optical transceiver on this RJ45 access tier.`, basis: `${m.hpsPorts} HPS management ports + ${m.objectAndControlPorts} OBJ&CP/control ports; one cable per endpoint, allocated from the existing copper total`, unit: 'cables' },
      lineSpec: { kind: 'cable', domain: 'oob', segment: 'oob-server-management', endpoint: 'server-access', logicalRateGbps: 1, moduleRateGbps: 0, linksPerModule: 0, segmentLinks: m.downlinkPorts }
    });
    // OOB-for-OOB switches and their power copper and transceivers are intentionally omitted.
    const endpoint = (side) => ({
      category: 'N5',
      model: `MMS1V70-CM · 100G QSFP28 DR1（${side === 'leaf' ? '管理Leaf侧' : 'OOB Spine侧'}）`,
      description: `MMS1V70-CM / 980-9I042-00C000，100G LC-LC 1310nm单模管理上联；${m.uplinkLinks}条100G链路，每侧各1个单端口模块；与OOB内部400G链路和服务器100G DPU链路分开。`,
      qty: m.uplinkLinks, unit: '个',
      basis: `${m.leafQty}台管理Leaf × 2×100G上联 = ${m.uplinkLinks}条；${side === 'leaf' ? '只计管理Leaf侧' : '只计OOB Spine侧'} ${m.uplinkLinks}个，不合并一侧总模块`,
      tag: 'assumption',
      en: { model: `MMS1V70-CM · 100G QSFP28 DR1 (${side} side)`, description: '100G LC-LC single-mode OOB management uplink, one transceiver per link end', basis: `${m.leafQty} leafs × 2x100G uplinks; separate ${side} endpoints`, unit: 'pcs' },
      lineSpec: { kind: 'transceiver', domain: 'oob', segment: 'oob-mgmt-spine-100g', endpoint: side,
        device: side === 'leaf' ? 'OOB management Leaf' : 'OOB Spine', deviceCount: side === 'leaf' ? m.leafQty : null,
        segmentLinks: m.uplinkLinks, logicalRateGbps: 100, moduleRateGbps: 100, linksPerModule: 1, interface: 'QSFP28',
        opn: '980-9I042-00C000', mfgModel: 'MMS1V70-CM',
        reference: { file: 'Source/YCO_Aolani_140_GB300_Aolani_MY 1124.xlsx', sheet: 'YCO140 Racks GB300 BOM - Roce', row: 82, cell: 'E82', status: 'User-supplied BOM sample', note: 'SN2201 management leaf to OOB spine; LC-LC 1310nm DR1' } }
    });
    if (result.input.includeOptics && (m.uplinkOptics || 0)) items.push(endpoint('leaf'), endpoint('spine'));
    if (result.input.includeCabling && m.uplinkLinks) items.push({
      category: 'N5', model: '100G LC-LC单模跳线（管理Leaf ↔ OOB Spine）',
      description: '每台管理Leaf使用2条100G上联，挂到不同OOB Spine；只计网络光纤，不把每台服务器的1G管理铜缆重复计入。',
      qty: m.uplinkLinks, unit: '条',
      basis: `${m.leafQty}台管理Leaf × 2条100G上联 = ${m.uplinkLinks}条；波长/长度需按路由与接口复核`,
      tag: 'assumption',
      en: { model: '100G LC-LC SMF jumper (management leaf to OOB spine)', description: 'Two 100G uplinks per management leaf to separate OOB spines; server 1G management cables remain separate', basis: `${m.leafQty} leafs × 2 uplinks`, unit: 'cables' }
    });
    return items;
  }

  function oobOpticalItems(result) {
    const o = result.oob;
    if (!result.input.includeOptics) return [];
    const sheet = 'YCO140 Racks GB300 BOM - Roce';
    const itemReference = (row, note) => ({ file: 'Source/YCO_Aolani_140_GB300_Aolani_MY 1124.xlsx', sheet, row, cell: `E${row}`, status: 'User-supplied BOM sample / AVL review', note });
    const items = [{
      category: 'N5', model: 'MMS1V70-CM · 100G QSFP28 LC-LC（仅 Leaf 侧）',
      description: `${o.links100}个100G单端口模块，覆盖SN2201_M、SN2201及EOR管理Leaf；每个Leaf上行100G端口1个，不在Spine端再计一份同型号模块。`,
      qty: o.optics100, unit: '个',
      basis: `每个管理Leaf 2个100G上联 →（机架内TOR ${o.inRackTor}台 + 其他管理Leaf ${o.leafTotal-o.inRackTor}台）×2 = ${o.links100}个Leaf侧模块；Spine侧按每4×100G使用一个MMS1V00-WM 400G DR4分支模块，另列，避免双端重复计数。`, tag: 'assumption',
      en: { model: 'MMS1V70-CM / 100G DR1 transceivers on Leaf side only', description: 'One 100G DR1 transceiver per Leaf uplink port; the Spine side uses separate 400G DR4 fanout transceivers, not another 100G module here', basis: `${o.links100} Leaf-side 100G ports = ${o.optics100} modules; 400G Spine fanout modules are listed separately`, unit: 'pcs' },
      lineSpec: { kind: 'transceiver', domain: 'oob', segment: 'leaf-spine-100g', endpoint: 'leaf', device: 'SN2201管理Leaf / 机柜内SN2201_M TOR', deviceCount: o.leafTotal, segmentLinks: o.links100, moduleRateGbps: 100, logicalRateGbps: 100, linksPerModule: 1, opn: '980-9I042-00C000', mfgModel: 'MMS1V70-CM', reference: itemReference(82, 'SN2201 management to OOB spine, 100G LC-LC single-mode; Leaf-side optic only') }
    }];
    items.push({ category: 'N5', model: 'MMS1V00-WM · 400G QSFPDD / OOB Spine侧（to OOB Core）',
      description: `SN4700 OOB Spine侧 ${o.spineSinglePortOptics}个400G单端口模块；仅计Spine侧，未混入SN5610 Core侧模块。`,
      qty: o.spineSinglePortOptics, unit: '个',
      basis: `${o.oobSpine}台OOB Spine × 2×400G/core上联 = ${o.links400}条；1个单端口400G模块/条 = ${o.spineSinglePortOptics}个；Source OOB Spine侧行76与企业POD行86。`,
      tag: 'assumption',
      en: { model: 'MMS1V00-WM / 400G QSFP-DD on OOB Spine side', description: 'Single-port 400G transceiver per Spine-Core link; not combined with SN5610 Core side', basis: `${o.oobSpine} OOB spines × 2 uplinks = ${o.links400} links, one single-port QSFP-DD per link`, unit: 'pcs' },
      lineSpec: { kind: 'transceiver', domain: 'oob', segment: 'spine-core-400g', endpoint: 'spine', device: 'SN4700 OOB Spine', deviceCount: o.oobSpine, segmentLinks: o.links400, moduleRateGbps: 400, logicalRateGbps: 400, linksPerModule: 1, interface: 'QSFP-DD', opn: '980-9I16Y-00W000', mfgModel: 'MMS1V00-WM', reference: itemReference(76, 'OOB Spine to OOB Core, Mellanox 400GbE QSFP-DD, MPO, 1310nm DR4') }
    });
    items.push({ category: 'N5', model: 'MMS4X00-NM-T · 800G双端口 / OOB Core侧（to OOB Spine）',
      description: `SN5610 OOB Core侧 ${o.coreTwinPortOptics}个800G双端口模块，共2×400G；每台模块承载2条400G链路，不能把两端直接相加为 ${o.links400 * 2} 个单端口模块。`,
      qty: o.coreTwinPortOptics, unit: '个',
      basis: `${o.oobCore}台Core × ${Number(o.oobCore) > 0 ? `ceil(${o.links400} / ${o.oobCore} / 2)` : '0（无OOB Core，不生成模块）'} = ${o.coreTwinPortOptics}个800G双端口模块；${o.oobSpine}台Spine上行2条到Core，再按每台Core独立向上取整，不计入OOB-Core到Border的额外跨域链路`,
      tag: 'assumption',
      en: { model: 'MMS4X00-NM-T / 800G twin-port transceiver on OOB Core side', description: 'Each twin-port module carries 2x400G; core-side counts are separately rounded per device, not a two-end single-port total', basis: `${o.oobCore} core switches × ceil(${o.links400} / ${o.oobCore} / 2) = ${o.coreTwinPortOptics}`, unit: 'pcs' },
      lineSpec: { kind: 'transceiver', domain: 'oob', segment: 'spine-core-400g', endpoint: 'core', device: 'SN5610 OOB Core', deviceCount: o.oobCore, segmentLinks: o.links400, moduleRateGbps: 800, logicalRateGbps: 400, linksPerModule: 2, interface: 'OSFP', opn: '980-9I30G-F4NM00', mfgModel: 'MMS4X00-NM-T', reference: itemReference(73, 'OOB Core twin-port 800G (2x400G) to OOB Spine') }
    });
    return items;
  }

  // --------------------------------------------------------------------------
  // Converged network + server access
  // --------------------------------------------------------------------------
  function convergedNetwork(arch, compute, input) {
    const { plane, convergedTier, racks, blocks } = arch;
    const warnings = [];
    const C = PROFILE.constants;

    const ciLeaf = 8 * blocks;
    let ciSpine = convergedTier === 'two'
      ? (blocks <= 4 ? 4 : blocks <= 7 ? 8 : 16)
      : 4 * blocks;
    // Keep the RD full-mesh quantity of Shared Spines for each tier/block.
    // Project-specific 16-spine floor is intentionally not imposed.
    const autoCiCore = convergedTier === 'three' ? 4 * Math.ceil((blocks * 0.75) / 4) : 0;
    let ciCore = autoCiCore;
    const ciTrayLeaf = 36 * racks;
    let ciLeafSpine = convergedTier === 'two'
      ? ciLeaf * ciSpine
      : ciLeaf * (plane === 'quad' ? 28 : 32);
    const ciSpineCore = convergedTier === 'three' ? ciSpine * 24 : 0;
    let ciLinks = ciTrayLeaf + ciLeafSpine + ciSpineCore;
    let ciOptics = ciLinks * 2;

    // --- HPS servers / HPS leaf ---
    const hpsSpec = HPS_PORT_FORMS[input.hpsPortForm] || HPS_PORT_FORMS['400Gx2'];
    const requestedHpsQty = Math.max(0, Math.round(n0(input.hpsServers)));
    const rdSizingMode = arch.projectTwoTier ? 'user' : (input.hpsSizingMode === 'rd' ? 'rd' : 'user');
    const hasHps = requestedHpsQty > 0 || rdSizingMode === 'rd';
    // RD水位的最小值仍来自对应 SU/Block 表。根据选择端口形态求服务器数量，
    // 而不是把原始样例64台错误当作RD对所有集群的固定数量。
    const rdHpsLeafBaseline = hasHps ? (convergedTier === 'two'
      ? 2 * Math.ceil(blocks / 2)
      : Math.ceil(blocks * 5 / 8)) : 0;
    const rdMinServerQty = rdHpsLeafBaseline * (hasHps ? Math.ceil(64 / hpsSpec.ports) : 0);
    const hpsQty = rdSizingMode === 'user' ? requestedHpsQty : Math.max(requestedHpsQty, rdMinServerQty);
    const hpsServerPorts = hpsQty * hpsSpec.ports;
    const hpsLeafPorts = hpsQty * hpsSpec.leafPorts;
    const hpsBreakouts = hpsQty * hpsSpec.breakout;
    // RD Tables 8/10 define the design-point HPS fabric baseline.
    // The requested server count is a project input, not a universal RD quantity.
    const hpsLeafRequired = hasHps ? ceilDiv(hpsLeafPorts, C.hpsLeafDownlinks) : 0;
    let autoHpsLeaf = 0;
    if (hasHps) {
      autoHpsLeaf = rdSizingMode === 'user' || arch.projectTwoTier
        ? Math.max(2, hpsLeafRequired)
        : (convergedTier === 'two' ? 2 * Math.ceil(blocks / 2) : Math.ceil(blocks * 5 / 8));
    }
    const hpsLeaf = hasHps ? Math.max(autoHpsLeaf, hpsLeafRequired) : 0;
    const hpsCapacity = hpsLeaf * C.hpsLeafDownlinks;
    const hpsUplinkFactor = convergedTier === 'two' ? C.hpsLeafUplinksTwo : C.hpsLeafUplinksThree;
    const hpsUplinks = hpsLeaf * hpsUplinkFactor;
    // Three-tier: HPS has its own spine groups but shares the common core.
    // RD Figure 19: 12 spines / 576 spine-core links for the 16-block sample.
    const hpsSpine = convergedTier === 'three' && hasHps ? Math.ceil(3 * blocks / 4) : 0;
    const hpsSpineCore = convergedTier === 'three' ? hpsSpine * 48 : 0;
    const hpsLinks = hpsLeafPorts + hpsUplinks + hpsSpineCore;
    const hpsOptics = hpsLeafPorts + hpsServerPorts + (hpsUplinks + hpsSpineCore) * 2;

    // --- Ordinary servers + management servers / OBJ&CP Leaf ---
    const appGroups = input.appServerGroups.map((g, index) => {
      const spec = portSpec(g.form);
      const ports = g.qty * spec.ports;
      const perLeafPort = spec.speed === 100 ? 4 : 2;
      const leaf400 = ceilDiv(ports, perLeafPort);
      return { index, form: g.form, qty: g.qty, spec, ports, leaf400, breakouts: leaf400 };
    });
    const appQty = appGroups.reduce((n, g) => n + g.qty, 0);
    const appPorts = appGroups.reduce((n, g) => n + g.ports, 0);
    const appLeaf400 = appGroups.reduce((n, g) => n + g.leaf400, 0);
    const appBreakouts = appGroups.reduce((n, g) => n + g.breakouts, 0);
    const appBreakout14 = appGroups.filter((g) => g.spec.breakout === '1:4').reduce((n, g) => n + g.breakouts, 0);
    const appBreakout12 = appGroups.filter((g) => g.spec.breakout === '1:2').reduce((n, g) => n + g.breakouts, 0);
    const app100Ports = appGroups.filter((g) => g.spec.speed === 100).reduce((n, g) => n + g.ports, 0);
    const app200Ports = appGroups.filter((g) => g.spec.speed === 200).reduce((n, g) => n + g.ports, 0);
    const requiredCpPorts = appLeaf400;

    const hasControl = requiredCpPorts > 0;
    const cpLeafRequired = hasControl ? ceilDiv(requiredCpPorts, C.controlLeafDownlinks) : 0;
    // OBJ&CP Leaf follows actual server port demand plus a redundant pair,
    // not a fixed number per Pod or a blanket 4/8 switch allocation.
    const autoControlLeaf = hasControl ? Math.max(2, cpLeafRequired) : 0;
    const cpLeaf = hasControl ? Math.max(autoControlLeaf, cpLeafRequired) : 0;
    const cpCapacity = cpLeaf * C.controlLeafDownlinks;
    const cpUplinks = cpLeaf * (arch.projectTwoTier ? 16 : 4);
    let cpSpine = convergedTier === 'three' && hasControl ? 4 : 0;
    // Figure 20: each control spine has two links to its core group.
    let cpSpineCore = convergedTier === 'three' ? cpSpine * 2 : 0;
    let cpLinks = requiredCpPorts + cpUplinks + cpSpineCore;
    let cpOptics = requiredCpPorts + appPorts + (cpUplinks + cpSpineCore) * 2;
    const cpBreakouts = appBreakouts;

    if (convergedTier === 'three' && cpSpine > 0) {
      const autoCpSpine = cpSpine;
      const cages = () => Math.ceil(cpUplinks / cpSpine / 2) + Math.ceil(cpSpineCore / cpSpine / 2);
      while (cages() > 64) {
        cpSpine += 4;
        cpSpineCore = cpSpine * 2;
      }
      if (cpSpine > autoCpSpine) warnings.push(`三层 OBJ&CP/Control Spine 由 ${autoCpSpine} 增至 ${cpSpine} 台，以承接每台 OBJ&CP Leaf 的16×400G上联及 Spine-Core 端口。`);
      cpLinks = requiredCpPorts + cpUplinks + cpSpineCore;
      cpOptics = requiredCpPorts + appPorts + (cpUplinks + cpSpineCore) * 2;
    }
    if (convergedTier === 'two') {
      const originalSpines = ciSpine;
      const budgets = (count) => {
        ciLeafSpine = ciLeaf * count;
        const logical = ciLeaf + Math.ceil(hpsUplinks / count) + Math.ceil(cpUplinks / count) + Math.ceil(32 / count);
        const cages = Math.ceil(ciLeafSpine / count / 2) + Math.ceil(hpsUplinks / count / 2)
          + Math.ceil(cpUplinks / count / 2) + Math.ceil(32 / count / 2);
        const leafCages = 36 + Math.ceil(count / 2);
        return { logical, cages, leafCages };
      };
      let check = budgets(ciSpine);
      while (ciSpine <= 56 && (check.logical > 128 || check.cages > 64 || check.leafCages > 64)) {
        ciSpine += 4;
        check = budgets(ciSpine);
      }
      if (ciSpine > 56) {
        arch.projectTwoTier = false;
        arch.convergedTier = 'three';
        arch.warnings.push(`融合两层在此规模下已超过 SN5610 的可用端口预算；为避免空 BOM 或不合法配置，自动回退到三层工程规划。项目两层仅在预算可满足时使用。`);
        return convergedNetwork(arch, compute, input);
      }
      if (ciSpine > originalSpines) {
        warnings.push(`两层共享 Spine 由 ${originalSpines} 增至 ${ciSpine} 台，以满足 TAN/HPS/OBJ&CP/Border 的全互连与64笼位预算（含 OBJ&CP Leaf 每台16×400G上联）；不使用 Core。`);
      }
      ciLinks = ciTrayLeaf + ciLeafSpine + ciSpineCore;
      ciOptics = ciLinks * 2;
    }
    const totalLinks = ciLinks + hpsLinks + cpLinks;
    const optics = ciOptics + hpsOptics + cpOptics;
    const minimumHpsLeafPorts = hasHps ? Math.ceil(arch.gpus * 8.5 / 400) : 0;
    if (hasHps && hpsLeafPorts < minimumHpsLeafPorts) {
      warnings.push(`HPS 当前下联 ${formatInt(hpsLeafPorts)}×400G，仅 ${formatInt((hpsLeafPorts * 400 / arch.gpus) * 100) / 100} Gbps/GPU；RD 目标为 8.5 Gbps/GPU，理论最低需要 ${formatInt(minimumHpsLeafPorts)} 条有效下联。BOM 仍按用户配置导出，但需存储伙伴修正节点/端口方案。`);
    }
    // Always emit an engineering BOM for valid rack inputs. If the initial RA
    // ratio cannot host the shared-core ports, expand in four disconnected
    // groups. This is an explicit engineering adjustment, never a silent RD claim.
    let coreExpansion = null;
    if (convergedTier === 'three') {
      const borderLinks = 2 * 16;
      const requiredLinks = ciSpineCore + hpsSpineCore + cpSpineCore + borderLinks;
      const cagesPerCore = (count) => [ciSpineCore, hpsSpineCore, cpSpineCore, borderLinks]
        .reduce((sum, links) => sum + (links ? Math.ceil(links / count / 2) : 0), 0);
      let requiredCages = cagesPerCore(ciCore);
      while (ciCore > 0 && (requiredLinks > ciCore * 128 || requiredCages > 64)) {
        ciCore += 4;
        requiredCages = cagesPerCore(ciCore);
      }
      if (ciCore > autoCiCore) {
        coreExpansion = { from: autoCiCore, to: ciCore, requiredLinks, requiredCages, logicalCapacity: ciCore * 128, cageCapacity: 64 };
        warnings.push(`Shared Common Core 已按工程容量由 ${autoCiCore} 增至 ${ciCore} 台：CI + HPS + Control + Border 共 ${formatInt(requiredLinks)} 条400G链路，每台 ${requiredCages}/64 OSFP cages、总逻辑端口 ${formatInt(requiredLinks)}/${formatInt(ciCore * 128)}。该自动扩容不是公开 RD 设计点，需 NVIDIA 复核。`);
      }
    }
    const hpsCore = ciCore; // shared physical common core, never another switch purchase
    if (convergedTier === 'two' && ciSpine) {
      const sharedSpinePorts = ciLeaf + Math.ceil(hpsUplinks / ciSpine) + Math.ceil(cpUplinks / ciSpine);
      if (sharedSpinePorts > 128) warnings.push(`按均分上联估算，共享 Spine 每台需约 ${sharedSpinePorts} 个 400G 端口（CI + HPS + Control），超过 SN5610 的 128 个；请与 NVIDIA 确认实际连接分配或调整 HPS Leaf。`);
    }

    if (hasHps && rdSizingMode === 'user' && rdMinServerQty) {
      const gap = Math.max(0, rdMinServerQty * hpsSpec.leafPorts - hpsLeafPorts);
      if (gap > 0) warnings.push(`实际HPS配置：${requestedHpsQty}台 × ${hpsSpec.label} = ${hpsLeafPorts}×400G，Leaf ${hpsLeaf} 台（双归属容量下限2台）。RD目标链路 ${rdMinServerQty * hpsSpec.leafPorts}×400G，还缺 ${gap}×400G；该缺口只作存储扩容复核，不自动增加服务器或Leaf。`);
    }
    if (hasHps && rdSizingMode === 'rd' && requestedHpsQty < rdMinServerQty) {
      warnings.push(`HPS 按 ${convergedTier === 'two' ? 'Table 8' : 'Table 10'} 的最小值 ${formatInt(rdHpsLeafBaseline)} Leaf × 64×400G = ${formatInt(rdHpsLeafBaseline * 64)} 个下联端口规划：输入 ${requestedHpsQty} 台，按 ${hpsSpec.label} 折算至少 ${rdMinServerQty} 台规划 HPS 节点；实际库存/采购需存储伙伴确认。`);
    }
    const result = {
      tier: convergedTier,
      blockRacks: arch.blockRacks,
      blocks,
      ciLeaf, ciSpine, ciCore, autoCiCore, coreExpansion, ciTrayLeaf, ciLeafSpine, ciSpineCore, ciLinks, ciOptics,
    autoHpsLeaf, hpsLeaf, hpsLeafRequired, hpsCapacity, hpsUplinkFactor,
      hpsUplinks, hpsSpine, hpsCore, hpsSpineCore, hpsLinks, hpsOptics,
      autoControlLeaf, cpLeaf, cpLeafRequired, cpCapacity, cpUplinks, cpSpine, cpSpineCore,
      cpLinks, cpOptics, cpBreakouts,
      hpsQty, requestedHpsQty, rdSizingMode, rdHpsLeafBaseline, rdMinServerQty,
      hpsSpec, hpsServerPorts, hpsLeafPorts, hpsBreakouts,
      appQty, appSpec: portSpec(appGroups[0] ? appGroups[0].form : '200Gx2'),
      appGroups, appPorts, appLeaf400, appBreakouts, appBreakout14, appBreakout12,
      app100Ports, app200Ports, requiredCpPorts,
      border: { lease: 2, internet: 2, firewall: 2, groups: 2, uplinksPerGroup: 16 },
      hpsUtilization: hpsCapacity > 0 ? hpsLeafPorts / hpsCapacity : 0,
      cpUtilization: cpCapacity > 0 ? requiredCpPorts / cpCapacity : 0,
      totalLinks, optics,
      switchCount: ciLeaf + ciSpine + ciCore + hpsLeaf + hpsSpine + cpLeaf + cpSpine,
      warnings
    };
    buildConvergedOpticalModel({ arch, converged: result });
    return result;
  }

  // --------------------------------------------------------------------------
  // BOM
  // --------------------------------------------------------------------------
  const CATEGORIES = [
    { id: 'N1', name: 'N1 · Spectrum-X 计算网络', nameEn: 'N1 · Spectrum-X Compute Fabric', domain: 'network', color: 'mint' },
    { id: 'N2', name: 'N2 · 融合网 Compute In-Band', nameEn: 'N2 · Converged Compute In-Band', domain: 'network', color: 'purple' },
    { id: 'N3', name: 'N3 · HPS 存储网络', nameEn: 'N3 · HPS Storage Network', domain: 'network', color: 'cyan' },
    { id: 'N4', name: 'N4 · 普通服务器接入 / OBJ&CP Leaf', nameEn: 'N4 · Server Access / OBJ&CP Leaf', domain: 'network', color: 'purple' },
    { id: 'N5', name: 'N5 · OOB 管理网络', nameEn: 'N5 · OOB Management Network', domain: 'network', color: 'amber' },
    { id: 'N6', name: 'N6 · 网络辅材 / 电源与理线', nameEn: 'N6 · Network Accessories / Power & Cabling', domain: 'network', color: 'slate' },
    { id: 'N7', name: 'N7 · 软件与服务（可选）', nameEn: 'N7 · Software & Services (Optional)', domain: 'network', color: 'slate' },
    { id: 'N8', name: 'N8 · 待定 / 范围外', nameEn: 'N8 · TBD / Out of Scope', domain: 'network', color: 'rose' },
    { id: 'S1', name: 'S1 · GPU 计算资源', nameEn: 'S1 · GPU Compute Resources', domain: 'server', color: 'mint' },
    { id: 'S2', name: 'S2 · HPS 服务器', nameEn: 'S2 · HPS Servers', domain: 'server', color: 'purple' },
    { id: 'S3', name: 'S3 · 其他服务器（OBJ&CP Leaf）', nameEn: 'S3 · Other Servers (OBJ&CP Leaf)', domain: 'server', color: 'cyan' },
    { id: 'S4', name: 'S4 · 服务器端口汇总', nameEn: 'S4 · Server Port Summary', domain: 'server', color: 'amber' }
  ];

  const EN = (model, description, basis, unit) => ({ model, description, basis, unit });
  function makeItem(category, model, description, qty, unit, basis, tag, en, lineSpec) {
    const item = { category, model, description, qty, unit, basis, tag: tag || 'derived' };
    if (en) item.en = en;
    // Auditable, non-display calculation metadata. It never changes quantities.
    if (lineSpec) item.lineSpec = lineSpec;
    return item;
  }

  function buildBom(result, input) {
    const { arch, compute, converged, oob } = result;
    const spectrumXRacks = Math.ceil(compute.leaves / (arch.plane === 'quad' ? 8 : 16));
    const { racks, gpus, su, plane, computeTier, convergedTier } = arch;
    const model = switchName(input.switchModel);
    const computeTable = plane === 'dual' ? 'Table 3' : computeTier === 'two' ? 'Table 4' : 'Table 5';
    const convergedTable = convergedTier === 'two' ? 'Table 7' : 'Table 9';
    const hpsTable = convergedTier === 'two' ? 'Table 8' : 'Table 10';
    const items = [];
    const add = (category, item) => items.push(Object.assign({ category }, item));

    // ---------------- SERVER BOM ----------------
    add('S1', makeItem('S1', 'NVIDIA GB300 NVL72 计算整机柜',
      `液冷 MGX 整机柜；72 GPU/柜；每柜 144×400G 等效计算网端口`,
      racks, '柜', `${formatInt(racks)} 柜 × 72 GPU = ${formatInt(gpus)} GPU（Table 4）`, 'doc',
      EN('NVIDIA GB300 NVL72 Compute Rack',
        'Liquid-cooled MGX rack; 72 GPUs/rack; 144×400G-equivalent compute ports per rack',
        `${formatInt(racks)} racks × 72 GPUs = ${formatInt(gpus)} GPUs`, 'racks')));
    const hpsServerBasis = converged.rdSizingMode === 'rd'
      ? `RD 最低规划：${converged.rdHpsLeafBaseline} Leaf × 64×400G = ${formatInt(converged.rdHpsLeafBaseline * 64)} 个下联端口；按 ${converged.hpsSpec.label} 折算 ${converged.rdMinServerQty} 台规划节点；原始输入 ${converged.requestedHpsQty} 台。RD规定链路/Leaf规模，不把规划数量冒充指定服务器库存`
      : `用户输入 ${formatInt(converged.hpsQty)} 台；端口形态 ${converged.hpsSpec.label}`;
    add('S2', makeItem('S2', `${converged.rdSizingMode === 'rd' ? 'RD 最低规划 ' : ''}HPS 服务器（${converged.hpsSpec.label}）`,
      `每台 ${converged.hpsSpec.label}；占用 ${formatInt(converged.hpsLeafPorts)} 个 400G Leaf 端口${converged.hpsSpec.breakout ? '（1:2 分支）' : ''}；${hpsServerBasis}`,
      converged.hpsQty, '台', hpsServerBasis, converged.rdSizingMode === 'rd' ? 'derived' : 'input',
      EN(`${converged.rdSizingMode === 'rd' ? 'RD minimum planned ' : ''}HPS Server (${converged.hpsSpec.label})`, `Per server ${converged.hpsSpec.label}; ${formatInt(converged.hpsLeafPorts)} 400G leaf ports${converged.hpsSpec.breakout ? ' (1:2 breakout)' : ''}; the RD fixes link/leaf scale, not a required server SKU or inventory quantity`, converged.rdSizingMode === 'rd' ? `RD baseline ${converged.rdHpsLeafBaseline} leaf × 64 = ${formatInt(converged.rdHpsLeafBaseline * 64)} downlinks; ${converged.rdMinServerQty} planned nodes at ${converged.hpsSpec.label}; original input ${converged.requestedHpsQty}` : `Input ${formatInt(converged.hpsQty)} servers; port form ${converged.hpsSpec.label}`, 'servers')));
    converged.appGroups.forEach((g) => {
      add('S3', makeItem('S3', `普通服务器（${g.spec.label}）`,
        `每台 ${g.spec.label}；OBJ&CP Leaf 侧 ${g.spec.breakout} 分支，占用 ${formatInt(g.leaf400)} 个 400G Leaf 端口`,
        g.qty, '台', `输入 ${formatInt(g.qty)} 台；端口形态 ${g.spec.label}`, 'input',
        EN(`Ordinary Server (${g.spec.label})`,
          `Per server ${g.spec.label}; ${g.spec.breakout} breakout at OBJ&CP Leaf; ${formatInt(g.leaf400)} 400G leaf ports`,
          `Input ${formatInt(g.qty)} servers; port form ${g.spec.label}`, 'servers')));
    });
    add('S4', makeItem('S4', `HPS 服务器 ${converged.hpsSpec.speed}G 端口`, `每台 ${converged.hpsSpec.label}`, converged.hpsServerPorts, '端口', `${converged.hpsSpec.ports} × ${formatInt(converged.hpsQty)} 台`, 'input',
      EN(`HPS Server ${converged.hpsSpec.speed}G Ports`, `Per server ${converged.hpsSpec.label}`, `${converged.hpsSpec.ports} × ${formatInt(converged.hpsQty)} servers`, 'ports')));
    if (converged.app100Ports > 0) {
      add('S4', makeItem('S4', '普通服务器 100G 端口', '所有 100G 类型服务器端口合计', converged.app100Ports, '端口', `${formatInt(converged.appGroups.filter((g) => g.spec.speed === 100).length)} 类 100G 服务器`, 'input',
        EN('Ordinary Server 100G Ports', 'Total 100G ports across all 100G server groups', `${formatInt(converged.appGroups.filter((g) => g.spec.speed === 100).length)} 100G server type${converged.appGroups.filter((g) => g.spec.speed === 100).length === 1 ? '' : 's'}`, 'ports')));
    }
    if (converged.app200Ports > 0) {
      add('S4', makeItem('S4', '普通服务器 200G 端口', '所有 200G 类型服务器端口合计', converged.app200Ports, '端口', `${formatInt(converged.appGroups.filter((g) => g.spec.speed === 200).length)} 类 200G 服务器`, 'input',
        EN('Ordinary Server 200G Ports', 'Total 200G ports across all 200G server groups', `${formatInt(converged.appGroups.filter((g) => g.spec.speed === 200).length)} 200G server type${converged.appGroups.filter((g) => g.spec.speed === 200).length === 1 ? '' : 's'}`, 'ports')));
    }
    // ---------------- NETWORK BOM: N1 compute ----------------
    const leafBasis = `${computeTable} = ${formatInt(compute.leaves)}`;
    const spineBasis = `${computeTable} = ${formatInt(compute.spines)}（${compute.spineProvision}）`;
    const leafBasisEn = `${computeTable} = ${formatInt(compute.leaves)}`;
    const spineBasisEn = `${computeTable} = ${formatInt(compute.spines)} (${compute.spineProvisionEn})`;
    add('N1', makeItem('N1', `NVIDIA Spectrum ${model} 计算 Leaf`, '64×OSFP 800G + 2×SFP28；计算网 Leaf', compute.leaves, '台', leafBasis, 'doc',
      EN(`NVIDIA Spectrum ${model} Compute Leaf`, '64×OSFP 800G + 2×SFP28; compute fabric leaf', leafBasisEn, 'switches')));
    add('N1', makeItem('N1', `NVIDIA Spectrum ${model} 计算 Spine`, '64×OSFP 800G + 2×SFP28；计算网 Spine', compute.spines, '台', spineBasis, 'doc',
      EN(`NVIDIA Spectrum ${model} Compute Spine`, '64×OSFP 800G + 2×SFP28; compute fabric spine', spineBasisEn, 'switches')));
    if (compute.superspines > 0) {
      add('N1', makeItem('N1', `NVIDIA Spectrum ${model} 计算 SuperSpine`, '64×OSFP 800G + 2×SFP28；三层计算网第三级', compute.superspines, '台', `Table 5 = ${formatInt(compute.superspines)}`, 'doc',
        EN(`NVIDIA Spectrum ${model} Compute SuperSpine`, '64×OSFP 800G + 2×SFP28; third tier of three-tier compute fabric', `Table 5 = ${formatInt(compute.superspines)}`, 'switches')));
    }
    if (input.includeOptics) {
      // Keep part number, aggregate rate and logical endpoint roles explicit.
      // A 64x800G OSFP switch has cages; a twin-port transceiver carries two
      // 400G logical links. These are not 64 single-400G-DR4 classifications.
      // Reference is the customer-supplied v0.9 draft, not a universal AVL.
      const opticalLineSpec = (opts) => ({
        kind: 'transceiver', segment: opts.segment, endpoint: opts.endpoint,
        opn: opts.host ? '980-9I301-00NM00' : '980-9I30G-F4NM00',
        mfgModel: opts.host ? 'MMS4X00-NM-FLT' : 'MMS4X00-NM-T',
        moduleRateGbps: 800, logicalRateGbps: 400, linksPerModule: 2,
        device: opts.device, deviceCount: opts.deviceCount, unitLabel: opts.unitLabel,
        segmentLinks: opts.segmentLinks,
        linksPerDevice: opts.segmentLinks && opts.deviceCount ? opts.segmentLinks / opts.deviceCount : null,
        portsCagesPerModule: 1,
        formula: opts.host ? `${formatInt(opts.deviceCount)} racks × 18 trays × 4 = ${formatInt(opts.quantity)}` : `${formatInt(opts.deviceCount)} × ceil(${formatInt(opts.segmentLinks)} / ${formatInt(opts.deviceCount)} / 2) = ${formatInt(opts.quantity)}`,
        reference: opts.referenceRow ? {
          file: 'Source/NCP_182_GB300_Aolani_MY v0.9 - Spectrum-X.xlsx',
          sheet: 'GB300 BOM - SPX', version: '0.9', status: 'Draft', row: opts.referenceRow,
          cell: `E${opts.referenceRow}`,
          sourceFormula: ({ 13: 'E12*18*4', 17: 'E14*104/2', 19: 'E20*64/2', 23: 'E20*32' })[opts.referenceRow]
        } : null
      });
      const insertOptical = (opts) => {
        const spec = opticalLineSpec(opts);
        const name = `MMS4X00-NM-${opts.host ? 'FLT' : 'T'} · 800G双端口OSFP（${opts.label}，2×400G）`;
        const description = `${spec.mfgModel}；模块总速率 800G = 2×400GbE；每模块 2 条逻辑链路、1 个 OSFP 笼位；2×MPO12 APC，参考单模上限 500m${opts.host ? '；flat top' : '；finned top'}。${opts.host ? `${formatInt(racks)} 柜 × 18 Tray × 4` : '每台独立计算后向上取整'}。交换机物理笼位容量与 400G 逻辑链路分别核算。${opts.host ? 'Source 主表 r13 与备件表 r38 的单/双端口描述存在冲突；本行按每 HCA 1 个物理笼位计数，准确封装与 OPN 须按 datasheet/AVL 确认。' : ''}`;
        const perDeviceLinks = spec.deviceCount ? Math.round(spec.segmentLinks / spec.deviceCount * 100) / 100 : 0;
        const perDeviceModules = spec.deviceCount ? opts.quantity / spec.deviceCount : 0;
        const explanation = opts.host ? spec.formula : `${formatInt(opts.deviceCount)} ${opts.unitLabel} × ceil(每台 ${perDeviceLinks} 条400G链路 ÷ 2条/800G双端口模块) = ${formatInt(opts.deviceCount)} × ${perDeviceModules} = ${formatInt(opts.quantity)} 个；本行仅计${opts.label}，不是 Leaf-Spine 两端合计。`;
        const basis = `${explanation}${spec.segmentLinks ? `；本段 ${formatInt(spec.segmentLinks)} 条 400G 逻辑链路` : ''}；${spec.reference ? `Source v0.9 Draft ${spec.reference.cell}（${spec.reference.sourceFormula}）` : '按当前 NV v3 设计，非 182 工作簿同规模逐项对照'}`;
        add('N1', makeItem('N1', name, description, opts.quantity, '个', basis, 'derived',
          EN(`${spec.mfgModel} Twin-port 800G OSFP (${opts.labelEn}; 2x400G)`,
            `Aggregate 800G = 2x400GbE. Two logical links per one-cage module; independently rounded at each device, not one single 400G DR4 denomination. ${spec.mfgModel === 'MMS4X00-NM-T' ? 'Reference OPN 980-9I30G-F4NM00.' : 'Reference OPN 980-9I301-00NM00. Source rows 13/38 conflict on single vs twin port; one physical module per HCA is counted and final packaging requires datasheet/AVL approval.'}`,
            spec.formula, 'pcs'), spec));
      };
      insertOptical({ key: 'node-leaf-host', segment: 'node-leaf', endpoint: 'compute-node', device: 'GB300NVL72 / compute-node', deviceCount: racks, unitLabel: '柜',
        segmentLinks: compute.trayLeafLinks, quantity: compute.hostOptics, host: true,
        label: 'GB300 / ConnectX-8 节点侧', labelEn: 'Compute-node side', referenceRow: plane === 'quad' && computeTier === 'two' ? 13 : null });
      insertOptical({ key: 'node-leaf-switch', segment: 'node-leaf', endpoint: 'leaf-downlink', device: model, deviceCount: compute.leaves, unitLabel: '台 Leaf',
        segmentLinks: compute.trayLeafLinks, quantity: compute.leafDownOptics,
        label: '节点↔Leaf，Leaf下联端', labelEn: 'Compute-node to Leaf, switch end', referenceRow: plane === 'quad' && computeTier === 'two' ? 23 : null });
      insertOptical({ key: 'leaf-spine-leaf', segment: 'leaf-spine', endpoint: 'leaf-uplink', device: model, deviceCount: compute.leaves, unitLabel: '台 Leaf',
        segmentLinks: compute.leafSpineLinks, quantity: compute.leafUpOptics,
        label: 'Leaf↔Spine，Leaf端', labelEn: 'Leaf-Spine, leaf end', referenceRow: plane === 'quad' && computeTier === 'two' ? 19 : null });
      insertOptical({ key: 'leaf-spine-spine', segment: 'leaf-spine', endpoint: 'spine-downlink', device: model, deviceCount: compute.spines, unitLabel: '台 Spine',
        segmentLinks: compute.leafSpineLinks, quantity: compute.spineOptics,
        label: 'Leaf↔Spine，Spine端', labelEn: 'Leaf-Spine, spine end', referenceRow: plane === 'quad' && computeTier === 'two' ? 17 : null });
      if (compute.spineSuperLinks) {
        insertOptical({ key: 'spine-superspine-spine', segment: 'spine-superspine', endpoint: 'spine-uplink', device: model, deviceCount: compute.spines, unitLabel: '台 Spine',
          segmentLinks: compute.spineSuperLinks, quantity: compute.spineUpOptics,
          label: 'Spine↔SuperSpine，Spine上联端', labelEn: 'Spine-SuperSpine, spine end' });
        insertOptical({ key: 'spine-superspine-superspine', segment: 'spine-superspine', endpoint: 'superspine-downlink', device: model, deviceCount: compute.superspines, unitLabel: '台 SuperSpine',
          segmentLinks: compute.spineSuperLinks, quantity: compute.superSpineOptics,
          label: 'Spine↔SuperSpine，SuperSpine端', labelEn: 'Spine-SuperSpine, super-spine end' });
      }
    }
    if (input.includeCabling) {
      const directMpoLinks = compute.leafSpineLinks + compute.spineSuperLinks + (compute.shuffleRequired ? 0 : compute.trayLeafLinks);
      const baseMpoLinks = directMpoLinks;
      const mpoBasis = `${compute.leafSpineShuffleRequired ? `Table 4 footnote a：本规模超过 252 Spine（33–64 SU），其中 Leaf-Spine Shuffle ${formatInt(compute.leafSpineLinks)} 条已在本段计数；` : ''}`
        + (input.shuffleMode === 'direct'
          ? `Leaf-Spine ${formatInt(compute.leafSpineLinks)}${compute.spineSuperLinks ? ` + Spine-SuperSpine ${formatInt(compute.spineSuperLinks)}` : ''}；Tray-Leaf 已由 Direct Shuffle Cable 覆盖${compute.shuffleRequired ? '' : '（无 Shuffle 时仍含 Tray-Leaf）'}`
          : `Leaf-Spine ${formatInt(compute.leafSpineLinks)}${compute.spineSuperLinks ? ` + Spine-SuperSpine ${formatInt(compute.spineSuperLinks)}` : ''}；Tray-Leaf 仅在 Shuffle 两段行计数，不在本行重复`);
      const leafSpineShuffle = !!compute.leafSpineShuffleRequired;
      const fabricTrunk = makeItem('N1', leafSpineShuffle ? 'Leaf–Spine Shuffle 配线/组件（>252 Spine / 33–64 SU）' : 'MPO-12 单模主干/跳线（计算网）',
        leafSpineShuffle ? `RD Table 4 footnote a 要求 Leaf–Spine Shuffle；此处仅按 ${formatInt(compute.leafSpineLinks)} 条逻辑链路做规划映射，不把该数直接作为普通 MPO-12 采购条数；具体分线、组件、长度与 OPN 需结构化布线深化`
          : 'Leaf-Spine / Spine-SuperSpine 等普通光纤段；Direct 下不重复计算 Tray-Leaf',
        baseMpoLinks, '条', mpoBasis, leafSpineShuffle ? 'assumption' : 'derived',
        EN(leafSpineShuffle ? 'Leaf-Spine Shuffle Components (>252 spines / 33–64 SU)' : 'MPO-12 Single-mode Trunk/Patch (Compute)',
          leafSpineShuffle ? `RD Table 4 footnote a requires Leaf-Spine shuffle. ${formatInt(compute.leafSpineLinks)} logical links are only a planning allocation, not a confirmed MPO-12 purchase quantity; actual shuffle assembly and OPN require detailed cabling design.` : 'Regular fabric fiber segments; direct shuffle tray-leaf segments are not double-counted',
          mpoBasis, 'cables'));
      if (!leafSpineShuffle) {
        // Split the existing aggregate fiber by physical segment. In particular,
        // Dual-Plane has tray-to-leaf and leaf-to-spine as two separate groups.
        fabricTrunk.cableParts = [
          { domain: 'compute', segment: 'node-leaf', qty: compute.shuffleRequired ? 0 : compute.trayLeafLinks },
          { domain: 'compute', segment: 'leaf-spine', qty: compute.leafSpineLinks },
          { domain: 'compute', segment: 'spine-core', qty: compute.spineSuperLinks }
        ];
      }
      add('N1', fabricTrunk);
      if (compute.shuffleRequired) {
        if (input.shuffleMode === 'box') {
          add('N1', makeItem('N1', 'Shuffle Box（8×16×16 MPO8 cassette）', '无源合框，每 SU 8 个，覆盖 compute tray→leaf 的四平面 lane 重映射', 8 * su, '个', '8 个/SU（§Shuffling Layer）', 'doc',
            EN('Shuffle Box (8×16×16 MPO8 cassette)', 'Passive shuffle box; 8 per SU; remaps quad-plane lanes from compute tray to leaf', '8 per SU (§Shuffling Layer)', 'pcs')));
          add('N1', makeItem('N1', 'MPO-12 单模 Shuffle 侧跳线', '仅 Tray-Leaf 经过 Shuffle Box 的两侧直连跳线；Leaf-Spine / Spine-SuperSpine 不进入本行', compute.trayLeafLinks * 2, '条', `2 × Tray-Leaf ${formatInt(compute.trayLeafLinks)}（规划假设；排除其他 Segment）`, 'assumption',
            EN('MPO-12 Single-mode Shuffle Patch', 'Only the two tray-leaf sides of the shuffle box; unrelated fabric segments are excluded', `2 × tray-leaf ${formatInt(compute.trayLeafLinks)} (planning assumption)`, 'cables')));
        } else {
          add('N1', makeItem('N1', '2×2 Shuffle 组件/总成', '每对计算托盘 2 个 2×2 shuffle block；18 托盘/柜 → 18 个/柜', 18 * racks, '套', '项目假设：9 对托盘 × 2；RA 仅说明 Quad-Plane 需要 external shuffling layer，未给托盘对数/型号', 'assumption',
            EN('2×2 Shuffle Assembly', '2×2 shuffle block per compute tray pair; 18 trays/rack → 18 assemblies/rack', '9 tray pairs × 2 (§Shuffling Layer)', 'sets')));
          add('N1', makeItem('N1', '2×2 Shuffle Cable', '每 GPU/端口 1 条；98/182 样例按 72 条/柜', 72 * racks, '条', '72/柜（1 per GPU；NCP 98/182 BOM 样例）', 'assumption',
            EN('2×2 Shuffle Cable', 'One per GPU/port; 72 per rack in the 98/182 BOM samples', '72 per rack (1 per GPU; NCP 98/182 sample)', 'cables')));
          if (input.shuffleMode === 'intra') {
            add('N1', makeItem('N1', 'Shuffle 配线架 144×MPO8（2U）', '柜顶/柜侧配线架；按每计算柜 1 个 + 每 Spectrum-X 柜 1 个估算', racks + spectrumXRacks, '个', '1/计算柜 + 1/Spectrum-X 柜（Figure 26，规划假设）', 'assumption',
              EN('Shuffle Patch Panel 144×MPO8 (2U)', 'Over-rack/side patch panel; 1 per compute rack + 1 per Spectrum-X rack', '1/compute rack + 1/Spectrum-X rack (Figure 26, planning assumption)', 'pcs')));
          } else if (input.shuffleMode === 'inter') {
            add('N1', makeItem('N1', 'Shuffle 配线架 144×MPO8（2U）', '计算柜与 Leaf 柜两端配线架', racks * 2, '个', '2/计算柜（Figure 27，规划假设）', 'assumption',
              EN('Shuffle Patch Panel 144×MPO8 (2U)', 'Patch panels at both compute rack and leaf rack ends', '2 per compute rack (Figure 27, planning assumption)', 'pcs')));
          }
          if (input.shuffleMode !== 'direct') add('N1', makeItem('N1', 'MPO-12 单模 Shuffle 跳线/主干', '仅 Tray-Leaf 的托盘至配线架、配线架至 Leaf 柜两段；Leaf-Spine / Spine-SuperSpine 不重复计入', compute.trayLeafLinks * 2, '条', `2 × Tray-Leaf ${formatInt(compute.trayLeafLinks)}（规划假设，非 Direct；排除其他 Segment）`, 'assumption',
            EN('MPO-12 Single-mode Shuffle Patch/Trunk', 'Only tray-to-panel and panel-to-leaf; leaf-spine and spine-superspine are excluded', `2 × tray-leaf ${formatInt(compute.trayLeafLinks)} (planning assumption)`, 'cables')));
        }
      }
    }

    // ---------------- N2 converged CI ----------------
    const ciTag = arch.projectTwoTier ? 'assumption' : 'doc';
    const ciLeafBasis = arch.projectTwoTier ? `${converged.blocks} 个14柜Pod × 8 Leaf = ${converged.ciLeaf} 台；项目两层融合，不按三层 Leaf-Spine 比例外推` : `8 × ${converged.blocks} blocks（${convergedTable}）`;
    const ciSpineBasis = arch.projectTwoTier ? `项目两层共享 Spine：${converged.ciSpine} 台；${converged.ciLeaf} Leaf × ${converged.ciSpine} Spine = ${formatInt(converged.ciLeafSpine)} 条400G全互连上联，不使用 Core` : `${convergedTable} = ${formatInt(converged.ciSpine)}`;
    add('N2', makeItem('N2', `NVIDIA Spectrum ${model} TAN Leaf`, '每个 compute block 8 台；BF3240 双上行接入', converged.ciLeaf, '台', ciLeafBasis, ciTag,
      EN(`NVIDIA Spectrum ${model} TAN Leaf`, '8 per compute block; dual-homed BlueField-3 DPU access', arch.projectTwoTier ? `${converged.blocks} 14-rack pods × 8 = ${converged.ciLeaf}; project two-tier fabric` : `8 × ${converged.blocks} blocks (${convergedTable})`, 'switches')));
    add('N2', makeItem('N2', `NVIDIA Spectrum ${model} ${convergedTier === 'three' ? 'TAN Spine' : 'TAN/HPS/OBJ&CP 共用 Spine'}`, '两层共享 spine / 三层每 block 4 台', converged.ciSpine, '台', ciSpineBasis, ciTag,
      EN(`NVIDIA Spectrum ${model} ${convergedTier === 'three' ? 'TAN Spine' : 'Shared TAN/HPS/OBJ&CP Spine'}`, 'Shared spine in two-tier / 4 per compute block in three-tier', arch.projectTwoTier ? `${converged.ciSpine} shared spines; ${formatInt(converged.ciLeafSpine)} x 400G full-mesh links, no core` : `${convergedTable} = ${formatInt(converged.ciSpine)}`, 'switches')));
    if (converged.ciCore > 0) {
      const expansion = converged.coreExpansion;
      add('N2', makeItem('N2', `NVIDIA Spectrum ${model} 融合网 Core`, `三层核心层，按 4 个断开的 core group 设计${expansion ? '；工程容量扩容，非公开 RD 固定数量' : ''}`, converged.ciCore, '台', expansion ? `工程容量扩容：${expansion.from} → ${expansion.to}；${formatInt(expansion.requiredLinks)} 条400G链路，${expansion.requiredCages}/64 OSFP cages per Core，需 NVIDIA 复核` : `Table 9 Core = ${formatInt(converged.ciCore)}`, expansion ? 'assumption' : 'doc',
        EN(`NVIDIA Spectrum ${model} Converged Core`, `Three-tier core layer with 4 disconnected core groups${expansion ? '; capacity-expanded engineering design' : ''}`, expansion ? `Engineering capacity expansion ${expansion.from} → ${expansion.to}; NVIDIA review required` : `Table 9 Core = ${formatInt(converged.ciCore)}`, 'switches')));
    }
    if (input.includeOptics) convergedOpticalItems(result, 'ci').forEach((item) => add('N2', item));
    if (input.includeCabling) {
      const ciCable = makeItem('N2', 'MPO-12 单模光纤（按CI子链路拆分）', 'CI节点至TAN Leaf、TAN Leaf至Spine、Spine至Core分段核算', converged.ciLinks, '条', `1 条/链路（${formatInt(converged.ciLinks)}），分配到对应子链路`, 'derived',
        EN('MPO-12 Single-mode Trunk/Patch (CI by link segment)', 'Separate CI node-to-leaf, leaf-to-spine and spine-to-core allocations', `1 per link (${formatInt(converged.ciLinks)})`, 'cables'));
      ciCable.cableParts = [
        { domain: 'ci', segment: 'node-leaf', qty: converged.ciTrayLeaf },
        { domain: 'ci', segment: 'leaf-spine', qty: converged.ciLeafSpine },
        { domain: 'ci', segment: 'spine-core', qty: converged.ciSpineCore }
      ];
      add('N2', ciCable);
    }

    // ---------------- N3 HPS ----------------
    const hpsBasis = arch.projectTwoTier || converged.rdSizingMode === 'user'
      ? `实际服务器接入：${converged.hpsQty}台 × ${converged.hpsSpec.leafPorts}个400G下联/台 = ${converged.hpsLeafPorts}个400G端口；HPS Leaf = max(2台双归属冗余, ceil(${converged.hpsLeafPorts}/64) = ${converged.hpsLeafRequired}) = ${converged.hpsLeaf}${convergedTier === 'two' ? '；不使用 Core' : ''}；RD目标带宽缺口另列复核，不自动增配节点或Leaf`
      : `${hpsTable} HPS Leaf = ${formatInt(converged.hpsLeaf)}`;
    const hpsBasisEn = arch.projectTwoTier || converged.rdSizingMode === 'user'
      ? `Actual inventory: max(redundant pair, ceil(${converged.hpsLeafPorts} actual 400G downlinks / 64) = ${converged.hpsLeafRequired}) = ${converged.hpsLeaf}. RD bandwidth gap is a separate capacity review, not an automatic increase in servers or leafs`
      : `${hpsTable} HPS Leaf = ${formatInt(converged.hpsLeaf)}`;
    add('N3', makeItem('N3', `NVIDIA Spectrum ${model} HPS Leaf`, '高性能存储接入 Leaf；每台最多64×400G 下联 HPS 服务器', converged.hpsLeaf, '台', hpsBasis, arch.projectTwoTier ? 'assumption' : (converged.rdSizingMode === 'user' ? 'derived' : 'doc'),
      EN(`NVIDIA Spectrum ${model} HPS Leaf`, 'High-performance storage leaf; up to 64x400G downlinks to HPS servers', hpsBasisEn, 'switches')));
    if (converged.hpsSpine) {
      add('N3', makeItem('N3', `NVIDIA Spectrum ${model} HPS Spine`, '三层 HPS 独立 Spine 组；上连共享 Common Core，不重复采购 Core', converged.hpsSpine, '台',
        'Figure 19：4 个 Spine Group；16-block 样例 12 台，其他规模按比例推导', arch.blocks === 16 ? 'doc' : 'assumption',
        EN(`NVIDIA Spectrum ${model} HPS Spine`, 'Separate HPS spine groups connected to the shared common core', 'Figure 19; 12 for 16 blocks, proportional elsewhere', 'switches')));
    }
    if (input.includeOptics) convergedOpticalItems(result, 'hps').forEach((item) => add('N3', item));
    if (input.includeCabling) {
      if (converged.hpsBreakouts > 0) {
        add('N3', makeItem('N3', '1:2 MPO 分支模块/线缆（400G→2×200G，HPS）', 'HPS Leaf 400G 端口分 2×200G，用于 4×200G HPS 服务器', converged.hpsBreakouts, '套', `${formatInt(converged.hpsBreakouts)} 个 400G 下行端口`, 'derived',
          EN('1:2 MPO Breakout Module/Cable (400G→2×200G, HPS)', 'Splits HPS Leaf 400G port into 2×200G for 4×200G HPS servers', `${formatInt(converged.hpsBreakouts)} 400G downlink ports`, 'sets')));
      }
      add('N3', makeItem('N3', 'MPO-12 单模主干（HPS 服务器）', 'HPS 服务器至 HPS Leaf', converged.hpsLeafPorts, '条', `1 条/400G 端口（${formatInt(converged.hpsLeafPorts)}）`, 'derived',
        EN('MPO-12 Single-mode Trunk (HPS Server)', 'HPS server to HPS Leaf', `1 per 400G port (${formatInt(converged.hpsLeafPorts)})`, 'cables')));
      const hpsUplinkCable = makeItem('N3', 'MPO-12 单模主干（HPS上链子链路）', convergedTier === 'three' ? '分别计算 HPS Leaf 至 HPS Spine、HPS Spine 至 Common Core' : 'HPS Leaf 至 TAN/HPS/OBJ&CP 共用 Spine；两层不设专属 HPS Spine', converged.hpsUplinks + converged.hpsSpineCore, '条', `${formatInt(converged.hpsUplinks)} Leaf-Spine + ${formatInt(converged.hpsSpineCore)} Spine-Core`, 'derived',
        EN('MPO-12 Single-mode Trunk (HPS Uplink by link segment)', convergedTier === 'three' ? 'Separate HPS leaf-spine and spine-core allocations' : 'HPS Leaf to shared TAN/HPS/OBJ&CP Spine; no dedicated HPS Spine in two-tier', `${formatInt(converged.hpsUplinks)} leaf-spine + ${formatInt(converged.hpsSpineCore)} spine-core`, 'cables'));
      hpsUplinkCable.cableParts = [
        { domain: 'hps', segment: 'leaf-fabric', qty: converged.hpsUplinks },
        { domain: 'hps', segment: 'spine-core', qty: converged.hpsSpineCore }
      ];
      add('N3', hpsUplinkCable);
    }

    // ---------------- N4 control leaf / ordinary servers ----------------
    const cpBasis = `最大(自动 ${formatInt(converged.autoControlLeaf)}, 端口需求 ${formatInt(converged.cpLeafRequired)}) = ${formatInt(converged.cpLeaf)}`;
    const cpBasisEn = `max(auto ${formatInt(converged.autoControlLeaf)}, required ${formatInt(converged.cpLeafRequired)}) = ${formatInt(converged.cpLeaf)}`;
    add('N4', makeItem('N4', `NVIDIA Spectrum ${model} OBJ&CP Leaf`, `每个 Leaf ${PROFILE.constants.controlLeafDownlinks}×400G 下行；普通服务器接入`, converged.cpLeaf, '台', cpBasis, 'derived',
      EN(`NVIDIA Spectrum ${model} OBJ&CP Leaf`, `${PROFILE.constants.controlLeafDownlinks}×400G downlinks per leaf; ordinary server access`, cpBasisEn, 'switches')));
    if (converged.cpSpine > 0) {
      const expanded = converged.cpSpine > 4;
      add('N4', makeItem('N4', `NVIDIA Spectrum ${model} 控制面/数据湖 Spine`, `三层控制面/数据湖独立 spine${expanded ? '；按 OBJ&CP Leaf 6.4T/台上联容量扩容' : '，每个 core group 1 台'}`, converged.cpSpine, '台', expanded ? `按实际 OBJ&CP Leaf 及 Spine-Core 光学笼位容量扩容为 ${converged.cpSpine} 台；非固定4台` : '§Converged Control Plane and Data Lake Fabric', expanded ? 'assumption' : 'doc',
        EN(`NVIDIA Spectrum ${model} Control/Data-Lake Spine`, expanded ? 'Control/data-lake spine expanded for 6.4T per-leaf uplinks' : 'Three-tier independent control/data-lake spine; 1 per core group', expanded ? `Engineering capacity expansion to ${converged.cpSpine}` : '§Converged Control Plane and Data Lake Fabric', 'switches')));
    }
    if (input.includeOptics) convergedOpticalItems(result, 'control').forEach((item) => add('N4', item));
    if (input.includeCabling) {
      if (converged.appBreakout14 > 0) {
        add('N4', makeItem('N4', '1:4 MPO 分支模块/线缆（400G→4×100G）', 'OBJ&CP Leaf 侧 400G 端口分 4×100G；普通服务器 100G 端口使用', converged.appBreakout14, '套', `${formatInt(converged.appBreakout14)} 个 400G 下行端口`, 'derived',
          EN('1:4 MPO Breakout Module/Cable (400G→4×100G)', 'Splits one OBJ&CP Leaf 400G port into 4×100G for ordinary servers', `${formatInt(converged.appBreakout14)} 400G downlink ports`, 'sets')));
      }
      const oneToTwo = converged.appBreakout12;
      if (oneToTwo > 0) {
        add('N4', makeItem('N4', '1:2 MPO 分支模块/线缆（400G→2×200G）', 'OBJ&CP Leaf 侧 400G 端口分 2×200G；普通服务器 200G 端口使用', oneToTwo, '套', `${formatInt(converged.appBreakout12)} 个 400G 下行端口`, 'derived',
          EN('1:2 MPO Breakout Module/Cable (400G→2×200G)', 'Splits one OBJ&CP Leaf 400G port into 2×200G for ordinary servers', `${formatInt(converged.appBreakout12)} 400G downlink ports`, 'sets')));
      }
      add('N4', makeItem('N4', 'MPO-12 单模主干（Control 上联）', convergedTier === 'three' ? 'OBJ&CP Leaf 至专属 Control Spine，以及 Control Spine 至 Common Core' : 'OBJ&CP Leaf 至 TAN/HPS/OBJ&CP 共用 Spine；两层不设专属 Control Spine', converged.cpUplinks + converged.cpSpineCore, '条', `${formatInt(converged.cpUplinks)} Leaf-Spine + ${formatInt(converged.cpSpineCore)} Spine-Core`, 'derived',
        EN('MPO-12 Single-mode Trunk (Control Uplink)', convergedTier === 'three' ? 'OBJ&CP Leaf to dedicated Control Spine and Common Core in three-tier' : 'OBJ&CP Leaf to shared TAN/HPS/OBJ&CP Spine; no dedicated Control Spine in two-tier', `${formatInt(converged.cpUplinks)} leaf-spine + ${formatInt(converged.cpSpineCore)} spine-core`, 'cables')));
    }

    // ---------------- N5 OOB ----------------
    oobFanoutItems(result).forEach((item) => {
      if (!input.includeOptics && item.lineSpec.kind === 'transceiver') return;
      if (!input.includeCabling && item.lineSpec.kind !== 'transceiver') return;
      add(item.category, item);
    });
    oobManagementItems(result).forEach((item) => add(item.category, item));
    const totalSwitchCount = compute.switchCount + converged.switchCount + oob.switchCount;
    const copper1g = 64 * racks + 2 * converged.hpsQty + converged.appQty + totalSwitchCount;
    add('N5', makeItem('N5', 'NVIDIA Spectrum SN2201_M（机架内 TOR · 随柜附带）', 'GB300机柜自带，不作为单独新增采购。保留数量以核算管理接线和接口；由DC busbar供电，不重复计交流电源线；仅上联光模块和光纤另行采购', oob.inRackTor, '台', `机柜附带、无需单独采购：2 × ${racks} 柜（RD Figure 22 / Appendix F）；上联模块与光纤按独立接口单独计量`, 'included',
      EN('NVIDIA Spectrum SN2201_M (In-Rack TOR · Rack Included)', 'Included with the GB300 rack, not a separately purchased switch. Count retained for topology and cabling; only optical modules and fibers are purchased separately.', `${formatInt(racks)} racks, rack-included hardware`, 'switches')));
    add('N5', makeItem('N5', 'NVIDIA Spectrum SN2201（行末 OOB 管理）', '每个 HAC 7 台：电源架、CDU、漏液、计算网与融合网设备管理', oob.suMgmtLeaf, '台', `7 × ${formatInt(oob.oobSU)} HAC（${arch.plane === 'dual' ? '16' : '14'} 柜/HAC；Figure 21 / Appendix F）`, 'doc',
      EN('NVIDIA Spectrum SN2201 (End-of-Row OOB)', '7 per HAC for power shelf, CDU, leak detection and fabric-management', `7 × ${oob.oobSU} HACs`, 'switches')));
    if (oob.oobForOobLeaf) add('N5', makeItem('N5', 'NVIDIA Spectrum SN2201 OOB(OOB)', '按项目需求额外配置；非 RA 每 HAC 固定行', oob.oobForOobLeaf, '台', '项目假设', 'assumption',
      EN('NVIDIA Spectrum SN2201 OOB(OOB)', 'Project-specific additional OOB management leaf', 'Project assumption', 'switches')));
    add('N5', makeItem('N5', 'NVIDIA Spectrum SN4700 OOB Spine（每 SU 组）', '每个 14 柜 SU 配置 2 台 OOB Spine', oob.perSuSpine, '台', `2 × ${formatInt(oob.oobSU)} SU（Figure 22）`, 'doc',
      EN('NVIDIA Spectrum SN4700 OOB Spine (per SU)', '2 OOB spines per 14-rack SU', oob.perSuSpine, 'switches')));
    add('N5', makeItem('N5', 'NVIDIA Spectrum SN4700 OOB Spine（Core Pod）', 'Core Pod OOB Spine 对；其他管理 Leaf 按实际设备规模配置', oob.otherSpine, '台', 'Figure 22：Core Pod 2 台', 'doc',
      EN('NVIDIA Spectrum SN4700 OOB Spine (Core Pod)', 'Core Pod OOB spine pair; other management leaves sized by real endpoints', oob.otherSpine, 'switches')));
    add('N5', makeItem('N5', 'NVIDIA Spectrum SN5610 OOB Core', 'OOB 核心对，连接 OOB Border Leaf 与全部 OOB Spine', oob.oobCore, '台', 'OOB Core = 2 台（冗余；Figure 22）', 'doc',
      EN('NVIDIA Spectrum SN5610 OOB Core', 'OOB core pair; connects OOB border leaf and all OOB spines', oob.oobCore, 'switches')));
    // OOB core uses the shared Internet Border Leaf; no duplicate OOB border switch row.
    // No OOB-for-OOB hardware in the RD management hierarchy.
    if (input.includeOptics) {
      oobOpticalItems(result).forEach((item) => add(item.category, item));
      // No SFP+ line for an OOB-for-OOB segment; it is outside the project RD plan.
      // Spine-side single 400G and Core-side twin-port optics are emitted above by oobOpticalItems.
      const oobBorderCoreOptic = makeItem('N5', 'NVIDIA MMS4X00-NM-T · 800G双通道OSFP（OOB-Core端，至Border Leaf）', 'OOB-Core → Border Leaf 的400G跨域跨接链路，使用一个完整400G通道；每个模块对应1链路和1个OSFP笼位。参考模块能力800G=2×400G，不把本模块另拆成两个400G采购链路。', oob.coreBorderLinks, '个', `OOB-Core ${oob.oobCore} 台 × 每台2条400G链路 = ${oob.coreBorderLinks}条；每条链路Core侧配置1个MMS4X00-NM-T（980-9I30G-F4NM00）`, 'assumption',
        EN('MMS4X00-NM-T 800G OSFP, OOB-core end to Border Leaf', 'One OSFP optic per OOB-core 400G cross-domain link; module capacity is 800G over two 400G channels, not an additional pair of links', 'OOB-core end only', 'pcs'));
      Object.assign(oobBorderCoreOptic, { lineSpec: { kind: 'transceiver', domain: 'oob', segment: 'core-border-400g', endpoint: 'core', device: 'OOB Core', deviceCount: oob.oobCore, opn: '980-9I30G-F4NM00', mfgModel: 'MMS4X00-NM-T', moduleRateGbps: 800, logicalRateGbps: 400, linksPerModule: 2, interface: 'OSFP' } });
      add('N5', oobBorderCoreOptic);
      const oobBorderLeafOptic = makeItem('N5', 'NVIDIA MMS4X00-NM-T · 800G双通道OSFP（Border Leaf端，经EOLO适配器到QSFP-DD）', 'Border Leaf ← OOB-Core：使用同一 OSFP 模块，经过 EOLO-8HG-PCT-A 转换到SN4700的QSFP-DD端口；每条跨域400G链路使用1个完整400G通道；适配器另列，不当作第二个光模块。', oob.coreBorderLinks, '个', `Border Leaf ${oob.oobBorderLeaf} 台 × 每台2条至OOB-Core链路 = ${oob.coreBorderLinks}条；每条1个MMS4X00-NM-T（980-9I30G-F4NM00）+ 对应EOLO适配器（另列）`, 'assumption',
        EN('MMS4X00-NM-T 800G OSFP on Border Leaf through EOLO to QSFP-DD', 'The same OSFP optic is used on the Border Leaf side, with a separate EOLO-8HG-PCT-A adapter to the SN4700 QSFP-DD port; one complete 400G channel per link. Adapter is distinct, not a second optic', 'Border Leaf side only', 'pcs'));
      Object.assign(oobBorderLeafOptic, { lineSpec: { kind: 'transceiver', domain: 'oob', segment: 'core-border-400g', endpoint: 'border-leaf', device: 'Internet Border Leaf', deviceCount: oob.oobBorderLeaf, opn: '980-9I30G-F4NM00', mfgModel: 'MMS4X00-NM-T', moduleRateGbps: 800, logicalRateGbps: 400, linksPerModule: 2, interface: 'OSFP→QSFP-DD via EOLO' } });
      add('N5', oobBorderLeafOptic);
      const adapter = leaseLineAdapterItem(result);
      Object.assign(adapter, {
        category: 'N5',
        model: 'Eoptolink EOLO-8HG-PCT-A（Border Leaf侧 OSFP→QSFP-DD适配器）',
        description: 'SN4700 Border Leaf的QSFP-DD侧通过EOLO-8HG-PCT-A进行OSFP至QSFP-DD转换；每条400G链路配合1个MMS4X00-NM-T模块及1条MPO-12/APC单模光纤。适配器不作为独立光模块计数，具体模块、固件及链路兼容性须按厂家与AVL验证。',
        en: { model: 'Eoptolink EOLO-8HG-PCT-A (Border Leaf OSFP to QSFP-DD Adapter)', description: 'One OSFP-to-QSFP-DD adapter per cross-domain 400G link on the Border Leaf side, used with the OSFP module and one MPO-12/APC single-mode cable. It is not an optical module or a separate link.', basis: `${oob.coreBorderLinks} cross-domain links require ${oob.coreBorderLinks} EOLO adapters, separate from the MMS4X00-NM-T module and MPO-12/APC cable`, unit: 'pcs' },
        qty: oob.coreBorderLinks,
        basis: `${oob.coreBorderLinks}条400G跨域链路 × 1个OSFP→QSFP-DD适配器 = ${oob.coreBorderLinks}个；适配器不与MMS4X00-NM-T光模块合并；不与MPO-12/APC单模光纤合并计算。EOPTOLINK资料 EOLO-8HG-PCT-A V1.a`,
        lineSpec: { kind: 'adapter', domain: 'oob', segment: 'core-border-400g', endpoint: 'adapter', device: 'SN4700 QSFP-DD', opn: 'EOLO-8HG-PCT-A', mfgModel: 'EOLO-8HG-PCT-A', interface: 'OSFP→QSFP-DD' }
      });
      // Adapter is counted separately from optics and the physical cable.
      add('N5', adapter);
    }
    if (input.includeCabling) {
      add('N5', makeItem('N5', '400G MPO/APC 单模线缆（OOB 内部）', 'OOB Spine-Core、OOB for OOB 内部链路；每条1段，不含 Core–Border 跨域线缆，避免重复', oob.links400, '条', `${formatInt(oob.links400)} 条 OOB 内部 400G 链路 / AVL确认 OPN 与长度`, 'assumption',
        EN('400G MPO/APC SMF Cable (OOB Internal)', 'One cable per internal OOB 400G link; Core-Border cross-domain cable is separate', `${formatInt(oob.links400)} internal links`, 'cables')));
      const oobBorderCable = makeItem('N5', 'MPO-12/APC 单模光纤（OOB-Core ↔ Border Leaf）', 'OOB-Core两端各2条通向融合网Border Leaf，共4条完整400G直连；每条链路对应一根MPO-12/APC单模光纤，不是用于OOB Leaf的4×100G分支配线。', oob.coreBorderLinks, '条', `${oob.coreBorderLinks}条400G跨域直连 × 1条MPO-12/APC单模光纤/条 = ${oob.coreBorderLinks}条；与两端模块一一配对，不按两端模块数量翻倍；实际长度和极性需AVL确认`, 'assumption',
        EN('MPO-12/APC SMF Cable (OOB-core ↔ Border Leaf)', 'One straight MPO-12/APC SMF cable per 400G cross-domain link; no MPO-to-four-LC fanout on this segment; one cable connects both ends without doubling module quantity', `${oob.coreBorderLinks} direct cross-domain cables`, 'cables'));
      oobBorderCable.lineSpec = { kind: 'cable', domain: 'oob', segment: 'core-border-400g', endpoint: 'fiber', connector: 'MPO-12/APC', mode: 'SMF' };
      add('N5', oobBorderCable);
      // Leaf LC/UPC jumpers are emitted with the MPO fanout bundle above;
      // do not add the same 100G jumper a second time under a generic name.
      const copperOther = copper1g - (oob.managementPlan?.downlinkPorts || 0);
      add('N5', makeItem('N5', 'Cat6/6A 1G 铜缆跳线（其余1G管理链路）', 'GPU机架内设备、网络交换机等其余1G管理连接；服务器到管理Leaf的下联已单独归组，不在这里重复计入', copperOther, '条', `项目原铜缆汇总 ${copper1g} − 服务器管理口下联 ${oob.managementPlan?.downlinkPorts || 0} = ${copperOther}条；RA未给管理铜缆数量`, 'assumption',
        EN('Cat6/6A 1G Copper (other management links)', 'Other GPU-rack, switch and controller 1G management links; dedicated SN2201 server downlinks are allocated separately', `${copperOther} other 1G links after allocating dedicated server downlinks; total copper is unchanged`, 'cables')));
    }

    // ---------------- N6 border / accessories ----------------
    const highPowerSwitches = compute.switchCount + converged.switchCount + oob.oobSpine + oob.oobCore + oob.oobForOob + converged.border.lease + converged.border.internet;
    const lowPowerSwitches = oob.suMgmtLeaf + oob.oobForOobLeaf; // SN2201_M in-rack TORs use DC busbar.
    const powerCordQty = highPowerSwitches * 4 + lowPowerSwitches * 2 + (oob.managementPlan ? oob.managementPlan.powerCords : 0);
    add('N2', makeItem('N2', 'Border Leaf - 专线（SN5610）', '项目出口策略示例；2 台一组，连接专线/租用线路；RD 不指定唯一出口配比', converged.border.lease, '台', '项目规划：Border Leaf group A（2 台冗余），NCP 选型', 'assumption',
      EN('Border Leaf - Leased Line (SN5610)', 'Group of 2, connects to leased line', converged.border.lease, 'switches')));
    add('N2', makeItem('N2', 'Border Leaf - 互联网（SN4700）', '2 台一组，连接 Internet；防火墙旁挂在该组', converged.border.internet, '台', 'NCP 选型：RA 明确 exit switches 属 NCP 外部选型，不指定台数/型号', 'assumption',
      EN('Border Leaf - Internet (SN4700)', 'Group of 2, connects to Internet; firewall is attached to this group', converged.border.internet, 'switches')));
    add('N2', makeItem('N2', 'Firewall（旁挂 Internet Border）', '双机 HA 旁挂：每台FW各有2×100G上联，分别接两台Internet Border（双归属），不是仅与单台Border绑定，也不做inline串接。厂商示例 Fortinet（飞塔），RD未指定型号。', converged.border.firewall, '台', '旁挂双归属：2台FW × 每台2条100G上联，分别连接两台Internet Border，共4条链路、4根线缆；FW设备仍为2台，不会因端口数增加而加购设备。Fortinet示例，RD未指定型号', 'assumption',
      EN('Firewall (Attached to Internet Border)', 'Two HA firewalls, each with two 100G uplinks, one to each Internet Border Leaf (dual homing). Vendor example Fortinet; the RD does not specify a model.', converged.border.firewall, 'units')));
    add('N2', makeItem('N2', 'Border Leaf-Spine 400G 链路（2 组 × 6.4T）', '每组 Border Leaf 到 Spine 至少 16×400G = 6.4T；2 组共 32 条', converged.border.groups * converged.border.uplinksPerGroup, '条', '项目假设：2 组 × 16×400G；RA 未给该数量，按 NCP 出口策略', 'assumption',
      EN('Border Leaf-Spine 400G Links (2 groups × 6.4T)', 'At least 16×400G = 6.4T per border leaf group; 32 links total', converged.border.groups * converged.border.uplinksPerGroup, 'cables')));
    if (input.includeOptics) {
      convergedOpticalItems(result, 'border').forEach((item) => add('N2', item));
      add('N2', leaseLineAdapterItem(result));
    }
    if (input.includeCabling) {
      const fwCable = makeItem('N2', '100G双归属光纤（Firewall ↔ Internet Border 双上联）', '每台FW各有2×100G上联，分别到两台Internet Border Leaf；全组4条链路、4根线缆，双归属不是单台LAG；与Border–Spine的32条400G主干分开', 4, '条', `2台FW × 每台2条上联到不同Border = 4条；FW侧4个与Border侧4个100G模块，共8个；介质与长度按FW兼容性及AVL核实`, 'assumption',
        EN('100G dual-homed fiber (each firewall to both Internet Border Leafs)', 'Each FW has two 100G uplinks, one to each Internet Border. Four links and four cables total, separate from the 32 Border-Spine trunks', '2 FW × 2 dual-homed links = 4 cables; 4 transceivers on FW side + 4 on Border side', 'cables'));
      fwCable.lineSpec = { kind: 'cable', domain: 'border', segment: 'firewall-border', endpoint: 'dual-home-fw-to-internet-leaf' };
      add('N2', fwCable);
      add('N2', makeItem('N2', '100G SR4 MPO 多模线缆（外部专线侧）', '每台专线Border Leaf各2条100G多模短距互联；后接EOLO适配器和100G SR4模块分行列示。运营商端连接器与路由需NCP确认', 4, '条', `${converged.border.lease}台 × 2条100G专线/台 = 4条；850nm SR4多模，模块能力上限100m不等于统一采购长度`, 'assumption',
        EN('100G SR4 Multimode MPO Cable (Leased-line Side)', 'Four local 100G leased-line cables; separate from EOLO adapters and transceivers. Carrier connector and path require approval', '4 local 100G links; 850nm SR4 MPO, procurement length TBD', 'cables')));
      add('N2', makeItem('N2', 'MPO-12 单模主干（Border Leaf-Spine）', 'Border Leaf 与 Spine 之间 400G 光纤', converged.border.groups * converged.border.uplinksPerGroup, '条', `1 条/400G 链路（${formatInt(converged.border.groups * converged.border.uplinksPerGroup)}）`, 'derived',
        EN('MPO-12 Single-mode Trunk (Border Leaf-Spine)', '400G fiber between border leaf and spine', converged.border.groups * converged.border.uplinksPerGroup, 'cables')));
    }
    if (input.includeCabling) add('N6', makeItem('N6', '交换机电源线（2 kW，EU 插头）', 'SN5610/SN4700 按 4 根，SN2201/SN2201_M 按 2 根估算', powerCordQty, '条', `项目假设：4 × ${formatInt(highPowerSwitches)} + 2 × ${formatInt(lowPowerSwitches)} 台交换机；RA 未给线缆数量`, 'assumption',
      EN('Switch Power Cord (2 kW, EU Plug)', '4 cords for SN5610/SN4700, 2 cords for SN2201/SN2201_M', `4 × ${formatInt(highPowerSwitches)} + 2 × ${formatInt(lowPowerSwitches)} switches`, 'cables')));
    add('N6', makeItem('N6', '综合布线标签/理线套件', '光纤/铜缆标签、理线器、扎带等', 1, '批', '按现场深化设计', 'assumption',
      EN('Cabling Label / Cable Management Kit', 'Fiber/copper labels, cable managers, ties, etc.', 'Per site detailed design', 'lot')));

    // ---------------- N7 software ----------------
    if (input.includeSoftware) {
      add('N7', makeItem('N7', 'NVIDIA AI Enterprise', 'AI 平台软件订阅（按 GPU/年，商务确认）', 1, '批', '商务项，需与 NVIDIA 确认', 'optional',
        EN('NVIDIA AI Enterprise', 'AI platform software subscription (per GPU/year; commercial confirmation)', 'Commercial item; confirm with NVIDIA', 'lot')));
      add('N7', makeItem('N7', 'NVIDIA NVEX 企业支持', 'NVIDIA Enterprise Support', 1, '批', '商务项，需与 NVIDIA 确认', 'optional',
        EN('NVIDIA NVEX Enterprise Support', 'NVIDIA Enterprise Support', 'Commercial item; confirm with NVIDIA', 'lot')));
      add('N7', makeItem('N7', 'NVIS 部署与验收服务', 'NVIDIA Infrastructure Specialists 端到端部署', 1, '批', '商务项，需与 NVIDIA 确认', 'optional',
        EN('NVIS Deployment and Acceptance Service', 'End-to-end deployment by NVIDIA Infrastructure Specialists', 'Commercial item; confirm with NVIDIA', 'lot')));
      add('N7', makeItem('N7', 'NVIDIA Mission Control / 网络管理软件', 'GFM、NetQ、UFM 等', 1, '批', '按软件方案确认', 'optional',
        EN('NVIDIA Mission Control / Network Management Software', 'GFM, NetQ, UFM, etc.', 'Per software solution', 'lot')));
    }

    // ---------------- N8 TBD ----------------
    add('N8', makeItem('N8', 'HPS 存储节点/阵列', 'HPS 服务器之外的存储阵列/对象存储由存储伙伴选型', null, '待定', 'NVIDIA HPS 参考架构（ID 1124019）', 'tbd',
      EN('HPS Storage Nodes / Arrays', 'Storage arrays/object storage beyond HPS servers; selected by storage partner', 'NVIDIA HPS reference architecture (ID 1124019)', 'TBD')));
    add('N8', makeItem('N8', '外部网络 / 专线接入', '运营商专线、Internet 接入与外部路由策略；Border Leaf 与 Firewall 见 N2', null, '待定', '§Multitenancy / Edge-Border', 'tbd',
      EN('External Network / Leased Line Access', 'Carrier leased line, Internet access and external routing; see N2 for Border Leaf and Firewall', '§Multitenancy / Edge-Border', 'TBD')));
    add('N8', makeItem('N8', '数据中心上游供配电/冷源', '市电、UPS、冷机、冷却塔等设施侧', null, '待定', 'Appendix F / DSX 设施设计', 'tbd',
      EN('Data Center Upstream Power / Cooling', 'Utility power, UPS, chillers, cooling towers and other facility systems', 'Appendix F / DSX facility design', 'TBD')));
    add('N8', makeItem('N8', '第三方结构化布线深化设计', 'MPO 极性、长度、路由、标签需现场深化', null, '待定', 'Appendix D Cabling Guidelines', 'tbd',
      EN('Third-party Structured Cabling Detailed Design', 'MPO polarity, length, routing and labeling require site design', 'Appendix D Cabling Guidelines', 'TBD')));

    const groups = CATEGORIES.map((cat) => ({
      id: cat.id,
      name: cat.name,
      nameEn: cat.nameEn,
      domain: cat.domain,
      color: cat.color,
      items: items.filter((it) => it.category === cat.id)
    })).filter((g) => g.items.length > 0);

    return { items, groups };
  }

  // --------------------------------------------------------------------------
  // Stats
  // --------------------------------------------------------------------------

  /* The supplied sample BOMs encode how each compute-network segment scales per
   * rack. When the current rack count matches a sample's coefficient, record the
   * sample id and its original formula on the row so the quantity is reproducible;
   * otherwise say explicitly that the engine derived it. */
  function annotateTemplateBasis(result, fabric) {
    const templates = global.ConnectionTemplates;
    if (!templates || typeof templates.find !== 'function') return;
    const racks = Number(result.arch && result.arch.racks) || 0;
    if (!racks) return;
    const template = templates.find({ fabric, racks });
    result.templateRef = template ? { id: template.id, racks: template.racks, source: template.source } : null;
    const segments = template ? template.segments.filter((seg) => seg.perRack && seg.perRackIntegral) : [];
    result.bom.items.forEach((item) => {
      if (item.category !== 'N1' || !item.lineSpec || item.lineSpec.kind !== 'transceiver') return;
      const perRack = Number(item.qty) / racks;
      const hit = segments.find((seg) => Math.abs(seg.perRack - perRack) < 1e-6
        && String(seg.model || '').slice(0, 12) === String(item.lineSpec.mfgModel || '').slice(0, 12));
      if (hit) {
        const note = `命中样例 ${template.id} · 公式 ${hit.formula || 'n/a'} · 每柜 ${hit.perRack}`;
        item.basis = item.basis.includes('命中样例') ? item.basis : `${item.basis} · ${note}`;
        item.templateRef = { id: template.id, formula: hit.formula, perRack: hit.perRack };
      } else if (!/命中样例|按引擎规则推导/.test(item.basis)) {
        item.basis = `${item.basis} · 无同构样例命中，按引擎规则推导`;
        item.templateRef = null;
      }
    });
  }

  function buildStats(result) {
    const { arch, compute, converged, oob, bom, input } = result;
    const networkItems = bom.items.filter((i) => ['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7', 'N8'].includes(i.category));
    const serverItems = bom.items.filter((i) => i.category.startsWith('S'));
    const totalOptics = input.includeOptics
      ? (compute.optics || 0) + (converged.ciOptics || 0) + (converged.hpsOptics || 0) + (converged.cpOptics || 0)
        + (oob.optics100 || 0) + (oob.optics400 || 0) + (oob.coreBorderOptics || 0) + (oob.oobForOobOptics || 0)
        + (oob.managementPlan ? oob.managementPlan.uplinkOptics : 0)
        + (oob.fanoutPlan ? oob.fanoutPlan.totals.splitters : 0)
        + (converged.borderOptics || 0)
      : 0;
    const totalBreakouts = (converged.cpBreakouts || 0) + (converged.hpsBreakouts || 0);

    return {
      lines: bom.items.length,
      networkLines: networkItems.length,
      serverLines: serverItems.length,
      totalSwitchCount: compute.switchCount + converged.switchCount + oob.switchCount + converged.border.lease + converged.border.internet,
      rackIncludedSwitchQty: oob.inRackTor,
      purchaseSwitchCount: Math.max(0, compute.switchCount + converged.switchCount + oob.switchCount + converged.border.lease + converged.border.internet - oob.inRackTor),
      totalOptics,
      totalBreakouts,
      hpsServers: converged.hpsQty,
      appServers: converged.appQty,
      serverCount: converged.hpsQty + converged.appQty,
      totalRacks: arch.racks,
      gpus: arch.gpus,
      cpUtilization: converged.cpUtilization,
      hpsUtilization: converged.hpsUtilization
    };
  }

  // --------------------------------------------------------------------------
  // Notes
  // --------------------------------------------------------------------------
  function buildNotes(result, input) {
    const { arch, compute, converged, oob } = result;
    const notes = [];
    notes.push({
      title: '规模取整',
      body: `输入 ${formatInt(arch.requestedRacks)} 柜，按 ${arch.su} 个 SU × ${arch.racksPerSU} 柜/SU = ${formatInt(arch.racks)} 柜（${formatInt(arch.gpus)} GPU）生成 BOM。`
    });
    notes.push({
      title: '计算网络',
      body: `${arch.planeLabel || planeLabel(arch.plane)} · ${tierLabel(arch.computeTier)}：${formatInt(compute.leaves)} Leaf / ${formatInt(compute.spines)} Spine${compute.superspines ? ` / ${formatInt(compute.superspines)} SuperSpine` : ''}，共 ${formatInt(compute.totalLinks)} 条 400G 等效链路。`
    });
    notes.push({
      title: '服务器接入',
      body: `HPS ${formatInt(converged.hpsQty)} 台（${converged.hpsSpec.label}）；其他服务器 ${formatInt(converged.appQty)} 台（${formatInt(converged.appGroups.length)} 类端口形态）。HPS Leaf ${formatInt(converged.hpsLeaf)} 台，OBJ&CP Leaf ${formatInt(converged.cpLeaf)} 台。`
    });
    notes.push({
      title: '融合网络',
      body: `${tierLabel(arch.convergedTier)} · ${formatInt(converged.blocks)} 个 compute block：${formatInt(converged.ciLeaf)} TAN Leaf / ${formatInt(converged.ciSpine)} ${arch.convergedTier === 'three' ? 'TAN Spine' : 'TAN/HPS/OBJ&CP 共用 Spine'}${converged.ciCore ? ` / ${formatInt(converged.ciCore)} Core` : ''}；HPS Leaf ${formatInt(converged.hpsLeaf)} 台、OBJ&CP Leaf ${formatInt(converged.cpLeaf)} 台。`
    });
    notes.push({
      title: '端口与分支',
      body: `OBJ&CP Leaf 下行端口需求 ${formatInt(converged.requiredCpPorts)} / 可用 ${formatInt(converged.cpCapacity)}；1:4 分支 ${formatInt(converged.appBreakout14)} 套、1:2 分支 ${formatInt(converged.appBreakout12)} 套。`
    });
    notes.push({
      title: 'OOB 管理网络',
      body: `OOB 每 ${arch.hacRacks} 柜 HAC 组织：每柜 2×SN2201_M，每 HAC 7×SN2201 行末管理 + 2×SN4700 OOB Spine；Core Pod 另设 ${formatInt(oob.otherSpine)} 台 OOB Spine，共 ${formatInt(oob.oobSpine)} 台。短距 TOR 上联采用 DAC 的规划选择，不与光模块双计。`
    });
    notes.push({
      title: '范围说明',
      body: '机柜排列、电力、CDU、机柜利用率等设施规划放到下一个 Part；本 Part 只生成网络 BOM 与服务器数量/端口 BOM。'
    });
    if (arch.designPointAdjusted) {
      notes.push({
        title: '设计点提示',
        body: '三层网络在 v3 文档中只给出 128 SU 与 256 SU 两个设计点，因此 BOM 按设计点预置网络容量；如需精确匹配较小上架规模，请与 NVIDIA 确认定制分档。'
      });
    }
    return notes;
  }

  function shuffleLabel(mode) {
    return {
      intra: '柜内多纤 Shuffle 组件（Intra-rack）',
      inter: '柜间多纤 Shuffle 组件（Inter-rack）',
      direct: '直连多纤 Shuffle 组件（Direct）',
      box: '无源 Shuffle Box'
    }[mode] || mode;
  }

  // --------------------------------------------------------------------------
  // Main
  // --------------------------------------------------------------------------
  function calculate(rawInput) {
    const rawInputObj = rawInput && typeof rawInput === 'object' ? rawInput : {};
    const input = Object.assign({}, DEFAULTS, rawInputObj);
    const invalidResult = (errors) => ({
      valid: false, networkType: 'roce', input,
      errors,
      warnings: [], arch: { racks: 0, requestedRacks: 0, gpus: 0, su: 0, errors: [], warnings: [] },
      compute: {}, converged: {}, oob: {},
      bom: { items: [], groups: [] },
      stats: { lines: 0, networkLines: 0, serverLines: 0, totalSwitchCount: 0, totalOptics: 0, totalBreakouts: 0, hpsServers: 0, appServers: 0, serverCount: 0, totalRacks: 0, gpus: 0, cpUtilization: 0, hpsUtilization: 0 }
    });
    const rawRacks = Object.prototype.hasOwnProperty.call(rawInputObj, 'racks') ? rawInputObj.racks : DEFAULTS.racks;
    const racksValue = Number(rawRacks);
    if (!Number.isFinite(racksValue) || !Number.isInteger(racksValue) || racksValue < 1) {
      return invalidResult([`机柜数量必须是大于 0 的整数；收到 ${String(rawRacks)}。`]);
    }
    const inputErrors = validateServerInput(rawInputObj, HPS_PORT_FORMS, PORT_FORMS);
    if (inputErrors.length) return invalidResult(inputErrors);
    input.racks = racksValue;
    input.hpsServers = Math.max(0, n0(input.hpsServers));
    input.appServers = Math.max(0, n0(input.appServers));
    input.appServerGroups = normalizeAppGroups(input);

    const arch = resolveArchitecture(input);
    const compute = computeNetwork(arch, input);
    const oob = oobNetwork(arch);
    const converged = convergedNetwork(arch, compute, input);

    const warnings = [].concat(arch.warnings, compute.warnings, converged.warnings);
    const result = {
      valid: arch.errors.length === 0,
      errors: arch.errors,
      warnings,
      input,
      arch: Object.assign({}, arch, {
        planeLabel: planeLabel(arch.plane),
        tierLabel: tierLabel(arch.computeTier),
        computeTierLabel: tierLabel(arch.computeTier),
        convergedTierLabel: tierLabel(arch.convergedTier),
        hacs: arch.hacs,
        rows: arch.rows,
        blocks: arch.blocks
      }),
      compute,
      converged,
      oob
    };

    if (!result.valid) {
      result.bom = { items: [], groups: [] };
      result.stats = { lines: 0, networkLines: 0, serverLines: 0, totalSwitchCount: 0, totalOptics: 0, totalBreakouts: 0, hpsServers: 0, appServers: 0, serverCount: 0, totalRacks: 0, gpus: 0, cpUtilization: 0, hpsUtilization: 0 };
      return result;
    }

    if (global.BOMArchitecture) {
      global.BOMArchitecture.apply(result, input);
      if ((result.errorDetails || []).some((detail) => detail && detail.field === 'oob.oobCore')) {
        result.bom = { items: [], groups: [] };
        result.stats = { lines: 0, networkLines: 0, serverLines: 0, totalSwitchCount: 0, totalOptics: 0, totalBreakouts: 0, hpsServers: 0, appServers: 0, serverCount: 0, totalRacks: 0, gpus: 0, cpUtilization: 0, hpsUtilization: 0 };
        return result;
      }
    }
    const mgmtPlan = buildOobManagementPlan(result);
    result.oob.managementPlan = mgmtPlan;
    result.oob.switchCount += mgmtPlan.switchCount;
    result.bom = buildBom(result, input);
    // Mark aggregate cables with their actual link-segment quantities. They are
    // later displayed by physical sub-link without changing purchase totals.
    const splitByModel = (category, prefix, domain, segments) => {
      const item = result.bom.items.find((entry) => entry.category === category && entry.model.startsWith(prefix));
      if (item) item.cableParts = segments.map(([segment, qty]) => ({ domain, segment, qty }));
    };
    splitByModel('N3', 'MPO-12 单模主干（HPS上联', 'hps', [
      ['leaf-fabric', converged.hpsUplinks], ['spine-core', converged.hpsSpineCore]
    ]);
    splitByModel('N4', 'MPO-12 单模主干（Control 上联）', 'control', [
      ['leaf-fabric', converged.cpUplinks], ['spine-core', converged.cpSpineCore]
    ]);
    splitByModel('N2', 'MPO-12 单模主干（Border Leaf-Spine）', 'border', [
      ['border-fabric-lease', converged.border.uplinksPerGroup],
      ['border-fabric-internet', converged.border.uplinksPerGroup]
    ]);
    if (global.BOMArchitecture) global.BOMArchitecture.annotate(result);
    if (result.arch && result.arch.projectTwoTier) {
      result.reviewRequired = true;
      result.bom.items.forEach((item) => { item.extrapolated = true; });
    }
    if (result.converged && result.converged.coreExpansion) {
      result.reviewRequired = true;
      result.bom.items.forEach((item) => { item.extrapolated = true; });
    }
    // A non-published converged design point (blocks < 16 or > 64) is an
    // extrapolation. Keep the diagnostic BOM but mark every line for review.
    if (result.arch && result.arch.convergedTier === 'three' && (result.arch.blocks < 16 || result.arch.blocks > 64)) {
      result.reviewRequired = true;
      result.bom.items.forEach((item) => { item.extrapolated = true; });
      result.warnings = result.warnings || [];
      const message = `融合网 ${result.arch.blocks} blocks 不在 RD Table 9/10 的公开设计点（16–64 blocks）；本 BOM 为外推，需 NVIDIA 复核。`;
      if (!result.warnings.includes(message)) result.warnings.push(message);
    }
    annotateTemplateBasis(result, 'spectrum-x');
    result.stats = buildStats(result);
    // Preserve RD sizing audit metadata through architecture/BOM presentation.
    result.converged.rdSizingMode = converged.rdSizingMode;
    result.converged.rdMinServerQty = converged.rdMinServerQty;
    result.converged.requestedHpsQty = converged.requestedHpsQty;
    if (converged.rdHpsLeafBaseline !== undefined) result.converged.rdHpsLeafBaseline = converged.rdHpsLeafBaseline;
    result.notes = buildNotes(result, input);
    if (Object.keys(result.architectureOverrides || {}).length) {
      result.notes.push({ title: '人工架构覆盖', body: `${Object.keys(result.architectureOverrides).length} 项设备数量由用户固定；已重新计算相关链路、容量和 BOM。标记“人工覆盖”的行不是 NV RA 标准设计点。` });
    }
    return result;
  }

  global.BOMEngine = {
    PROFILE,
    DEFAULTS,
    PORT_FORMS,
    calculate,
    helpers: {
      formatInt, planeLabel, tierLabel, shuffleLabel, ceilDiv, portSpec, computeOpticsBreakdown, buildOobManagementPlan, oobManagementItems, oobOpticalItems, buildOobFanoutPlan, oobFanoutItems, validateServerInput,
      CONVERGED_MEDIA_PLAN, opticalEndpoint, buildConvergedOpticalModel, convergedOpticalItems, leaseLineAdapterItem,
      // Shared display/result helpers for separate platform RD profiles. GB300
      // formulas remain private to this engine; B300 supplies its own quantities.
      makeItem, buildStats, categories: CATEGORIES
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
