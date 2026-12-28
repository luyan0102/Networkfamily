/* ============================================================================
   HGX B300 NVL8 node-based BOM engines: Spectrum-X RoCE and Quantum-3 IB.
   No GB300 rack multipliers or architecture overrides are used here. Quantities
   come from the B300 RD node tables; all planning assumptions are labelled.
   ========================================================================== */
(function (global) {
  'use strict';

  const BASE = global.BOMEngine;
  if (!BASE || !BASE.helpers) throw new Error('Load js/engine.js before js/engine-b300.js');

  const ceilDiv = (a, b) => Math.ceil(a / b);
  const n0 = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
  const fmt = BASE.helpers.formatInt;
  const PORT_FORMS = BASE.PORT_FORMS;
  const HPS_FORMS = {
    '400Gx2': { id: '400Gx2', ports: 2, speed: 400, leafPorts: 2, breakout: 0, label: '2×400G' },
    '400Gx4': { id: '400Gx4', ports: 4, speed: 400, leafPorts: 4, breakout: 0, label: '4×400G' },
    '200Gx4': { id: '200Gx4', ports: 4, speed: 200, leafPorts: 2, breakout: 2, label: '4×200G' }
  };

  const PROFILE = {
    id: 'nvidia-ncp-rd-b300-spx-file-v2', vendor: 'NVIDIA', platform: 'b300', scaleKind: 'servers',
    title: 'NCP RD · HGX B300 NVL8 + Spectrum-X', version: 'fileLabelVersion: v2', fileLabelVersion: 'v2',
    sourceDoc: 'NVIDIA Cloud Partner: HGX B300 Servers with Spectrum-X (NVIS138-NCPRA-B300; source file name says version2)',
    sourceText: 'research/b300-roce-rd.txt', footerVersion: null
  };
  const PROFILE_IB = {
    id: 'nvidia-ncp-rd-b300-quantum3-v4.1', vendor: 'NVIDIA', platform: 'b300', scaleKind: 'servers',
    title: 'NCP RD · HGX B300 NVL8 + Quantum-3 InfiniBand', version: 'v4.1',
    sourceDoc: 'NVIDIA Cloud Partner Reference Design: HGX B300 Systems with Quantum-3 InfiniBand (RD-12520-001-V4.1)',
    sourceText: 'research/b300-ib-rd.txt'
  };

  const COMMON_DEFAULTS = {
    projectName: 'HGX B300 NVL8 集群', platform: 'b300',
    hpsServers: 64, hpsPortForm: '400Gx2',
    appServers: 64, appPortForm: '200Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }],
    planeMode: 'auto', tierMode: 'auto', railGrouping: 'grouped', coolingMode: 'liquid',
    switchModel: 'SN5610', shuffleMode: 'direct',
    includeOptics: true, includeCabling: true, includeSoftware: false
  };
  const DEFAULTS = Object.assign({}, COMMON_DEFAULTS, { servers: 128, networkType: 'roce' });
  const DEFAULTS_IB = Object.assign({}, COMMON_DEFAULTS, { servers: 144, networkType: 'ib', switchModel: 'Q3400-RA' });
  const EN = (model, description, basis, unit) => ({ model, description, basis, unit });
  const makeItem = BASE.helpers.makeItem;
  const tierLabel = (tier) => tier === 'two' ? 'Two-Tier 两层' : 'Three-Tier 三层';

  function normalizeInput(rawInput, networkType) {
    const defaults = networkType === 'ib' ? DEFAULTS_IB : DEFAULTS;
    const input = Object.assign({}, defaults, rawInput || {});
    input.platform = 'b300';
    input.networkType = networkType;
    input.includeOptics = input.includeOptics !== false;
    input.includeCabling = input.includeCabling !== false;
    input.includeSoftware = input.includeSoftware === true;
    input.hpsServers = Math.max(0, n0(input.hpsServers));
    let groups;
    if (Array.isArray(input.appServerGroups)) groups = input.appServerGroups;
    else if (input.appServers !== undefined) groups = [{ form: input.appPortForm, qty: input.appServers }];
    else groups = defaults.appServerGroups;
    input.appServerGroups = groups.map((g) => ({ form: g.form, qty: Number(g.qty) }));
    input.appServers = input.appServerGroups.reduce((sum, g) => sum + g.qty, 0);
    if (networkType === 'ib') input.switchModel = input.switchModel === 'Q3401-RD' ? 'Q3401-RD' : 'Q3400-RA';
    else input.switchModel = input.switchModel === 'SN5600' ? 'SN5600' : 'SN5610';
    input.railGrouping = input.railGrouping === 'isolated' ? 'isolated' : 'grouped';
    input.coolingMode = input.coolingMode === 'air' ? 'air' : 'liquid';
    return input;
  }

  function emptyStats() {
    return {
      lines: 0, networkLines: 0, serverLines: 0, totalSwitchCount: 0, totalOptics: 0,
      totalBreakouts: 0, hpsServers: 0, appServers: 0, controlNodes: 0, serverCount: 0,
      computeServers: 0, totalServers: 0, totalRacks: 0, gpus: 0, cpUtilization: 0, hpsUtilization: 0
    };
  }

  function invalidWithErrors(errors, input, networkType) {
    return {
      valid: false, networkType, input,
      errors,
      warnings: [], notes: [],
      arch: {
        servers: 0, nodes: 0, requestedServers: 0, requestedNodes: 0, racks: 0, racksPerSU: null,
        racksEstimated: true, nodesPerSU: 0, su: 0, gpus: 0, errors: [], warnings: []
      },
      compute: {}, converged: {}, oob: {}, bom: { items: [], groups: [] }, stats: emptyStats()
    };
  }

  function invalidResult(input, rawServers, networkType) {
    return invalidWithErrors([`B300 节点数量 input.servers 必须是大于 0 的整数（不是机柜数）；收到 ${String(rawServers)}。`], input, networkType);
  }

  function referenceRacks(servers, coolingMode, networkType) {
    // This is presentation/planning metadata only. No network formula reads it.
    // RoCE RD gives 8 liquid-cooled or 4 air-cooled nodes/rack examples. The IB
    // The IB RD has no fixed node/rack conversion. Keep it unresolved until an
    // OEM/facility density is supplied; a placeholder is not a rack-count result.
    if (networkType === 'ib') return {
      racks: null, racksEstimated: false, planningNodesPerRack: null,
      rackEstimateBasis: 'IB RD 未给节点/机柜固定换算；机柜需 OEM/设施输入，当前不作为数量输出'
    };
    const density = coolingMode === 'air' ? 4 : 8;
    return {
      racks: Math.ceil(servers / density), racksEstimated: true, planningNodesPerRack: density,
      rackEstimateBasis: `${density} 节点/柜 ${density === 8 ? '液冷' : '风冷'}参考布置；不是设备数量乘数`
    };
  }

  function resolveRoCE(input) {
    const requestedServers = Number(input.servers);
    const warnings = [];
    let plane = input.planeMode === 'dual' ? 'dual' : 'quad';
    const isolated = input.railGrouping === 'isolated';
    let tier = ['two', 'three'].includes(input.tierMode) ? input.tierMode : 'auto';
    const suSize = (p) => p === 'dual' ? (isolated ? 64 : 32) : (isolated ? 128 : 64);
    let nodesPerSU = suSize(plane);
    let su = Math.max(1, ceilDiv(requestedServers, nodesPerSU));
    let rounded = su * nodesPerSU;

    if (plane === 'dual' && tier === 'three') {
      warnings.push('Three-Tier 只支持 Quad-Plane；已将 Dual-Plane 请求切换为 Quad-Plane，并按节点设计点吸附。');
      plane = 'quad';
    }
    if (plane === 'dual' && rounded > 1024) {
      warnings.push('Dual-Plane Two-Tier 最大 1,024 节点；已切换 Quad-Plane Three-Tier。');
      plane = 'quad';
      tier = 'three';
    }
    nodesPerSU = suSize(plane);
    su = Math.max(1, ceilDiv(requestedServers, nodesPerSU));
    rounded = su * nodesPerSU;
    if (plane === 'dual') tier = 'two';
    else if (tier === 'auto') tier = rounded <= 4096 ? 'two' : 'three';
    if (plane === 'quad' && tier === 'two' && rounded > 4096) {
      tier = 'three';
      warnings.push('Quad-Plane Two-Tier 最大 4,096 节点；已切换 Three-Tier。');
    }

    let snapped = false;
    let outOfPublishedRange = false;
    if (tier === 'three') {
      if (rounded < 8192) { rounded = 8192; snapped = true; }
      else if (rounded > 8192 && rounded < 16384) { rounded = 16384; snapped = true; }
      else if (rounded > 16384) outOfPublishedRange = true;
      su = ceilDiv(rounded, nodesPerSU);
      if (snapped) warnings.push(`Three-Tier Table 4 公开规模为 8,192 / 16,384 节点；已吸附 ${fmt(rounded)} 节点（非输入精确装载声明）。`);
      if (outOfPublishedRange) warnings.push('已超过 Three-Tier Table 4 的 16,384 节点公开最大值；设备数量按节点比例外推，需 NVIDIA 定制复核。');
      if (isolated) warnings.push('Rail-isolated Three-Tier：Figure 32 标 16,384 节点，而正文只说 up to 8,192 nodes 与 Table 4 相同；该 8K/16K 范围冲突需 NVIDIA 确认。');
    }
    const servers = su * nodesPerSU;
    const publicTwoDual = [128, 256, 512, 1024];
    const publicTwoQuad = [128, 256, 512, 1024, 2048, 4096];
    const publicDesignPoint = tier === 'two'
      ? (plane === 'dual' ? publicTwoDual : publicTwoQuad).includes(servers)
      : [8192, 16384].includes(servers) && !(isolated && servers > 8192);
    const nonPublicPoint = !publicDesignPoint;
    if (nonPublicPoint && !outOfPublishedRange && !(isolated && tier === 'three')) {
      warnings.push(`${fmt(servers)} 节点 / ${su} SU 不是所选 ${plane === 'dual' ? 'Dual' : 'Quad'} / ${tier === 'two' ? 'Two' : 'Three'}-Tier 公开表格点；保留按 SU 向上取整的工程 BOM，不冒充公开 RD 精确设计点。`);
    }
    if (outOfPublishedRange) warnings.push('当前范围为外推工程估算；reviewRequired=true。');
    const convergedPublic = servers <= 1024 ? [128, 256, 512, 1024].includes(servers) : [2048, 4096, 8192].includes(servers);
    const common = {
      networkType: 'roce', plane, railGrouping: input.railGrouping, computeTier: tier,
      convergedTier: servers <= 1024 ? 'two' : 'three', requestedServers, requestedNodes: requestedServers,
      requestedRacks: null, nodesPerSU, racksPerSU: null, su,
      designPointAdjusted: servers !== requestedServers || snapped,
      snappedDesignPoint: snapped, publicDesignPoint, nonPublicPoint, outOfPublishedRange,
      convergedPublicPoint: convergedPublic,
      reviewRequired: outOfPublishedRange || nonPublicPoint || (isolated && tier === 'three'),
      warnings, errors: []
    };
    return Object.assign(common, referenceRacks(servers, input.coolingMode, 'roce'), {
      servers, nodes: servers, gpus: servers * 8,
      hacs: 0, hacRacks: null, rows: ceilDiv(servers, 64), du: 0
    });
  }

  function resolveIB(input) {
    const requestedServers = Number(input.servers);
    const warnings = [];
    const nodesPerSU = 72;
    let su = Math.max(1, ceilDiv(requestedServers, nodesPerSU));
    let tier = ['two', 'three'].includes(input.tierMode) ? input.tierMode : 'auto';
    if (tier === 'auto') tier = su <= 18 ? 'two' : 'three';
    if (tier === 'two' && su > 18) {
      tier = 'three';
      warnings.push('Two-Tier 最大公开范围为 18 SU；已切换 Three-Tier 并从 36 SU 设计点吸附。');
    }
    let snapped = false;
    let outOfPublishedRange = false;
    if (tier === 'three') {
      if (su < 36) { su = 36; snapped = true; }
      else if (su > 36 && su < 72) { su = 72; snapped = true; }
      else if (su > 72) {
        // Nine-SU steps keep the project hps su/9 and ci su/3 formulae integral.
        const snappedSU = 9 * ceilDiv(su, 9);
        snapped = snappedSU !== su;
        su = snappedSU;
        outOfPublishedRange = true;
        warnings.push('超过 72 SU / 5,184 节点须按 RD 要求联系 NVIDIA；本结果只是 reviewRequired 的外推工程估算。');
      }
      if (snapped && !outOfPublishedRange) warnings.push(`Three-Tier 公开设计点为 36 / 72 SU；已吸附 ${su} SU（${fmt(su * 72)} 节点）。`);
      if (snapped && outOfPublishedRange) warnings.push(`超出公开范围时为保持整数化项目规则，按 9 SU 步进吸附至 ${su} SU；此步进不是 RD 规定。`);
    }
    const servers = su * nodesPerSU;
    const publicTwoSU = [1, 2, 4, 8, 16, 18];
    const publicDesignPoint = tier === 'two' ? publicTwoSU.includes(su) : [36, 72].includes(su);
    if (!publicDesignPoint && !outOfPublishedRange) {
      warnings.push(`${su} SU / ${fmt(servers)} 节点不是 Table 2/3 公开点；仅按 72 节点/SU 向上取整，Spine 采用下一可用公开档位的保守项目规则。`);
    }
    const convergedPublic = tier === 'two' ? [2, 4, 8, 9, 16, 18].includes(su) : [36, 72].includes(su);
    const common = {
      networkType: 'ib', plane: 'ib', railGrouping: 'eight-rail', computeTier: tier,
      convergedTier: tier, requestedServers, requestedNodes: requestedServers, requestedRacks: null,
      nodesPerSU, racksPerSU: null, su, designPointAdjusted: servers !== requestedServers || snapped,
      snappedDesignPoint: snapped, publicDesignPoint, nonPublicPoint: !publicDesignPoint,
      outOfPublishedRange, convergedPublicPoint: convergedPublic,
      reviewRequired: outOfPublishedRange || !publicDesignPoint || !convergedPublic,
      warnings, errors: []
    };
    if (tier === 'two' && su === 9) warnings.push('Compute Table 2 没有 9 SU，但 Converged Table 5 有 9 SU；Compute 设备标记为非公开工程点，CI 使用 Table 5 的 9 SU 行。');
    return Object.assign(common, referenceRacks(servers, input.coolingMode, 'ib'), {
      servers, nodes: servers, gpus: servers * 8,
      hacs: 0, hacRacks: null, rows: ceilDiv(servers, 288), du: 0
    });
  }

  function perDeviceModules(links, devices, linksPerModule) {
    if (!links) return 0;
    if (!devices) throw new RangeError('A link segment has no receiving devices');
    return devices * Math.ceil(links / devices / linksPerModule);
  }

  function computeRoCE(arch) {
    const nodes = arch.servers;
    // Appendix F requires identical counts for a given total node count. The
    // familiar 8/4 (Dual) and 16/8 (Quad) per-SU formulae are for grouped SUs;
    // rail-isolated SUs are twice as large, so node-normalized factors prevent
    // accidentally doubling the switches. Three-tier is 16/16/8 grouped SU.
    const leaves = nodes / 4;
    const spines = arch.computeTier === 'two' ? nodes / 8 : nodes / 4;
    const superspines = arch.computeTier === 'three' ? nodes / 8 : 0;
    const trayLeafLinks = 16 * nodes;       // exact RD Table 2/3/4 value: 400G-equivalent
    const leafSpineLinks = 16 * nodes;
    const spineSuperLinks = arch.computeTier === 'three' ? 16 * nodes : 0;
    const nativeFactor = arch.plane === 'quad' ? 2 : 1;
    const nativeNodeLeafLinks = trayLeafLinks * nativeFactor;
    const nativeLeafSpineLinks = leafSpineLinks * nativeFactor;
    const nativeSpineSuperLinks = spineSuperLinks * nativeFactor;
    const linksPerModule = arch.plane === 'quad' ? 4 : 2;
    const hostOptics = 8 * nodes;
    const leafDownOptics = perDeviceModules(nativeNodeLeafLinks, leaves, linksPerModule);
    const leafUpOptics = perDeviceModules(nativeLeafSpineLinks, leaves, linksPerModule);
    const spineOptics = perDeviceModules(nativeLeafSpineLinks, spines, linksPerModule);
    const spineUpOptics = perDeviceModules(nativeSpineSuperLinks, spines, linksPerModule);
    const superSpineOptics = perDeviceModules(nativeSpineSuperLinks, superspines, linksPerModule);
    const switchOptics = leafDownOptics + leafUpOptics + spineOptics + spineUpOptics + superSpineOptics;
    const leafSpineShuffleRequired = arch.plane === 'quad' && arch.computeTier === 'two' && nodes >= 2048;
    const warnings = [];
    if (leafSpineShuffleRequired) warnings.push('Two-Tier Quad 在 2,048 节点（16,384 GPU）及以上还需要 Leaf-Spine Shuffle；该附加配线不冒充已确定采购数量。');
    return {
      plane: arch.plane, railGrouping: arch.railGrouping, computeTier: arch.computeTier, su: arch.su,
      servers: nodes, nodes, gpus: arch.gpus, switchModel: arch.switchModel,
      leaves, spines, superspines, cores: 0,
      trayLeafLinks, leafSpineLinks, spineSuperLinks, totalLinks: trayLeafLinks + leafSpineLinks + spineSuperLinks,
      nodeLeaf400EqLinks: trayLeafLinks, leafSpine400EqLinks: leafSpineLinks, spineSuper400EqLinks: spineSuperLinks,
      equivalentRateGbps: 400, linkUnit: '400G-equivalent',
      nativeNodeLeafLinks, nativeLeafSpineLinks, nativeSpineSuperLinks,
      nativeTotalLinks: nativeNodeLeafLinks + nativeLeafSpineLinks + nativeSpineSuperLinks,
      linksPerModule, moduleRateGbps: 800, logicalRateGbps: arch.plane === 'quad' ? 200 : 400,
      hostOptics, leafDownOptics, leafUpOptics, spineOptics, spineUpOptics, superSpineOptics,
      coreOptics: 0, switchOptics, optics: hostOptics + switchOptics,
      shuffleRequired: arch.plane === 'quad', nodeLeafShuffleRequired: arch.plane === 'quad', leafSpineShuffleRequired,
      spineSuperShuffleRequired: false,
      switchCount: leaves + spines + superspines,
      autoLeaves: leaves, autoSpines: spines, autoSuperspines: superspines,
      spineProvision: `${arch.su} SU / ${nodes} nodes (${arch.railGrouping})`, warnings
    };
  }

  function conservativeIbSpines(su) {
    if (su <= 1) return 4;
    if (su <= 2) return 8;
    if (su <= 4) return 18;
    if (su <= 8) return 36;
    return 72;
  }

  function computeIB(arch, input) {
    const nodes = arch.servers;
    const leaves = 8 * arch.su;
    const spines = arch.computeTier === 'two' ? conservativeIbSpines(arch.su) : 8 * arch.su;
    const cores = arch.computeTier === 'three' ? 4 * arch.su : 0;
    const trayLeafLinks = 8 * nodes; // prose/design links are 800G despite Table 2's 400G header
    const leafSpineLinks = 8 * nodes;
    const spineSuperLinks = arch.computeTier === 'three' ? 8 * nodes : 0;
    const hostOptics = 8 * nodes; // one twin-port 1.6T RHS transceiver per CX-8, never nativeLinks/2 here
    const leafDownOptics = perDeviceModules(trayLeafLinks, leaves, 2);
    const leafUpOptics = perDeviceModules(leafSpineLinks, leaves, 2);
    const spineOptics = perDeviceModules(leafSpineLinks, spines, 2);
    const spineUpOptics = perDeviceModules(spineSuperLinks, spines, 2);
    const coreOptics = perDeviceModules(spineSuperLinks, cores, 2);
    const switchOptics = leafDownOptics + leafUpOptics + spineOptics + spineUpOptics + coreOptics;
    return {
      plane: 'ib', computeTier: arch.computeTier, su: arch.su,
      servers: nodes, nodes, gpus: arch.gpus, switchModel: input.switchModel,
      leaves, spines, superspines: cores, cores,
      trayLeafLinks, leafSpineLinks, spineSuperLinks, totalLinks: trayLeafLinks + leafSpineLinks + spineSuperLinks,
      nativeNodeLeafLinks: trayLeafLinks, nativeLeafSpineLinks: leafSpineLinks, nativeSpineSuperLinks: spineSuperLinks,
      nativeTotalLinks: trayLeafLinks + leafSpineLinks + spineSuperLinks,
      linksPerModule: 2, moduleRateGbps: 1600, logicalRateGbps: 800,
      tableHeaderRateGbps: 400, proseRateGbps: 800,
      tableHeaderConflict: 'Table 2 header says Link Count (400G); node/CX-8 and Q3400 prose uses 800G. Engine uses 800G native links and records this discrepancy.',
      hostOptics, leafDownOptics, leafUpOptics, spineOptics, spineUpOptics, coreOptics, superSpineOptics: coreOptics,
      switchOptics, optics: hostOptics + switchOptics,
      ufm: 2, fnmLinks: 4,
      shuffleRequired: false, nodeLeafShuffleRequired: false, leafSpineShuffleRequired: false,
      switchCount: leaves + spines + cores,
      autoLeaves: leaves, autoSpines: spines, autoSuperspines: cores,
      spineProvision: `${arch.su} SU / ${nodes} nodes`, warnings: []
    };
  }

  function appPortGroups(input) {
    return input.appServerGroups.map((g, index) => {
      const spec = PORT_FORMS[g.form];
      const ports = g.qty * spec.ports;
      const leaf400 = ceilDiv(ports, spec.speed === 100 ? 4 : 2);
      return Object.assign({}, g, { index, spec, ports, leaf400, breakouts: leaf400 });
    });
  }

  function convergedNetwork(arch, input, networkType) {
    const nodes = arch.servers;
    const three = arch.convergedTier === 'three';
    const warnings = [];
    const blocks = ceilDiv(nodes, 64);
    const groups = networkType === 'roce' ? ceilDiv(nodes, 256) : arch.su / 4;
    let ciLeaf, ciSpine, ciCore, ciLeafSpine, ciSpineCore;
    if (networkType === 'roce') {
      ciLeaf = 2 * blocks;
      if (!three) {
        ciSpine = blocks <= 8 ? 4 : 16;
        ciCore = 0;
        ciLeafSpine = ciLeaf * ciSpine * 2;
        ciSpineCore = 0;
      } else {
        ciSpine = 4 * groups;
        ciCore = groups;
        // Page 24 / Table 8 totals span all four disconnected core groups:
        // 256 and 64 links per 256-node SU Group respectively.
        ciLeafSpine = 256 * groups;
        ciSpineCore = 64 * groups;
      }
    } else {
      ciLeaf = 2 * arch.su;
      if (!three) {
        ciSpine = arch.su <= 9 ? 4 : 8;
        ciCore = 0;
        ciLeafSpine = ciLeaf * ciSpine * 2;
        ciSpineCore = 0;
      } else {
        ciSpine = arch.su;
        ciCore = arch.su / 3;
        ciLeafSpine = 64 * arch.su;
        ciSpineCore = 96;
      }
    }
    const ciTrayLeaf = 2 * nodes;
    const ciLinks = ciTrayLeaf + ciLeafSpine + ciSpineCore;

    const hpsSpec = HPS_FORMS[input.hpsPortForm];
    const hpsQty = input.hpsServers;
    const hasHps = hpsQty > 0;
    const hpsServerPorts = hpsQty * hpsSpec.ports;
    const hpsLeafPorts = hpsQty * hpsSpec.leafPorts;
    const hpsBreakouts = hpsQty * hpsSpec.breakout;
    const hpsMinLeaf = networkType === 'ib'
      ? (three ? 4 * (arch.su / 9) : 4)
      : ceilDiv(nodes, 128);
    const hpsLeafRequired = hasHps ? ceilDiv(hpsLeafPorts, 64) : 0;
    const hpsLeaf = hasHps ? Math.max(hpsMinLeaf, hpsLeafRequired) : 0;
    const hpsCapacity = hpsLeaf * 64;
    // Table 7 link columns are fabric-wide totals, not one leaf's physical
    // radix: 36/72 SU give 648/1296 and 576/1152 respectively.
    const hpsDocMaxLeafSpine = networkType === 'ib' && three ? 18 * arch.su : null;
    const hpsUplinkFactor = three ? 48 : 64;
    const hpsUplinks = !hasHps ? 0 : networkType === 'ib' && three
      ? Math.max(hpsDocMaxLeafSpine, hpsLeafPorts)
      : hpsLeaf * hpsUplinkFactor;
    const hpsSpine = !hasHps || !three ? 0 : networkType === 'ib'
      ? 3 * (arch.su / 9)
      : Math.max(4, ceilDiv(3 * groups, 4));
    const hpsCore = three ? ciCore : 0; // shared physical common core, not a second purchase
    const hpsSpineCore = !hasHps || !three ? 0 : networkType === 'ib'
      ? 16 * arch.su
      : 48 * hpsSpine;
    const hpsLinks = hasHps ? hpsLeafPorts + hpsUplinks + hpsSpineCore : 0;
    if (networkType === 'roce' && three && hasHps) {
      warnings.push('RoCE Three-Tier HPS 的 48 上联/Leaf、3×SU Group/4 Spine 与 48 Spine-Core/Spine 是图形比例的项目重构；抽取文本不能逐项核实图 15 连线，全部标为 assumption。');
    }
    const minimumHpsLeafPorts = hasHps ? ceilDiv(arch.gpus * 8.5 / 400) : 0;
    if (hasHps && hpsLeafPorts < minimumHpsLeafPorts) {
      warnings.push(`HPS 实际 ${fmt(hpsLeafPorts)} 条 400G 等效下联低于 8.5 Gbps/GPU 目标的估算 ${fmt(minimumHpsLeafPorts)} 条；RD minimum 不是用户采购服务器数量的义务，本 BOM 仍按用户输入计服务器并提示修正。`);
    }

    const appGroups = appPortGroups(input);
    const appQty = appGroups.reduce((n, g) => n + g.qty, 0);
    const appPorts = appGroups.reduce((n, g) => n + g.ports, 0);
    const appLeaf400 = appGroups.reduce((n, g) => n + g.leaf400, 0);
    const appBreakout14 = appGroups.filter((g) => g.spec.breakout === '1:4').reduce((n, g) => n + g.breakouts, 0);
    const appBreakout12 = appGroups.filter((g) => g.spec.breakout === '1:2').reduce((n, g) => n + g.breakouts, 0);
    const app100Ports = appGroups.filter((g) => g.spec.speed === 100).reduce((n, g) => n + g.ports, 0);
    const app200Ports = appGroups.filter((g) => g.spec.speed === 200).reduce((n, g) => n + g.ports, 0);
    const tenantNodes = networkType === 'ib' ? 32 : 64;
    const tenants = ceilDiv(nodes, tenantNodes);
    const controlNodes = 5 * tenants + 8;
    // Project management template: two 400G ports per control node. It makes the
    // explicitly requested (2*controlNodes + app400Ports) capacity rule internally
    // consistent; Appendix E's alternative 2 BCM + 2 Slurm + optional 3 K8s roles
    // are not silently substituted for the正文 five-node tenant rule.
    const requiredCpPorts = 2 * controlNodes + appLeaf400;
    const cpLeafRequired = ceilDiv(requiredCpPorts, 120);
    const autoControlLeaf = 4;
    const cpLeaf = Math.max(autoControlLeaf, cpLeafRequired);
    const cpCapacity = cpLeaf * 120;
    const cpUplinks = cpLeaf * 4;
    const cpSpine = three ? 4 : 0;
    const cpSpineCore = three ? cpSpine * 2 : 0;
    if (three) warnings.push('Control Spine 数量为 RD 的四独立 Core Group 架构约束；每根 Control Spine 2 条 Spine-Core 链路是项目假设，需结合对应图形深化。');
    const cpLinks = requiredCpPorts + cpUplinks + cpSpineCore;
    const cpBreakouts = appBreakout14 + appBreakout12;

    const cv = {
      tier: arch.convergedTier, su: arch.su, blocks, groups,
      publicDesignPoint: arch.convergedPublicPoint,
      ciLeaf, ciSpine, ciCore, autoCiCore: ciCore, ciTrayLeaf, ciLeafSpine, ciSpineCore, ciLinks,
      hpsQty, hpsSpec, hpsServerPorts, hpsLeafPorts, hpsBreakouts,
      hpsMinLeaf, hpsMinLeafTag: networkType === 'roce' ? 'assumption' : 'doc',
      hpsMinLeafSource: networkType === 'roce' ? 'project rule ceil(nodes/128), not a verbatim Table 7/9 row' : 'IB RD Table 7 / minimum four in Two-Tier',
      autoHpsLeaf: hasHps ? hpsMinLeaf : 0, hpsLeafRequired, hpsLeaf, hpsCapacity,
      hpsUplinkFactor: three ? (networkType === 'ib' ? null : 48) : 64,
      hpsDocMaxLeafSpine, hpsUplinks, hpsSpine, hpsCore, hpsSpineCore, hpsLinks,
      hpsSpineTag: three && (networkType === 'roce' || !arch.convergedPublicPoint) ? 'assumption' : 'doc',
      hpsSpineCoreTag: three && (networkType === 'roce' || !arch.convergedPublicPoint) ? 'assumption' : 'doc',
      tenantNodes, tenants, controlNodes,
      managementPolicy: `正文规则：每 ${tenantNodes} HGX 节点一个 tenant，5 节点/tenant + 8 provider；不另行套用 Appendix E 的 2+2+optional 3 角色组合`,
      appGroups, appQty, appSpec: appGroups[0] ? appGroups[0].spec : PORT_FORMS['200Gx2'], appPorts, appLeaf400,
      appBreakouts: cpBreakouts, appBreakout14, appBreakout12, app100Ports, app200Ports,
      autoControlLeaf, cpLeafRequired, cpLeaf, cpSpine, cpLinks, cpBreakouts, cpSpineCore,
      requiredCpPorts, cpCapacity, cpUplinks,
      cpUtilization: requiredCpPorts / cpCapacity,
      hpsUtilization: hpsCapacity ? hpsLeafPorts / hpsCapacity : 0,
      border: { lease: 2, internet: 2, firewall: 2, groups: 2, uplinksPerGroup: 16 },
      totalLinks: ciLinks + hpsLinks + cpLinks,
      switchCount: ciLeaf + ciSpine + ciCore + hpsLeaf + hpsSpine + cpLeaf + cpSpine,
      warnings, reviewRequired: !arch.convergedPublicPoint
    };
    buildB300ConvergedOpticalModel({ arch, converged: cv });
    cv.capacityIssues = cv.opticalCageChecks.filter((check) => !check.valid && check.used > 0)
      .map((check) => `${check.deviceLabel}: ${check.used}/${check.capacity} cages`);
    if (cv.capacityIssues.length) {
      warnings.push(`当前用户端口规模超过规划介质的物理笼位容量：${cv.capacityIssues.join('；')}。未静默修改用户HPS/服务器采购量，需扩展Fabric并由NVIDIA复核。`);
      cv.reviewRequired = true;
    }
    cv.optics = cv.ciOptics + cv.hpsOptics + cv.cpOptics;
    return cv;
  }

  function buildB300ConvergedOpticalModel(result) {
    const cv = result.converged;
    const a = result.arch;
    const three = a.convergedTier === 'three';
    const endpoint = BASE.helpers.opticalEndpoint;
    const segments = { ci: [], hps: [], control: [], border: [] };
    const add = (domain, options) => {
      const row = endpoint(Object.assign({ domain, logicalRateGbps: 400 }, options));
      segments[domain].push(row);
      return row;
    };
    add('ci', { segment: 'node-leaf', endpoint: 'node', deviceKey: 'ci-node', deviceLabel: 'HGX B300 BF3240', interface: 'QSFP112', devices: a.servers, links: cv.ciTrayLeaf, dual: false });
    add('ci', { segment: 'node-leaf', endpoint: 'leaf-downlink', deviceKey: 'ciLeaf', deviceLabel: 'CI Leaf', devices: cv.ciLeaf, links: cv.ciTrayLeaf });
    add('ci', { segment: 'leaf-spine', endpoint: 'leaf-uplink', deviceKey: 'ciLeaf', deviceLabel: 'CI Leaf', devices: cv.ciLeaf, links: cv.ciLeafSpine });
    add('ci', { segment: 'leaf-spine', endpoint: 'spine-downlink', deviceKey: 'ciSpine', deviceLabel: 'CI/Shared Spine', devices: cv.ciSpine, links: cv.ciLeafSpine });
    if (three) {
      add('ci', { segment: 'spine-core', endpoint: 'spine-uplink', deviceKey: 'ciSpine', deviceLabel: 'CI Spine', devices: cv.ciSpine, links: cv.ciSpineCore });
      add('ci', { segment: 'spine-core', endpoint: 'core-downlink', deviceKey: 'commonCore', deviceLabel: 'Shared Common Core', devices: cv.ciCore, links: cv.ciSpineCore });
    }
    add('hps', { segment: 'server-leaf', endpoint: 'server', deviceKey: 'hps-server', deviceLabel: 'Configured HPS server', devices: cv.hpsQty, links: cv.hpsServerPorts, dual: false, logicalRateGbps: cv.hpsSpec.speed });
    add('hps', { segment: 'server-leaf', endpoint: 'leaf-downlink', deviceKey: 'hpsLeaf', deviceLabel: 'HPS Leaf', devices: cv.hpsLeaf, links: cv.hpsLeafPorts });
    add('hps', { segment: 'leaf-fabric', endpoint: 'leaf-uplink', deviceKey: 'hpsLeaf', deviceLabel: 'HPS Leaf', devices: cv.hpsLeaf, links: cv.hpsUplinks });
    add('hps', { segment: 'leaf-fabric', endpoint: 'fabric-downlink', deviceKey: three ? 'hpsSpine' : 'ciSpine', deviceLabel: three ? 'HPS Spine' : 'CI/Shared Spine', devices: three ? cv.hpsSpine : cv.ciSpine, links: cv.hpsUplinks });
    if (three) {
      add('hps', { segment: 'spine-core', endpoint: 'spine-uplink', deviceKey: 'hpsSpine', deviceLabel: 'HPS Spine', devices: cv.hpsSpine, links: cv.hpsSpineCore });
      add('hps', { segment: 'spine-core', endpoint: 'core-downlink', deviceKey: 'commonCore', deviceLabel: 'Shared Common Core', devices: cv.ciCore, links: cv.hpsSpineCore });
    }
    if (cv.controlNodes) add('control', { segment: 'server-leaf', endpoint: 'control-node', deviceKey: 'control-node', deviceLabel: 'B300正文策略控制节点（2×400G项目模板）', devices: cv.controlNodes, links: cv.controlNodes * 2, dual: false, logicalRateGbps: 400 });
    [100, 200].forEach((speed) => {
      const matching = cv.appGroups.filter((g) => g.spec.speed === speed);
      add('control', { segment: 'server-leaf', endpoint: `server-${speed}G`, deviceKey: `app-server-${speed}`, deviceLabel: `Configured ordinary server ${speed}G`, devices: matching.reduce((n, g) => n + g.qty, 0), links: matching.reduce((n, g) => n + g.ports, 0), dual: false, logicalRateGbps: speed });
    });
    add('control', { segment: 'server-leaf', endpoint: 'leaf-downlink', deviceKey: 'controlLeaf', deviceLabel: 'Control Leaf', devices: cv.cpLeaf, links: cv.requiredCpPorts });
    add('control', { segment: 'leaf-fabric', endpoint: 'leaf-uplink', deviceKey: 'controlLeaf', deviceLabel: 'Control Leaf', devices: cv.cpLeaf, links: cv.cpUplinks });
    add('control', { segment: 'leaf-fabric', endpoint: 'fabric-downlink', deviceKey: three ? 'controlSpine' : 'ciSpine', deviceLabel: three ? 'Control Spine' : 'CI/Shared Spine', devices: three ? cv.cpSpine : cv.ciSpine, links: cv.cpUplinks });
    if (three) {
      add('control', { segment: 'spine-core', endpoint: 'spine-uplink', deviceKey: 'controlSpine', deviceLabel: 'Control Spine', devices: cv.cpSpine, links: cv.cpSpineCore });
      add('control', { segment: 'spine-core', endpoint: 'core-downlink', deviceKey: 'commonCore', deviceLabel: 'Shared Common Core', devices: cv.ciCore, links: cv.cpSpineCore });
    }
    add('border', { segment: 'border-fabric-lease', endpoint: 'border-leaf', deviceKey: 'borderLeaseLeaf', deviceLabel: 'Leased-line Border SN5610', devices: 2, links: 16 });
    add('border', { segment: 'border-fabric-internet', endpoint: 'border-leaf', deviceKey: 'borderInternetLeaf', deviceLabel: 'Internet Border SN4700 QSFP-DD', devices: 2, links: 16, dual: false, interface: 'QSFP-DD' });
    add('border', { segment: 'border-fabric', endpoint: 'fabric', deviceKey: three ? 'commonCore' : 'ciSpine', deviceLabel: three ? 'Shared Common Core' : 'CI/Shared Spine', devices: three ? cv.ciCore : cv.ciSpine, links: 32 });

    const switchEndpoints = new Set(['ciLeaf', 'ciSpine', 'hpsLeaf', 'hpsSpine', 'controlLeaf', 'controlSpine', 'commonCore', 'borderLeaseLeaf', 'borderInternetLeaf']);
    const checks = new Map();
    Object.values(segments).flat().forEach((row) => {
      if (!switchEndpoints.has(row.deviceKey)) return;
      if (!checks.has(row.deviceKey)) checks.set(row.deviceKey, { deviceKey: row.deviceKey, deviceLabel: row.deviceLabel, devices: row.devices, capacity: row.deviceKey === 'borderInternetLeaf' ? 32 : 64, endpoints: [] });
      checks.get(row.deviceKey).endpoints.push(row);
    });
    const cageChecks = Array.from(checks.values()).map((check) => {
      const used = check.endpoints.reduce((sum, row) => sum + (row.cagesPerDevice || 0), 0);
      return Object.assign(check, { used, valid: used === 0 || (check.devices > 0 && used <= check.capacity), unit: 'physical cages per device' });
    });
    const totals = Object.fromEntries(Object.entries(segments).map(([key, rows]) => [key, rows.reduce((sum, row) => sum + row.modules, 0)]));
    cv.opticalModel = { mediaPlan: BASE.helpers.CONVERGED_MEDIA_PLAN, segments, cageChecks, totals };
    cv.ciOptics = totals.ci;
    cv.hpsOptics = totals.hps;
    cv.cpOptics = totals.control;
    cv.borderOptics = totals.border;
    cv.opticalCageChecks = cageChecks;
    cv.opticalUnresolvedEndpoints = Object.values(segments).flat().filter((row) => row.unresolved).map((row) => `${row.domain}:${row.segment}:${row.endpoint}`);
    return cv.opticalModel;
  }

  function convergedOpticalItems(result, domain) {
    const model = result.converged.opticalModel;
    if (!model || !model.segments[domain]) return [];
    const category = { ci: 'N2', hps: 'N3', control: 'N4', border: 'N6' }[domain];
    return model.segments[domain].filter((row) => row.modules > 0).map((row) => {
      const rate = row.logicalRateGbps;
      const modelName = row.dual
        ? `800G双通道OSFP（2×400G，${domain} · ${row.segment} · ${row.deviceLabel}）`
        : `${rate}G 单通道${row.interface ? ` ${row.interface}` : ''}光模块（${domain} · ${row.segment} · ${row.deviceLabel}）`;
      const formula = row.dual ? `${row.devices} × ceil(${row.links} / ${row.devices} / 2) = ${row.modules}` : `${row.links} × 1 = ${row.modules}`;
      const lineSpec = {
        kind: 'transceiver', domain, segment: row.segment, endpoint: row.endpoint,
        device: row.deviceLabel, deviceKey: row.deviceKey, deviceCount: row.devices,
        segmentLinks: row.links, nativeLinks: row.links, logicalRateGbps: rate,
        moduleRateGbps: row.moduleRateGbps, linksPerModule: row.linksPerModule,
        modules: row.modules, cages: row.cages, cagesPerDevice: row.cagesPerDevice,
        calculation: formula, interface: row.interface || 'OSFP', source: 'B300-project-media-plan'
      };
      return makeItem(category, modelName,
        `${row.deviceLabel}；${row.segment}/${row.endpoint}；每端逐设备取整。规划介质配比，不是 RD 唯一 OPN/采购清单。`,
        row.modules, '个', formula, 'assumption', EN(modelName, 'Project media choice; per-device rounding; not a unique RD OPN.', formula, 'pcs'), lineSpec);
    });
  }

  function oobNetwork(arch, networkType) {
    const nodes = arch.servers;
    const rows = ceilDiv(nodes, networkType === 'roce' ? 64 : 288);
    const computeLeaf = networkType === 'roce' ? 3 * rows : 0;
    const fabricMgmtLeaf = networkType === 'roce' ? 2 * rows : 0;
    const leafTotal = networkType === 'roce' ? computeLeaf + fabricMgmtLeaf : 12 * rows;
    const three = networkType === 'roce' ? nodes > 2048 : arch.computeTier === 'three';
    // Figures are samples, not a complete BOM. This explicitly conservative
    // capacity plan uses two 100G links per leaf and at most 256 such links per
    // SN5610 spine; it must not be represented as a figure transcription.
    const links100 = 2 * leafTotal;
    const oobSpine = Math.max(2, 2 * ceilDiv(links100, 512));
    const oobCore = three ? 4 : 0;
    const links400 = three ? 2 * oobSpine : 0;
    const rowNodes = networkType === 'roce' ? 64 : 288;
    const warnings = [`OOB Spine/Core 的 ${oobSpine}/${oobCore} 台及两端光学按 2×100G/Leaf、最多256×100G/Spine 的HA容量模板化简，均为 assumption，不是 ${networkType === 'roce' ? 'Figures 18/19' : 'Figures 24/25/26'} 的完整采购抄表；PDU/CDU/电源管理端口保持 N 未知，需深化。`];
    if (nodes % rowNodes) warnings.push(`末尾一组仅 ${nodes % rowNodes} / ${rowNodes} 节点，当前按一整组配置 OOB 管理 Leaf 是项目容量估算，不是 RD 表格原值。`);
    return {
      mode: networkType, tier: three ? 'three' : 'two', rows, oobSU: rows,
      oobRowSize: networkType === 'roce' ? 64 : 288,
      computeLeaf, fabricMgmtLeaf, suMgmtLeaf: leafTotal, leafTotal,
      inRackTor: 0, coreLeaf: 0, corePodLeaf: 0, oobForOobLeaf: 0,
      perSuSpine: 0, otherSpine: oobSpine, oobSpine, oobCore,
      corePosition: networkType === 'roce' && three ? 32 : null,
      oobBorderLeaf: 2, oobForOob: 0, firewall: 0, rackPdu: null,
      links100, optics100: links100 * 2, links400, optics400: links400 * 2,
      oobForOobOptics: 0, inRackDac: 0,
      switchCount: leafTotal + oobSpine + oobCore + 2,
      warnings
    };
  }

  function addOptic(items, category, model, description, qty, basis, tag, lineSpec) {
    items.push(makeItem(category, model, description, qty, '个', basis, tag,
      EN(model, description, basis, 'pcs'), lineSpec));
  }

  function buildBom(result, input, networkType) {
    const a = result.arch, c = result.compute, cv = result.converged, o = result.oob;
    const items = [];
    const add = (category, item) => items.push(Object.assign({ category }, item));
    const sourceTag = a.publicDesignPoint ? 'doc' : 'assumption';
    const convergedTag = cv.publicDesignPoint ? 'doc' : 'assumption';

    add('S1', makeItem('S1', 'NVIDIA HGX B300 NVL8 计算节点',
      '每节点 8×B300 GPU、8×CX-8；所有数量由节点推导，不从机柜或 GB300 tray 乘数推导。',
      a.servers, '台', `用户输入 ${fmt(a.requestedServers)} 节点；设计规模 ${fmt(a.servers)} 节点 × 8 GPU = ${fmt(a.gpus)} GPU`, 'input',
      EN('NVIDIA HGX B300 NVL8 Compute Node', 'Eight B300 GPUs and eight CX-8 adapters per node; node-based, never rack-derived.', `${a.servers} nodes × 8 GPUs`, 'servers')));
    if (cv.hpsQty > 0) add('S2', makeItem('S2', `HPS 服务器（${cv.hpsSpec.label}）`, `每台 ${cv.hpsSpec.label}；用户实际配置`, cv.hpsQty, '台', `输入 ${cv.hpsQty} 台`, 'input'));
    cv.appGroups.forEach((g) => {
      if (!g.qty) return;
      add('S3', makeItem('S3', `普通服务器（${g.spec.label}）`, `独立追加在正文控制节点之外；Leaf 侧 ${g.leaf400} 个400G等效端口`, g.qty, '台', `输入 ${g.qty} 台 · ${g.spec.label}`, 'input'));
    });
    if (cv.controlNodes) add('S3', makeItem('S3', '控制面 / Provider 管理节点（正文策略）',
      `${cv.tenants} tenants × 5 + 8 provider；角色与2×400G端口模板为项目口径，不与Appendix E角色清单混用。`,
      cv.controlNodes, '台', `ceil(${a.servers}/${cv.tenantNodes}) = ${cv.tenants}；5×${cv.tenants}+8 = ${cv.controlNodes}`, 'derived'));
    if (cv.hpsQty > 0) add('S4', makeItem('S4', `HPS 服务器 ${cv.hpsSpec.speed}G 端口`, `每台 ${cv.hpsSpec.label}`, cv.hpsServerPorts, '端口', `${cv.hpsSpec.ports} × ${cv.hpsQty}`, 'input'));
    if (cv.app100Ports) add('S4', makeItem('S4', '普通服务器 100G 端口', '按独立服务器组汇总', cv.app100Ports, '端口', '输入端口形态', 'input'));
    if (cv.app200Ports) add('S4', makeItem('S4', '普通服务器 200G 端口', '按独立服务器组汇总', cv.app200Ports, '端口', '输入端口形态', 'input'));

    const computeModel = networkType === 'ib' ? `NVIDIA Quantum-3 ${c.switchModel}` : `NVIDIA Spectrum ${c.switchModel}`;
    const table = networkType === 'ib'
      ? (a.computeTier === 'two' ? 'Table 2 (800G prose; 400G header discrepancy retained)' : 'Tables 2/3')
      : a.computeTier === 'three' ? 'Table 4 / Appendix F' : a.railGrouping === 'isolated' ? (a.plane === 'dual' ? 'Table 12' : 'Table 13') : (a.plane === 'dual' ? 'Table 2' : 'Table 3');
    add('N1', makeItem('N1', `${computeModel} 计算 Leaf`, networkType === 'ib' ? '144×800G / 72 OSFP cages；风冷AC Q3400-RA或DC Q3401-RD按输入' : 'Spectrum-4 计算 Leaf；按节点SU计数', c.leaves, '台', `${table}：${c.leaves}（${a.servers} 节点 / ${a.su} SU）`, sourceTag));
    add('N1', makeItem('N1', `${computeModel} 计算 Spine`, networkType === 'ib' ? 'Q3400-RA / Q3401-RD' : 'Spectrum-4 计算 Spine', c.spines, '台', `${table} / project rule：${c.spines}`, sourceTag));
    if (networkType === 'ib' && c.cores) add('N1', makeItem('N1', `${computeModel} 计算 Core`, '三层 Quantum-3 Core', c.cores, '台', `${table}：4 × ${a.su} SU = ${c.cores}`, sourceTag));
    if (networkType === 'roce' && c.superspines) add('N1', makeItem('N1', `${computeModel} 计算 SuperSpine`, 'Three-Tier SuperSpine', c.superspines, '台', `Table 4：8 × ${a.su} SU = ${c.superspines}`, sourceTag));

    if (input.includeOptics) {
      const hostName = networkType === 'ib'
        ? '980-9IAU0-00XM00 / 1.6T 2×DR4 OSFP（CX-8 RHS 节点侧）'
        : `800G OSFP（HGX B300 CX-8 节点侧；${a.plane === 'quad' ? '4×200G' : '2×400G'}）`;
      const hostDesc = networkType === 'ib'
        ? 'Table 10 选定 DR4：twin-port 1600Gbps, 2×MPO(APC), SMF, RHS；每个 CX-8 独占一只，绝不按800G单端口或跨HCA减半。'
        : 'RD 第112页/光学附录所述形体可配置；官方RoCE文本没有唯一SKU/OPN，本行只表达800G DR4规格族和拓扑端点数，最终OPN/形体由AVL确认。';
      addOptic(items, 'N1', hostName, hostDesc, c.hostOptics, `8 × ${a.servers} 节点 = ${c.hostOptics}；host 与 switch 分列`, networkType === 'ib' ? 'doc' : 'derived', {
        kind: 'transceiver', domain: 'compute', segment: 'node-leaf', endpoint: 'compute-node', device: 'HGX B300 / CX-8', deviceCount: a.servers,
        segmentLinks: c.nativeNodeLeafLinks, nativeLinks: c.nativeNodeLeafLinks, equivalentLinks: c.trayLeafLinks,
        opn: networkType === 'ib' ? '980-9IAU0-00XM00' : null, mfgModel: networkType === 'ib' ? 'NVIDIA twin-port 2xDR4, RHS' : null,
        moduleRateGbps: networkType === 'ib' ? 1600 : 800, logicalRateGbps: c.logicalRateGbps,
        linksPerModule: c.linksPerModule, modules: c.hostOptics, calculation: `8 × ${a.servers} = ${c.hostOptics}`
      });
      const switchOptic = (segment, endpoint, qty, label, devices, nativeLinks) => {
        if (!qty) return;
        const formula = `${devices} × ceil(${nativeLinks} / ${devices} / ${c.linksPerModule}) = ${qty}`;
        const name = networkType === 'ib'
          ? `980-9IAH1-00XM00 / 1.6T 2×DR4 OSFP（${computeModel} IHS ${label}）`
          : `800G OSFP（${computeModel} ${label}；${a.plane === 'quad' ? '4×200G' : '2×400G'}）`;
        const description = networkType === 'ib'
          ? 'Table 10 twin-port 1600Gbps OSFP, IHS；每台独立向上取整，不能套用节点侧RHS。AVL仍需最终确认。'
          : '交换侧逐设备取整；RoCE RD 未给唯一收发器SKU/OPN，形体可配，不能引用GB300模块当作B300指定OPN。';
        addOptic(items, 'N1', name, description, qty, formula, networkType === 'ib' ? 'doc' : 'derived', {
          kind: 'transceiver', domain: 'compute', segment, endpoint, device: computeModel, deviceCount: devices,
          segmentLinks: nativeLinks, nativeLinks, equivalentLinks: segment === 'node-leaf' ? c.trayLeafLinks : segment === 'leaf-spine' ? c.leafSpineLinks : c.spineSuperLinks,
          opn: networkType === 'ib' ? '980-9IAH1-00XM00' : null, mfgModel: networkType === 'ib' ? 'NVIDIA twin-port 2xDR4, IHS' : null,
          moduleRateGbps: networkType === 'ib' ? 1600 : 800, logicalRateGbps: c.logicalRateGbps,
          linksPerModule: c.linksPerModule, modules: qty, calculation: formula
        });
      };
      switchOptic('node-leaf', 'leaf-downlink', c.leafDownOptics, 'Node-Leaf Leaf侧', c.leaves, c.nativeNodeLeafLinks);
      switchOptic('leaf-spine', 'leaf-uplink', c.leafUpOptics, 'Leaf-Spine Leaf侧', c.leaves, c.nativeLeafSpineLinks);
      switchOptic('leaf-spine', 'spine-downlink', c.spineOptics, 'Leaf-Spine Spine侧', c.spines, c.nativeLeafSpineLinks);
      if (networkType === 'ib') {
        switchOptic('spine-core', 'spine-uplink', c.spineUpOptics, 'Spine-Core Spine侧', c.spines, c.nativeSpineSuperLinks);
        switchOptic('spine-core', 'core-downlink', c.coreOptics, 'Spine-Core Core侧', c.cores, c.nativeSpineSuperLinks);
      } else {
        switchOptic('spine-superspine', 'spine-uplink', c.spineUpOptics, 'Spine-SuperSpine Spine侧', c.spines, c.nativeSpineSuperLinks);
        switchOptic('spine-superspine', 'superspine-downlink', c.superSpineOptics, 'Spine-SuperSpine SuperSpine侧', c.superspines, c.nativeSpineSuperLinks);
      }
    }

    if (input.includeCabling) {
      if (networkType === 'ib') {
        add('N1', makeItem('N1', 'MPO-12/APC SMF（800G计算链路，规划长度待定）', '每条800G逻辑链路段计一次，不按模块端点翻倍；RD没有完整OPN/长度采购表，最终AVL和路由复核。', c.nativeTotalLinks, '条', `${c.nativeTotalLinks} 条原生800G链路；project cable plan / assumption`, 'assumption'));
        add('N1', Object.assign(makeItem('N1', `${computeModel} 电源线（项目估算）`, '按8根/台估算；Q3400-RA风冷AC/Q3401-RD DC的实际电源附件须按选型复核。', c.switchCount * 8, '条', `8 × ${c.switchCount}；assumption`, 'assumption'), { typeKey: 'power' }));
      } else {
        const nodeEq = c.trayLeafLinks;
        const direct = a.plane === 'quad' && input.shuffleMode === 'direct';
        const fabricEq = c.leafSpineLinks + c.spineSuperLinks;
        const regular = a.plane === 'dual' ? c.nativeTotalLinks : fabricEq + (direct ? 0 : input.shuffleMode === 'box' ? 2 * nodeEq : nodeEq);
        add('N1', makeItem('N1', 'MPO-12/APC SMF（RoCE计算网常规段，规划）',
          `Quad 以400G等效MPO段表示（两条200G native lane不在此双计）；${a.plane === 'quad' ? `${input.shuffleMode} 的节点侧另见Shuffle行。` : 'Dual按400G native链路。'}${c.leafSpineShuffleRequired ? ' 本规模还需Leaf-Spine Shuffle，附加结构须深化，不能只靠Node-Leaf Shuffle。' : ''} 无统一OPN/长度，须AVL复核。`,
          regular, '条', `Regular segments=${regular}；物理线缆项为规划假设，不是RD完整采购清单`, 'assumption'));
        if (a.plane === 'quad') {
          if (input.shuffleMode === 'box') add('N1', makeItem('N1', 'Shuffle Box（8 cassette）', '每SU 8台；供应商实现和线缆由AVL确认', 8 * a.su, '个', `8 × ${a.su} SU（RD Shuffling Layer）`, 'doc'));
          else add('N1', makeItem('N1', input.shuffleMode === 'direct' ? '2×2 Direct Multifiber Shuffle Assembly' : 'Multifiber Shuffle Assembly（Intra/Inter）', '每条CX-8 rail一只2×2 assembly的规划计数；总成定义、长度和端接须供应商复核', 8 * a.servers, '条', `节点对×8 rails×2 blocks，折合 8 × ${a.servers}；采购结构为规划假设`, 'assumption'));
          if (c.leafSpineShuffleRequired) add('N1', makeItem('N1', 'Leaf-Spine Shuffle 配线/组件（深化待定）', 'Two-Tier Quad在≥2,048节点时的额外Leaf-Spine Shuffle；RD未给通用采购数量，不能沿用Node-Leaf或Three-Tier规则。', null, '待定', 'Table 3脚注a / Figure 8；数量、OPN、长度需专门深化', 'assumption'));
        }
      }
    }

    if (networkType === 'ib') {
      add('N1', makeItem('N1', 'NVIDIA UFM 4.5 Cyber-AI Appliance', '每cluster 2台HA；支持到41K GPU', 2, '台', 'IB RD Appendix E：2 UFM appliances per cluster', 'doc'));
      if (input.includeOptics) {
        addOptic(items, 'N1', 'MMS4X00-NM / 980-9I30G-00NM00（Q3400 FNM侧）', 'Table 11：4条FNM/XDR-Lite链路的Leaf侧IHS模块', 4, '2 UFM × 2 = 4（Table 11）', 'doc', {
          kind: 'transceiver', domain: 'ufm', segment: 'fnm', endpoint: 'leaf-fnm', device: computeModel, deviceCount: 2, segmentLinks: 4,
          opn: '980-9I30G-00NM00', mfgModel: 'MMS4X00-NM', moduleRateGbps: 800, logicalRateGbps: 400, linksPerModule: 1, modules: 4
        });
        addOptic(items, 'N1', 'MMS4X00-NS400 / 980-9I31N-00NM00 400G（UFM CX-8侧）', 'Table 11：4条FNM链路另一端RHS模块；独立物料', 4, '2 UFM × 2 = 4（Table 11）', 'doc', {
          kind: 'transceiver', domain: 'ufm', segment: 'fnm', endpoint: 'ufm-cx8', device: 'UFM Appliance', deviceCount: 2, segmentLinks: 4,
          opn: '980-9I31N-00NM00', mfgModel: 'MMS4X00-NS400', moduleRateGbps: 400, logicalRateGbps: 400, linksPerModule: 1, modules: 4
        });
        addOptic(items, 'N1', 'SFP+ 10GBASE-T（UFM N/S Control，交换侧）', '两条1GbE in-band管理链路使用交换侧10GBASE-T；不是800G业务端口或FNM光纤。', 2, 'Appendix G：2条N/S control', 'doc', {
          kind: 'transceiver', domain: 'ufm', segment: 'ns-control', endpoint: 'control-leaf-copper', device: 'Control Leaf', deviceCount: 2, segmentLinks: 2,
          moduleRateGbps: 10, logicalRateGbps: 1, linksPerModule: 1, modules: 2
        });
      }
      if (input.includeCabling) {
        add('N1', makeItem('N1', 'MPO-12/APC SMF（Leaf FNM → UFM）', '4条独立FNM光纤；不计入Compute链路总量', 4, '条', 'Appendix G：4 links；长度现场确定', 'assumption'));
        add('N1', makeItem('N1', 'Cat6A（UFM N/S Control）', '两条1G管理铜缆；不得当作800G业务链路', 2, '条', 'Appendix G', 'doc'));
        add('N1', makeItem('N1', 'Cat6A（UFM OOB + BMC）', '每台UFM Eth0+BMC共4条管理铜缆', 4, '条', 'Appendix G', 'doc'));
        add('N1', makeItem('N1', 'Cat6A（UFM DRBD / HA Sync）', '两台UFM之间10G直连管理同步，非业务800G', 1, '条', 'Appendix G', 'doc'));
      }
    }

    add('N2', makeItem('N2', 'NVIDIA Spectrum SN5610 融合 Compute In-Band Leaf', '每64节点block两台；每节点BF3240双400G下联', cv.ciLeaf, '台', `B300 nodes / 64-node blocks = ${cv.ciLeaf}`, convergedTag));
    add('N2', makeItem('N2', 'NVIDIA Spectrum SN5610 融合 Spine', 'Two-Tier共享Spine / Three-Tier独立CI Spine', cv.ciSpine, '台', `B300 ${networkType === 'roce' ? 'Page 22/24' : 'Table 5/6'} project formulas`, convergedTag));
    if (cv.ciCore) add('N2', makeItem('N2', 'NVIDIA Spectrum SN5610 Shared Common Core', 'CI/HPS/Control/Border共享实体；HPS不重复采购Core', cv.ciCore, '台', `B300 Core groups = ${cv.ciCore}`, convergedTag));
    if (input.includeOptics) convergedOpticalItems(result, 'ci').forEach((item) => items.push(item));
    if (input.includeCabling) add('N2', makeItem('N2', 'MPO-12 单模主干 / QSFP112 跳线（CI，规划）', '每条400G链路段一次；长度/分支/OPN由AVL和现场路由闭合', cv.ciLinks, '条', `${cv.ciLinks} logical 400G links；assumption`, 'assumption'));

    if (cv.hpsLeaf) {
      add('N3', makeItem('N3', 'NVIDIA Spectrum SN5610 HPS Leaf', '64×400G下联；doc minimum仅为达到吞吐目标的网络尺寸，不是用户采购HPS服务器/交换机的强制义务；actual=0时不生成HPS网。', cv.hpsLeaf, '台', `有HPS配置时 max(${networkType === 'roce' ? '项目规划' : 'RD目标'}最小 ${cv.hpsMinLeaf}, ceil(${cv.hpsLeafPorts}/64)=${cv.hpsLeafRequired}) = ${cv.hpsLeaf}`, 'derived'));
      if (cv.hpsSpine) add('N3', makeItem('N3', 'NVIDIA Spectrum SN5610 HPS Spine', '三层HPS Spine', cv.hpsSpine, '台', cv.hpsSpineTag === 'assumption' ? 'Figure 15比例项目重构，文本抽取不足以逐项证明' : 'IB Table 7', cv.hpsSpineTag));
      if (input.includeOptics) convergedOpticalItems(result, 'hps').forEach((item) => items.push(item));
      if (input.includeCabling) {
        if (cv.hpsBreakouts) add('N3', makeItem('N3', '1:2 MPO 分支（HPS 4×200G）', 'Leaf 400G→2×200G；与光纤不重复描述为交换机数量', cv.hpsBreakouts, '套', `${cv.hpsBreakouts} leaf 400G ports`, 'assumption'));
        add('N3', makeItem('N3', 'MPO-12 单模主干（HPS，规划）', '服务器-Leaf及Fabric链路；数量按逻辑段，最终长度/介质待AVL', cv.hpsLinks, '条', `${cv.hpsLeafPorts}+${cv.hpsUplinks}+${cv.hpsSpineCore}`, 'assumption'));
      }
    }

    add('N4', makeItem('N4', 'NVIDIA Spectrum SN5610 Control Leaf', '正文控制节点与额外appServerGroups相加；基础HA两对至少4台', cv.cpLeaf, '台', `max(4, ceil((2×${cv.controlNodes}+${cv.appLeaf400})/120)=${cv.cpLeafRequired}) = ${cv.cpLeaf}`, 'derived'));
    if (cv.cpSpine) add('N4', makeItem('N4', 'Control / Data Lake Spine', '三层四独立Core Group对应4台', cv.cpSpine, '台', 'RD control fabric architecture', convergedTag));
    if (input.includeOptics) convergedOpticalItems(result, 'control').forEach((item) => items.push(item));
    if (input.includeCabling) {
      if (cv.appBreakout14) add('N4', makeItem('N4', '1:4 MPO 分支（普通服务器100G）', '按400G Leaf端口', cv.appBreakout14, '套', `${cv.appBreakout14} ports`, 'assumption'));
      if (cv.appBreakout12) add('N4', makeItem('N4', '1:2 MPO 分支（普通服务器200G）', '按400G Leaf端口', cv.appBreakout12, '套', `${cv.appBreakout12} ports`, 'assumption'));
      add('N4', makeItem('N4', 'MPO-12 主干（Control，规划）', '控制/普通服务器下联及上联逻辑段；实际分支套件是否含跳线需供应商明确', cv.cpLinks, '条', `${cv.requiredCpPorts}+${cv.cpUplinks}+${cv.cpSpineCore}`, 'assumption'));
    }

    if (networkType === 'roce') {
      add('N5', makeItem('N5', 'NVIDIA SN2201（每64节点 Compute OOB Leaf）', '每行3台；行按64个HGX节点而非机柜', o.computeLeaf, '台', `3 × ceil(${a.servers}/64) = ${o.computeLeaf}`, a.servers % 64 ? 'assumption' : 'doc'));
      add('N5', makeItem('N5', 'NVIDIA SN2201（每64节点 Fabric管理 Leaf）', '每行2台，管理Compute/Converged交换机；不是每机柜2台TOR', o.fabricMgmtLeaf, '台', `2 × ${o.rows} rows`, a.servers % 64 ? 'assumption' : 'doc'));
    } else {
      add('N5', makeItem('N5', 'NVIDIA SN2201（每288节点12台 OOB Leaf）', '每288个HGX节点12台；不使用GB300每rack 2 TOR', o.leafTotal, '台', `12 × ceil(${a.servers}/288) = ${o.leafTotal}${a.servers % 288 ? '；末尾部分组按整组规划，非RD原值' : ''}`, a.servers % 288 ? 'assumption' : 'doc'));
    }
    add('N5', makeItem('N5', 'NVIDIA SN5610 OOB Spine', '简化容量HA规划；完整数量/端口须参照对应Figures深化', o.oobSpine, '台', `assumption：100G总链路 ${o.links100}；不是样例图抄表`, 'assumption'));
    if (o.oobCore) add('N5', makeItem('N5', 'NVIDIA SN5610 OOB Core', '三层核心项目假设；pos32仅为视图位置，不是设备数', o.oobCore, '台', 'assumption：4 disconnected planning cores', 'assumption'));
    add('N5', makeItem('N5', 'NVIDIA SN4700 OOB Border Leaf', '项目HA边界对，RD未规定唯一采购数量', o.oobBorderLeaf, '台', 'assumption', 'assumption'));
    if (input.includeOptics) {
      if (o.optics100) addOptic(items, 'N5', '100G 光模块（OOB Leaf-Spine，两端合计）', '规划100G链路双端；DR4→DR1分支与实际笼位需深化', o.optics100, `${o.links100} links × 2 ends`, 'assumption', {
        kind: 'transceiver', domain: 'oob', segment: 'leaf-spine-100g', endpoint: 'both-ends', device: 'OOB Leaf + SN5610 Spine', segmentLinks: o.links100, moduleRateGbps: 100, logicalRateGbps: 100, linksPerModule: 1, modules: o.optics100
      });
      if (o.optics400) addOptic(items, 'N5', '400G 光模块（OOB Spine-Core，两端合计）', '规划400G链路双端；速率/分支/收发器均待AVL', o.optics400, `${o.links400} links × 2 ends`, 'assumption', {
        kind: 'transceiver', domain: 'oob', segment: 'fabric-400g', endpoint: 'both-ends', device: 'OOB Spine + Core', segmentLinks: o.links400, moduleRateGbps: 400, logicalRateGbps: 400, linksPerModule: 1, modules: o.optics400
      });
    }
    if (input.includeCabling) add('N5', makeItem('N5', 'Cat6A 管理铜缆（规划）', 'GPU节点按2个管理口，其他管理和网络设备按1口估算；PDU/CDU保持N未知，不含800G业务流量', 2 * a.servers + cv.controlNodes + 2 * cv.hpsQty + cv.appQty + c.switchCount + cv.switchCount + o.switchCount, '条', '2×GPU nodes + control +2×HPS + app + network devices；assumption', 'assumption'));

    add('N6', makeItem('N6', 'Border Leaf - 专线（SN5610，项目HA对）', 'RD出口由NCP选型', 2, '台', 'assumption', 'assumption'));
    add('N6', makeItem('N6', 'Border Leaf - Internet（SN4700，项目HA对）', 'RD出口由NCP选型', 2, '台', 'assumption', 'assumption'));
    if (input.includeOptics) convergedOpticalItems(result, 'border').forEach((item) => items.push(item));
    if (input.includeCabling) add('N6', makeItem('N6', 'MPO-12（Border Leaf-Spine，规划）', '2组×16条400G；项目假设，不是RD固定出口配比', 32, '条', '2 groups ×16', 'assumption'));

    if (input.includeSoftware) {
      ['NVIDIA AI Enterprise', 'NVIDIA NVEX 企业支持', 'NVIS 部署与验收服务', 'NVIDIA Mission Control / 网络管理软件'].forEach((name) => add('N7', makeItem('N7', name, '商务/订阅项，需NVIDIA确认', 1, '批', 'optional commercial scope', 'optional')));
    }
    add('N8', makeItem('N8', 'HPS 存储节点 / 阵列', '存储伙伴选型，不等同用户HPS服务器数量', null, '待定', 'HPS partner design', 'tbd'));
    add('N8', makeItem('N8', 'PDU / CDU / 电源与基础设施管理端口', '数量保持N未知，纳入后续设施与OOB深化', null, '待定', 'Figures are samples; facility inputs required', 'tbd'));
    add('N8', makeItem('N8', 'B300 机柜落位 / Rack Layout', '本次范围外；arch.racks仅参考估算，不生成GB300 rack adapter或每rack 2 TOR', null, '待定', 'Out of scope', 'tbd'));

    const categories = BASE.helpers.categories.map((category) => Object.assign({}, category));
    if (networkType === 'ib') {
      const n1 = categories.find((category) => category.id === 'N1');
      n1.name = 'N1 · Quantum-3 InfiniBand 计算网络';
      n1.nameEn = 'N1 · Quantum-3 InfiniBand Compute Fabric';
    }
    const groups = categories.map((category) => Object.assign({}, category, { items: items.filter((item) => item.category === category.id) })).filter((group) => group.items.length);
    return { items, groups };
  }

  function buildStats(result) {
    const stats = BASE.helpers.buildStats(result);
    // The physical BOM rows are authoritative. This includes host/switch split,
    // OOB and all UFM optics (including the two 10GBASE-T modules), and avoids a
    // second arithmetic path drifting from the exported module rows.
    stats.totalOptics = result.input.includeOptics
      ? result.bom.items.filter((item) => item.lineSpec && item.lineSpec.kind === 'transceiver').reduce((sum, item) => sum + (Number(item.qty) || 0), 0)
      : 0;
    stats.controlNodes = result.converged.controlNodes;
    stats.serverCount = result.converged.hpsQty + result.converged.appQty + result.converged.controlNodes;
    stats.computeServers = result.arch.servers;
    stats.totalServers = stats.computeServers + stats.serverCount;
    stats.totalRacksEstimated = result.arch.racksEstimated !== false;
    return stats;
  }

  function buildNotes(result, networkType) {
    const a = result.arch, c = result.compute, cv = result.converged, o = result.oob;
    const notes = [
      { title: '节点输入（不是机柜）', body: `input.servers=${fmt(a.requestedServers)}，按${a.nodesPerSU}节点/SU得到${a.su} SU、${fmt(a.servers)}设计节点、${fmt(a.gpus)} GPU；未读取input.racks，也未调用GB300整柜算法。` },
      { title: '参考机柜估算（非RD表值）', body: `arch.racks=${fmt(a.racks)}，racksEstimated=true；${a.rackEstimateBasis}。B300机柜落位/布线不在本次范围，需OEM/设施输入。` },
      { title: '计算网原生与等效链路', body: networkType === 'roce'
        ? `RD表值 Node-Leaf / Leaf-Spine${c.spineSuperLinks ? ' / Spine-SuperSpine' : ''} = ${fmt(c.trayLeafLinks)} / ${fmt(c.leafSpineLinks)}${c.spineSuperLinks ? ` / ${fmt(c.spineSuperLinks)}` : ''} 条400G等效；实际${c.logicalRateGbps}G native总量=${fmt(c.nativeTotalLinks)}。${c.leafSpineShuffleRequired ? '本规模Two-Tier Quad还需要Leaf-Spine Shuffle；Three-Tier规则不得误用。' : ''}`
        : `采用800G native prose与CX-8/Q3400规格：Node-Leaf=${fmt(c.trayLeafLinks)}、Leaf-Spine=${fmt(c.leafSpineLinks)}${c.spineSuperLinks ? `、Spine-Core=${fmt(c.spineSuperLinks)}` : ''}。Table 2的400G header与800G prose差异保留，不静默改写来源。` },
      { title: '光学与AVL', body: networkType === 'ib' ? 'CX-8 RHS 980-9IAU0 与交换侧IHS 980-9IAH1按Table 10分列；1.6T=2×800G。线缆没有完整RD OPN/长度清单，所有cable数量均为规划段数，最终AVL/长度必须复核。' : 'RoCE只有DR4规格族和节点/交换端拓扑推导；无官方唯一SKU/OPN，形体按第112页配置结论由AVL复核。主机8只/节点，交换侧按2×400G或4×200G逐设备取整。' },
      { title: 'HPS 采购语义', body: `${networkType === 'roce' ? '项目' : 'RD'} Min HPS Leaf=${fmt(cv.hpsMinLeaf)}是满足目标带宽的网络建议，不是用户购买服务器/交换机的强制义务；${networkType === 'roce' ? 'RoCE该Min值按任务指定的ceil(nodes/128)项目规则，不冒充Table 7/9逐行原值。' : ''}actual HPS=0时不生成HPS交换机/光学。当前用户HPS=${fmt(cv.hpsQty)}，实际HPS Leaf=${fmt(cv.hpsLeaf)}。${networkType === 'ib' && cv.tier === 'three' ? ' Table 7 的Leaf-Spine/Spine-Core按整表总数18×SU、16×SU命中648/576或1296/1152；原“Max links per leaf”等列名易误读，648不是单台Leaf的物理端口数。' : ''}` },
      { title: '控制节点策略与取整', body: `${cv.managementPolicy}。 tenants=ceil(${fmt(a.servers)}/${cv.tenantNodes})=${cv.tenants}，controlNodes=5×${cv.tenants}+8=${cv.controlNodes}；ceil小规模整数化属于本引擎项目规则。每控制节点2×400G端口模板也是项目假设，普通服务器组另外追加。` },
      { title: 'OOB 范围', body: `${networkType === 'roce' ? `64节点/row，共${o.rows} rows，3 Compute Leaf +2 Fabric管理 Leaf/row` : `每288节点12×SN2201，共${o.leafTotal}台`}。OOB Spine/Core光学简化值为assumption，${networkType === 'ib' ? 'Figures 24–26' : 'Figures 18–19'}只是样例；PDU/CDU保持N未知，绝非GB300每rack 2 TOR。` },
      { title: '范围与自定义能力', body: '不调用BOMArchitecture.apply，不承载GB300 override，不改变CustomFabric/自定义拓扑。机柜落位、PDU/CDU、精确线缆OPN/长度、OOB全端口连接表需后续设计。' }
    ];
    if (a.railGrouping === 'isolated') notes.push({ title: 'Rail-isolated 模式', body: `${a.nodesPerSU}节点/SU；相同总节点数的交换机/400G等效链路遵循Appendix F。Three-Tier Figure 32的16K说明与正文8K上限存在冲突，已在warnings披露。` });
    return notes;
  }

  function calculate(rawInput, networkType) {
    const defaults = networkType === 'ib' ? DEFAULTS_IB : DEFAULTS;
    const rawInputObj = rawInput && typeof rawInput === 'object' ? rawInput : {};
    const inputErrors = BASE.helpers.validateServerInput(rawInputObj, HPS_FORMS, PORT_FORMS);
    if (inputErrors.length) {
      const invalidInput = Object.assign({}, defaults, rawInputObj, { platform: 'b300', networkType });
      return invalidWithErrors(inputErrors, invalidInput, networkType);
    }
    const input = normalizeInput(rawInputObj, networkType);
    const rawServers = Object.prototype.hasOwnProperty.call(rawInputObj, 'servers') ? rawInputObj.servers : defaults.servers;
    const servers = Number(rawServers);
    if (!Number.isFinite(servers) || !Number.isInteger(servers) || servers < 1) return invalidResult(input, rawServers, networkType);
    input.servers = servers;
    delete input.racks; // scale is always nodes; a stale rack field cannot become authority
    const arch = networkType === 'ib' ? resolveIB(input) : resolveRoCE(input);
    arch.switchModel = input.switchModel;
    arch.planeLabel = networkType === 'ib' ? 'Quantum-3 InfiniBand' : arch.plane === 'quad' ? 'Quad-Plane 四平面' : 'Dual-Plane 双平面';
    arch.computeTierLabel = tierLabel(arch.computeTier);
    arch.convergedTierLabel = tierLabel(arch.convergedTier);
    arch.tierLabel = arch.computeTierLabel;
    const compute = networkType === 'ib' ? computeIB(arch, input) : computeRoCE(arch);
    const converged = convergedNetwork(arch, input, networkType);
    const oob = oobNetwork(arch, networkType);
    const result = {
      valid: true, networkType, input, arch, compute, converged, oob,
      errors: [],
      warnings: [...arch.warnings, ...compute.warnings, ...converged.warnings, ...oob.warnings],
      reviewRequired: arch.reviewRequired || converged.reviewRequired,
      procurementReviewRequired: true,
      profile: networkType === 'ib' ? PROFILE_IB : PROFILE
    };
    // Intentionally no BOMArchitecture.apply/annotate: those are GB300-specific.
    result.bom = buildBom(result, input, networkType);
    if (result.reviewRequired) result.bom.items.forEach((item) => { item.extrapolated = true; });
    result.stats = buildStats(result);
    result.notes = buildNotes(result, networkType);
    if (result.converged && Array.isArray(result.converged.capacityIssues) && result.converged.capacityIssues.length) {
      result.valid = false;
      result.reviewRequired = true;
      result.errors = (result.errors || []).concat(`当前用户端口规模超过规划介质的物理笼位容量：${result.converged.capacityIssues.join('；')}。未静默修改用户 HPS/服务器采购量，请扩展 Fabric 或调整端口形态并由 NVIDIA 复核。`);
    }
    return result;
  }

  const sharedHelpers = { resolveRoCE, resolveIB, computeRoCE, computeIB, buildB300ConvergedOpticalModel, convergedOpticalItems, oobNetwork, buildStats };
  global.BOMEngineB300 = {
    PROFILE, PROFILE_IB, DEFAULTS, PORT_FORMS, HPS_FORMS,
    calculate: (input) => calculate(input, 'roce'), helpers: sharedHelpers
  };
  global.BOMEngineB300IB = {
    PROFILE: PROFILE_IB, PROFILE_IB, DEFAULTS: DEFAULTS_IB, PORT_FORMS, HPS_FORMS,
    calculate: (input) => calculate(input, 'ib'), helpers: sharedHelpers
  };
})(typeof window !== 'undefined' ? window : globalThis);
