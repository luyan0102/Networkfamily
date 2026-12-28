/* Rack placement -> physical asset register. One row per placed BOM unit
 * (rack-level GPU chassis included); serial / asset-tag fields are left blank
 * for later physical registration. */
(function (global) {
  'use strict';

  const SCHEMA = 'aolani.rack-asset-register/v1';
  const TYPE_LABEL = {
    gpu: 'GPU 计算整机柜', spx: '计算交换柜', eth: 'Eth 融合网络柜', oob: 'OOB 管理柜',
    core: '汇聚 / 核心网络柜', hps: 'HPS 存储服务器柜', app: '普通服务器柜', spare: '扩容预留柜'
  };
  const ROLE_RULES = [
    { test: /^(?:Spectrum .*Compute Leaf|Q3400 · Compute Leaf)/, family: 'CMPL', role: '东西向 Leaf', roleCode: 'GS0', model: 'SN5610', bom: 'N1' },
    { test: /^(?:Spectrum .*(?:Two-Tier Spine|Compute Spine)|Q3400 · Compute Spine)/, family: 'CMPS', role: '东西向 Spine', roleCode: 'GS1', model: 'SN5610', bom: 'N1' },
    { test: /^SuperSpine \/ Core/, family: 'SPRS', role: '东西向 SuperSpine / Core', roleCode: 'GS2', model: 'SN5610', bom: 'N1' },
    { test: /^融合 CI Leaf \(SN5610\)/, family: 'TANL', role: '南北向 TAN Leaf', roleCode: 'S0', model: 'SN5610', bom: 'N2' },
    { test: /^融合 CI Spine \(SN5610\)/, family: 'SHSP', role: '南北向 Spine', roleCode: 'S1', model: 'SN5610', bom: 'N2' },
    { test: /^Shared CI \/ HPS Common Core/, family: 'SHCR', role: '共享核心', roleCode: 'S2', model: 'SN5610', bom: 'N2' },
    { test: /^HPS Leaf \(SN5610\)/, family: 'HPSL', role: '南北向 HPS Leaf', roleCode: 'S0', model: 'SN5610', bom: 'N3' },
    { test: /^HPS Spine \(SN5610\)/, family: 'HPSP', role: '南北向 HPS Spine', roleCode: 'S1', model: 'SN5610', bom: 'N3' },
    { test: /^Control Leaf \(SN5610\)/, family: 'SRVL', role: '南北向 普通服务器 Leaf', roleCode: 'S0', model: 'SN5610', bom: 'N4' },
    { test: /^Control Spine \(SN5610\)/, family: 'SRVS', role: '南北向 普通服务器 Spine', roleCode: 'S1', model: 'SN5610', bom: 'N4' },
    { test: /^OOB Leaf \(SN2201\)|^OOB Core Pod Leaf \(SN2201\)/, family: 'OOBL', role: 'OOB管理 Leaf', roleCode: 'MS0', model: 'SN2201', bom: 'N5' },
    { test: /^OOB Spine \(SN4700\)/, family: 'OOBS', role: 'OOB管理 Spine', roleCode: 'MS1', model: 'SN4700', bom: 'N5' },
    { test: /^OOB Core \(SN5610\)/, family: 'OOBC', role: 'OOB管理 Core', roleCode: 'MS2', model: 'SN5610', bom: 'N5' },
    { test: /^OOB for OOB/, family: 'OOBF', role: 'OOB for OOB', roleCode: 'MS0', model: 'SN2201 / SN4700', bom: 'N5' },
    { test: /^Border Leaf · 专线/, family: 'BDRL', role: 'Border Leaf · 专线', roleCode: 'border', model: 'SN5610', bom: 'N2' },
    { test: /^Border Leaf · 互联网/, family: 'BDRI', role: 'Border Leaf · 互联网', roleCode: 'border', model: 'SN4700', bom: 'N2' },
    { test: /^Firewall（旁挂 Internet Border）/, family: 'FW', role: '防火墙（旁挂 Internet Border）', roleCode: 'border', model: '厂商示例 Fortinet / AVL待定', bom: 'N2', note: '双机 HA，旁挂 Internet Border；RD 未给型号、功率' },
    { test: /^SN2201 随柜附带管理口/, family: 'TOR', role: 'SN2201 机架内 TOR（随柜附带）', roleCode: 'BS0', model: 'SN2201', bom: 'N5', note: '随 GB300 柜附带，不另采购；每柜 2 台' },
    { test: /^HPS 服务器/, family: 'HPSS', role: 'HPS 服务器', model: '2×400G', bom: 'S2' },
    { test: /^普通服务器/, family: 'APPS', role: '普通服务器', model: '200G×2', bom: 'S3' }
  ];
  const PROJECT_PREFIX = 'GB300';

  function cell(value, style) { return global.XLSXWriter.dataCell(value, global.XLSXWriter.NS[style || 'value']); }
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function specFor(component, source) {
    if (component.unit !== '台') return null;
    const label = String(component.label || '');
    const rule = ROLE_RULES.find(item => item.test.test(label));
    if (!rule) return null;
    const model = label.match(/\b(?:Q3400(?:-RA)?|SN\d{4}(?:_M)?)\b/);
    if (model && !/Firewall/.test(label)) return Object.assign({}, rule, { model: model[0] });
    if (rule.family === 'HPSS') {
      const labelSpec = label.match(/(?:2×400G|4×400G|4×200G)/);
      const actual = labelSpec?.[0] || source?.converged?.hpsSpec?.label || rule.model;
      return Object.assign({}, rule, { model: actual });
    }
    if (rule.family === 'APPS') {
      const labelSpec = label.match(/(?:100G|200G)×(?:2|4|8|16)/);
      const actual = labelSpec?.[0] || source?.converged?.appGroups?.map(group => group.spec?.label).find(Boolean) || rule.model;
      return Object.assign({}, rule, { model: actual });
    }
    return rule;
  }
  function typeLabel(type) { return TYPE_LABEL[type] || type || '机柜'; }

  function build(layout, meta) {
    if (!layout) throw new Error('缺少机柜布局');
    const options = meta || {};
    const assetRows = [];
    const rackRows = [];
    const byRack = new Map();
    const counters = {};
    const missing = [];
    let rackSeq = 0;
    const source = options.result || layout.sourceResult || null;

    for (const group of (layout.aislePlan && layout.aislePlan.groups) || []) {
      for (const row of group.rows || []) {
        for (let i = 0; i < (row.slots || []).length; i += 1) {
          const slot = row.slots[i];
          if (!slot || !slot.rack) continue;
          const rack = slot.rack;
          const location = {
            rackCode: slot.code || rack.rackCode || '',
            rackId: rack.id,
            groupId: group.id,
            groupLabel: group.label,
            rowLabel: row.label,
            rowCode: row.code || '',
            column: row.index === 0 ? '左列' : '右列',
            rowPosition: i + 1,
            su: row.suLabel || rack.suLabel || '',
            rackType: typeLabel(rack.type)
          };
          const locationText = [location.rackCode, location.rowLabel, location.column, `${location.rowPosition}号位`].filter(Boolean).join(' / ');
          let count = 0;
          const push = (item) => {
            rackSeq += 1;
            const no = `${PROJECT_PREFIX}-${item.family}-${String((counters[item.family] = (counters[item.family] || 0) + 1)).padStart(4, '0')}`;
            count += 1;
            const roleCode = item.roleCode || '';
            const displayRole = roleCode ? `${roleCode} ${item.role}` : item.role;
            assetRows.push(Object.assign({
              no, role: displayRole, roleCode, roleType: item.role, model: item.model, bom: item.bom || '', sourceName: item.sourceName || item.role,
              note: item.note || '', rackCode: location.rackCode, rackId: location.rackId,
              group: location.groupId, su: location.su, row: location.rowLabel, column: location.column,
              rowPosition: location.rowPosition, rackType: location.rackType,
              rackSequence: count, serial: '', tag: '', owner: '', status: '待登记'
            }, item.extra || {}));
          };

          if (rack.type === 'gpu') {
            push({
              family: 'GPU', role: 'GPU 计算整机柜', model: 'GB300 NVL72', bom: 'S1', sourceName: 'GB300 NVL72 计算整机柜',
              note: '柜内含 GPU×72 / compute trays×18 / BF3240 OSFP笼位×144；另含2台 SN2201 机架内 TOR（已单列）'
            });
          }
          const isCustomRack = rack.type === 'custom' || /特殊物料/.test(String(rack.customRole || ''));
          for (const component of rack.components || []) {
            if (rack.type === 'gpu' && /^(GPU（|GB300 NVL72 compute trays|BF3240)/.test(String(component.label || ''))) continue;
            if (/^In-Row CDU/.test(String(component.label || ''))) continue;
            if (isCustomRack) {
              for (let n = 0; n < Number(component.qty || 0); n += 1) {
                push({
                  family: 'SPCL', role: component.role || rack.customRole || '特殊物料',
                  model: component.model || rack.customModel || component.label || '特殊物料', bom: '特殊物料',
                  sourceName: component.label || rack.customLabel || '特殊物料', note: rack.source || ''
                });
              }
              continue;
            }
            const spec = specFor(component, source);
            if (!spec) continue;
            for (let n = 0; n < Number(component.qty || 0); n += 1) {
              push({ family: spec.family, role: spec.role, roleCode: spec.roleCode || '', model: spec.model, bom: spec.bom, sourceName: component.label, note: spec.note || '' });
            }
          }
          byRack.set(rack.id, count);
          rackRows.push({
            rackCode: location.rackCode, rackId: location.rackId, label: rack.label, type: location.rackType,
            groupId: location.groupId, rowLabel: location.rowLabel, column: location.column,
            rowPosition: location.rowPosition, su: location.su, equipment: rack.equipmentSummary || rack.modelSummary || '',
            power: Number(rack.power) || 0, pdu: rack.pduCapacityKw == null ? '' : Number(rack.pduCapacityKw),
            assetCount: count, ru: Number(rack.ru) || 0, roomId: rack.roomId || (layout.settings && layout.settings.roomId) || ''
          });
        }
      }
    }

    const srcArch = source?.arch || {};
    const srcCompute = source?.compute || {};
    const srcConverged = source?.converged || {};
    const srcOob = source?.oob || {};
    const srcBorder = srcConverged.border || {};
    const inventory = layout.inventory || {};
    const sourceMgmtLeaves = (source?.bom?.items || [])
      .filter(item => /服务器\/OBJ&CP管理Leaf/.test(String(item.model || '')))
      .reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
    const oobPodLeaf = Math.max(Number(srcOob.coreLeaf) || 0, Number(srcOob.corePodLeaf) || 0);
    const layoutSpecialQty = (layout.racks || []).filter(rack => rack.type === 'custom')
      .flatMap(rack => rack.components || []).reduce((sum, part) => sum + (Number(part.qty) || 0), 0);
    const expectedSpecial = source && Array.isArray(source.specialMaterials)
      ? source.specialMaterials.reduce((sum, part) => sum + (Number(part.qty) || 0), 0)
      : layoutSpecialQty;
    const expected = source ? {
      gpu: Number(srcArch.racks || 0),
      computeLeaf: Number(srcCompute.leaves || 0),
      computeSpine: Number(srcCompute.spines || 0),
      superSpine: Number(srcCompute.superspines || 0),
      tanLeaf: Number(srcConverged.ciLeaf || 0),
      sharedSpine: Number(srcConverged.ciSpine || 0),
      sharedCore: Math.max(Number(srcConverged.ciCore || 0), Number(srcConverged.hpsCore || 0)),
      hpsLeaf: Number(srcConverged.hpsLeaf || 0),
      hpsSpine: Number(srcConverged.hpsSpine || 0),
      controlLeaf: Number(srcConverged.cpLeaf || 0),
      controlSpine: Number(srcConverged.cpSpine || 0),
      oobLeaf: Number(srcOob.suMgmtLeaf || 0) + oobPodLeaf,
      oobSpine: Number(srcOob.oobSpine || 0),
      oobCore: Number(srcOob.oobCore || 0),
      oobForOob: Number(srcOob.oobForOob || 0),
      borderLease: Number(srcBorder.lease || 0),
      borderInternet: Number(srcBorder.internet || 0),
      firewall: Number(srcBorder.firewall || 0),
      inRackTor: Number(srcOob.inRackTor || 0),
      hpsServers: Number(srcConverged.hpsQty || 0),
      appServers: Number(srcConverged.appQty || 0),
      special: expectedSpecial
    } : {
      gpu: Number(inventory.gpu || 0), computeLeaf: Number(inventory.computeSwitch || 0), computeSpine: 0, superSpine: 0,
      tanLeaf: 0, sharedSpine: 0, sharedCore: 0, hpsLeaf: 0, hpsSpine: 0, controlLeaf: 0, controlSpine: 0,
      oobLeaf: 0, oobSpine: 0, oobCore: 0, oobForOob: 0, borderLease: 0, borderInternet: 0, firewall: 0,
      inRackTor: Number(inventory.oobInRack || 0), hpsServers: Number(inventory.hps || 0), appServers: Number(inventory.app || 0),
      special: expectedSpecial
    };
    const counts = {
      gpu: counters.GPU || 0, computeLeaf: counters.CMPL || 0, computeSpine: counters.CMPS || 0, superSpine: counters.SPRS || 0,
      tanLeaf: counters.TANL || 0, sharedSpine: counters.SHSP || 0, sharedCore: counters.SHCR || 0,
      hpsLeaf: counters.HPSL || 0, hpsSpine: counters.HPSP || 0, controlLeaf: counters.SRVL || 0, controlSpine: counters.SRVS || 0,
      oobLeaf: counters.OOBL || 0, oobSpine: counters.OOBS || 0, oobCore: counters.OOBC || 0, oobForOob: counters.OOBF || 0,
      borderLease: counters.BDRL || 0, borderInternet: counters.BDRI || 0, firewall: counters.FW || 0,
      inRackTor: counters.TOR || 0, hpsServers: counters.HPSS || 0, appServers: counters.APPS || 0,
      special: counters.SPCL || 0
    };
    const cduQty = Number(inventory.cdu || 4 * Number(srcArch.hacs || 0) || 0);
    const spareQty = (layout.racks || []).filter(r => r.type === 'spare').length;
    const missingRows = [
      sourceMgmtLeaves > 0 ? { role: '服务器 / OBJ&CP 管理 Leaf', roleCode: 'BS0', model: 'SN2201', bom: 'N5', qty: sourceMgmtLeaves, note: `BOM 列出 ${sourceMgmtLeaves} 台，当前落位没有对应机柜；需确认摆放位置后补入资产表。` } : null,
      cduQty > 0 ? { role: 'In-Row CDU · 1.3 MW 级', model: 'CDU', bom: '架构配置', qty: cduQty, note: `每 HAC 4 台（1+1）共 ${cduQty} 台；只计数量、不排机柜位置，未入本表。` } : null,
      spareQty > 0 ? { role: '扩容预留位', model: '非设备', bom: '非BOM', qty: spareQty, note: '扩容预留柜，不计入资产设备。' } : null
    ].filter(Boolean);
    for (const m of missingRows) missing.push(m);
    return {
      schema: SCHEMA, generatedAt: options.generatedAt || new Date().toISOString(),
      projectName: options.projectName || '', projectId: options.projectId || '', sourceBomId: options.sourceBomId || '',
      revision: options.revision != null ? options.revision : '', hallId: options.hallId || '', roomName: options.roomName || '',
      assets: assetRows, racks: rackRows, missing, counts, expected,
      summary: {
        assetRows: assetRows.length,
        placedRacks: rackRows.length,
        unplacedManagementLeaves: sourceMgmtLeaves,
        cdu: cduQty,
        uniqueAssetNumbers: new Set(assetRows.map(a => a.no)).size
      }
    };
  }

  const GPU_SPACES = [
    [6, 'PWRS'], [7, 'PWRS'], [8, 'PWRS'], [9, 'PWRS'],
    [11, 'CTRAY'], [12, 'CTRAY'], [13, 'CTRAY'], [14, 'CTRAY'], [15, 'CTRAY'], [16, 'CTRAY'], [17, 'CTRAY'], [18, 'CTRAY'],
    [19, 'STRAY'], [20, 'STRAY'], [21, 'STRAY'], [22, 'STRAY'], [23, 'STRAY'], [24, 'STRAY'], [25, 'STRAY'], [26, 'STRAY'], [27, 'STRAY'],
    [28, 'CTRAY'], [29, 'CTRAY'], [30, 'CTRAY'], [31, 'CTRAY'], [32, 'CTRAY'], [33, 'CTRAY'], [34, 'CTRAY'], [35, 'CTRAY'], [36, 'CTRAY'], [37, 'CTRAY'],
    [39, 'PWRS'], [40, 'PWRS'], [41, 'PWRS'], [42, 'PWRS'],
    [45, 'NVMS'], [46, 'NVMS']
  ];

  function labelToken(value, fallback = 'IDC') {
    const text = String(value ?? '').normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').toUpperCase();
    return text || fallback;
  }

  function rackHeight(layout, rack) {
    if (rack.type === 'gpu') return 48;
    const explicit = Number(rack.rackUHeight);
    if (Number.isInteger(explicit) && explicit >= 1) return explicit;
    return Number(layout.settings?.ruin) || Number(layout.siteConditions?.rackUHeight) || 48;
  }

  function electricityText(rack) {
    const power = Number(rack.power);
    const value = Number.isFinite(power) ? power : Number(rack.pduCapacityKw || 0);
    if (!Number.isFinite(value)) return '';
    const rounded = Math.round(value * 100) / 100;
    return `${rounded}kw`;
  }

  function deviceTypeForItem(item, rack) {
    const text = `${item?.rawLabel || ''} ${item?.label || ''} ${item?.model || ''}`.toUpperCase();
    if (/Q3400/.test(text)) return 'Q3400';
    const model = text.match(/\bSN\d{4}(?:_M)?\b/);
    if (model) return model[0];
    if (/FIREWALL|防火墙/.test(text)) return 'FW';
    if (/^HPS 服务器|HPS 服务器/.test(text)) return 'HPS';
    if (/普通服务器/.test(text)) return 'APP';
    if (/SUPERSPINE|共享核心|COMMON CORE/.test(text)) return 'CORE';
    if (rack?.type === 'custom') return 'CUSTOM';
    const category = String(item?.category || '').toLowerCase();
    if (category === 'server') return 'SERVER';
    if (category === 'oob') return 'OOB';
    if (category === 'network') return 'SWITCH';
    return (category || 'DEVICE').toUpperCase();
  }

  function roleMetaForItem(item, rack) {
    const label = String(item?.rawLabel || item?.label || '');
    const role = String(item?.role || '');
    const code = String(item?.roleCode || (global.HotAisleLayout?.roleCodeFor ? global.HotAisleLayout.roleCodeFor(label, role, rack?.type) : '') || '');
    const classified = global.HotAisleLayout?.classifyComponent ? global.HotAisleLayout.classifyComponent(rack?.type, label) : null;
    const baseRole = classified?.role || role.replace(/^(?:GS\d+|S\d+|MS\d+|BS\d+)\s+|^border\s+(?!Leaf\b)/i, '').trim() || role;
    return { roleCode: code, roleType: baseRole, roleLabel: code ? `${code} ${baseRole}`.trim() : baseRole };
  }

  function siteBuildingList(layout) {
    const site = layout.siteConditions || {};
    if (Array.isArray(site.buildings) && site.buildings.length) {
      return site.buildings.map((building, index) => ({
        name: String(building.name || `DC${index + 1}`),
        rooms: (Array.isArray(building.rooms) ? building.rooms : []).map(room => String(room.name || ''))
      }));
    }
    const codes = [];
    const seen = new Set();
    const add = code => { if (code && !seen.has(code)) { seen.add(code); codes.push(String(code)); } };
    for (const hall of (layout.siteCheck && layout.siteCheck.distribution) || []) add(hall.hallCode);
    for (const group of (layout.aislePlan && layout.aislePlan.groups) || []) {
      if (group && group.hasAisle !== false) add(group.siteHallCode || group.hallCode);
    }
    if (!codes.length) codes.push('DH-01');
    return [{ name: 'DC1', rooms: codes }];
  }

  function referenceData(layout, meta) {
    if (!layout) throw new Error('缺少机柜布局');
    if (global.B300Planning?.isPlan?.(layout) && typeof global.B300Planning.toAssetRack === 'function') {
      return global.B300Planning.toAssetRack(layout, meta || {});
    }
    const options = meta || {};
    const groups = Array.isArray(layout.aislePlan?.groups) ? layout.aislePlan.groups : [];
    const projectName = String(options.projectName || layout.settings?.roomName || 'GB300 IDC');
    const idcLabel = labelToken(options.idcLabel || options.projectName || projectName, 'IDC');
    const idcName = projectName;
    const plannedBuildings = siteBuildingList(layout);
    const buildings = [];
    const roomByKey = new Map();
    const roomByHall = new Map();
    let roomOrder = 0;
    plannedBuildings.forEach((planned, buildingIndex) => {
      const buildingName = String(planned.name || `DC${buildingIndex + 1}`);
      const buildingLabel = `${idcLabel}_${labelToken(buildingName, `DC${buildingIndex + 1}`)}`;
      const entry = { name: buildingName, label: buildingLabel, buildingIndex, rooms: [] };
      planned.rooms.forEach((roomName, roomIndexInBuilding) => {
        const normalizedRoomName = String(roomName || `Room-${roomIndexInBuilding + 1}`);
        const room = {
          buildingName, buildingLabel, buildingIndex,
          roomName: normalizedRoomName,
          roomLabel: `${buildingLabel}_${labelToken(normalizedRoomName, 'ROOM')}`,
          roomIndexInBuilding, order: roomOrder++
        };
        entry.rooms.push(room);
        roomByKey.set(`${buildingName}|${normalizedRoomName}`, room);
      });
      buildings.push(entry);
    });
    const addDynamicRoom = (buildingName, roomName, hallCode) => {
      let building = buildings.find(item => item.name === buildingName);
      if (!building) {
        const buildingIndex = buildings.length;
        building = { name: buildingName || `DC${buildingIndex + 1}`, label: `${idcLabel}_${labelToken(buildingName || `DC${buildingIndex + 1}`, 'DC')}`, buildingIndex, rooms: [] };
        buildings.push(building);
      }
      const name = String(roomName || hallCode || `Room-${building.rooms.length + 1}`);
      const room = {
        buildingName: building.name, buildingLabel: building.label, buildingIndex: building.buildingIndex,
        roomName: name, roomLabel: `${building.label}_${labelToken(name, 'ROOM')}`,
        roomIndexInBuilding: building.rooms.length, order: roomOrder++
      };
      building.rooms.push(room);
      roomByKey.set(`${building.name}|${name}`, room);
      if (hallCode) roomByHall.set(String(hallCode), room);
      return room;
    };
    for (const hall of (layout.siteCheck && layout.siteCheck.distribution) || []) {
      let room = hall.buildingName && hall.roomName ? roomByKey.get(`${hall.buildingName}|${hall.roomName}`) : null;
      if (!room) room = roomByHall.get(hall.hallCode);
      if (!room && hall.hallCode) {
        room = roomByKey.get(`DC1|${hall.hallCode}`) || buildings.flatMap(entry => entry.rooms).find(item => item.roomName === String(hall.hallCode));
      }
      if (!room && hall.hallCode) room = addDynamicRoom(hall.buildingName || 'DC1', hall.roomName || hall.hallCode, hall.hallCode);
      if (room && hall.hallCode) roomByHall.set(String(hall.hallCode), room);
    }
    const entries = [];
    const rowMap = new Map();
    const addEntryForGroup = (group) => {
      const hallCode = String(group.siteHallCode || group.hallCode || layout.settings?.roomId || 'DH-01');
      let room = null;
      if (group.siteBuildingName || group.siteRoomName) {
        room = roomByKey.get(`${group.siteBuildingName || ''}|${group.siteRoomName || ''}`);
      }
      if (!room) room = roomByHall.get(hallCode);
      if (!room) room = roomByKey.get(`DC1|${hallCode}`);
      if (!room) room = buildings.flatMap(entry => entry.rooms).find(item => item.roomName === hallCode || item.roomName === group.siteRoomName);
      if (!room) room = addDynamicRoom(group.siteBuildingName || 'DC1', group.siteRoomName || hallCode, hallCode);
      if (!roomByHall.has(hallCode)) roomByHall.set(hallCode, room);
      const roomKey = `${room.buildingIndex}|${room.roomIndexInBuilding}`;
      (group.rows || []).forEach(row => {
        const rowName = String(row.code || row.label || '').replace(/排$/, '').trim() || 'A';
        const rowKey = `${roomKey}|${rowName}`;
        if (!rowMap.has(rowKey)) {
          rowMap.set(rowKey, {
            roomOrder: room.order, room, buildingLabel: room.buildingLabel, roomLabel: room.roomLabel,
            rowName, rowLabel: `${room.roomLabel}-${labelToken(rowName, 'ROW')}`,
            rowOrder: rowMap.size
          });
        }
        const rowInfo = rowMap.get(rowKey);
        const emptyHeight = Number(group.siteRackUHeight) || Number(layout.settings?.ruin) || Number(layout.siteConditions?.rackUHeight) || 48;
        (row.slots || []).forEach((slot, index) => {
          if (!slot) return;
          const position = index + 1;
          const rackLabel = `${rowInfo.rowLabel}-${String(position).padStart(2, '0')}`;
          if (slot.rack) {
            if (slot.rack.type === 'cdu') return;
            entries.push({ rack: slot.rack, room, row: rowInfo, position, rackLabel });
          } else if (slot.actualCabinet === true) {
            entries.push({ rack: null, empty: true, height: emptyHeight, room, row: rowInfo, position, rackLabel });
          }
        });
      });
    };
    for (const group of groups) {
      if (group && group.hasAisle === false) continue;
      addEntryForGroup(group);
    }
    const allRooms = buildings.flatMap(building => building.rooms).sort((a, b) => a.order - b.order);
    const rows = [...rowMap.values()].sort((a, b) => a.roomOrder - b.roomOrder || a.rowOrder - b.rowOrder);
    entries.sort((a, b) => (
      a.room.order - b.room.order
      || a.row.rowOrder - b.row.rowOrder
      || a.position - b.position
    ));
    const rackRows = [];
    const spaceRows = [];
    for (const entry of entries) {
      const { rack, room, row, position, rackLabel } = entry;
      const height = entry.empty ? entry.height : rackHeight(layout, rack);
      const buildingLabel = room.buildingLabel;
      const roomLabel = room.roomLabel;
      rackRows.push({
        idcLabel, buildingLabel, roomLabel, rowLabel: row.rowLabel, rackLabel,
        rackName: position, height, electricity: entry.empty ? '' : electricityText(rack),
        buildingName: room.buildingName, roomName: room.roomName, rowName: row.rowName,
        empty: !!entry.empty
      });
      if (entry.empty) continue;
      if (rack.type === 'gpu') {
        for (const [unit, type] of GPU_SPACES) {
          spaceRows.push({
            idcLabel, buildingLabel, roomLabel, rowLabel: row.rowLabel, rackLabel,
            spaceLabel: `${rackLabel}-${String(unit).padStart(2, '0')}`, unit, deviceType: type,
            roleCode: '', roleLabel: '', category: 'gpu'
          });
        }
        continue;
      }
      if (!global.RackULayout || typeof global.RackULayout.planRack !== 'function') {
        throw new Error('Rack U 位布局组件尚未加载，无法生成机架位信息表。');
      }
      const planned = global.RackULayout.planRack(rack, height);
      const placements = (planned.placements || []).slice().sort((a, b) => a.uStart - b.uStart);
      for (const placement of placements) {
        const unit = Number(placement.uStart);
        if (!Number.isInteger(unit) || unit < 1) continue;
        const roleMeta = roleMetaForItem(placement.item, rack);
        spaceRows.push({
          idcLabel, buildingLabel, roomLabel, rowLabel: row.rowLabel, rackLabel,
          spaceLabel: `${rackLabel}-${String(unit).padStart(2, '0')}`, unit,
          deviceType: deviceTypeForItem(placement.item, rack),
          roleCode: roleMeta.roleCode, roleLabel: roleMeta.roleLabel, category: placement.item.category || ''
        });
      }
    }
    const buildingRows = buildings.map(building => ({ idcLabel, label: building.label, name: building.name }));
    return {
      idc: { name: idcName, label: idcLabel, category: 'Cloud', roomAddress: options.roomAddress || layout.settings?.roomName || '' },
      building: buildingRows[0] || { idcLabel, label: `${idcLabel}_DC1`, name: 'DC1' },
      buildings: buildingRows,
      rooms: allRooms.map(room => ({ idcLabel, buildingLabel: room.buildingLabel, roomLabel: room.roomLabel, roomName: room.roomName })),
      rows: rows.map(row => ({ idcLabel, buildingLabel: row.buildingLabel, roomLabel: row.roomLabel, rowLabel: row.rowLabel, rowName: row.rowName })),
      racks: rackRows,
      rackSpaces: spaceRows,
      counts: { idc: 1, buildings: buildingRows.length, rooms: allRooms.length, rows: rows.length, racks: rackRows.length, rackSpaces: spaceRows.length }
    };
  }

  function workbook(layout, meta) {
    if (!global.XLSXWriter) throw new Error('Excel 写入组件尚未加载。');
    const data = referenceData(layout, meta || {});
    const H = values => values.map(value => cell(value, 'header'));
    const sheet = (name, headers, rows, widths) => ({
      name, widths, orientation: 'landscape', frozen: true,
      rows: [H(headers), ...rows.map(row => row.map(value => cell(value, typeof value === 'number' ? 'number' : 'value')))]
    });
    const idc = data.idc;
    const building = data.building;
    const sheets = [
      sheet('IDC', ['Name', 'Label', 'Category', 'Room Address'], [[idc.name, idc.label, idc.category, idc.roomAddress]], [22, 22, 12, 70]),
      sheet('Building', ['IDC Label', 'Building Label', 'Building Name'], (data.buildings || [data.building]).map(building => [building.idcLabel, building.label, building.name]), [22, 34, 18]),
      sheet('Room', ['IDC Label', 'Building Label', 'Room Label', 'Room Name'], data.rooms.map(r => [r.idcLabel, r.buildingLabel, r.roomLabel, r.roomName]), [22, 34, 40, 14]),
      sheet('Row', ['IDC Label', 'Building Label', 'Room Label', 'Row Label', 'Row Name'], data.rows.map(r => [r.idcLabel, r.buildingLabel, r.roomLabel, r.rowLabel, r.rowName]), [22, 34, 40, 46, 10]),
      sheet('Rack', ['IDC Label', 'Building Label', 'Room Label', 'Row Label', 'Rack Label', 'Rack Name', 'State', 'Use State', 'Category', 'Height', 'Electricity', 'Elasticity Rack', 'Elasticity Capacity'], data.racks.map(r => [r.idcLabel, r.buildingLabel, r.roomLabel, r.rowLabel, r.rackLabel, r.rackName, '', '', '', r.height, r.electricity, '', '']), [22, 34, 40, 46, 52, 10, 10, 12, 12, 8, 12, 16, 18]),
      sheet('RackSpace', ['IDC Label', 'Building Label', 'Room Label', 'Row Label', 'Rack Label', 'RackSpace Label', 'Unit No', 'Hpos', 'SN', 'Use State', 'DeviceType', 'Category', 'DeviceType', '网络角色'], data.rackSpaces.map(s => [s.idcLabel, s.buildingLabel, s.roomLabel, s.rowLabel, s.rackLabel, s.spaceLabel, s.unit, '', '', '', s.roleCode ? `${s.roleCode} · ${s.deviceType}` : s.deviceType, s.category || '', s.deviceType, s.roleCode || '']), [22, 34, 40, 46, 52, 60, 9, 8, 12, 12, 24, 12, 12, 18])
    ];
    const versionText = meta.projectVersionNo ? ` · 项目 v${meta.projectVersionNo}` : '';
    return global.XLSXWriter.makeWorkbook(sheets, {
      title: `${idc.name} · 机架位信息表${versionText}`,
      description: `IDC / Building / Room / Row / Rack / RackSpace 机架位信息表${versionText}${meta.projectVersionId ? `（${meta.projectVersionId}）` : ''}${meta.sourceBomId ? ` · BOM ${meta.sourceBomId}` : ''}`,
      generatedAt: new Date().toISOString()
    });
  }

  global.RackAssetRegister = { SCHEMA, build, referenceData, workbook, gpuSpaces: () => GPU_SPACES.map(([unit, deviceType]) => ({ unit, deviceType })) };
})(typeof window !== 'undefined' ? window : globalThis);
