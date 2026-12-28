/* ============================================================================
   AOLANI BOM Studio — auditable manual architecture overrides
   Recomputes dependent quantities in both engines; does not edit BOM cells.
   ========================================================================== */
(function (global) {
  'use strict';

  const NODES = {
    computeLeaf: { label: '计算 Leaf', path: 'compute.leaves', min: 0, max: 100000, unit: '台' },
    computeSpine: { label: '计算 Spine', path: 'compute.spines', min: 0, max: 100000, unit: '台' },
    superSpine: { label: 'SuperSpine / Core', path: 'compute.superspines', min: 0, max: 100000, unit: '台' },
    ciLeaf: { label: 'TAN Leaf', path: 'converged.ciLeaf', min: 0, max: 100000, unit: '台' },
    ciSpine: { label: '共用 Spine', path: 'converged.ciSpine', min: 0, max: 100000, unit: '台' },
    ciCore: { label: '融合网 Core', path: 'converged.ciCore', min: 0, max: 100000, unit: '台' },
    hpsLeaf: { label: 'HPS Leaf', path: 'converged.hpsLeaf', min: 0, max: 100000, unit: '台' },
    controlLeaf: { label: 'OBJ&CP Leaf', path: 'converged.cpLeaf', min: 0, max: 100000, unit: '台' },
    oobInRackTor: { label: 'SN2201 机架 TOR', path: 'oob.inRackTor', min: 0, max: 100000, unit: '台' },
    oobMgmtLeaf: { label: 'SN2201 管理 Leaf', path: 'oob.suMgmtLeaf', min: 0, max: 100000, unit: '台' },
    oobSpine: { label: 'OOB Spine（每组/行）', path: 'oob.perSuSpine', min: 0, max: 100000, unit: '台' },
    oobOtherSpine: { label: 'OOB Spine（其他 / Core Pod）', path: 'oob.otherSpine', min: 0, max: 100000, unit: '台' },
    oobCorePodLeaf: { label: 'OOB Core Pod Leaf', path: 'oob.coreLeaf', min: 0, max: 100000, unit: '台' },
    oobCore: { label: 'OOB Core', path: 'oob.oobCore', min: 0, max: 100000, unit: '台' },
    oobForOob: { label: 'OOB for OOB', path: 'oob.oobForOob', min: 0, max: 100000, unit: '台' },
    hpsSpine: { label: 'HPS Spine', path: 'converged.hpsSpine', min: 0, max: 100000, unit: '台' },
    controlSpine: { label: 'Control Spine', path: 'converged.cpSpine', min: 0, max: 100000, unit: '台' },
    borderLease: { label: '专线 Border Leaf', path: 'converged.border.lease', min: 0, max: 100000, unit: '台' },
    borderInternet: { label: '互联网 Border Leaf', path: 'converged.border.internet', min: 0, max: 100000, unit: '台' },
    borderFirewall: { label: 'Firewall', path: 'converged.border.firewall', min: 0, max: 100000, unit: '台' }
  };

  function readPath(root, path) {
    return path.split('.').reduce((value, part) => value && value[part], root);
  }

  function writePath(root, path, value) {
    const parts = path.split('.');
    let target = root;
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (!target[parts[i]] || typeof target[parts[i]] !== 'object') target[parts[i]] = {};
      target = target[parts[i]];
    }
    target[parts[parts.length - 1]] = value;
  }

  function integer(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : null;
  }

  function normalize(overrides) {
    const clean = {};
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return clean;
    Object.keys(NODES).forEach((key) => {
      if (!Object.prototype.hasOwnProperty.call(overrides, key)) return;
      const raw = Number(overrides[key]);
      // Invalid overrides are not silently clamped to 0: they are reported and
      // skipped so the automatic value remains the only applied quantity.
      if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < NODES[key].min || raw > NODES[key].max) return;
      clean[key] = raw;
    });
    return clean;
  }

  function validateOverrides(overrides) {
    const errors = [];
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return errors;
    Object.keys(NODES).forEach((key) => {
      if (!Object.prototype.hasOwnProperty.call(overrides, key)) return;
      const node = NODES[key];
      const raw = Number(overrides[key]);
      if (!Number.isFinite(raw) || !Number.isInteger(raw)) {
        errors.push({ key, field: node.label, value: overrides[key], range: `${node.min}–${node.max}`, message: `${node.label} 的人工覆盖值“${String(overrides[key])}”不是整数，已忽略。` });
      } else if (raw < node.min || raw > node.max) {
        errors.push({ key, field: node.label, value: raw, range: `${node.min}–${node.max}`, message: `${node.label} 的人工覆盖值 ${raw} 超出允许范围 ${node.min}–${node.max}，已忽略。` });
      }
    });
    return errors;
  }

  function automaticValues(result) {
    return Object.keys(NODES).reduce((values, key) => {
      values[key] = readPath(result, NODES[key].path);
      return values;
    }, {});
  }

  function deriveCompute(result) {
    const c = result.compute;
    const ib = result.networkType === 'ib';
    c.leafSpineLinks = c.leaves * c.leafUplinkFactor;
    c.totalLinks = c.trayLeafLinks + c.leafSpineLinks + c.spineSuperLinks;
    c.switchCount = c.leaves + c.spines + c.superspines;
    if (ib) {
      c.cores = c.superspines;
      // One OSFP per single-port CX-8, then per-device twin-port rounding.
      c.hostOptics = c.trayLeafLinks;
      if ((!c.leaves && c.trayLeafLinks) || (!c.spines && c.leafSpineLinks) || (!c.cores && c.spineSuperLinks)) {
        c.leafDownOptics = 0; c.leafUpOptics = 0; c.spineOptics = 0; c.spineUpOptics = 0; c.coreOptics = 0; c.switchOptics = 0;
        c.optics = c.hostOptics;
        result.errors = result.errors || [];
        result.errors.push('IB 计算网存在链路但交换机数量为 0：Leaf/Spine/Core 必须大于 0，或先移除对应链路。');
        result.valid = false;
      } else {
        Object.assign(c, global.BOMEngineIB.helpers.opticsBreakdown(c));
        c.optics = c.hostOptics + c.switchOptics;
      }
    } else {
      // Per-switch rounding matters for Quad's 63x400G-equivalent leaf ports.
      Object.assign(c, global.BOMEngine.helpers.computeOpticsBreakdown(c));
    }
  }

  function deriveConverged(result) {
    const cv = result.converged;
    const a = result.arch;
    const ib = result.networkType === 'ib';
    const three = a.convergedTier === 'three';
    cv.ciLeafSpine = three ? cv.ciLeaf * (ib ? 32 : (a.plane === 'dual' ? 32 : 28)) : cv.ciLeaf * cv.ciSpine;
    cv.ciSpineCore = three ? cv.ciSpine * (ib ? 12 : 24) : 0;
    cv.ciLinks = cv.ciTrayLeaf + cv.ciLeafSpine + cv.ciSpineCore;

    cv.hpsCapacity = cv.hpsLeaf * 64;
    cv.hpsUplinks = cv.hpsLeaf * cv.hpsUplinkFactor;
    cv.hpsSpineCore = three ? cv.hpsSpine * 48 : 0;
    cv.hpsLinks = cv.hpsLeafPorts + cv.hpsUplinks + cv.hpsSpineCore;
    cv.hpsUtilization = cv.hpsCapacity ? cv.hpsLeafPorts / cv.hpsCapacity : (cv.hpsLeafPorts ? Infinity : 0);

    cv.cpCapacity = cv.cpLeaf * 120;
    cv.cpUplinks = cv.cpLeaf * (a.projectTwoTier ? 16 : 4);
    const spineCoreLinks = (ib ? cv.cpSpine * cv.ciCore : cv.cpSpine * 2);
    cv.cpSpineCore = cv.cpSpine ? spineCoreLinks : 0;
    cv.cpLinks = cv.requiredCpPorts + cv.cpUplinks + cv.cpSpineCore;
    cv.cpUtilization = cv.cpCapacity ? cv.requiredCpPorts / cv.cpCapacity : (cv.requiredCpPorts ? Infinity : 0);

    cv.totalLinks = cv.ciLinks + cv.hpsLinks + cv.cpLinks;
    // Single physical media model for base results and every override.
    if (global.BOMEngine && global.BOMEngine.helpers && global.BOMEngine.helpers.buildConvergedOpticalModel) {
      global.BOMEngine.helpers.buildConvergedOpticalModel(result);
    }
    // Common core belongs to CI/HPS/control jointly; count it exactly once.
    cv.switchCount = cv.ciLeaf + cv.ciSpine + cv.ciCore + cv.hpsLeaf + cv.hpsSpine + cv.cpLeaf + cv.cpSpine;
  }

  function deriveOob(result) {
    const o = result.oob;
    o.oobSpine = o.perSuSpine + o.otherSpine;
    if (result.networkType === 'ib') {
      const coreLeaf = Number(o.coreLeaf ?? o.corePodLeaf ?? (4 + 2 * Math.floor(o.oobSU / 8)));
      o.coreLeaf = o.corePodLeaf = coreLeaf;
    }
    o.leafTotal = o.inRackTor + o.suMgmtLeaf + o.oobForOobLeaf + (result.networkType === 'ib' ? o.coreLeaf : 0);
    o.opticalLeafs = o.leafTotal - o.inRackTor;
    o.links100 = o.leafTotal * 2;
    // Leaf-facing 100G only. The 400G Spine fanout optics count is separate.
    o.optics100 = o.links100;
    const oobCoreCount = Number(o.oobCore) || 0;
    o.coreBorderLinks = oobCoreCount > 0 ? (Number.isFinite(o.coreBorderLinks) ? o.coreBorderLinks : 4) : 0;
    o.coreBorderOptics = o.coreBorderLinks * 2;
    o.links400 = oobCoreCount > 0 ? Math.max(0, o.oobSpine * 2 + 4 - o.coreBorderLinks) : 0;
    if (!Number.isFinite(o.oobForOobOptics)) o.oobForOobOptics = 0;
    o.coreTwinPortOptics = oobCoreCount > 0 ? oobCoreCount * Math.ceil(o.links400 / oobCoreCount / 2) : 0;
    o.spineSinglePortOptics = o.links400;
    o.optics400 = o.spineSinglePortOptics + o.coreTwinPortOptics;
    o.inRackDac = 0;
    o.switchCount = o.leafTotal + o.oobSpine + o.oobCore + o.oobForOob;
  }

  function validateCapacity(result) {
    const warnings = result.warnings;
    const warn = (message) => { if (!warnings.includes(message)) warnings.push(message); };
    const a = result.arch, cv = result.converged, o = result.oob;
    const checks = [];
    if (a.convergedTier === 'three') {
      const links = cv.ciSpineCore + cv.hpsSpineCore + cv.cpSpineCore;
      checks.push({ id: 'commonCore', used: links, capacity: cv.ciCore * 128, unit: '400G ports' });
      if (links > cv.ciCore * 128) warn(`三层共享 Common Core 的 400G 端口需 NVIDIA 复核：CI + HPS + Control 图示合计 ${links}，当前 ${cv.ciCore} 台 Core 的 128×400G 逻辑端口仅 ${cv.ciCore * 128}。本工具保留 RA 表/图数量，不自动推导核心端口分配；还需计入 Border 上联。`);
    }
    if (a.convergedTier === 'two' && cv.ciSpine) {
      const ports = cv.ciLeaf + Math.ceil(cv.hpsUplinks / cv.ciSpine) + Math.ceil(cv.cpUplinks / cv.ciSpine);
      checks.push({ id: 'convergedSpine', used: ports, capacity: 128, unit: '400G ports/spine' });
      if (ports > 128) warn(`按均分上联估算，共享 Spine 每台需约 ${ports} 个 400G 端口（CI + HPS + Control），超过 SN5610 的 128 个；请与 NVIDIA 确认实际连接分配或调整 HPS Leaf。`);
    }
    if (o.oobSU && o.perSuSpine) {
      const racksPerGroup = result.arch.racks / o.oobSU;
      const leavesPerGroup = racksPerGroup * 2 + o.suMgmtLeaf / o.oobSU;
      const spinesPerGroup = o.perSuSpine / o.oobSU;
      const ports = Math.ceil(leavesPerGroup / spinesPerGroup) + 2;
      checks.push({ id: 'oobGroupSpine', used: ports, capacity: 32, unit: 'physical ports/spine' });
      if (ports > 32) warn(`OOB 每组 Spine 端口预算需深化：按每 Leaf 双 100G 上联估算约 ${ports} 个物理端口/SN4700，超过 32。RA 未给出通用拆分 BOM；请选择增加 Spine、变更上联分配或拆分方案，当前仅为概念设计。`);
    }
    if (o.oobCore) {
      const ports = Math.ceil(o.oobSpine * 2 / o.oobCore) + 2;
      checks.push({ id: 'oobCore', used: ports, capacity: 128, unit: '400G ports/core' });
      if (ports > 128) warn(`OOB Core 端口预算超过设计容量：估算 ${ports} 个 400G 端口/Core，超过 128；请增加 OOB Core 或重新规划上联。`);
    }
    result.capacityChecks = checks;
  }


  function capacityErrors(result) {
    const errors = result.errors || (result.errors = []);
    const details = result.errorDetails || (result.errorDetails = []);
    const add = (message, detail) => {
      if (!errors.includes(message)) errors.push(message);
      details.push(Object.assign({ code: 'REQUIRED_DEVICE_ZERO', value: 0, range: '>=1' }, detail || {}));
    };
    const c = result.compute, cv = result.converged, a = result.arch || {};
    if (c.leaves === 0 && c.trayLeafLinks > 0) add('计算 Leaf 数量为 0，但仍有 Tray-Leaf 链路；必需设备不能为 0。', { field: 'compute.leaves' });
    if (c.spines === 0 && c.leafSpineLinks > 0) add('计算 Spine 数量为 0，但仍有 Leaf-Spine 链路；必需设备不能为 0。', { field: 'compute.spines' });
    if ((c.superspines || 0) === 0 && c.spineSuperLinks > 0) add('SuperSpine/Core 数量为 0，但仍有 Spine-SuperSpine 链路；必需设备不能为 0。', { field: 'compute.superspines' });
    const cageLimit = result.networkType === 'ib' ? 72 : 64;
    const checkComputeCages = (label, field, modules, devices) => {
      if (!(Number(modules) > 0) || !(Number(devices) > 0)) return;
      const perDevice = Math.ceil(Number(modules) / Number(devices));
      if (perDevice > cageLimit) {
        add(`${label} 光学笼位超预算：每台需 ${perDevice} 个，上限 ${cageLimit} 个（${devices} 台）；请增加设备数量或降低链路/端口规模。`, {
          code: 'OPTICAL_CAGE_OVERFLOW', field, value: perDevice, limit: cageLimit, devices, range: `0–${cageLimit} cages/device`
        });
      }
    };
    if (!(result.input && result.input.topologyCapacityDeferred)) {
      checkComputeCages('计算 Leaf', 'compute.leaves', (Number(c.leafDownOptics) || 0) + (Number(c.leafUpOptics) || 0), c.leaves);
      checkComputeCages('计算 Spine', 'compute.spines', (Number(c.spineOptics) || 0) + (Number(c.spineUpOptics) || 0), c.spines);
      checkComputeCages('SuperSpine / Core', 'compute.superspines', Number(c.superSpineOptics != null ? c.superSpineOptics : c.coreOptics) || 0, c.superspines);
    }
    if (cv.ciLeaf === 0 && cv.ciTrayLeaf > 0) add('CI Leaf 数量为 0，但仍有 compute in-band 接入链路。', { field: 'converged.ciLeaf' });
    if (cv.ciSpine === 0 && cv.ciLeafSpine > 0) add('CI Spine 数量为 0，但仍有 CI Leaf-Spine 链路。', { field: 'converged.ciSpine' });
    if (a.convergedTier === 'two' && Number(cv.ciLeaf) > 0 && !(Number(cv.ciSpine) > 0)) {
      add('两层融合网存在 CI Leaf 但 CI Spine 数量为 0；两层共用 Spine 为必需设备。', { field: 'converged.ciSpine' });
    }
    if (a.convergedTier === 'three' && (Number(cv.ciSpine) > 0 || Number(cv.ciLeaf) > 0) && !(Number(cv.ciCore) > 0)) {
      add('三层融合网存在 CI 接入/Spine 但 Common Core 数量为 0；三层共享 Core 为必需设备。', { field: 'converged.ciCore' });
    }
    if (cv.hpsLeaf === 0 && cv.hpsLeafPorts > 0) add('HPS Leaf 数量为 0，但仍有 HPS 服务器端口需求；请扩容或恢复自动。', { field: 'converged.hpsLeaf' });
    if (cv.cpLeaf === 0 && cv.requiredCpPorts > 0) add('Control Leaf 数量为 0，但仍有控制/普通服务器端口需求；请扩容或恢复自动。', { field: 'converged.cpLeaf' });
    if (cv.hpsUtilization > 1) add(`HPS Leaf 容量不足：需要 ${cv.hpsLeafPorts} 个 400G 下行，当前仅 ${cv.hpsCapacity} 个。`);
    if (cv.cpUtilization > 1) add(`Control Leaf 容量不足：需要 ${cv.requiredCpPorts} 个 400G 下行，当前仅 ${cv.cpCapacity} 个。`);
    const o = result.oob || {};
    if (!(Number(o.oobCore) > 0)) add('OOB Core 数量为 0，无法构成 OOB 管理冗余核心与跨域链路；请至少配置 2 台 OOB Core。', { field: 'oob.oobCore' });
    if (Number(a.racks) > 0 && Number(o.oobSU) > 0 && !(Number(o.perSuSpine) > 0)) {
      add('OOB Spine（每组/行）数量为 0，但存在 OOB 接入/机柜行；每组必须至少保留 OOB Spine 冗余上联。', { field: 'oob.perSuSpine' });
    }
    if (errors.length) result.valid = false;
    return errors;
  }

  function opticsCapacity(result) {
    const checks = (result.converged && result.converged.opticalCageChecks) || [];
    const bad = checks.filter((check) => (Number(check.used) > 0 || Number(check.devices) > 0) && !check.valid);
    if (!bad.length) return [];
    const errors = result.errors || (result.errors = []);
    bad.forEach((check) => {
      const options = `可选：把 ${check.deviceLabel || check.deviceKey} 增至约 ${Math.ceil(check.used / check.capacity) * check.devices} 台、降低上联/分支，或改用可容纳该端口数的模块形态。`;
      const message = `${check.deviceLabel || check.deviceKey} 光学笼位超预算：每台需 ${check.used} 个，上限 ${check.capacity} 个（共 ${check.devices} 台）。${options}`;
      if (!errors.includes(message)) errors.push(message);
      (result.errorDetails = result.errorDetails || []).push({ code: 'OPTICAL_CAGE_OVERFLOW', deviceKey: check.deviceKey, field: check.deviceLabel || check.deviceKey, value: check.used, limit: check.capacity, devices: check.devices, range: `0–${check.capacity} cages/device` });
    });
    result.valid = false;
    result.reviewRequired = true;
    result.reviewChecks = bad.map((check) => ({ deviceKey: check.deviceKey, used: check.used, capacity: check.capacity, devices: check.devices }));
    return bad;
  }

  function apply(result, input) {
    result.warnings = Array.isArray(result.warnings) ? result.warnings : [];
    result.errors = Array.isArray(result.errors) ? result.errors : [];
    result.errorDetails = Array.isArray(result.errorDetails) ? result.errorDetails : [];
    const overrideErrors = validateOverrides(input && input.architectureOverrides);
    overrideErrors.forEach((error) => {
      if (!result.errors.includes(error.message)) result.errors.push(error.message);
      result.errorDetails.push(Object.assign({ code: 'INVALID_OVERRIDE' }, error));
    });
    if (overrideErrors.length) result.valid = false;
    const overrides = normalize(input && input.architectureOverrides);
    const auto = automaticValues(result);
    result.architectureAuto = auto;
    result.architectureOverrides = overrides;
    const keys = Object.keys(overrides);
    if (!keys.length) {
      capacityErrors(result);
      validateCapacity(result);
      opticsCapacity(result);
      return result;
    }

    keys.forEach((key) => writePath(result, NODES[key].path, overrides[key]));
    deriveCompute(result);
    deriveConverged(result);
    deriveOob(result);

    const cv = result.converged;
    if (cv.hpsUtilization > 1) result.warnings.push(`人工 HPS Leaf 容量不足：需要 ${cv.hpsLeafPorts} 个 400G 下行，当前仅 ${cv.hpsCapacity} 个；BOM 按人工数量保留，请扩容或恢复自动。`);
    if (cv.cpUtilization > 1) result.warnings.push(`人工 Control Leaf 容量不足：需要 ${cv.requiredCpPorts} 个 400G 下行，当前仅 ${cv.cpCapacity} 个；BOM 按人工数量保留，请扩容或恢复自动。`);
    if (result.compute.leaves < result.compute.autoLeaves) result.warnings.push('人工计算 Leaf 数量低于 RA 需求；下联端口与无阻塞设计需由网络工程师复核。');
    result.warnings.push(`当前启用 ${keys.length} 项人工架构覆盖；相关链路、光模块、容量与 BOM 已联动重算，覆盖项不再代表 NV RA 标准配置。`);
    capacityErrors(result);
    validateCapacity(result);
    opticsCapacity(result);
    return result;
  }

  const ROW_MATCHERS = {
    computeLeaf: (i) => i.category === 'N1' && /(计算 Leaf|Q3400-RA Leaf)$/.test(i.model),
    computeSpine: (i) => i.category === 'N1' && /(计算 Spine|Q3400-RA Spine)$/.test(i.model),
    superSpine: (i) => i.category === 'N1' && /(SuperSpine|Q3400-RA Core)$/.test(i.model),
    ciLeaf: (i) => i.category === 'N2' && /(Compute In-Band Leaf|Compute Leaf|TAN Leaf)$/.test(i.model),
    ciSpine: (i) => i.category === 'N2' && /(Compute In-Band Spine|Compute Spine|共用 Spine|融合网 Compute Spine|TAN Spine)$/.test(i.model),
    ciCore: (i) => i.category === 'N2' && /融合网 Core$/.test(i.model),
    hpsLeaf: (i) => i.category === 'N3' && /HPS Leaf$/.test(i.model),
    hpsSpine: (i) => i.category === 'N3' && /HPS Spine$/.test(i.model),
    controlLeaf: (i) => i.category === 'N4' && /(Control Leaf|OBJ&CP Leaf)$/.test(i.model),
    controlSpine: (i) => i.category === 'N4' && /(Control Spine|OBJ&CP Spine|控制面\/数据湖 Spine)$/.test(i.model),
    borderLease: (i) => i.category === 'N2' && /^Border Leaf - 专线/.test(i.model),
    borderInternet: (i) => i.category === 'N2' && /^Border Leaf - 互联网/.test(i.model),
    borderFirewall: (i) => i.category === 'N2' && /^Firewall（旁挂/.test(i.model),
    oobInRackTor: (i) => i.category === 'N5' && /机架内? ?TOR|机架 TOR/.test(i.model),
    oobMgmtLeaf: (i) => i.category === 'N5' && /(电源架\/交换管理|行末.*OOB.*管理|行末管理)/.test(i.model),
    oobSpine: (i) => i.category === 'N5' && /OOB Spine（每\s*(SU\s*组|行)）/.test(i.model),
    oobOtherSpine: (i) => i.category === 'N5' && /OOB Spine（(其他服务器\/网络|Core Pod)）/.test(i.model),
    oobCore: (i) => i.category === 'N5' && /OOB Core$/.test(i.model),
    oobForOob: (i) => i.category === 'N5' && /OOB\(OOB\)|OOB for OOB/.test(i.model)
  };

  function annotate(result) {
    const ordinal = {};
    result.bom.items.forEach((item) => {
      ordinal[item.category] = (ordinal[item.category] || 0) + 1;
      item.itemUid = `${item.category}-${String(ordinal[item.category]).padStart(3, '0')}`;
    });
    const overrides = result.architectureOverrides || {};
    Object.keys(overrides).forEach((key) => {
      const match = ROW_MATCHERS[key];
      if (!match) return;
      result.bom.items.forEach((item) => {
        if (!match(item)) return;
        item.tag = 'manual';
        item.manualKey = key;
        if (!String(item.basis).startsWith('人工架构覆盖')) item.basis = `人工架构覆盖（RA 自动 ${result.architectureAuto[key]}） · ${item.basis}`;
      });
    });
    result.manualBomLines = result.bom.items.filter((item) => item.tag === 'manual').length;
    return result;
  }

  function diffBom(before, after) {
    if (!before || !after || !after.valid) return [];
    const key = (item) => `${item.category}|${item.model}`;
    const oldItems = new Map(before.bom.items.map((item) => [key(item), item]));
    const newItems = new Map(after.bom.items.map((item) => [key(item), item]));
    const keys = new Set([...oldItems.keys(), ...newItems.keys()]);
    const changes = [];
    keys.forEach((id) => {
      const previous = oldItems.get(id);
      const next = newItems.get(id);
      const oldQty = previous && previous.qty !== null && previous.qty !== undefined ? previous.qty : null;
      const newQty = next && next.qty !== null && next.qty !== undefined ? next.qty : null;
      if (oldQty === newQty) return;
      changes.push({ category: (next || previous).category, model: (next || previous).model, before: oldQty, after: newQty, unit: (next || previous).unit });
    });
    return changes.sort((a, b) => Math.abs((b.after || 0) - (b.before || 0)) - Math.abs((a.after || 0) - (a.before || 0)));
  }

  global.BOMArchitecture = { NODES, normalize, apply, annotate, diffBom, readPath, automaticValues };
})(typeof window !== 'undefined' ? window : globalThis);
