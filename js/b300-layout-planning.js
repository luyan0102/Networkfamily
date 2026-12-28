/* HGX B300 rack planning adapter.
 *
 * The BOM remains authoritative. This module converts its HGX node/SU counts
 * into an explicit planning density and then reuses the shared rack geometry,
 * editor and SVG serializer. It deliberately does not inherit GB300 tray/rack
 * or HAC power/location rules. Missing engineering data stays an error/draft.
 */
(function (global) {
  'use strict';

  function isResult(result) { return !!(result && result.input && result.input.platform === 'b300'); }
  function isPlan(state) { return !!(state && state.backbone && state.backbone.layoutKind === 'b300'); }
  function numeric(value) {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  function ceiling(a, b) { return Math.ceil(a / b); }
  function pool(total, perRack) {
    const out = [];
    let left = Math.max(0, Math.round(Number(total) || 0));
    while (left > 0) { const take = Math.min(perRack, left); out.push(take); left -= take; }
    return out;
  }
  function sourceInfo(result) {
    const ib = result.networkType === 'ib';
    return {
      id: ib ? 'RD-12520-001-V4.1' : 'NVIS138-NCPRA-B300',
      doc: global.ReferenceProfiles?.get('b300', result.networkType)?.source?.file || null,
      densityText: `${result.arch.nodesPerSU} nodes/SU · ${result.arch.su} SU${ib && result.arch.su >= 4 ? ` (${result.arch.su / 4} groups of 4 SUs)` : ''}`
    };
  }
  function params(result, settings) {
    const field = settings.platformInputs || {};
    // UI aliases are normalized into names retained in project JSON/import.
    const aliases = { nodesPerRack: 'density', nodePowerKw: 'powerKw', nodeRu: 'ru' };
    const picked = {};
    Object.entries(field).forEach(([key, value]) => { picked[aliases[key] || key] = value; });
    return {
      density: numeric(picked.density),
      nodePowerKw: numeric(picked.powerKw),
      nodeRu: numeric(picked.ru) || 4
    };
  }
  function defaultParams(result, settings) {
    if (result.networkType === 'roce') return params(result, settings);
    // The IB RD deliberately supplies no fixed HGX server-per-rack ratio.
    // Before an explicit project density is supplied, produce no guessed rack map.
    const existing = result.layoutDensity;
    const prepared = params(result, settings);
    if (existing && !settings.platformInputs?.density) prepared.density = numeric(existing);
    return prepared;
  }

  function defaultState(result, settings = {}) {
    const information = sourceInfo(result);
    const initial = {
      roomName: settings.roomName || 'Hall / HGX B300 概念布局',
      roomId: settings.roomId || 'DH-B300',
      widthMm: 18000, depthMm: 14000, widthMmPerRack: 600, depthMmPerRack: 1200,
      aisleMm: 1500, rowMarginMm: 1600, sitePowerMw: 25, coolingMw: 25, ruin: 48,
      maxRacksPerRow: 16, rows: null, evidenceOk: true,
      ...settings,
      platformInputs: { ...(settings.platformInputs || {}) }
    };
    const plan = defaultParams(result, initial);
    const a = result.arch;
    const density = result.networkType === 'ib'
      ? plan.density
      : (plan.density || numeric(a.planningNodesPerRack) || (a.coolingMode === 'air' ? 4 : 8));
    const su = Math.max(1, Number(a.su) || 1);
    const nodePerSu = Math.max(1, Number(a.nodesPerSU) || (result.networkType === 'ib' ? 72 : a.plane === 'dual' ? 32 : 64));
    // For IB, no explicit density is authorized. Do not turn a null/"待确认" into
    // an arbitrary estimated rack column. The form exposes this as a draft error.
    if (!density && result.networkType === 'ib') {
      const state = {
        schema: global.LayoutModel.SCHEMA,
        room: initial, settings: initial, input: JSON.parse(JSON.stringify(result.input)),
        inventory: { gpu: 0, computeSwitch: 0, convergedSwitch: 0, oobExternal: 0, coreSwitch: 0, hps: 0, app: 0, cdu: 0 },
        backbone: {
          layoutKind: 'b300', networkType: result.networkType, plane: a.plane,
          nodes: a.servers, gpus: a.gpus, racks: 0, hacCount: su, suCount: su,
          tier: a.computeTier, convergedTier: a.convergedTier
        },
        racks: [], rows: [], rowOverflow: 0,
        planning: { phase: 'concept-layout', source: information, density: null, nodePowerKw: plan.nodePowerKw, nodeRu: plan.nodeRu, explicitInputs: false, reservations: {
          controlNodes: result.converged.controlNodes || result.converged.appQty || 0,
          ufm: result.compute.ufm || 0,
          gpuOnlyPowerKw: a.servers * 8 * 1.1,
          gpuOnlyPowerNote: '仅 GPU 芯片理论下限（8×1.1kW/节点），不含 CPU/DPU/交换机等，不能代替节点电源预算。'
        } }
      };
      if (settings.platformInputs?.density) initial.platformInputs.density = settings.platformInputs.density;
      state.status = validate(state);
      return state;
    }
    if (result.networkType === 'roce' && !plan.density) settings.platformInputs.density = density;
    if (!initial.platformInputs.density) initial.platformInputs.density = density;
    if (initial.platformInputs.powerKw === undefined) initial.platformInputs.powerKw = plan.nodePowerKw;
    if (initial.platformInputs.ru === undefined) initial.platformInputs.ru = plan.nodeRu;
    const groupRacks = Math.max(1, ceiling(nodePerSu, density));
    const layoutArch = Object.assign({}, a, { racks: su * groupRacks, hacs: su, hacRacks: groupRacks, __gb300Adapter: true });
    const state = global.LayoutModel.defaultState(Object.assign({}, result, { arch: layoutArch }), initial);
    const groups = [...new Set(state.racks.map((rack) => rack.groupId))];
    groups.forEach((_, index) => {
      state.racks.filter((rack) => rack.groupId === groups[index]).forEach((rack) => {
        rack.groupId = `SU-${String(index + 1).padStart(2, '0')}`;
        rack.zone = String(rack.zone || '').replace(/HAC/g, 'SU');
      });
    });
    state.backbone = Object.assign({}, state.backbone, {
      layoutKind: 'b300', nodes: a.servers, density, suCount: su,
      networkType: result.networkType, plane: a.plane, platform: 'HGX B300 NVL8',
      railGrouping: a.railGrouping || 'eight-rail', rackCountIsEstimated: true
    });
    const nodesByRack = pool(a.nodesPerSU, density);
    let gpuIndex = 0;
    state.racks.forEach((rack) => {
      rack.density = density;
      rack.platform = 'b300';
      rack.planningPhase = 'concept-layout';
      if (rack.type === 'gpu') {
        // GB adapter seeds each NVL72 slot with 72 GPUs. Allocate exact HGX node
        // counts (including the remainder) instead of filling the final rack.
        const rackIndex = gpuIndex % nodesByRack.length;
        const nodes = nodesByRack[rackIndex];
        gpuIndex += 1;
        rack.label = `HGX B300-${String(rackIndex + 1).padStart(2, '0')}`;
        rack.member = nodes * 8;
        rack.nodeCount = nodes;
        rack.power = plan.nodePowerKw === null ? null : plan.nodePowerKw * nodes;
        rack.ru = plan.nodeRu * nodes;
        rack.powerSource = plan.nodePowerKw === null ? 'pending-node-power' : 'explicit-node-power';
        rack.source = `冻结 BOM：SU 组 ${rack.groupId} · ${density} HGX 节点/柜 · ${information.id}；RD 不提供完整机柜功率/柜内U位分解`;
        rack.cooling = result.input.coolingMode === 'liquid' || result.networkType === 'ib' ? 'Liquid' : 'Air';
      } else {
        // Per-rack power for switches/management in the legacy renderer was a GB300
        // project planning value. It is not silently promoted to a B300 RD figure.
        rack.sourceTag = 'assumption';
        rack.source = `沿用项目设备分组 / RU / 功率估算（非 B300 RD 机架原值）；设备数量来自冻结 BOM（${information.id}）。`;
      }
    });
    // No B300 RD value mandates GB300's 4×1.3MW CDU per HAC. Keep this as an
    // explicit facility option instead of auto-populating deceptive CDU lines.
    state.racks = state.racks.filter((rack) => rack.type !== 'cdu');
    state.racks.forEach((rack) => { rack.nodeRu = rack.type === 'gpu' ? plan.nodeRu : rack.ru; });
    state.planning = {
      phase: 'concept-layout', source: information, density, nodePowerKw: plan.nodePowerKw, nodeRu: plan.nodeRu,
      explicitInputs: true,
      reservations: {
        controlNodes: result.converged.controlNodes || result.converged.appQty || 0,
        ufm: result.compute.ufm || 0,
        gpuOnlyPowerKw: a.servers * 8 * 1.1,
        gpuOnlyPowerNote: '仅 GPU 芯片理论下限（8×1.1kW/节点），不含 CPU/DPU/交换机等，不能代替节点电源预算。'
      }
    };
    state.rows = global.LayoutModel.sortedRows(state);
    state.rows.forEach((row) => { row.role = String(row.role || '').replace(/\bHAC\b/g, 'SU'); });
    state.status = validate(state);
    return state;
  }

  function validate(state) {
    const errors = [], warnings = [];
    const plan = state.planning || {};
    const p = isPlan(state);
    if (p && state.backbone.networkType === 'ib' && !plan.density) errors.push({ key: 'b300-density-required', text: 'B300 IB RD 未提供节点/机柜固定比例。请按实际 OEM/机柜方案填写每柜 HGX 节点数（正整数）后才能生成落位。' });
    if (p && plan.density !== null && plan.density !== undefined && (!Number.isInteger(plan.density) || plan.density < 1)) errors.push({ key: 'b300-density-invalid', text: '每柜 HGX 节点数必须是正整数，不能用 GB300 的固定机柜比例代替。' });
    if (p && !plan.nodePowerKw) errors.push({ key: 'b300-node-power-required', text: '请填写整台 HGX 节点的规划功耗（kW/节点）。RD 的 1.1kW 仅是 GPU 芯片分量，不能代替 CPU/DPU/内存与整节点电源。' });
    if (p && plan.nodeRu && !Number.isFinite(plan.nodeRu)) errors.push({ key: 'b300-node-ru', text: '节点 U 位必须是正数。' });
    const ids = new Set(), slots = new Set();
    const ledger = new Map((state.rowLedger || []).map((row) => [String(row.id), Number(row.maxRacks) || 1]));
    const rows = global.LayoutModel.sortedRows(state);
    rows.forEach((row) => {
      const limit = ledger.get(String(row.rowId)) || state.settings.maxRacksPerRow;
      if (row.racks.length > limit) errors.push({ key: 'row-capacity', text: `${row.roomId} / Row ${row.rowId} 超过上限：${row.racks.length} / ${limit} 柜。` });
      row.racks.forEach((rack) => {
        if (ids.has(rack.id)) errors.push({ key: 'rack-unique', text: `重复机柜编号 ${rack.id}` });
        ids.add(rack.id);
        const slot = `${rack.roomId}|${rack.rowId}|${rack.position}`;
        if (slots.has(slot)) errors.push({ key: 'slot-collision', text: `机柜位置重复：${slot}` });
        slots.add(slot);
        if (rack.type === 'gpu' && rack.power === null) errors.push({ key: 'b300-gpu-power-unknown', text: `${rack.id} 的节点功耗未填，不能以 0 kW 作为正式容量校验。` });
        if (rack.power !== null && !(Number(rack.power) >= 0)) errors.push({ key: 'rack-power-invalid', text: `${rack.id} 功率必须为非负有限数。` });
        if (!(Number(rack.ru) >= 0)) errors.push({ key: 'rack-ru-invalid', text: `${rack.id} 的 U 位必须为非负数。` });
        else if (rack.ru > state.settings.ruin) errors.push({ key: 'rack-ru-over', text: `${rack.id} 需求 ${rack.ru}U > 标准机柜 ${state.settings.ruin}U；请减小节点密度或改用适配柜型。` });
        if (!(Number(rack.member) > 0)) errors.push({ key: 'rack-usage', text: `${rack.id} 未分配有效设备数量` });
      });
    });
    if (state.rowOverflow > 0) errors.push({ key: 'row-ledger-short', text: `Row 台账不足 ${state.rowOverflow} 行；请补充 Data Hall ledger，或调整机柜分组/密度。` });
    if (p) {
      const actualRacks = state.racks.filter((rack) => rack.type === 'gpu').length;
      if (actualRacks !== state.backbone.racks) errors.push({ key: 'b300-rack-total', text: `HGX 计算柜数量不一致：当前 ${actualRacks} / 规划骨架 ${state.backbone.racks}` });
      const gpu = state.racks.filter((r) => r.type === 'gpu').reduce((sum, rack) => sum + rack.member, 0);
      if (gpu !== state.backbone.gpus) errors.push({ key: 'b300-gpu-total', text: `GPU 总量不一致：布局 ${gpu} / BOM ${state.backbone.gpus}（每节点恒有 8 GPU）` });
      if (state.inventory) {
        const allComponents = state.racks.flatMap((r) => r.components || []);
        const hasComponents = allComponents.length > 0;
        const qty = (pattern) => allComponents.filter((part) => pattern.test(String(part.label || ''))).reduce((n, part) => n + (Number(part.qty) || 0), 0);
        const actual = {
          computeSwitch: hasComponents ? qty(/Compute Leaf|Two-Tier Spine|Compute Spine/) : state.racks.filter((r) => r.type === 'spx').reduce((n, r) => n + Number(r.member || 0), 0),
          coreSwitch: hasComponents ? qty(/^(?:Border Leaf.*|SuperSpine.*|Shared CI \/ HPS Common Core)$/) : state.racks.filter((r) => r.type === 'core').reduce((n, r) => n + Number(r.member || 0), 0),
          convergedSwitch: hasComponents ? qty(/^(?:融合 CI (?:Leaf|Spine)|HPS (?:Leaf|Spine)|Control (?:Leaf|Spine)) \(SN5610\)$/) : state.racks.filter((r) => r.type === 'eth').reduce((n, r) => n + Number(r.member || 0), 0),
          oobExternal: hasComponents ? qty(/^OOB (?:Leaf|Spine|Core|Border|for OOB)/) : state.racks.filter((r) => r.type === 'oob').reduce((n, r) => n + Number(r.member || 0), 0),
          hps: hasComponents ? qty(/^HPS 服务器/) : state.racks.filter((r) => r.type === 'hps').reduce((n, r) => n + Number(r.member || 0), 0),
          app: hasComponents ? qty(/^普通服务器/) : state.racks.filter((r) => r.type === 'app').reduce((n, r) => n + Number(r.member || 0), 0)
        };
        const labels = { computeSwitch: '计算 Leaf+Spine', coreSwitch: 'Core/Shared Core/Border', convergedSwitch: '融合 Leaf/Spine', oobExternal: 'OOB Spine/Core/Border', hps: 'HPS 服务器', app: '普通服务器' };
        Object.entries(actual).forEach(([role, value]) => {
          const expected = Number(state.inventory[role] || 0);
          if (value !== expected) errors.push({ key: 'b300-inventory-mismatch', text: `${labels[role]} 与冻结 BOM 不一致：布局 ${value} / BOM ${expected}` });
        });
      }
    }
    const stats = global.LayoutModel.panelStats(state);
    const site = Number(state.settings.sitePowerMw);
    if (!(Number.isFinite(site) && site > 0)) errors.push({ key: 'site-power', text: '站点可用功率必须是正数。' });
    else if (stats.powerMw > site) errors.push({ key: 'site-power', text: `规划用电 ${stats.powerMw}MW 超过站点可用 ${site}MW。` });
    else if (stats.powerUse > 85) warnings.push({ key: 'site-headroom', text: `当前规划功率为站点容量的 ${stats.powerUse}%，请保留实际运营及故障余量。` });
    const liquidLoad = state.racks.filter((r) => r.type === 'gpu' && r.cooling === 'Liquid').reduce((sum, r) => sum + (Number(r.power) || 0), 0) / 1000;
    const cooling = Number(state.settings.coolingMw);
    if (liquidLoad > 0 && (!(cooling > 0))) errors.push({ key: 'cooling-required', text: `液冷参考负荷 ${liquidLoad.toFixed(3)}MW 已产生，但未输入有效冷却能力。` });
    else if (liquidLoad > cooling) errors.push({ key: 'cooling-short', text: `液冷参考负荷 ${liquidLoad.toFixed(3)}MW 超过可用冷却 ${cooling}MW（未含 CDU 降额与 1+1 失效工况）。` });
    const roomDepth = Number(state.room && state.room.depthMm) || Number(state.settings.depthMm);
    geometryOf(state).forEach((place) => {
      if (place.x < 0 || place.x + place.width > state.settings.widthMm || place.y < 0 || place.y + place.depth > roomDepth) errors.push({ key: 'room-bounds', text: `${place.rack.id} 超出房间尺寸或行台账上限` });
    });
    if (state.expandedDepthMm) warnings.push({ key: 'room-depth-expanded', text: `当前行台账需要 ${state.expandedDepthMm}mm 深机房，原声明为 ${state.settings.depthMm}mm，需要确认扩厅/拆行。` });
    if (state.settings.evidenceOk === false) errors.push({ key: 'evidence', text: 'Data Hall 缺少勘测人、勘测日期或确认人，或仍是模板来源，不能作为正式输入。' });
    warnings.push({ key: 'b300-concept-layout', text: '这是前期概念落位，不是厂商施工图：完整机架 U 位、VCM、PDU/回路、消防/抗震、管路、布线与冷量降额仍需专项深化。' });
    if (plan.nodePowerKw) warnings.push({ key: 'b300-node-power-assumption', text: `当前按 ${plan.nodePowerKw} kW/节点做容量估算，仅用于项目规划；须与 OEM 的完整节点与电源清单复核。` });
    warnings.push({ key: 'b300-no-gb300-rules', text: 'B300 不继承 GB300 的 14/16 柜 HAC、每柜 2 TOR、每 HAC 7 行末管理、4 台 CDU 或 136kW 的固有配比。' });
    state.errors = errors; state.warnings = warnings; state.valid = errors.length === 0;
    return { valid: state.valid, errors, warnings, stats };
  }
  function geometryOf(state) { return global.LayoutModel.geometry(state); }
  function normalize(state) {
    state.rows = global.LayoutModel.sortedRows(state);
    Object.assign(state.planning || {}, {
      density: state.planning?.density || null,
      nodePowerKw: state.planning?.nodePowerKw || null,
      nodeRu: state.planning?.nodeRu || 4
    });
    state.status = validate(state);
    return state;
  }

  function labelToken(value, fallback = 'IDC') {
    const text = String(value ?? '').normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').toUpperCase();
    return text || fallback;
  }

  function typeRole(rack) {
    const map = { gpu: 'HGX', spx: 'SPX', eth: 'ETH', oob: 'OOB', core: 'CORE', hps: 'HPS', app: 'APP', spare: 'SPARE' };
    return map[rack.type] || String(rack.type || 'DEVICE').toUpperCase();
  }

  // B300 six-table asset rack snapshot v1. Nodes/devices are one row each; missing U
  // placement stays explicitly TBD + warning instead of being fabricated.
  function toAssetRack(layout, meta = {}) {
    if (!isPlan(layout)) throw new Error('B300 六表快照仅支持 B300 布局');
    const projectName = String(meta.projectName || layout.settings?.roomName || 'B300 IDC');
    const idcLabel = labelToken(projectName, 'IDC');
    const buildingName = 'DC1';
    const buildingLabel = `${idcLabel}_DC1`;
    const roomKey = String(layout.settings?.roomId || layout.room?.roomId || 'HALL');
    const roomName = String(layout.settings?.roomName || layout.room?.roomName || roomKey);
    const roomLabel = `${buildingLabel}_${labelToken(roomName, 'ROOM')}`;
    const heightDefault = Number(layout.settings?.ruin) || 48;
    const warnings = [];
    const racks = Array.isArray(layout.racks) ? layout.racks.filter((rack) => rack && rack.type !== 'cdu') : [];
    if ((layout.racks || []).some((rack) => rack && ['cdu', 'pdu'].includes(rack.type))) {
      warnings.push('B300 的 CDU / PDU / 电源架仍待工程确认，未生成 RackSpace 行；不套用 GB300 机柜比例。');
    } else {
      warnings.push('B300 的 CDU / PDU / 电源架仍待工程确认，本快照未包含其 RackSpace 行。');
    }
    const rowNames = [...new Set(racks.map((rack) => String(rack.rowId ?? 'A')))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const rows = rowNames.map((name) => ({ idcLabel, buildingLabel, roomLabel, rowLabel: `${roomLabel}_${labelToken(name, 'ROW')}`, rowName: name }));
    const rowByName = new Map(rows.map((row) => [row.rowName, row]));
    const rackRows = [];
    const spaceRows = [];
    const coveredNodes = new Set();
    const nodeRu = Number(layout.planning?.nodeRu || 4);
    const sorted = [...racks].sort((a, b) => String(a.rowId ?? 'A').localeCompare(String(b.rowId ?? 'A'), undefined, { numeric: true }) || Number(a.position || 0) - Number(b.position || 0));
    for (const rack of sorted) {
      const rowName = String(rack.rowId ?? 'A');
      const row = rowByName.get(rowName) || rows[0];
      const position = Number(rack.position) || (rackRows.length + 1);
      const rackLabel = `${row.rowLabel}-${String(position).padStart(2, '0')}`;
      const height = Number(rack.rackUHeight) || (rack.type === 'gpu' ? heightDefault : heightDefault);
      const power = rack.power === null || rack.power === undefined ? '' : `${rack.power}kW`;
      rackRows.push({
        idcLabel, buildingLabel, roomLabel, rowLabel: row.rowLabel, rackLabel,
        rackName: rack.label || String(position), height, electricity: power,
        buildingName, roomName, rowName, rackId: rack.id || '', rackType: rack.type || ''
      });
      if (rack.type === 'gpu') {
        const nodeCount = Math.max(0, Math.round(Number(rack.nodeCount || rack.member / 8 || 0)));
        const uStarts = Array.isArray(rack.uStarts) ? rack.uStarts : null;
        const fallbackUnit = nodeRu > 0 && Number.isInteger(nodeRu) ? nodeRu : null;
        for (let index = 0; index < nodeCount; index += 1) {
          let unit = uStarts && Number.isFinite(Number(uStarts[index])) ? Number(uStarts[index]) : (fallbackUnit ? 1 + index * fallbackUnit : null);
          if (!unit || unit + (nodeRu || 1) - 1 > height) {
            if (!warnings.some((text) => text.includes(rackLabel) && text.includes('HGX'))) {
              warnings.push(`${rackLabel} 的 HGX 节点 U 位未定或超出机柜 ${height}U（nodeRu=${nodeRu || '未填'}），已生成 TBD 行待工程确认。`);
            }
            unit = null;
          }
          spaceRows.push({
            idcLabel, buildingLabel, roomLabel, rowLabel: row.rowLabel, rackLabel,
            spaceLabel: unit ? `${rackLabel}-${String(unit).padStart(2, '0')}` : `${rackLabel}-NODE-${String(index + 1).padStart(2, '0')}`,
            unit: unit || '', deviceType: 'HGX B300', roleCode: 'HGX', roleLabel: 'HGX B300 8-GPU 节点',
            category: rack.type, sn: '', nodeIndex: index + 1
          });
        }
        coveredNodes.add(rack.groupId || '');
        continue;
      }
      const components = Array.isArray(rack.components) ? rack.components.filter((part) => Number(part.qty) > 0) : [];
      const items = [];
      if (components.length) {
        for (const part of components) {
          const qty = Math.max(0, Math.round(Number(part.qty) || 0));
          for (let i = 0; i < qty; i += 1) items.push({ deviceType: part.label || part.model || typeRole(rack), roleLabel: part.role || part.label || rack.type || '', model: part.model || '' });
        }
      } else {
        const qty = Math.max(0, Math.round(Number(rack.member || rack.nodeCount || 0)));
        for (let i = 0; i < qty; i += 1) items.push({ deviceType: typeRole(rack), roleLabel: rack.label || typeRole(rack), model: '' });
      }
      const uStarts = Array.isArray(rack.uStarts) ? rack.uStarts : null;
      let missingU = false;
      items.forEach((item, index) => {
        const unitValue = uStarts && Number.isFinite(Number(uStarts[index])) ? Number(uStarts[index]) : null;
        if (!unitValue) missingU = true;
        spaceRows.push({
          idcLabel, buildingLabel, roomLabel, rowLabel: row.rowLabel, rackLabel,
          spaceLabel: unitValue ? `${rackLabel}-${String(unitValue).padStart(2, '0')}` : `${rackLabel}-TBD-${String(index + 1).padStart(2, '0')}`,
          unit: unitValue || '', deviceType: item.deviceType, roleCode: typeRole(rack), roleLabel: item.roleLabel || typeRole(rack),
          category: rack.type, sn: '', model: item.model
        });
      });
      if (missingU && items.length) warnings.push(`${rackLabel}（${rack.type}）缺少明确 U 位 placement，已生成 ${items.length} 条 TBD RackSpace 行待工程确认。`);
    }
    const buildingRows = [{ idcLabel, label: buildingLabel, name: buildingName }];
    return {
      snapshot_version: 'b300-six-table/v1', preliminary: true, source_platform: 'b300',
      warnings, planning: {
        density: layout.planning?.density ?? layout.backbone?.density ?? null,
        node_ru: layout.planning?.nodeRu ?? 4,
        node_power_kw: layout.planning?.nodePowerKw ?? null
      },
      idc: { name: projectName, label: idcLabel, category: 'Cloud', roomAddress: roomName },
      building: buildingRows[0],
      buildings: buildingRows,
      rooms: [{ idcLabel, buildingLabel, roomLabel, roomName }],
      rows,
      racks: rackRows,
      rackSpaces: spaceRows,
      counts: { idc: 1, buildings: 1, rooms: 1, rows: rows.length, racks: rackRows.length, rackSpaces: spaceRows.length }
    };
  }

  global.B300Planning = { isResult, isPlan, defaultState, validate, normalize, sourceInfo, pool, toAssetRack };
})(typeof window !== 'undefined' ? window : globalThis);
