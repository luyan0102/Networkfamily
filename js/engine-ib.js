/* ============================================================================
   AOLANI BOM Studio — NVIDIA GB300 NVL72 with Quantum-3 InfiniBand (v5.1)
   IB compute fabric profile. Converged Ethernet and OOB are sized from the
   InfiniBand RD tables; server/port BOM mirrors the RoCE profile.
   ========================================================================== */
(function (global) {
  'use strict';
  const BASE = global.BOMEngine;
  const fmt = BASE.helpers.formatInt;
  const ceilDiv = (a, b) => Math.ceil(a / b);
  const n0 = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const C = BASE.PROFILE.constants;

  const HPS_FORMS = {
    '400Gx2': { id: '400Gx2', ports: 2, speed: 400, leafPorts: 2, breakout: 0, label: '2×400G' },
    '400Gx4': { id: '400Gx4', ports: 4, speed: 400, leafPorts: 4, breakout: 0, label: '4×400G' },
    '200Gx4': { id: '200Gx4', ports: 4, speed: 200, leafPorts: 2, breakout: 2, label: '4×200G' }
  };

  const CATS = [
    { id: 'N1', name: 'N1 · Quantum-3 InfiniBand 计算网络', nameEn: 'N1 · Quantum-3 InfiniBand Compute Fabric', domain: 'network', color: 'mint' },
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

  function resolve(input) {
    const errors = [], warnings = [];
    const req = Math.max(16, Math.round(n0(input.racks) || 112));
    let su = ceilDiv(req, 16);
    let tier = input.tierMode === 'two' || input.tierMode === 'three' ? input.tierMode : 'auto';
    if (tier === 'auto') tier = su <= 9 ? 'two' : 'three';

    if (req < 16 || Math.round(n0(input.racks) || 112) < 16) warnings.push('IB 的最小 SU Group 为 16 柜；较小输入按 16 柜的最低工程规模生成。');
    if (tier === 'two' && su > 9) {
      tier = 'three';
      warnings.push('IB Two-Tier 已超过 144 柜公开上限；已自动切换 Three-Tier 并生成工程 BOM，不再向下截断或返回空结果。');
    }
    if (tier === 'two') {
      const points = [1, 2, 4, 7, 8, 9];
      const snapped = points.find((p) => p >= su) || 9;
      if (snapped !== su) warnings.push(`IB Two-Tier 的公开设计点为 1/2/4/7/8/9 SU Group；输入 ${su} SU 已按 ${snapped} SU Group 预置。`);
      su = snapped;
    } else {
      if (su < 18) {
        warnings.push('IB Three-Tier 的公开设计点为 18/36 SU Group；输入已按 18 SU Group（288 柜）预置。');
        su = 18;
      } else if (su <= 18) su = 18;
      else if (su <= 36) {
        if (su !== 36) warnings.push('IB Three-Tier 的公开设计点为 18/36 SU Group；输入已按 36 SU Group（576 柜）预置。');
        su = 36;
      } else {
        warnings.push('已超过 576 柜的公开 IB RD 范围；当前按同一 4-rail / SLG 规则生成外部工程估算，Spine=16×SU、Core=8×SU，需 NVIDIA 定制设计复核。');
      }
    }
    const racks = su * 16;
    const gpus = racks * 72;
    if (racks !== req) warnings.push(`输入 ${req} 柜，按 ${racks} 柜（${su} SU Groups × 16柜）预置生成；非标准整数 SU 需求不作为标准 RD 精确装载声明。`);
    const convergedMode = input.convergedTierMode;
    if (convergedMode !== undefined && !['auto', 'two', 'three'].includes(convergedMode)) {
      errors.push(`融合网层级 convergedTierMode 必须是 auto / two / three；当前为“${String(convergedMode)}”。`);
    }
    let convergedTier = convergedMode === 'two' || convergedMode === 'three'
      ? convergedMode
      : (su <= 9 ? 'two' : 'three');
    if (convergedTier === 'two' && su > 9) {
      convergedTier = 'three';
      warnings.push(`IB 融合网 Two-Tier 仅适用于 ≤9 SU Group（144 柜）；当前规模按 ${su} SU Group 预置，已自动切换 Three-Tier 并生成工程 BOM。`);
    }
    return {
      networkType: 'ib', plane: 'ib', planeLabel: 'Quantum-3 InfiniBand',
      computeTier: tier, convergedTier, su, racksPerSU: 16, oobRacksPerSU: 16,
      requestedRacks: req, racks, gpus, blocks: su, hacs: su, rows: su,
      errors, warnings, designPointAdjusted: su * 16 !== req
    };
  }

  // Physical cages are rounded independently on every device. Sharing the two
  // channels inside one 1.6T transceiver does not permit global rounding of many switches.
  function opticsBreakdown(c) {
    const perDevice = (links, devices) => {
      if (!links) return 0;
      if (devices <= 0) throw new RangeError('IB topology has link endpoints but no switches to receive them');
      return devices * Math.ceil(links / devices / 2);
    };
    const nodeLeafLinks = Math.max(0, Number(c.trayLeafLinks) || 0);
    const leafSpineLinks = Math.max(0, Number(c.leafSpineLinks) || 0);
    const spineCoreLinks = Math.max(0, Number(c.spineSuperLinks) || 0);
    const leaves = Number(c.leaves) || 0, spines = Number(c.spines) || 0;
    const cores = Number(c.cores ?? c.superspines) || 0;
    const leafDownOptics = perDevice(nodeLeafLinks, leaves);
    const leafUpOptics = perDevice(leafSpineLinks, leaves);
    const spineOptics = perDevice(leafSpineLinks, spines);
    const spineUpOptics = perDevice(spineCoreLinks, spines);
    const coreOptics = perDevice(spineCoreLinks, cores);
    return { hostOptics: nodeLeafLinks, leafDownOptics, leafUpOptics, spineOptics, spineUpOptics, coreOptics, switchOptics: leafDownOptics + leafUpOptics + spineOptics + spineUpOptics + coreOptics };
  }

  function computeNetwork(arch) {
    const su = arch.su, racks = arch.racks, gpus = arch.gpus;
    const leaves = 16 * su;
    let spines, cores = 0;
    if (arch.computeTier === 'two') {
      spines = su === 1 ? 8 : su === 2 ? 18 : su === 4 ? 36 : 72;
    } else {
      spines = 16 * su;
      cores = 8 * su;
    }
    const nodeLeafLinks = 1152 * su;
    const leafSpineLinks = 1152 * su;
    const spineCoreLinks = arch.computeTier === 'three' ? 1152 * su : 0;
    const totalLinks = nodeLeafLinks + leafSpineLinks + spineCoreLinks;
    // Each single-port ConnectX-8 adapter has its own pluggable OSFP cage;
    // switch cages independently share two twin-port transceivers.
    const { hostOptics, switchOptics, leafDownOptics, leafUpOptics, spineOptics, spineUpOptics, coreOptics } = opticsBreakdown({ leaves, spines, cores, trayLeafLinks: nodeLeafLinks, leafSpineLinks, spineSuperLinks: spineCoreLinks });
    return {
      plane: 'ib', computeTier: arch.computeTier, su, racks, gpus,
      leaves, spines, superspines: cores, cores,
      trayLeafLinks: nodeLeafLinks, leafSpineLinks, spineSuperLinks: spineCoreLinks,
      totalLinks, optics: hostOptics + switchOptics, hostOptics, switchOptics, leafDownOptics, leafUpOptics, spineOptics, spineUpOptics, coreOptics,
      opticModel: '1.6T twin-port OSFP (2×800G XDR)',

      trayLeafPerRack: 72, leafSpinePerLeaf: 72, leafUplinkFactor: 72,
      spineProvision: `${su} SU Group / ${racks} 柜`,
      shuffleRequired: false, ufm: 2,
      switchCount: leaves + spines + cores,
      autoLeaves: leaves, autoSpines: spines, autoSuperspines: cores
    };
  }

  function portSpec(form) { return BASE.PORT_FORMS[form] || BASE.PORT_FORMS['200Gx2']; }

  function convergedNetwork(arch, compute, input) {
    const su = arch.su, racks = arch.racks;
    const tiers = arch.convergedTier;
    const warnings = [];
    const ciLeaf = 8 * su;
    // Two-tier shared CI/HPS/control spine: 8 SUs need 16 switches once HPS
    // and control uplinks share the same 64-cage budget. 8 is a derived value,
    // not a published Table 5 row (the table publishes 1/4/9 SU).
    let ciSpine = tiers === 'two' ? (su <= 4 ? 4 : su <= 7 ? 8 : 16) : 4 * su;
    const autoCiCore = tiers === 'three' ? Math.round(su * 2 / 3) : 0;
    let ciCore = autoCiCore;
    const ciTrayLeaf = 36 * racks;
    let ciLeafSpine = tiers === 'two' ? ciLeaf * ciSpine : ciLeaf * 32;
    const ciSpineCore = tiers === 'three' ? ciSpine * 12 : 0;
    let ciLinks = ciTrayLeaf + ciLeafSpine + ciSpineCore;

    // HPS
    const hpsSpec = HPS_FORMS[input.hpsPortForm] || HPS_FORMS['400Gx2'];
    const requestedHpsQty = Math.max(0, Math.round(n0(input.hpsServers)));
    const rdSizingMode = input.hpsSizingMode === 'rd' ? 'rd' : 'user';
    const hasHps = requestedHpsQty > 0 || rdSizingMode === 'rd';
    const rdMinServerQty = hasHps
      ? (tiers === 'two' ? (su <= 4 ? 4 : su <= 8 ? 8 : 10) : Math.ceil(su * 8 / 9)) * Math.ceil(64 / hpsSpec.ports)
      : 0;
    const hpsQty = rdSizingMode === 'user' ? requestedHpsQty : Math.max(requestedHpsQty, rdMinServerQty);
    const hpsServerPorts = hpsQty * hpsSpec.ports;
    const hpsLeafPorts = hpsQty * hpsSpec.leafPorts;
    const hpsBreakouts = hpsQty * hpsSpec.breakout;
    const hpsLeafRequired = hasHps ? ceilDiv(hpsLeafPorts, 64) : 0;
    let autoHpsLeaf = 0;
    if (hasHps) {
      autoHpsLeaf = rdSizingMode === 'user'
        ? Math.max(2, hpsLeafRequired)
        : (tiers === 'two' ? (su <= 4 ? 4 : su <= 8 ? 8 : 10) : Math.ceil(su * 8 / 9));
    }
    const rdHpsLeafBaseline = autoHpsLeaf;
    const hpsLeaf = hasHps ? Math.max(autoHpsLeaf, hpsLeafRequired) : 0;
    const hpsCapacity = hpsLeaf * 64;
    const hpsUplinkFactor = tiers === 'two' ? 64 : 48;
    const hpsUplinks = hpsLeaf * hpsUplinkFactor;
    const hpsSpine = tiers === 'three' && hasHps ? Math.round(su * 2 / 3) : 0;
    const hpsSpineCore = hpsSpine * 48;
    const hpsLinks = hpsLeafPorts + hpsUplinks + hpsSpineCore;
    const hpsOptics = hpsLeafPorts + hpsServerPorts + (hpsUplinks + hpsSpineCore) * 2;

    // Other servers. Explicit [] means zero; only an omitted field uses the
    // legacy 64-server default, matching the RoCE engine.
    const rawGroups = Array.isArray(input.appServerGroups)
      ? input.appServerGroups
      : (input.appServers !== undefined
        ? [{ form: input.appPortForm || '200Gx2', qty: input.appServers }]
        : [{ form: '200Gx2', qty: 64 }]);
    const appGroups = rawGroups
      .filter((g) => g && BASE.PORT_FORMS[g.form] && Number.isFinite(Number(g.qty)) && Number(g.qty) >= 0)
      .map((g, index) => {
        const spec = portSpec(g.form);
        const qty = Math.max(0, Number(g.qty) || 0);
        const ports = qty * spec.ports;
        const leaf400 = ceilDiv(ports, spec.speed === 100 ? 4 : 2);
        return { index, form: g.form, qty, spec, ports, leaf400, breakouts: leaf400 };
      });
    const appQty = appGroups.reduce((n, g) => n + g.qty, 0);
    const appPorts = appGroups.reduce((n, g) => n + g.ports, 0);
    const appLeaf400 = appGroups.reduce((n, g) => n + g.leaf400, 0);
    const appBreakout14 = appGroups.filter((g) => g.spec.breakout === '1:4').reduce((n, g) => n + g.breakouts, 0);
    const appBreakout12 = appGroups.filter((g) => g.spec.breakout === '1:2').reduce((n, g) => n + g.breakouts, 0);
    const app100Ports = appGroups.filter((g) => g.spec.speed === 100).reduce((n, g) => n + g.ports, 0);
    const app200Ports = appGroups.filter((g) => g.spec.speed === 200).reduce((n, g) => n + g.ports, 0);

    // In-band management / control. Appendix F defines the node counts per
    // tenant; zero configured tenant servers means no tenant control plane.
    const gpuCount = arch.gpus;
    const management = {
      bcm: 2,
      slurm: 2,
      k8s: 3,
      nmx: 3 + Math.max(0, Math.ceil((gpuCount - 18000) / 18000))
    };
    const managementTotal = management.bcm + management.slurm + management.k8s + management.nmx;
    const controlNodes = (hpsQty + appQty > 0) ? managementTotal : 0;
    const cpUIDs = controlNodes + appLeaf400;
    const cpLeafRequired = cpUIDs > 0 ? ceilDiv(cpUIDs, 120) : 0;
    const autoControlLeaf = controlNodes > 0 ? Math.max(2, cpLeafRequired) : 0;
    const cpLeaf = cpUIDs > 0 ? Math.max(autoControlLeaf, cpLeafRequired) : 0;
    const autoCpSpine = tiers === 'three' && cpUIDs > 0 ? 4 : 0;
    let cpSpine = autoCpSpine;
    const cpUplinks = cpLeaf * (arch.projectTwoTier ? 16 : 4);
    let cpSpineCore = tiers === 'three' ? cpSpine * ciCore : 0;
    let capacityExpansion = null;
    if (tiers === 'three' && cpSpine > 0) {
      const autoValues = { cpSpine, ciCore };
      let fullMeshResolved = false;
      // Try a control-spine group, then solve the common-core requirement.
      // Core groups must be evaluated one-by-one: stepping by four can skip
      // the only valid point when OBJ&CP uses 16x400G per Leaf.
      outer: for (let candidateCpSpine = autoCpSpine; candidateCpSpine < 128; candidateCpSpine += 4) {
        for (let candidateCiCore = autoCiCore; candidateCiCore <= autoCiCore + 2048; candidateCiCore++) {
          const candidateCpSpineCore = candidateCpSpine * candidateCiCore;
          const controlCages = Math.ceil(cpUplinks / candidateCpSpine / 2) + Math.ceil(candidateCpSpineCore / candidateCpSpine / 2);
          if (controlCages > 64) break; // More common cores cannot help this control-spine group.
          const requiredLinks = ciSpineCore + hpsSpineCore + candidateCpSpineCore + 32;
          const coreCages = [ciSpineCore, hpsSpineCore, candidateCpSpineCore, 32]
            .reduce((sum, links) => sum + (links ? Math.ceil(links / candidateCiCore / 2) : 0), 0);
          if (requiredLinks <= candidateCiCore * 128 && coreCages <= 64) {
            fullMeshResolved = true;
            cpSpine = candidateCpSpine;
            ciCore = candidateCiCore;
            cpSpineCore = candidateCpSpineCore;
            if (cpSpine !== autoValues.cpSpine || ciCore !== autoValues.ciCore) {
              capacityExpansion = { cpSpineFrom: autoValues.cpSpine, cpSpineTo: cpSpine, ciCoreFrom: autoValues.ciCore, ciCoreTo: ciCore, controlCages, coreCages, requiredLinks };
            }
            break outer;
          }
        }
      }
      if (!fullMeshResolved) {
        // Extreme custom scales can exhaust the full-mesh control/core link budget.
        // Keep generating a marked engineering BOM, but do not pretend it is the
        // published RD full-mesh. Use at most four core groups per control spine.
        const requiredControlSpines = Math.max(autoCpSpine, Math.ceil(cpUplinks / 124));
        for (let candidateCpSpine = requiredControlSpines; candidateCpSpine < requiredControlSpines + 128; candidateCpSpine += 4) {
          for (let candidateCiCore = autoCiCore; candidateCiCore <= autoCiCore + 2048; candidateCiCore++) {
            const candidateCpSpineCore = candidateCpSpine * Math.min(4, candidateCiCore);
            const controlCages = Math.ceil(cpUplinks / candidateCpSpine / 2) + Math.ceil(candidateCpSpineCore / candidateCpSpine / 2);
            if (controlCages > 64) break;
            const requiredLinks = ciSpineCore + hpsSpineCore + candidateCpSpineCore + 32;
            const coreCages = [ciSpineCore, hpsSpineCore, candidateCpSpineCore, 32]
              .reduce((sum, links) => sum + (links ? Math.ceil(links / candidateCiCore / 2) : 0), 0);
            if (requiredLinks <= candidateCiCore * 128 && coreCages <= 64) {
              cpSpine = candidateCpSpine;
              ciCore = candidateCiCore;
              cpSpineCore = candidateCpSpineCore;
              capacityExpansion = { cpSpineFrom: autoCpSpine, cpSpineTo: cpSpine, ciCoreFrom: autoCiCore, ciCoreTo: ciCore, controlCages, coreCages, requiredLinks, sparseControlCore: true, coreLinksPerControlSpine: Math.min(4, candidateCiCore) };
              break;
            }
          }
          if (capacityExpansion) break;
        }
      }
      if (!fullMeshResolved && !capacityExpansion) throw new RangeError('No feasible IB Control/Common Core combination under the 64-cage budget');
    }
    const hpsCore = ciCore; // same shared Common Core as ciCore, counted once
    const cpLinks = cpUIDs + cpUplinks + cpSpineCore;
    const cpOptics = cpUIDs + controlNodes * 2 + appPorts + (cpUplinks + cpSpineCore) * 2;
    if (tiers === 'two') {
      const baseSpines = ciSpine;
      const budget = (count) => {
        ciLeafSpine = ciLeaf * count;
        return {
          logical: ciLeaf + Math.ceil(hpsUplinks / count) + Math.ceil(cpUplinks / count) + Math.ceil(32 / count),
          cages: Math.ceil(ciLeafSpine / count / 2) + Math.ceil(hpsUplinks / count / 2)
            + Math.ceil(cpUplinks / count / 2) + Math.ceil(32 / count / 2)
        };
      };
      let check = budget(ciSpine);
      let spineIterations = 0;
      while ((check.logical > 128 || check.cages > 64) && spineIterations < 4096) {
        ciSpine += 4;
        check = budget(ciSpine);
        spineIterations += 1;
      }
      if (check.logical > 128 || check.cages > 64) {
        warnings.push(`两层共享 Spine 在 ${ciSpine} 台时仍超出端口/笼位预算（逻辑端口 ${check.logical}/128、OSFP笼位 ${check.cages}/64）；已停止扩容以避免无解循环，需调整接入规模或改用三层。`);
      } else if (ciSpine > baseSpines) {
        warnings.push(`两层共享 Spine 因 OBJ&CP Leaf 每台16×400G上联及 TAN/HPS 端口需求，由 ${baseSpines} 扩至 ${ciSpine} 台；每台逻辑端口 ${check.logical}/128、OSFP笼位 ${check.cages}/64。`);
      }
      ciLinks = ciTrayLeaf + ciLeafSpine + ciSpineCore;
    }
    const minimumHpsLeafPorts = hasHps ? Math.ceil(arch.gpus * 8.5 / 400) : 0;
    if (hasHps && hpsLeafPorts < minimumHpsLeafPorts) {
      warnings.push(`HPS 当前下联 ${fmt(hpsLeafPorts)}×400G，仅 ${(hpsLeafPorts * 400 / arch.gpus).toFixed(2)} Gbps/GPU；RD 目标为 8.5 Gbps/GPU，理论最低需要 ${fmt(minimumHpsLeafPorts)} 条有效下联。BOM 仍按用户配置导出，但需存储伙伴修正节点/端口方案。`);
    }

    if (hasHps && rdSizingMode === 'user' && rdMinServerQty) {
      const gap = Math.max(0, rdMinServerQty * hpsSpec.leafPorts - hpsLeafPorts);
      if (gap > 0) warnings.push(`实际HPS配置：${requestedHpsQty}台 × ${hpsSpec.label} = ${hpsLeafPorts}×400G，Leaf ${hpsLeaf} 台（双归属容量下限2台）。RD目标链路 ${rdMinServerQty * hpsSpec.leafPorts}×400G，还缺 ${gap}×400G；该缺口只作存储扩容复核，不自动增加服务器或Leaf。`);
    }
    if (hasHps && rdSizingMode === 'rd' && requestedHpsQty < rdMinServerQty) {
      warnings.push(`IB HPS 按RD最低接入规模规划：输入 ${requestedHpsQty} 台，按 ${hpsSpec.label} 折算至少 ${rdMinServerQty} 台规划 HPS 节点；Leaf侧下限 ${fmt(rdMinServerQty * hpsSpec.leafPorts)}×400G。实际库存/采购需存储伙伴确认。`);
    }
    const result = {
      tier: tiers, su, blocks: su, ciLeaf, ciSpine, ciCore, autoCiCore, capacityExpansion, autoCpSpine,
      ciTrayLeaf, ciLeafSpine, ciSpineCore, ciLinks, ciOptics: ciLinks * 2,
      hpsQty, requestedHpsQty, rdSizingMode, rdHpsLeafBaseline, rdMinServerQty, hpsSpec, hpsServerPorts, hpsLeafPorts, hpsBreakouts,
      autoHpsLeaf, hpsLeafRequired, hpsLeaf, hpsCapacity, hpsUplinkFactor, hpsUplinks, hpsLinks, hpsOptics,
      hpsSpine, hpsCore, hpsSpineCore,
      appGroups, appQty, appPorts, appLeaf400, appSpec: portSpec(appGroups[0] ? appGroups[0].form : '200Gx2'),
      appBreakouts: appBreakout14 + appBreakout12,
      appBreakout14, appBreakout12, app100Ports, app200Ports,
      autoControlLeaf, controlNodes, management, cpLeaf, cpSpine, cpLinks, cpOptics, cpSpineCore,
      requiredCpPorts: cpUIDs, cpCapacity: cpLeaf * 120, cpUplinks,
      cpBreakouts: controlNodes + appBreakout14 + appBreakout12,
      border: { lease: 2, internet: 2, firewall: 2, groups: 2, uplinksPerGroup: 16 },
      cpUtilization: (cpLeaf * 120) ? cpUIDs / (cpLeaf * 120) : 0,
      hpsUtilization: hpsCapacity ? hpsLeafPorts / hpsCapacity : 0,
      totalLinks: ciLinks + hpsLinks + cpLinks,
      optics: ciLinks * 2 + hpsOptics + cpOptics,
      switchCount: ciLeaf + ciSpine + ciCore + hpsLeaf + hpsSpine + cpLeaf + cpSpine,
      warnings
    };
    // One physical media model for both fabrics: per-device 800G twin-port
    // switch ends, single-lane server ends, and 64-cage validation.
    if (global.BOMEngine && global.BOMEngine.helpers && global.BOMEngine.helpers.buildConvergedOpticalModel) {
      global.BOMEngine.helpers.buildConvergedOpticalModel({ arch, converged: result });
    }
    return result;
  }

  function oobNetwork(arch) {
    const racks = arch.racks;
    const rows = ceilDiv(racks, 16);
    const inRackTor = 2 * racks;
    const rowLeaf = 7 * rows;
    const coreLeaf = 4 + 2 * Math.floor(rows / 8);
    const rowSpine = 2 * rows;
    const coreSpine = 2;
    const oobCore = 2;
    const oobBorderLeaf = 2;
    const oobForOob = 0;
    const firewall = 2;
    const leafTotal = inRackTor + rowLeaf + coreLeaf;
    const oobSpine = rowSpine + coreSpine;
    // Planning assumption: in-rack TOR uses DAC, excluding those links from optics.
    const opticalLeafs = leafTotal - inRackTor;
    const links100 = 2 * leafTotal;
    const coreBorderLinks = 4; // 2 OOB cores ×2 links to border leaves, preserving the full-mesh plan.
    const coreBorderOptics = coreBorderLinks * 2;
    const links400 = (2 * oobSpine + 4) - coreBorderLinks;
    const coreTwinPortOptics = oobCore * Math.ceil(links400 / oobCore / 2);
    const spineSinglePortOptics = links400;
    const oobForOobOptics = 0;
    return {
      mode: 'ib', oobSU: rows, inRackTor, suMgmtLeaf: rowLeaf, coreLeaf, corePodLeaf: coreLeaf, oobForOobLeaf: 0,
      perSuSpine: rowSpine, otherSpine: coreSpine, oobSpine, opticalLeafs, oobForOobOptics,
      oobCore, oobBorderLeaf, oobForOob, firewall, coreBorderLinks, coreBorderOptics,
      leafTotal, links100, optics100: links100,
      links400, optics400: links400 + coreTwinPortOptics,
      coreTwinPortOptics, spineSinglePortOptics,
      inRackDac: 0,
      switchCount: inRackTor + rowLeaf + coreLeaf + oobSpine + oobCore + oobForOob
    };
  }

  function makeItem(category, model, desc, qty, unit, basis, tag, en, lineSpec) {
    const item = { category, model, description: desc, qty, unit, basis, tag };
    if (en) item.en = en;
    if (lineSpec) item.lineSpec = lineSpec;
    return item;
  }

  function buildBom(r, input) {
    const a = r.arch, c = r.compute, cv = r.converged, o = r.oob;
    const items = [];
    const add = (cat, item) => items.push(Object.assign({ category: cat }, item));
    const racks = a.racks, gpus = a.gpus;

    // Servers
    add('S1', makeItem('S1', 'NVIDIA GB300 NVL72 计算整机柜', '液冷 MGX 整机柜；72 GPU/柜；每柜 72×800G IB 端口', racks, '柜', `${racks} 柜 × 72 GPU = ${gpus} GPU（Table 3）`, 'doc',
      EN('NVIDIA GB300 NVL72 Compute Rack', 'Liquid-cooled MGX rack; 72 GPUs/rack; 72×800G IB ports per rack', `${racks} racks × 72 GPUs = ${gpus} GPUs`, 'racks')));
    const hpsServerBasis = cv.rdSizingMode === 'rd'
      ? `RD最低规划：按 ${cv.rdMinServerQty} 台规划节点 × ${cv.hpsSpec.label}，Leaf侧 ${fmt(cv.hpsLeafPorts)} 个400G端口；原始输入 ${cv.requestedHpsQty} 台。RD规定链路/Leaf规模，不是固定节点库存`
      : `输入 ${cv.hpsQty} 台；端口形态 ${cv.hpsSpec.label}`;
    add('S2', makeItem('S2', `${cv.rdSizingMode === 'rd' ? 'RD 最低规划 ' : ''}HPS 服务器（${cv.hpsSpec.label}）`, `每台 ${cv.hpsSpec.label}；占用 ${cv.hpsLeafPorts} 个 400G Leaf 端口；${hpsServerBasis}`, cv.hpsQty, '台', hpsServerBasis, cv.rdSizingMode === 'rd' ? 'derived' : 'input',
      EN(`${cv.rdSizingMode === 'rd' ? 'RD minimum planned ' : ''}HPS Server (${cv.hpsSpec.label})`, `Per server ${cv.hpsSpec.label}; RD defines link and leaf scale, not a server SKU or fixed inventory quantity`, cv.rdSizingMode === 'rd' ? `${cv.rdMinServerQty} planned nodes at ${cv.hpsSpec.label}; ${fmt(cv.hpsLeafPorts)} x 400G leaf ports; original input ${cv.requestedHpsQty}` : `Input ${cv.hpsQty} servers; port form ${cv.hpsSpec.label}`, 'servers')));
    cv.appGroups.forEach((g) => {
      add('S3', makeItem('S3', `普通服务器（${g.spec.label}）`, `每台 ${g.spec.label}；OBJ&CP Leaf 侧 ${g.spec.breakout} 分支，占用 ${g.leaf400} 个 400G Leaf 端口`, g.qty, '台', `输入 ${g.qty} 台；端口形态 ${g.spec.label}`, 'input',
        EN(`Ordinary Server (${g.spec.label})`, `Per server ${g.spec.label}; ${g.spec.breakout} breakout; ${g.leaf400} 400G leaf ports`, `Input ${g.qty} servers; port form ${g.spec.label}`, 'servers')));
    });
    if (cv.controlNodes) {
      const mgmt = cv.management || {};
      add('S3', makeItem('S3', 'BCM 控制节点（HA）', '租户 IaaS 控制面；每台 1× BF3 2×200G（项目端口模板）', mgmt.bcm, '台',
        'Appendix F：2× BCM nodes with HA configured', 'doc',
        EN('BCM Control Nodes (HA)', 'Tenant IaaS control plane; 1x BF3 2x200G as project port template', mgmt.bcm, 'servers')));
      add('S3', makeItem('S3', 'Slurm Login 节点', 'Slurm 作业调度登录节点；每台 2×200G（项目端口模板）', mgmt.slurm, '台',
        'Appendix F：2× Slurm Login nodes', 'doc',
        EN('Slurm Login Nodes', 'Slurm scheduler login nodes; 2x200G as project port template', mgmt.slurm, 'servers')));
      add('S3', makeItem('S3', 'K8s 控制面节点（可选）', '运行 K8s 服务；RA 标 optional', mgmt.k8s, '台',
        'Appendix F：3× K8s control plane nodes (optional)', 'optional',
        EN('K8s Control-Plane Nodes (optional)', 'K8s services; marked optional in the RA', mgmt.k8s, 'servers')));
      add('S3', makeItem('S3', 'NMX-M 节点（HA）', 'NVLink 管理；每 18K GPU 增加 1 台', mgmt.nmx, '台',
        'Appendix F：3× NMX-M nodes with HA per cluster; add one per additional 18K GPUs', 'doc',
        EN('NMX-M Nodes (HA)', 'NVLink management; add one per additional 18K GPUs', mgmt.nmx, 'servers')));
    }
    add('S4', makeItem('S4', `HPS 服务器 ${cv.hpsSpec.speed}G 端口`, `每台 ${cv.hpsSpec.label}`, cv.hpsServerPorts, '端口', `${cv.hpsSpec.ports} × ${cv.hpsQty} 台`, 'input',
      EN(`HPS Server ${cv.hpsSpec.speed}G Ports`, `Per server ${cv.hpsSpec.label}`, `${cv.hpsSpec.ports} × ${cv.hpsQty} servers`, 'ports')));
    if (cv.app100Ports) add('S4', makeItem('S4', '普通服务器 100G 端口', '所有 100G 类型服务器端口合计', cv.app100Ports, '端口', '按端口形态汇总', 'input', EN('Ordinary Server 100G Ports', 'Total 100G ports', 'Per group', 'ports')));
    if (cv.app200Ports) add('S4', makeItem('S4', '普通服务器 200G 端口', '所有 200G 类型服务器端口合计', cv.app200Ports, '端口', '按端口形态汇总', 'input', EN('Ordinary Server 200G Ports', 'Total 200G ports', 'Per group', 'ports')));

    // N1 IB compute
    add('N1', makeItem('N1', 'NVIDIA Quantum-3 Q3400-RA Leaf', '72×OSFP cages / 144×800G XDR 逻辑端口；每 SU Group 16 台 Leaf', c.leaves, '台', `16 × ${a.su} SU Group（Table 3）`, 'doc', EN('NVIDIA Quantum-3 Q3400-RA Leaf', '72 OSFP cages / 144x800G XDR logical ports; 16 leaves per SU Group', `16 × ${a.su} SU Groups`, 'switches')));
    add('N1', makeItem('N1', 'NVIDIA Quantum-3 Q3400-RA Spine', '72×OSFP cages / 144×800G XDR 逻辑端口；2-Tier 8/18/36/72 台按 SU Group 分档', c.spines, '台', `Table 3：${a.su} SU Group = ${c.spines} 台`, 'doc', EN('NVIDIA Quantum-3 Q3400-RA Spine', '72 OSFP cages / 144x800G XDR logical ports; 8/18/36/72 by SU Group', `Table 3: ${a.su} SU Groups = ${c.spines}`, 'switches')));
    if (c.cores) add('N1', makeItem('N1', 'NVIDIA Quantum-3 Q3400-RA Core', '72×OSFP cages / 144×800G XDR 逻辑端口；三层 Core', c.cores, '台', `Table 3：${a.su} SU Group = ${c.cores} 台`, 'doc', EN('NVIDIA Quantum-3 Q3400-RA Core', '72 OSFP cages / 144x800G XDR logical ports; three-tier core', `Table 3: ${a.su} SU Groups = ${c.cores}`, 'switches')));
    if (input.includeOptics) {
      add('N1', makeItem('N1', 'MMS4A20-XM800 / 980-9IAT0-00XM00 / RHS OSFP（ConnectX-8，single-port 800G XDR）',
        '计算节点侧；Source YCO144 Draft Sheet2 r14 / r137：single-port 800G、OSFP、MPO、1310nm SMF、up to 500m、RHS。每个单端口 CX-8 独占 1 个物理 OSFP 笼位，不跨 HCA 共用模块；Node-Leaf 链路距离按 RA ≤100m。准确 OPN 属 Draft 样例参考，须按 NVIDIA/AVL 确认', c.hostOptics, '个',
        `${racks} racks × 18 trays × 4 single-port CX-8 × 1 OSFP = ${fmt(c.hostOptics)}；Source YCO144 Sheet2!E14=E12*18*4（Draft）`, 'derived',
        EN('MMS4A20-XM800 / 980-9IAT0-00XM00 / RHS OSFP (ConnectX-8, single-port 800G XDR)',
          'Source YCO144 Draft Sheet2 r14/r137: single-port 800G, OSFP, MPO, 1310nm SMF, up to 500m, RHS. One physical module per HCA cage; never shared between HCAs. RA Node-Leaf distance <=100m; final OPN requires NVIDIA/AVL approval',
          `${racks} racks × 18 trays × 4 single-port CX-8 × 1 OSFP = ${fmt(c.hostOptics)}; Source YCO144 Sheet2!E14=E12*18*4 (Draft)`, 'pcs'),
        { kind: 'transceiver', segment: 'node-leaf', endpoint: 'compute-node', device: 'GB300NVL72', deviceCount: racks, segmentLinks: c.trayLeafLinks, opn: '980-9IAT0-00XM00', mfgModel: 'MMS4A20-XM800, single-port OSFP, RHS', moduleRateGbps: 800, logicalRateGbps: 800, linksPerModule: 1, modules: c.hostOptics,
          reference: { file: 'Source/YCO_Aolani -144Rack-BomList-v0.4.xlsx', sheet: 'Sheet2', status: 'Draft', row: 14, cell: 'E14', sourceFormula: 'E12*18*4' } }));
      const switchOptic = (segment, endpoint, qty, label, labelEn, formula) => {
        const devices = segment === 'spine-core' && endpoint === 'core-downlink' ? c.cores : (endpoint === 'leaf-downlink' || endpoint === 'leaf-uplink' ? c.leaves : c.spines);
        const links = segment === 'leaf-spine' ? c.leafSpineLinks : (segment === 'spine-core' ? c.spineSuperLinks : c.trayLeafLinks);
        const perDeviceLinks = devices ? Math.round(links / devices * 100) / 100 : 0;
        const perDeviceModules = devices ? qty / devices : 0;
        const explanation = `${formula}；${devices} 台 × ceil(每台 ${perDeviceLinks} 条800G链路 ÷ 2条/1.6T双端口模块) = ${devices} × ${perDeviceModules} = ${qty} 个；本行仅计${label}，不是两端合计`;
        add('N1', makeItem('N1',
          `MMS4A00-XM / 980-9IAH1-00XM00 twin-port 1.6T OSFP（Q3400 / IHS，${label}，2×800G XDR）`,
          `Q3400 侧；${label}；每个双端口模块承接 2 条 800G XDR 逻辑链路，逐设备向上取整`,
          qty, '个', explanation, 'doc',
          EN(`MMS4A00-XM / 980-9IAH1-00XM00 Twin-port 1.6T OSFP (Q3400 / IHS, ${labelEn}, 2x800G XDR)`,
            `Q3400 side; ${labelEn}; two 800G XDR links per module, rounded per device`, formula, 'pcs'),
          { kind: 'transceiver', segment, endpoint, device: 'Q3400', deviceCount: devices, segmentLinks: links, opn: '980-9IAH1-00XM00', mfgModel: 'MMS4A00-XM, twin-port 2×DR4 OSFP, IHS', moduleRateGbps: 1600, logicalRateGbps: 800, linksPerModule: 2, modules: qty }));
      };
      switchOptic('node-leaf', 'leaf-downlink', c.leafDownOptics, 'Node-Leaf Leaf 侧', 'node-leaf leaf side',
        `${fmt(c.leaves)} × ceil(${fmt(c.trayLeafLinks)} / ${fmt(c.leaves)} / 2) = ${fmt(c.leafDownOptics)}（Table 11）`);
      switchOptic('leaf-spine', 'leaf-uplink', c.leafUpOptics, 'Leaf-Spine Leaf 侧', 'leaf-spine leaf side',
        `${fmt(c.leaves)} × ceil(${fmt(c.leafSpineLinks)} / ${fmt(c.leaves)} / 2) = ${fmt(c.leafUpOptics)}（Table 11）`);
      switchOptic('leaf-spine', 'spine-downlink', c.spineOptics, 'Leaf-Spine Spine 侧', 'leaf-spine spine side',
        `${fmt(c.spines)} × ceil(${fmt(c.leafSpineLinks)} / ${fmt(c.spines)} / 2) = ${fmt(c.spineOptics)}（Table 11）`);
      if (c.spineSuperLinks) {
        switchOptic('spine-core', 'spine-uplink', c.spineUpOptics || 0, 'Spine-Core Spine 侧', 'spine-core spine side',
          `${fmt(c.spines)} × ceil(${fmt(c.spineSuperLinks)} / ${fmt(c.spines)} / 2) = ${fmt(c.spineUpOptics || 0)}（Table 11）`);
        switchOptic('spine-core', 'core-downlink', c.coreOptics || 0, 'Spine-Core Core 侧', 'spine-core core side',
          `${fmt(c.cores)} × ceil(${fmt(c.spineSuperLinks)} / ${fmt(c.cores)} / 2) = ${fmt(c.coreOptics || 0)}（Table 11）`);
      }
    }
    if (input.includeCabling) {
      const trunk = makeItem('N1', 'MPO-12 APC 单模主干', '800G XDR 链路光纤；每条双端口光模块链路对应两根 MPO', c.totalLinks, '条', `1 条/800G 链路（${c.totalLinks}）`, 'derived', EN('MPO-12 APC Single-mode Trunk', '800G XDR fiber; one MPO per 800G link', `${c.totalLinks} links`, 'cables'));
      // Display allocation only: the same trunk is shared by two distinct segments.
      trunk.cableParts = [
        { domain: 'compute', segment: 'node-leaf', qty: c.trayLeafLinks },
        { domain: 'compute', segment: 'leaf-spine', qty: c.leafSpineLinks }
      ];
      if (c.spineSuperLinks > 0) trunk.cableParts.push({ domain: 'compute', segment: 'spine-core', qty: c.spineSuperLinks });
      add('N1', trunk);
    }
    add('N1', makeItem('N1', 'NVIDIA UFM 4.5 Cyber-AI Appliance', 'IB 计算网管理，Core Pod 部署；HA 对', c.ufm, '台', 'Appendix F：每 cluster 2 台', 'doc', EN('NVIDIA UFM 4.5 Cyber-AI Appliance', 'IB fabric management in Core Pod; HA pair', '2 per cluster (Appendix F)', 'servers')));
    if (input.includeOptics) {
      add('N1', makeItem('N1', 'MMS4X00-NM FNM 模块（Q3400 侧）', 'FNM 以 XDR-Lite 运行；4 条链路，Leaf 交换机侧', 4, '个', 'Appendix G / Table 12：4 × Q3400 FNM', 'doc', EN('MMS4X00-NM FNM Transceiver (Q3400 Side)', 'FNM runs as XDR-Lite; four leaf-switch links', '4 (Appendix G / Table 12)', 'pcs')));
      add('N1', makeItem('N1', 'MMS4X00-NS400 400G FNM 模块（UFM 侧）', 'UFM ConnectX-8 侧；每台 Appliance 2 个，独立采购物料', 4, '个', 'Appendix G：2 × 2 台 UFM', 'doc', EN('MMS4X00-NS400 400G FNM Transceiver (UFM Side)', 'UFM ConnectX-8 side; two per appliance', '2 × 2 UFM appliances (Appendix G)', 'pcs')));
      add('N1', makeItem('N1', 'SFP+ 10GBASE-T 模块（UFM N/S Control）', 'OBJ&CP Leaf swp65/66 侧，供两台 UFM 的 1GbE In-band 连接', 2, '个', 'Appendix G：2 条 N/S control 链路', 'doc', EN('SFP+ 10GBASE-T Transceiver (UFM N/S Control)', 'OBJ&CP Leaf swp65/66 side for UFM 1GbE in-band links', '2 (Appendix G)', 'pcs')));
    }
    if (input.includeCabling) {
      add('N1', makeItem('N1', 'MPO-12/APC SMF（Leaf FNM → UFM）', '4 条独立 FNM 光纤，不重复计入计算网链路', 4, '条', 'Appendix G：4 × FNM', 'doc', EN('MPO-12/APC SMF (Leaf FNM to UFM)', 'Four dedicated FNM fiber links', '4 (Appendix G)', 'cables')));
      add('N1', makeItem('N1', 'Cat6A（UFM N/S Control）', 'UFM 到 OBJ&CP Leaf 的 1GbE In-band 链路', 2, '条', 'Appendix G：2 × N/S control', 'doc', EN('Cat6A (UFM N/S Control)', 'UFM to OBJ&CP Leaf 1GbE in-band links', '2 (Appendix G)', 'cables')));
      add('N1', makeItem('N1', 'Cat6A（UFM OOB + BMC）', '每台 UFM 的 Eth0 与 BMC，各 1 条到本柜 SN2201', 4, '条', 'Appendix G：4 × OOB', 'doc', EN('Cat6A (UFM OOB + BMC)', 'Eth0 and BMC on each UFM to its in-rack SN2201', '4 (Appendix G)', 'cables')));
      add('N1', makeItem('N1', 'Cat6A（UFM DRBD / HA Sync）', '两台 UFM 之间 10G 直连 HA 同步', 1, '条', 'Appendix G：1 × DRBD', 'doc', EN('Cat6A (UFM DRBD / HA Sync)', 'Direct 10G HA sync between the two UFM appliances', '1 (Appendix G)', 'cables')));
    }
    if (input.includeCabling) add('N1', makeItem('N1', 'Q3400 电源线（2kW，EU）', '每台 Q3400 8 根', c.switchCount * 8, '条', `项目假设：8 × ${c.switchCount} 台 Q3400；RA 未给线缆数量`, 'assumption', EN('Q3400 Power Cord (2kW, EU)', '8 cords per Q3400', `8 × ${c.switchCount} switches`, 'cables')));

    // N2 converged compute
    add('N2', makeItem('N2', 'NVIDIA Spectrum SN5610 TAN Leaf', '每个 SU Group 8 台；BF3240 双上行', cv.ciLeaf, '台', `8 × ${a.su} SU Group（Table 5）`, 'doc', EN('TAN Leaf SN5610', '8 per SU Group; BF3240 dual-homed', `8 × ${a.su} SU Groups`, 'switches')));
    add('N2', makeItem('N2', `NVIDIA Spectrum SN5610 ${a.convergedTier === 'two' ? 'TAN/HPS/OBJ&CP 共用 Spine' : '融合网 Compute Spine'}`, a.convergedTier === 'two' ? '两层 TAN/HPS/OBJ&CP 共用 Spine，无独立 HPS / Control Spine' : '三层每 SU 4 台', cv.ciSpine, '台', `Table 5/6 = ${cv.ciSpine}${a.convergedTier === 'two' ? '；两层共用' : ''}`, 'doc', EN(a.convergedTier === 'two' ? 'Shared TAN/HPS/OBJ&CP Spine SN5610' : 'Converged Compute Spine SN5610', a.convergedTier === 'two' ? 'Shared two-tier spine; no dedicated HPS/Control spine' : 'Shared in two-tier / 4 per SU in three-tier', `Table 5/6 = ${cv.ciSpine}`, 'switches')));
    if (cv.ciCore) {
      const exp = cv.capacityExpansion;
      add('N2', makeItem('N2', 'NVIDIA Spectrum SN5610 融合网 Core', `三层核心层${exp ? '；工程容量扩容' : ''}`, cv.ciCore, '台', exp ? `工程容量扩容：${exp.ciCoreFrom} → ${exp.ciCoreTo}；共享逻辑链路与光学笼位预算，需 NVIDIA 复核` : `Table 6 = ${cv.ciCore}`, exp ? 'assumption' : 'doc', EN('Converged Core SN5610', `Three-tier core${exp ? '; capacity-expanded engineering design' : ''}`, exp ? `Engineering capacity expansion ${exp.ciCoreFrom} → ${exp.ciCoreTo}; NVIDIA review required` : `Table 6 = ${cv.ciCore}`, 'switches')));
    }
    if (input.includeOptics) {
      global.BOMEngine.helpers.convergedOpticalItems(r, 'ci').forEach((item) => add('N2', item));
    }
    if (input.includeCabling) {
      const ciCable = makeItem('N2', 'MPO-12 单模主干（按CI子链路拆分）', 'CI节点至Leaf、Leaf至Spine、Spine至Core分段计算', cv.ciLinks, '条', `1 条/链路（${cv.ciLinks}），分配到对应子链路`, 'derived', EN('MPO-12 Trunk (CI by link segment)', 'CI node-leaf and leaf-spine segments', `${cv.ciLinks} links`, 'cables'));
      ciCable.cableParts = [
        { domain: 'ci', segment: 'node-leaf', qty: cv.ciTrayLeaf },
        { domain: 'ci', segment: 'leaf-spine', qty: cv.ciLeafSpine },
        { domain: 'ci', segment: 'spine-core', qty: cv.ciSpineCore }
      ];
      add('N2', ciCable);
    }

    // N3 HPS
    const hpsLeafBasis = cv.rdSizingMode === 'user'
      ? `实际服务器接入：${cv.hpsQty}台 × ${cv.hpsSpec.leafPorts} × 400G = ${cv.hpsLeafPorts}个下联；max(2台双归属冗余, ceil(${cv.hpsLeafPorts}/64)=${cv.hpsLeafRequired}) = ${cv.hpsLeaf}；RD目标带宽缺口另列复核`
      : `RD规划模式：${cv.hpsQty}台服务器，max(${cv.autoHpsLeaf}, ceil(${cv.hpsLeafPorts}/64)=${cv.hpsLeafRequired}) = ${cv.hpsLeaf}`;
    const hpsLeafBasisEn = cv.rdSizingMode === 'user'
      ? `Actual inventory: max(redundant pair, ceil(${cv.hpsLeafPorts} actual downlinks / 64)) = ${cv.hpsLeaf}; RD target bandwidth gap remains a separate review`
      : `RD planning mode: max(${cv.autoHpsLeaf}, required ${cv.hpsLeafRequired}) = ${cv.hpsLeaf}`;
    add('N3', makeItem('N3', 'NVIDIA Spectrum SN5610 HPS Leaf', '每台最多64×400G 下联 HPS 服务器', cv.hpsLeaf, '台', hpsLeafBasis, 'derived', EN('HPS Leaf SN5610', 'Up to 64x400G HPS server downlinks', hpsLeafBasisEn, 'switches')));
    if (cv.hpsSpine) add('N3', makeItem('N3', 'NVIDIA Spectrum SN5610 HPS Spine', '三层 HPS Spine', cv.hpsSpine, '台', `Table 7 = ${cv.hpsSpine}`, 'doc', EN('HPS Spine SN5610', 'Three-tier HPS spine', `Table 7 = ${cv.hpsSpine}`, 'switches')));
    if (input.includeOptics) {
      global.BOMEngine.helpers.convergedOpticalItems(r, 'hps').forEach((item) => add('N3', item));
    }
    if (input.includeCabling) {
      if (cv.hpsBreakouts) add('N3', makeItem('N3', '1:2 MPO 分支（HPS 4×200G）', 'HPS Leaf 400G→2×200G', cv.hpsBreakouts, '套', `${cv.hpsBreakouts} 个 400G 端口`, 'derived', EN('1:2 MPO Breakout (HPS 4×200G)', 'HPS leaf 400G→2×200G', `${cv.hpsBreakouts} ports`, 'sets')));
      const hpsCable = makeItem('N3', 'MPO-12 单模主干（HPS，按子链路拆分）', a.convergedTier === 'two' ? 'HPS 服务器至 Leaf、Leaf至共用Spine的数量分别计算' : '分别计算 HPS服务器至Leaf、Leaf至专属Spine、Spine至CommonCore', cv.hpsLeafPorts + cv.hpsUplinks + cv.hpsSpineCore, '条', `Leaf 端口 ${cv.hpsLeafPorts} + 上联 ${cv.hpsUplinks} + Spine-Core ${cv.hpsSpineCore}`, 'derived', EN('MPO-12 Trunk (HPS by link segment)', a.convergedTier === 'two' ? 'HPS server-leaf and leaf-spine allocated by actual link segment' : 'HPS server-leaf, leaf-spine and spine-core allocated separately', `${cv.hpsLeafPorts} + ${cv.hpsUplinks} + ${cv.hpsSpineCore}`, 'cables'));
      hpsCable.cableParts = [
        { domain: 'hps', segment: 'server-leaf', qty: cv.hpsLeafPorts },
        { domain: 'hps', segment: 'leaf-fabric', qty: cv.hpsUplinks },
        { domain: 'hps', segment: 'spine-core', qty: cv.hpsSpineCore }
      ];
      add('N3', hpsCable);
    }

    // N4 control + explicitly configured ordinary servers. RA control nodes
    // reserve their own ports; ordinary server groups are additional demand.
    const cpBasis = `max(RA 最小 ${cv.autoControlLeaf}, ceil((${cv.controlNodes} 控制节点 + ${cv.appLeaf400} 普通服务器端口)/120)) = ${cv.cpLeaf}`;
    add('N4', makeItem('N4', 'NVIDIA Spectrum SN5610 OBJ&CP Leaf', '每个 Leaf 120×400G 下行；RA 控制节点与额外普通服务器接入', cv.cpLeaf, '台', cpBasis, 'derived', EN('OBJ&CP Leaf SN5610', '120×400G downlinks; RA control nodes plus ordinary servers', cpBasis, 'switches')));
    if (cv.cpSpine) add('N4', makeItem('N4', '控制面/数据湖 Spine', `三层控制面独立 Spine${cv.capacityExpansion ? '；工程容量扩容' : ''}`, cv.cpSpine, '台', cv.capacityExpansion ? `工程容量扩容：${cv.capacityExpansion.cpSpineFrom} → ${cv.capacityExpansion.cpSpineTo}；每台 ${cv.capacityExpansion.controlCages}/64 OSFP cages，需 NVIDIA 复核` : '三层 = 4 台', cv.capacityExpansion ? 'assumption' : 'doc', EN('Control/Data-Lake Spine', `Three-tier control spine${cv.capacityExpansion ? '; capacity-expanded engineering design' : ''}`, cv.capacityExpansion ? `Engineering capacity expansion ${cv.capacityExpansion.cpSpineFrom} → ${cv.capacityExpansion.cpSpineTo}` : '4 switches', 'switches')));
    if (input.includeOptics) {
      global.BOMEngine.helpers.convergedOpticalItems(r, 'control').forEach((item) => add('N4', item));
    }
    if (input.includeCabling) {
      if (cv.controlNodes) add('N4', makeItem('N4', '1:2 MPO 分支（RA 控制节点）', '400G→2×200G', cv.controlNodes, '套', `${cv.controlNodes} 个控制节点 400G 端口`, 'derived', EN('1:2 MPO Breakout (RA Control)', '400G→2×200G', `${cv.controlNodes} ports`, 'sets')));
      if (cv.appBreakout14) add('N4', makeItem('N4', '1:4 MPO 分支（普通服务器 100G）', 'OBJ&CP Leaf 400G→4×100G', cv.appBreakout14, '套', `${cv.appBreakout14} 个 400G 下行端口`, 'derived', EN('1:4 MPO Breakout (Ordinary 100G)', '400G→4×100G', `${cv.appBreakout14} ports`, 'sets')));
      if (cv.appBreakout12) add('N4', makeItem('N4', '1:2 MPO 分支（普通服务器 200G）', 'OBJ&CP Leaf 400G→2×200G', cv.appBreakout12, '套', `${cv.appBreakout12} 个 400G 下行端口`, 'derived', EN('1:2 MPO Breakout (Ordinary 200G)', '400G→2×200G', `${cv.appBreakout12} ports`, 'sets')));
      add('N4', makeItem('N4', 'MPO-12 主干（Control 上联）', a.convergedTier === 'two' ? 'OBJ&CP Leaf 至 TAN/HPS/OBJ&CP 共用 Spine；两层不设专属 Control Spine' : 'OBJ&CP Leaf-Spine 与 Control Spine-Common Core', cv.cpUplinks + cv.cpSpineCore, '条', `${cv.cpUplinks} Leaf-Spine + ${cv.cpSpineCore} Spine-Core`, 'derived', EN('MPO-12 Trunk (Control Uplink)', a.convergedTier === 'two' ? 'OBJ&CP Leaf to shared TAN/HPS/OBJ&CP Spine' : 'Control leaf to spine/core', `${cv.cpUplinks} links`, 'cables')));
    }

    const cpUplinkCable = items.find((item) => item.category === 'N4' && item.model.startsWith('MPO-12 主干（Control 上联）'));
    if (cpUplinkCable) cpUplinkCable.cableParts = [
      { domain: 'control', segment: 'leaf-fabric', qty: cv.cpUplinks },
      { domain: 'control', segment: 'spine-core', qty: cv.cpSpineCore }
    ];

    // N5 OOB (IB rows)
    global.BOMEngine.helpers.oobFanoutItems(r).forEach((item) => {
      if (!input.includeOptics && item.lineSpec.kind === 'transceiver') return;
      if (!input.includeCabling && item.lineSpec.kind !== 'transceiver') return;
      add(item.category, item);
    });
    global.BOMEngine.helpers.oobManagementItems(r).forEach((item) => add(item.category, item));
    add('N5', makeItem('N5', 'NVIDIA Spectrum SN2201_M（机架 TOR · 随柜附带）', 'GB300机柜自带、不是单独新增采购；此处保留以管理上联和接口计量，仅充模块与光缆另行采购', o.inRackTor, '台', `随机柜提供的SN2201_M；不计作另购交换机。${racks}柜 × 2台（Appendix F / Figure 22）；线缆模块仍需单独核算`, 'included', EN('SN2201_M In-Rack TOR · Rack Included', 'Included with the GB300 rack; do not procure additional switches. Quantity retained for OOB wiring. Only optical modules and fiber are purchased separately.', `${racks} racks × 2 native switches`, 'switches')));
    add('N5', makeItem('N5', 'NVIDIA Spectrum SN2201（行末管理）', '每个 16 柜行 7 台，管理电源架/CDU/漏液/网络设备', o.suMgmtLeaf, '台', `7 × ${o.oobSU} 行（Appendix F / Figure 22）`, 'doc', EN('SN2201 End-of-Row', '7 per 16-rack row', `7 × ${o.oobSU} rows`, 'switches')));
    add('N5', makeItem('N5', 'NVIDIA Spectrum SN2201（Core Pod 管理）', 'Core Pod管理设备；作为 OOB optical leaf 参与管理上联', o.coreLeaf, '台', `4 + 2 × floor(${o.oobSU}/8) 行；configured CorePod role（Appendix F）`, 'doc', EN('SN2201 Core Pod Management Leaf', 'Core Pod management role included in OOB optical leaf aggregate', `4 + 2 × floor(${o.oobSU}/8); physical OOB role`, 'switches')));
    add('N5', makeItem('N5', 'NVIDIA Spectrum SN4700 OOB Spine（每行）', '每个 16 柜行 2 台', o.perSuSpine, '台', `2 × ${o.oobSU} 行（Appendix F / Figure 22）`, 'doc', EN('SN4700 OOB Spine (per row)', '2 per 16-rack row', `2 × ${o.oobSU} rows`, 'switches')));
    add('N5', makeItem('N5', 'NVIDIA Spectrum SN4700 OOB Spine（Core Pod）', 'Core Pod OOB spine 对', o.otherSpine, '台', '2 台（Appendix F / Figure 22）', 'doc', EN('SN4700 OOB Spine (Core Pod)', 'Core pod OOB spine pair', '2 switches', 'switches')));
    add('N5', makeItem('N5', 'NVIDIA Spectrum SN5610 OOB Core', 'OOB 核心对', o.oobCore, '台', '2 台（Appendix F / Figure 22）', 'doc', EN('SN5610 OOB Core', 'OOB core pair', '2 switches', 'switches')));
    // Internet Border Leaf is shared with OOB; no separate OOB border hardware row.
    // OOB-for-OOB is not part of this RD-driven management BOM.
    if (input.includeOptics) {
      global.BOMEngine.helpers.oobOpticalItems(r).forEach((item) => add(item.category, item));
      const coreCrossOptic = makeItem('N5', 'NVIDIA MMS4X00-NM-T · 800G双通道OSFP（OOB-Core终端）', '每个OOB-Core ↔ Border Leaf跨域链路使用一个完整400G通道，不再用通用400G OSFP描述。', o.coreBorderLinks, '个', `${o.coreBorderLinks}条400G链路 × 每端1个模块 = ${o.coreBorderLinks}个；模块为MMS4X00-NM-T，OSFP 800G=2×400G`, 'assumption', EN('MMS4X00-NM-T 800G OSFP transceiver on OOB-Core', 'Each full 400G cross-domain link uses one MMS4X00-NM-T OSFP module on the core side; module supports two 400G channels, not two extra cable purchases in this project', `${o.coreBorderLinks} core-side modules`, 'pcs'));
      coreCrossOptic.lineSpec = { kind: 'transceiver', domain: 'oob', segment: 'core-border-400g', endpoint: 'core', device: 'OOB Core', deviceCount: o.oobCore, opn: '980-9I30G-F4NM00', mfgModel: 'MMS4X00-NM-T', moduleRateGbps: 800, logicalRateGbps: 400, linksPerModule: 2, interface: 'OSFP' };
      add('N5', coreCrossOptic);
      const leafCrossOptic = makeItem('N5', 'NVIDIA MMS4X00-NM-T · 800G双通道OSFP（Border Leaf经EOLO到QSFP-DD）', '每条400G跨域链路对应1个OSFP模块，经EOLO-8HG-PCT-A适配到SN4700 QSFP-DD侧。适配器另列材料，不另行计为第二只模块。', o.coreBorderLinks, '个', `${o.oobBorderLeaf}台Border Leaf × 每台2条400G链路 = ${o.coreBorderLinks}条；各使用1个MMS4X00-NM-T及EOLO转换适配器`, 'assumption', EN('MMS4X00-NM-T 800G OSFP on Border Leaf through EOLO', 'Each full 400G link uses one MMS4X00-NM-T optical module and one EOLO adapter to meet the QSFP-DD port, not a second optical module', `${o.coreBorderLinks} border-side modules`, 'pcs'));
      leafCrossOptic.lineSpec = { kind: 'transceiver', domain: 'oob', segment: 'core-border-400g', endpoint: 'border-leaf', device: 'Internet Border', deviceCount: o.oobBorderLeaf, opn: '980-9I30G-F4NM00', mfgModel: 'MMS4X00-NM-T', moduleRateGbps: 800, logicalRateGbps: 400, linksPerModule: 2, interface: 'OSFP→QSFP-DD via EOLO' };
      add('N5', leafCrossOptic);
      const adapter = global.BOMEngine.helpers.leaseLineAdapterItem(r);
      Object.assign(adapter, { category: 'N5', model: 'Eoptolink EOLO-8HG-PCT-A（BorderLeaf侧适配器）', qty: o.coreBorderLinks,
        description: 'Border Leaf保留为SN4700，在QSFP-DD侧通过EOLO-8HG-PCT-A转换适配器，兼容双向OSFP与QSFP-DD数据通道；转换件独立采购，不与模块或线缆合并。',
        basis: `${o.coreBorderLinks}条跨域400G链路 × 1个EOLO适配器/链路 = ${o.coreBorderLinks}个；不当作新增光模块、不视为NVIDIA原厂认证。按厂商datasheet说明执行，实际兼容与互插链路需AVL复核`,
        en: { model: 'Eoptolink EOLO-8HG-PCT-A on Border Leaf', description: 'One OSFP-to-QSFP-DD adapter per full 400G cross-domain link, pairing module and MPO single-mode cable without being counted as another optic', basis: `${o.coreBorderLinks} adapters required for retaining SN4700 QSFP-DD ports while using OSFP NM-T optics`, unit: 'pcs' },
        lineSpec: { kind: 'adapter', domain: 'oob', segment: 'core-border-400g', endpoint: 'border-leaf', opn: 'EOLO-8HG-PCT-A', mfgModel: 'EOLO-8HG-PCT-A', interface: 'OSFP→QSFP-DD' }
      });
      add('N5', adapter);
      // No 10G optics are allocated to an OOB-for-OOB network.
    }
    if (input.includeCabling) {
      add('N5', makeItem('N5', '400G MPO/APC（OOB内部线缆）', 'OOB Spine/Core内部，每条400G链路1段，不含跨域段', o.links400, '条', `${o.links400}条内部链路 / AVL确认具体型号`, 'assumption', EN('400G MPO/APC Cable (OOB Internal)', 'One cable per internal OOB 400G link; cross-domain segment kept separate', `${o.links400} cables`, 'cables')));
      const borderCrossCable = makeItem('N5', 'MPO-12/APC 单模光纤（OOB-Core ↔ Border Leaf）', 'OOB-Core和融合网Border Leaf之间为完整400G直连，每条链路对应1根MPO-12/APC单模光纤；不使用OOB Leaf的4×100G分光配件与LC面板。', o.coreBorderLinks, '条', `${o.coreBorderLinks}条400G链路 × 1根MPO-12/APC单模光纤/链路 = ${o.coreBorderLinks}条；不与两端模块重复计数。实际长度与极性待AVL确认`, 'assumption', EN('MPO-12/APC SMF Cable (OOB-core ↔ Border Leaf)', 'One single-mode MPO-12/APC cable per full 400G cross-domain link; do not confuse it with a four-channel split LC fanout cable', `${o.coreBorderLinks} direct 400G fiber runs`, 'cables'));
      borderCrossCable.lineSpec = { kind: 'cable', domain: 'oob', segment: 'core-border-400g', endpoint: 'fiber', connector: 'MPO-12/APC', mode: 'SMF' };
      add('N5', borderCrossCable);
      // Use the same LC/UPC jumper entry as the POD fanout group; do not duplicate it here.
      const downlinkPorts = r.oob.managementPlan?.downlinkPorts || 0;
      const copper = 64 * racks + 2 * cv.hpsQty + cv.appQty + (c.switchCount + cv.switchCount + o.switchCount) - downlinkPorts;
      add('N5', makeItem('N5', 'Cat6/6A 1G 铜缆（其余1G管理链路）', 'GPU机架、其他服务器/网络设备管理连接；到管理Leaf的服务器1G下联已在独立链路组计量，不重复计入', copper, '条', `原铜缆汇总 − 已归属服务器管理下联 ${downlinkPorts} 条 = ${copper}条；RA未给管理铜缆数量`, 'assumption', EN('Cat6/6A 1G Copper (other management links)', 'Other 1G management links; dedicated SN2201 server downlinks are separately allocated', `Other management copper less ${downlinkPorts} dedicated server-management downlinks`, 'cables')));
    }

    // N6 Border / accessories
    add('N2', makeItem('N2', 'Border Leaf - 专线（SN5610）', '2 台一组，连接专线', 2, '台', 'NCP 选型：RA 明确 exit switches 属 NCP 外部选型，不指定台数/型号', 'assumption', EN('Border Leaf - Leased Line (SN5610)', '2-switch group to leased line', '2× SN5610', 'switches')));
    add('N2', makeItem('N2', 'Border Leaf - 互联网（SN4700）', '2 台一组，连接 Internet；Firewall 旁挂', 2, '台', 'NCP 选型：RA 明确 exit switches 属 NCP 外部选型，不指定台数/型号', 'assumption', EN('Border Leaf - Internet (SN4700)', '2-switch group to Internet; firewall attached', '2× SN4700', 'switches')));
    add('N2', makeItem('N2', 'Firewall（旁挂 Internet Border）', '双机 HA 旁挂：每台FW各有2×100G上联，分别接两台Internet Border（双归属），不是仅与单台Border绑定，也不做inline串接。厂商示例 Fortinet（飞塔），RD未指定型号。', 2, '台', '旁挂双归属：2台FW × 每台2条100G上联，分别连接两台Internet Border，共4条链路、4根线缆；FW设备仍为2台，不会因端口数增加而加购设备。Fortinet示例，RD未指定型号', 'assumption', EN('Firewall (Attached to Internet Border)', 'Two HA firewalls, each with two 100G uplinks, one to each Internet Border Leaf (dual homing). Vendor example Fortinet; the RD does not specify a model.', '2 units', 'units')));
    add('N2', makeItem('N2', 'Border Leaf-Spine 400G 链路（2 组 × 6.4T）', '每组 16×400G = 6.4T', 32, '条', '2 组 × 16×400G', 'derived', EN('Border Leaf-Spine 400G (2×6.4T)', '16×400G per group', '2 groups × 16×400G', 'cables')));
    if (input.includeOptics) {
      global.BOMEngine.helpers.convergedOpticalItems(r, 'border').forEach((item) => add('N2', item));
      add('N2', global.BOMEngine.helpers.leaseLineAdapterItem(r));
    }
    const highSwitches = cv.switchCount + o.oobSpine + o.oobCore + o.oobForOob + 4;
    const lowSwitches = o.inRackTor + o.suMgmtLeaf;
    if (input.includeCabling) {
      const fwCable = makeItem('N2', '100G双归属光纤（Firewall ↔ Internet Border 双上联）', '每台FW各有2×100G上联，分别到两台Internet Border Leaf；全组4条链路、4根线缆，双归属不是单台LAG；与Border–Spine的32条400G主干分开', 4, '条', `2台FW × 每台2条上联到不同Border = 4条；FW侧4个与Border侧4个100G模块，共8个；介质与长度按FW兼容性及AVL核实`, 'assumption',
        EN('100G dual-homed fiber (each firewall to both Internet Border Leafs)', 'Each FW has two 100G uplinks, one to each Internet Border. Four links and four cables total, separate from the 32 Border-Spine trunks', '2 FW × 2 dual-homed links = 4 cables; 4 transceivers on FW side + 4 on Border side', 'cables'));
      fwCable.lineSpec = { kind: 'cable', domain: 'border', segment: 'firewall-border', endpoint: 'dual-home-fw-to-internet-leaf' };
      add('N2', fwCable);
      add('N2', makeItem('N2', '100G SR4 MPO 多模线缆（外部专线侧）', '每台专线Border Leaf各2条100G多模短距互联；EOLO适配器和100G SR4模块分别列项；运营商端连接器与路由需NCP确认', cv.border.lease * 2, '条', `${cv.border.lease}台 × 2条100G专线/台 = ${cv.border.lease * 2}条；850nm SR4多模，准确长度需AVL确认`, 'assumption', EN('100G SR4 Multimode MPO Cable (Leased-line Side)', 'Four local 100G leased-line cables; separate from EOLO adapters and transceivers', `${cv.border.lease * 2} local links; 850nm SR4 MPO; exact length TBD`, 'cables')));
      const borderCable = makeItem('N2', 'MPO-12 单模主干（Border Leaf-Spine）', 'Border Leaf 与 Spine 之间 400G 光纤；专线与互联网分别计算', cv.border.groups * cv.border.uplinksPerGroup, '条', `2 组 × ${cv.border.uplinksPerGroup} 条 400G 链路`, 'derived', EN('MPO-12 Single-mode Trunk (Border Leaf-Spine by group)', 'Separate leased-line and internet border-to-spine fiber allocations', `2 groups × ${cv.border.uplinksPerGroup} links`, 'cables'));
      borderCable.cableParts = [
        { domain: 'border', segment: 'border-fabric-lease', qty: cv.border.uplinksPerGroup },
        { domain: 'border', segment: 'border-fabric-internet', qty: cv.border.uplinksPerGroup }
      ];
      add('N2', borderCable);
      add('N6', makeItem('N6', '交换机电源线', 'SN5610/SN4700 4 根，SN2201 2 根', highSwitches * 4 + lowSwitches * 2 + (o.managementPlan ? o.managementPlan.powerCords : 0), '条', `项目假设：4×${highSwitches} + 2×${lowSwitches} 台交换机 + 管理Leaf ×2；RA 未给线缆数量`, 'assumption', EN('Switch Power Cord', '4 for SN5610/4700, 2 for SN2201', `4×${highSwitches} + 2×${lowSwitches}`, 'cables')));
    }

    // N8
    add('N8', makeItem('N8', 'HPS 存储节点/阵列', '存储伙伴选型', null, '待定', 'NVIDIA HPS 参考架构', 'tbd', EN('HPS Storage Nodes/Arrays', 'Storage partner selection', 'NVIDIA HPS RA', 'TBD')));
    add('N8', makeItem('N8', '外部网络 / 专线接入', '运营商专线与 Internet 接入', null, '待定', 'NCP 选型', 'tbd', EN('External Network / Leased Line', 'Carrier/Internet access', 'NCP selection', 'TBD')));
    add('N8', makeItem('N8', '数据中心上游供配电/冷源', '设施侧', null, '待定', 'DSX 设施设计', 'tbd', EN('Upstream Power/Cooling', 'Facility side', 'DSX facility design', 'TBD')));

    const groups = CATS.map((cat) => ({
      id: cat.id, name: cat.name, nameEn: cat.nameEn, domain: cat.domain, color: cat.color,
      items: items.filter((it) => it.category === cat.id)
    })).filter((g) => g.items.length);
    return { items, groups };
  }

  /* Same provenance rule as the RoCE engine: name the matched sample and its
   * formula, or state that the engine derived the quantity. */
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
      const hit = segments.find((seg) => Math.abs(seg.perRack - perRack) < 1e-6);
      if (hit) {
        if (!/命中样例/.test(item.basis)) item.basis = `${item.basis} · 命中样例 ${template.id} · 公式 ${hit.formula || 'n/a'} · 每柜 ${hit.perRack}`;
        item.templateRef = { id: template.id, formula: hit.formula, perRack: hit.perRack };
      } else if (!/命中样例|按引擎规则推导/.test(item.basis)) {
        item.basis = `${item.basis} · 无同构样例命中，按引擎规则推导`;
        item.templateRef = null;
      }
    });
  }

  function stats(r) {
    const network = r.bom.items.filter((i) => i.category.startsWith('N'));
    const server = r.bom.items.filter((i) => i.category.startsWith('S'));
    return {
      lines: r.bom.items.length, networkLines: network.length, serverLines: server.length,
      totalSwitchCount: r.compute.switchCount + r.converged.switchCount + r.oob.switchCount + r.converged.border.lease + r.converged.border.internet,
      rackIncludedSwitchQty: r.oob.inRackTor,
      purchaseSwitchCount: Math.max(0, r.compute.switchCount + r.converged.switchCount + r.oob.switchCount + r.converged.border.lease + r.converged.border.internet - r.oob.inRackTor),
      totalOptics: r.input.includeOptics ? r.compute.optics + r.converged.ciOptics + r.converged.hpsOptics + r.converged.cpOptics
        + r.oob.optics100 + r.oob.optics400 + (r.oob.coreBorderOptics || 0) + r.oob.oobForOobOptics + (r.oob.managementPlan ? r.oob.managementPlan.uplinkOptics : 0) + (r.oob.fanoutPlan ? r.oob.fanoutPlan.totals.splitters : 0) + (r.converged.borderOptics || 0) + 10 : 0,
      totalBreakouts: r.converged.cpBreakouts + r.converged.hpsBreakouts,
      hpsServers: r.converged.hpsQty, appServers: r.converged.appQty,
      controlNodes: r.converged.controlNodes || 0,
      serverCount: r.converged.hpsQty + r.converged.appQty + (r.converged.controlNodes || 0),
      totalRacks: r.arch.racks, gpus: r.arch.gpus,
      cpUtilization: r.converged.cpUtilization, hpsUtilization: r.converged.hpsUtilization
    };
  }

  function calculate(rawInput) {
    const rawInputObj = rawInput && typeof rawInput === 'object' ? rawInput : {};
    const input = Object.assign({}, global.BOMEngine && global.BOMEngine.DEFAULTS ? global.BOMEngine.DEFAULTS : {}, rawInputObj);
    const invalidResult = (errors) => ({
      valid: false, networkType: 'ib', input,
      errors,
      warnings: [], arch: { racks: 0, requestedRacks: 0, gpus: 0, su: 0, errors: [], warnings: [] },
      compute: {}, converged: {}, oob: {},
      bom: { items: [], groups: [] },
      stats: { lines: 0, networkLines: 0, serverLines: 0, totalSwitchCount: 0, totalOptics: 0, totalBreakouts: 0, hpsServers: 0, appServers: 0, serverCount: 0, totalRacks: 0, gpus: 0, cpUtilization: 0, hpsUtilization: 0 }
    });
    const rawRacks = Object.prototype.hasOwnProperty.call(rawInputObj, 'racks') ? rawInputObj.racks : 112;
    const racksValue = Number(rawRacks);
    if (!Number.isFinite(racksValue) || !Number.isInteger(racksValue) || racksValue < 1) {
      return invalidResult([`机柜数量必须是大于 0 的整数；收到 ${String(rawRacks)}。`]);
    }
    const inputErrors = BASE.helpers.validateServerInput(rawInputObj, HPS_FORMS, BASE.PORT_FORMS);
    if (inputErrors.length) return invalidResult(inputErrors);
    input.racks = racksValue;
    input.networkType = 'ib';
    input.hpsServers = Math.max(0, n0(input.hpsServers));
    if (Array.isArray(input.appServerGroups)) {
      input.appServerGroups = input.appServerGroups.map((group) => Object.assign({}, group, { qty: Number(group.qty) }));
    } else if (input.appServers !== undefined) {
      input.appServers = Math.max(0, n0(input.appServers));
    }
    const arch = resolve(input);
    if (arch.errors.length) {
      return { valid: false, networkType: 'ib', errors: arch.errors, warnings: arch.warnings, input, arch, bom: { items: [], groups: [] }, stats: { lines: 0, networkLines: 0, serverLines: 0, totalSwitchCount: 0, totalOptics: 0, totalBreakouts: 0, hpsServers: 0, appServers: 0, serverCount: 0, totalRacks: 0, gpus: 0, cpUtilization: 0, hpsUtilization: 0 } };
    }
    const compute = computeNetwork(arch);
    const converged = convergedNetwork(arch, compute, input);
    const oob = oobNetwork(arch);
    arch.computeTierLabel = arch.computeTier === 'two' ? 'Two-Tier 两层' : 'Three-Tier 三层';
    arch.convergedTierLabel = arch.convergedTier === 'two' ? 'Two-Tier 两层' : 'Three-Tier 三层';
    arch.tierLabel = arch.computeTierLabel;
    arch.planeLabel = 'Quantum-3 InfiniBand';
    arch.rows = arch.su;
    arch.du = 0;
    const r = { valid: true, networkType: 'ib', warnings: [...arch.warnings, ...(converged.warnings || [])], errors: [...arch.errors], input, arch, compute, converged, oob };
    if (global.BOMArchitecture) {
      global.BOMArchitecture.apply(r, input);
      if ((r.errorDetails || []).some((detail) => detail && detail.field === 'oob.oobCore')) {
        r.bom = { items: [], groups: [] };
        r.stats = { lines: 0, networkLines: 0, serverLines: 0, totalSwitchCount: 0, totalOptics: 0, totalBreakouts: 0, hpsServers: 0, appServers: 0, serverCount: 0, totalRacks: 0, gpus: 0, cpUtilization: 0, hpsUtilization: 0 };
        return r;
      }
    }
    const mgmtPlan = global.BOMEngine.helpers.buildOobManagementPlan(r);
    r.oob.managementPlan = mgmtPlan;
    r.oob.switchCount += mgmtPlan.switchCount;
    r.bom = buildBom(r, input);
    if (global.BOMArchitecture) global.BOMArchitecture.annotate(r);
    if (converged.capacityExpansion) {
      const exp = converged.capacityExpansion;
      r.warnings.push(`Control / Shared Common Core 已按工程容量扩展：Control Spine ${exp.cpSpineFrom} → ${exp.cpSpineTo} 台（${exp.controlCages}/64 cages），Common Core ${exp.ciCoreFrom} → ${exp.ciCoreTo} 台（${exp.coreCages}/64 cages）。该处理属于非公开设计点工程推导，需 NVIDIA 复核。`);
      if (exp.sparseControlCore) r.warnings.push(`当前规模无法采用 Control Spine 全量互连 Core 的 64-cage 组合；已按项目稀疏互联（每 Control Spine 最多 ${exp.coreLinksPerControlSpine} 个 Core Group）输出，必须另行进行拓扑与带宽签核，不得称为标准 NV RD。`);
      r.reviewRequired = true;
      r.bom.items.forEach((item) => { item.extrapolated = true; });
    }
    if (r.arch && r.arch.su > 36) {
      r.reviewRequired = true;
      r.bom.items.forEach((item) => { item.extrapolated = true; });
      const message = `当前 ${r.arch.su} SU Groups / ${r.arch.racks} 柜超过公开 36 SU Groups / 576 柜范围；本 BOM 是外部工程估算，需 NVIDIA 定制设计复核。`;
      r.warnings = r.warnings || [];
      if (!r.warnings.includes(message)) r.warnings.push(message);
    }
    annotateTemplateBasis(r, 'infiniBand');
    r.converged.rdSizingMode = converged.rdSizingMode;
    r.converged.rdMinServerQty = converged.rdMinServerQty;
    r.converged.requestedHpsQty = converged.requestedHpsQty;
    if (converged.rdHpsLeafBaseline !== undefined) r.converged.rdHpsLeafBaseline = converged.rdHpsLeafBaseline;
    r.stats = stats(r);
    r.notes = [
      { title: 'IB 规模', body: `${arch.racks} 柜 / ${arch.su} SU Group / ${arch.gpus} GPU；每 SU Group 16 柜、18 个 compute tray、72 GPU/柜。` },
      { title: 'IB 计算网', body: `Q3400 Leaf ${compute.leaves} 台 / Spine ${compute.spines} 台${compute.cores ? ` / Core ${compute.cores} 台` : ''}；Node-Leaf ${compute.trayLeafLinks} 条、Leaf-Spine ${compute.leafSpineLinks} 条 800G 链路。` },
      { title: 'UFM', body: 'UFM Appliance 2 台，FNM 连接 4 条；UFM 位于 Core Pod。' },
      { title: 'Converged', body: `${arch.convergedTier === 'two' ? 'Two-Tier' : 'Three-Tier'}：TAN Leaf ${converged.ciLeaf} / CI Spine ${converged.ciSpine}${converged.ciCore ? ` / Core ${converged.ciCore}` : ''}；HPS Leaf ${converged.hpsLeaf}。` },
      { title: 'OOB', body: `按 16 柜行：每行 2×SN4700 OOB Spine、7×SN2201 行末管理；每柜 2×SN2201 TOR。` }
    ];
    if (Object.keys(r.architectureOverrides || {}).length) r.notes.push({ title: '人工架构覆盖', body: `${Object.keys(r.architectureOverrides).length} 项设备数量由用户固定；已重新计算相关链路、容量与 BOM。标记“人工覆盖”的行不是 NV RA 标准设计点。` });
    return r;
  }

  global.BOMEngineIB = { calculate, HPS_FORMS, helpers: { opticsBreakdown }, PROFILE: {
    id: 'nvidia-ncp-rd-gb300-quantum3-ib-v5.1', vendor: 'NVIDIA',
    title: 'NCP RD · GB300 NVL72 + Quantum-3 InfiniBand', version: 'v5.1',
    sourceDoc: 'NVIDIA Cloud Partner Reference Design: GB300 NVL72 Systems with Quantum-3 InfiniBand (RD-12505-001-V5.1)'
  } };
})(typeof window !== 'undefined' ? window : globalThis);
