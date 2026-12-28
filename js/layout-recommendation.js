/* BOM-driven GB300 recommended layout and single-sheet vertical XLSX round-trip.
 * The recommendation is a planning baseline, not measured Data Hall evidence.
 * One sheet ("竖放布局") holds the visual vertical hot aisles. Cabinet codes are
 * assigned by the layout backend (A01, A02..., globally unique). The upload may
 * change positions (swap whole cells), names, and PDU capacity; it never changes
 * BOM inventory, models or rated equipment power.
 */
(function (global) {
  'use strict';

  const SCHEMA = 'aolani.rack-recommendation/v1';
  const PLACEMENT_SCHEMA = 'aolani.rack-placement/v1';
  const LAYOUT_SHEET = '竖放布局';
  const SHEET = LAYOUT_SHEET;
  const LAYOUT_SHEET_SCHEMA = 'aolani.rack-layout-sheet/v3';
  const SUMMARY_SHEET = '机柜编排总览';
  const DRAFT_KEY = 'aolani.rack-recommendation.draft.v10';
  const SITE_KEY = 'aolani.rack-recommendation.site.v1';
  const TYPE_LABEL = {
    gpu: 'NVL72 GPU 柜', spx: 'Sp-X 计算交换柜', eth: 'Eth 融合网络柜', oob: 'OOB 端部管理柜',
    core: '共享核心 / Border', hps: 'HPS 存储柜', app: '数据湖 / 普通服务器柜', spare: '扩容预留柜',
    custom: '特殊物料机柜',
    cdu: 'CDU（只计数量，不排位置）'
  };
  const clone = value => JSON.parse(JSON.stringify(value));
  const str = value => String(value ?? '').trim();
  const C = (value, style = 'value') => global.XLSXWriter.dataCell(value, global.XLSXWriter.NS[style]);

  function baselineSettings() {
    return {
      roomName: '推荐落位 · 规划基线', roomId: 'REC-GB300',
      widthMm: 24000, depthMm: 43200, widthMmPerRack: 600, depthMmPerRack: 1200,
      aisleMm: 1500, rowMarginMm: 1600, sitePowerMw: 100, coolingMw: 25,
      ruin: 48, maxRacksPerRow: 16, rows: null, evidenceOk: false
    };
  }

  function sourceFingerprint(result) {
    const material = JSON.stringify({
      networkType: result.networkType,
      input: result.input,
      overrides: result.architectureOverrides || {},
      adjustment: result.adjustmentSignature || '',
      specialMaterials: result.specialMaterials || [],
      bomOverrides: result.bomOverrides || null
    });
    let hash = 2166136261;
    for (let i = 0; i < material.length; i += 1) {
      hash ^= material.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
  }

  function buildLayoutState(result) {
    const settings = baselineSettings();
    let state = global.LayoutModel.defaultState(result, settings);
    state.recommendation = {
      kind: 'recommendation',
      sourceFingerprint: sourceFingerprint(result),
      sourceRevision: result.revision,
      generatedAt: new Date().toISOString(),
      title: 'BOM 推荐落位 · 规划基线',
      baseline: 'GB300 RD 参考 / 规划基线（非现场实测）',
      note: '推荐方案可直接预览、下载竖放布局 Excel 并上传回写；CDU 位置不纳入本图。'
    };
    state.settings.evidenceOk = false;
    state.inputKey = sourceKeyFor(result);
    state = global.HotAisleLayout.compose(state, result);
    return state;
  }

  function rowLetter(index) {
    let n = Math.max(0, Math.floor(Number(index) || 0));
    let letters = '';
    do {
      letters = String.fromCharCode(65 + (n % 26)) + letters;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return letters;
  }

  function requirementsForLayout(layout) {
    const groups = groupsOf(layout).filter(group => group.hasAisle);
    const rowLength = Number(layout?.aislePlan?.rowLength) || Math.max(1, ...groups.flatMap(group => group.rows.map(row => row.slots.length)));
    return {
      blocks: groups.length,
      columns: groups.length * 2,
      racksPerColumn: rowLength,
      rowsPerBlock: 2,
      minColumnsPerHall: 2,
      standardRackU: 48,
      blockDetails: groups.map((group, index) => ({
        index: index + 1,
        id: group.id,
        label: group.label || group.id,
        tier: group.tier || 'service',
        rackCount: (group.rows || []).reduce((sum, row) => sum + (row.slots || []).filter(slot => slot && slot.rack).length, 0)
      }))
    };
  }

  function defaultSite(requirements) {
    const req = requirements || { blocks: 0, columns: 0, racksPerColumn: 11 };
    return {
      dataHallCount: 1,
      columnsPerHall: Math.max(2, req.columns || 2),
      racksPerColumn: Math.max(1, req.racksPerColumn || 11),
      rackUHeight: 48
    };
  }

  function numericSite(input) {
    const raw = input || {};
    const parse = (value) => (value === '' || value === null || value === undefined ? NaN : Number(value));
    const parseRackU = (value) => (value === undefined || value === null ? 48 : (value === '' ? NaN : Number(value)));
    return {
      dataHallCount: parse(raw.dataHallCount),
      columnsPerHall: parse(raw.columnsPerHall),
      racksPerColumn: parse(raw.racksPerColumn),
      rackUHeight: parseRackU(raw.rackUHeight)
    };
  }

  function formatSiteValue(value) {
    return Number.isFinite(value) ? String(value) : '空';
  }

  function parseStructuredInput(input) {
    if (!input || !Array.isArray(input.buildings)) return null;
    const parse = (value) => (value === '' || value === null || value === undefined ? NaN : Number(value));
    return {
      buildings: input.buildings.map((building) => ({
        name: str(building && building.name),
        rooms: (Array.isArray(building && building.rooms) ? building.rooms : []).map((room) => ({
          name: str(room && room.name),
          columns: parse(room && room.columns),
          racksPerColumn: parse(room && room.racksPerColumn),
          rackUHeight: parse(room && room.rackUHeight)
        }))
      }))
    };
  }

  function makeHallCode(buildingName, roomName, used) {
    const base = `${str(buildingName) || 'DC'}_${str(roomName) || 'ROOM'}`;
    let code = base;
    let index = 2;
    while (used.has(code)) { code = `${base}_${index}`; index += 1; }
    used.add(code);
    return code;
  }

  function structuredColumnHint(req) {
    const num = Number(req.racksPerColumn);
    if (num === 11) return 'Quad-Plane 标准柜序：Eth 1 + OOB 1 + NVL72 7 + SpX 2 = 11';
    if (num === 12) return 'Dual-Plane 标准柜序：Eth 1 + OOB 1 + NVL72 8 + SpX 2 = 12';
    return `按当前 BOM 落位每列 ${req.racksPerColumn} 个柜位（含该 HAC 的 GPU 与网络支撑柜）`;
  }

  function evaluateStructuredSite(siteInput, req) {
    const parsed = parseStructuredInput(siteInput);
    const errors = [];
    const warnings = [];
    const totalRoomsRaw = parsed ? parsed.buildings.reduce((sum, b) => sum + b.rooms.length, 0) : 0;
    if (!parsed || !parsed.buildings.length) errors.push({ field: 'buildings', text: '至少需要配置 1 个 DC。' });
    if (!totalRoomsRaw) errors.push({ field: 'rooms', text: '至少需要配置 1 个 Room。' });
    const normalizedBuildings = [];
    const buildingNames = new Set();
    let totalCapacityBlocks = 0;
    let totalUsableColumns = 0;
    let allRoomsValid = true;
    let totalRoomCount = 0;
    (parsed ? parsed.buildings : []).forEach((building, bi) => {
      const fallbackBuilding = `DC${bi + 1}`;
      const buildingName = str(building.name) || fallbackBuilding;
      if (!str(building.name)) errors.push({ field: 'buildingName', text: `第 ${bi + 1} 个 DC 名称不能为空。` });
      const bKey = buildingName.toLowerCase();
      if (buildingNames.has(bKey)) errors.push({ field: 'buildingName', text: `DC 名称“${buildingName}”重复，请使用唯一名称。` });
      buildingNames.add(bKey);
      const rooms = [];
      const roomNames = new Set();
      building.rooms.forEach((room, ri) => {
        totalRoomCount += 1;
        const fallbackRoom = `Room-${totalRoomCount}`;
        const roomName = str(room.name) || fallbackRoom;
        const roomLabel = `${buildingName} / ${roomName}`;
        if (!str(room.name)) errors.push({ field: 'roomName', text: `${buildingName} 第 ${ri + 1} 个 Room 名称不能为空。` });
        const rKey = roomName.toLowerCase();
        if (str(room.name) && roomNames.has(rKey)) errors.push({ field: 'roomName', text: `${buildingName} 下 Room 名称“${roomName}”重复，请使用唯一名称。` });
        if (str(room.name)) roomNames.add(rKey);
        const columns = room.columns;
        const racks = room.racksPerColumn;
        const uHeight = room.rackUHeight;
        const columnsValid = Number.isInteger(columns) && columns >= 2;
        const racksValid = Number.isInteger(racks) && racks >= 1;
        const uValid = Number.isInteger(uHeight) && uHeight >= 1;
        if (!columnsValid) errors.push({ field: 'columns', text: `${roomLabel} 列数不满足：必须为 ≥ 2 的整数（当前：${formatSiteValue(columns)}）。` });
        if (!uValid) errors.push({ field: 'rackUHeight', text: `${roomLabel} 机柜 U 高不满足：必须为正整数（当前：${formatSiteValue(uHeight)}）。` });
        else if (uHeight < 48) errors.push({ field: 'rackUHeight', text: `${roomLabel} 机柜 U 高不满足：当前 ${uHeight}U，默认机柜与 GB300 机柜固定 48U，其他机柜最低也需 48U（常见 48/52/56/60U）。` });
        if (!racksValid || racks < req.racksPerColumn) {
          errors.push({ field: 'racksPerColumn', text: `${roomLabel} 每列机柜数量不满足：当前 ${formatSiteValue(racks)} 柜/列，RD 每个热通道块每列至少需要 ${req.racksPerColumn} 个柜位（${structuredColumnHint(req)}）。` });
        } else if (racks > req.racksPerColumn) {
          warnings.push({ field: 'racksPerColumn', text: `${roomLabel} 每列 ${racks} 个柜位：RD 热通道块每列占 ${req.racksPerColumn} 个柜位，每列有 ${racks - req.racksPerColumn} 个柜位不参与本 RD 落位（已在落位图中标识为空闲柜位，可留作通道/扩容/后续编辑）。` });
        }
        if (columnsValid) {
          if (columns % 2) warnings.push({ field: 'columns', text: `${roomLabel} 列数 ${columns} 为奇数：最后 1 列无法与相邻列成对共享热通道，实际可用 ${Math.floor(columns / 2) * 2} 列（${Math.floor(columns / 2)} 个热通道块）。` });
          const cap = Math.floor(columns / 2);
          totalCapacityBlocks += cap;
          totalUsableColumns += cap * 2;
        }
        const roomValid = !!str(building.name) && !!str(room.name) && columnsValid && racksValid && uValid && uHeight >= 48;
        if (!roomValid) allRoomsValid = false;
        rooms.push({ name: roomName, columns, racksPerColumn: racks, rackUHeight: uHeight });
      });
      if (!building.rooms.length) warnings.push({ field: 'rooms', text: `${buildingName} 暂未配置 Room。` });
      normalizedBuildings.push({ name: buildingName, rooms });
    });
    if (totalRoomsRaw > 0 && allRoomsValid) {
      if (totalCapacityBlocks < req.blocks) {
        const missingBlocks = req.blocks - totalCapacityBlocks;
        errors.push({ field: 'capacity', text: `Room 总列数不满足：当前 ${totalRoomCount} 个 Room 合计可容纳 ${totalCapacityBlocks} 个热通道块 / ${totalCapacityBlocks * 2} 列，RD 当前 BOM 需要 ${req.blocks} 个热通道块（${req.columns} 列），缺少 ${missingBlocks} 个热通道块（${missingBlocks * 2} 列）。` });
      } else if (totalCapacityBlocks > req.blocks) {
        const extraBlocks = totalCapacityBlocks - req.blocks;
        warnings.push({ field: 'capacity', text: `Room 总列数有余量：可容纳 ${totalCapacityBlocks} 个热通道块，当前 BOM 需要 ${req.blocks} 个；多出 ${extraBlocks} 个热通道块（${extraBlocks * 2} 列）保留为空闲列位/柜位，不布置设备。` });
      }
    }
    const distribution = [];
    const usedCodes = new Set();
    let remaining = Math.max(0, Number(req.blocks) || 0);
    let offset = 0;
    let roomIndex = 0;
    (parsed ? parsed.buildings : []).forEach((building, bi) => {
      const buildingName = str(building.name) || `DC${bi + 1}`;
      building.rooms.forEach((room, ri) => {
        roomIndex += 1;
        const roomName = str(room.name) || `Room-${roomIndex}`;
        const columns = room.columns;
        const capBlocks = Number.isInteger(columns) && columns >= 2 ? Math.floor(columns / 2) : 0;
        const take = Math.min(capBlocks, remaining);
        const part = (req.blockDetails || []).slice(offset, offset + take);
        offset += take;
        remaining -= take;
        const hallCode = makeHallCode(buildingName, roomName, usedCodes);
        distribution.push({
          hallIndex: roomIndex,
          hallCode,
          buildingIndex: bi + 1,
          buildingName,
          roomName,
          roomIndexInBuilding: ri + 1,
          blocks: take,
          columns: take * 2,
          availableColumns: Number.isInteger(columns) ? columns : 0,
          racksPerColumn: room.racksPerColumn,
          rackUHeight: room.rackUHeight,
          rowRange: take > 0 ? `${rowLetter(0)}–${rowLetter(take * 2 - 1)}` : '',
          racks: part.reduce((sum, block) => sum + (Number(block.rackCount) || 0), 0),
          blockIds: part.map(block => block.id),
          blockLabels: part.map(block => block.label)
        });
      });
    });
    const allColumns = normalizedBuildings.flatMap(building => building.rooms.map(room => room.columns)).filter(Number.isInteger);
    const allRacks = normalizedBuildings.flatMap(building => building.rooms.map(room => room.racksPerColumn)).filter(Number.isInteger);
    const allUs = normalizedBuildings.flatMap(building => building.rooms.map(room => room.rackUHeight)).filter(Number.isInteger);
    const site = {
      buildings: normalizedBuildings,
      dataHallCount: totalRoomCount,
      columnsPerHall: allColumns.length ? Math.max(...allColumns) : 0,
      racksPerColumn: allRacks.length ? Math.max(...allRacks) : 0,
      rackUHeight: allUs.length ? Math.max(...allUs) : 0
    };
    return {
      ok: errors.length === 0,
      site,
      errors,
      warnings,
      requirements: {
        blocks: req.blocks,
        columns: req.columns,
        rowsPerBlock: req.rowsPerBlock || 2,
        racksPerColumn: req.racksPerColumn,
        minColumnsPerHall: req.minColumnsPerHall || 2,
        standardRackU: 48,
        blockDetails: req.blockDetails || []
      },
      capacity: {
        blocksPerHall: null,
        capacityBlocks: totalCapacityBlocks,
        totalUsableColumns,
        unusedBlocks: Math.max(0, totalCapacityBlocks - req.blocks),
        rooms: distribution.map(room => ({
          buildingName: room.buildingName, roomName: room.roomName,
          columns: room.availableColumns, blocks: room.blocks, racksPerColumn: room.racksPerColumn, rackUHeight: room.rackUHeight
        }))
      },
      distribution,
      unassignedBlocks: Math.max(0, remaining)
    };
  }

  function evaluateLegacySite(siteInput, requirements) {
    const req = requirements || { blocks: 0, columns: 0, racksPerColumn: 11, rowsPerBlock: 2, minColumnsPerHall: 2, blockDetails: [] };
    const raw = numericSite(siteInput);
    const errors = [];
    const warnings = [];
    const validHalls = Number.isInteger(raw.dataHallCount) && raw.dataHallCount >= 1;
    const validColumns = Number.isInteger(raw.columnsPerHall) && raw.columnsPerHall >= 2;
    const validRacks = Number.isInteger(raw.racksPerColumn) && raw.racksPerColumn >= 1;
    const validRackU = Number.isInteger(raw.rackUHeight) && raw.rackUHeight >= 1;
    if (!validRackU) {
      errors.push({ field: 'rackUHeight', text: `机柜 U 高不满足：必须为正整数（当前：${formatSiteValue(raw.rackUHeight)}）。` });
    } else if (raw.rackUHeight < 48) {
      errors.push({ field: 'rackUHeight', text: `机柜 U 高不满足：当前 ${raw.rackUHeight}U，默认机柜与 GB300 机柜固定 48U，其他机柜最低也需 48U（常见 48/52/56/60U）。` });
    }
    if (!validHalls) {
      errors.push({ field: 'dataHallCount', text: `Data Hall 数量不满足：必须为 ≥ 1 的整数（当前：${formatSiteValue(raw.dataHallCount)}）。` });
    }
    if (!validColumns) {
      errors.push({ field: 'columnsPerHall', text: `每个 Data Hall 的列数不满足：至少需要 2 列，左右两列共享 1 个热通道块（当前：${formatSiteValue(raw.columnsPerHall)}）。` });
    }
    if (!validRacks || raw.racksPerColumn < req.racksPerColumn) {
      const rowHint = req.racksPerColumn === 11
        ? 'Quad-Plane 标准柜序：Eth 1 + OOB 1 + NVL72 7 + SpX 2 = 11'
        : (req.racksPerColumn === 12
          ? 'Dual-Plane 标准柜序：Eth 1 + OOB 1 + NVL72 8 + SpX 2 = 12'
          : `按当前 BOM 落位每列 ${req.racksPerColumn} 个柜位（含该 HAC 的 GPU 与网络支撑柜）`);
      errors.push({ field: 'racksPerColumn', text: `每列机柜数量不满足：当前 ${formatSiteValue(raw.racksPerColumn)} 柜/列，RD 每个热通道块每列至少需要 ${req.racksPerColumn} 个柜位（${rowHint}）。` });
    }
    if (validRacks && raw.racksPerColumn > req.racksPerColumn) {
      warnings.push({ field: 'racksPerColumn', text: `每列 ${raw.racksPerColumn} 个柜位：RD 热通道块每列占 ${req.racksPerColumn} 个柜位，每列有 ${raw.racksPerColumn - req.racksPerColumn} 个柜位不参与本 RD 落位（已在落位图中标识为空闲柜位，可留作通道/扩容/后续编辑）。` });
    }
    let blocksPerHall = null;
    let capacityBlocks = null;
    if (validHalls && validColumns) {
      blocksPerHall = Math.floor(raw.columnsPerHall / 2);
      capacityBlocks = blocksPerHall * raw.dataHallCount;
      if (raw.columnsPerHall % 2) {
        warnings.push({ field: 'columnsPerHall', text: `每个 Data Hall 列数 ${raw.columnsPerHall} 为奇数：最后 1 列无法与相邻列成对共享热通道，实际可用 ${blocksPerHall * 2} 列（每 Hall ${blocksPerHall} 个热通道块）。` });
      }
      if (capacityBlocks < req.blocks) {
        const missingBlocks = req.blocks - capacityBlocks;
        errors.push({ field: 'capacity', text: `Data Hall 总列数不满足：当前 ${raw.dataHallCount} 个 Data Hall × ${raw.columnsPerHall} 列/个（每 2 列 1 块，可容纳 ${capacityBlocks} 个热通道块 / ${capacityBlocks * 2} 列），RD 当前 BOM 需要 ${req.blocks} 个热通道块（${req.columns} 列），缺少 ${missingBlocks} 个热通道块（${missingBlocks * 2} 列）。` });
      }
      if (raw.dataHallCount > req.blocks && req.blocks > 0) {
        warnings.push({ field: 'dataHallCount', text: `Data Hall 数量（${raw.dataHallCount}）多于当前 BOM 的热通道块数（${req.blocks}）：部分 Data Hall 不布置热通道块。` });
      }
    }
    const distribution = [];
    let remaining = req.blocks;
    let offset = 0;
    if (validHalls && validColumns) {
      for (let i = 0; i < raw.dataHallCount; i += 1) {
        const hallsLeft = raw.dataHallCount - i;
        const maxTake = Math.min(blocksPerHall, Math.max(0, remaining));
        const balanced = remaining > 0 ? Math.ceil(remaining / hallsLeft) : 0;
        const take = Math.min(maxTake, balanced);
        const part = (req.blockDetails || []).slice(offset, offset + take);
        offset += take;
        remaining -= take;
        distribution.push({
          hallIndex: i + 1,
          hallCode: `DH-${String(i + 1).padStart(2, '0')}`,
          blocks: take,
          columns: take * 2,
          availableColumns: raw.columnsPerHall,
          rowRange: take > 0 ? `${rowLetter(0)}–${rowLetter(take * 2 - 1)}` : '',
          racks: part.reduce((sum, block) => sum + (Number(block.rackCount) || 0), 0),
          blockIds: part.map(block => block.id),
          blockLabels: part.map(block => block.label)
        });
      }
    }
    return {
      ok: errors.length === 0,
      site: raw,
      errors,
      warnings,
      requirements: {
        blocks: req.blocks,
        columns: req.columns,
        rowsPerBlock: req.rowsPerBlock || 2,
        racksPerColumn: req.racksPerColumn,
        minColumnsPerHall: req.minColumnsPerHall || 2,
        standardRackU: 48,
        blockDetails: req.blockDetails || []
      },
      capacity: {
        blocksPerHall,
        capacityBlocks,
        totalUsableColumns: blocksPerHall === null ? null : blocksPerHall * 2 * raw.dataHallCount,
        unusedBlocks: capacityBlocks === null ? null : Math.max(0, capacityBlocks - req.blocks)
      },
      distribution,
      unassignedBlocks: Math.max(0, remaining)
    };
  }

  function evaluateSite(siteInput, requirements) {
    if (siteInput && Array.isArray(siteInput.buildings)) return evaluateStructuredSite(siteInput, requirements);
    return evaluateLegacySite(siteInput, requirements);
  }

  function checkSite(result, siteInput) {
    if (!result || !result.valid) throw new Error('当前 BOM 尚无效，不能核对机房条件。');
    if ((result.input?.platform || 'gb300') !== 'gb300') throw new Error('本期推荐落位只支持 GB300；B300 落位仍暂缓。');
    const trial = buildLayoutState(result);
    const requirements = requirementsForLayout(trial);
    return evaluateSite(siteInput === undefined || siteInput === null ? defaultSite(requirements) : siteInput, requirements);
  }

  function syncSiteCapacitySlots(state, site) {
    const groups = groupsOf(state).filter(group => group.hasAisle);
    const planLength = Number(state?.aislePlan?.rowLength) || Math.max(1, ...groups.flatMap(group => group.rows.map(row => row.slots.length)));
    const distByHall = new Map(((state.siteCheck && state.siteCheck.distribution) || []).map(hall => [hall.hallCode, hall]));
    let maxCapacity = planLength;
    for (const group of groups) {
      const hall = distByHall.get(group.siteHallCode);
      const rawCapacity = Number(hall?.racksPerColumn ?? group.siteRacksPerColumn ?? site?.racksPerColumn);
      const capacity = Number.isInteger(rawCapacity) && rawCapacity > planLength ? rawCapacity : planLength;
      group.siteRacksPerColumn = capacity;
      group.siteRowCapacity = capacity;
      maxCapacity = Math.max(maxCapacity, capacity);
      for (const row of group.rows || []) {
        const base = (row.slots || []).filter(slot => !slot.available);
        while (base.length > planLength) base.pop();
        row.slots = base;
        for (let index = base.length; index < capacity; index += 1) {
          row.slots.push({
            type: 'empty',
            placeholder: true,
            available: true,
            label: '空闲柜位',
            code: `${row.code || ''}${String(index + 1).padStart(2, '0')}`,
            detail: `机房每列 ${capacity} 个柜位中的空闲柜位（规划未使用，非采购，可后续编辑/扩容）`
          });
        }
      }
    }
    if (state.aislePlan) {
      state.aislePlan.planRowLength = planLength;
      state.aislePlan.rowLength = planLength;
      state.aislePlan.rowCapacity = maxCapacity;
      state.aislePlan.freeSlotsPerRow = Math.max(0, maxCapacity - planLength);
    }
    return state;
  }

  function attachSite(state, site, check) {
    state.siteConditions = clone(site);
    state.siteCheck = check;
    if (state.recommendation) state.recommendation.siteConditions = clone(site);
    const groups = groupsOf(state).filter(group => group.hasAisle);
    const groupById = new Map(groups.map(group => [group.id, group]));
    groups.forEach(group => {
      delete group.siteHallCode;
      delete group.siteHallIndex;
      delete group.siteBlockIndex;
      delete group.siteBuildingName;
      delete group.siteRoomName;
      delete group.siteRacksPerColumn;
      delete group.siteRackUHeight;
      delete group.siteAvailableColumns;
      delete group.siteRowCapacity;
    });
    for (const rack of state.racks || []) {
      delete rack.siteHallCode;
      delete rack.siteBuildingName;
      delete rack.siteRoomName;
      delete rack.rackUHeight;
    }
    if (!check || !check.ok) return state;
    const distribution = check.distribution || [];
    const roomHeights = distribution.map(hall => Number(hall.rackUHeight)).filter(n => Number.isInteger(n) && n >= 1);
    const rackUHeight = roomHeights.length ? Math.max(...roomHeights) : Number(site?.rackUHeight);
    if (Number.isInteger(rackUHeight) && rackUHeight >= 1) {
      state.settings = Object.assign({}, state.settings, { ruin: rackUHeight });
      state.room = Object.assign({}, state.room || {}, { ruin: rackUHeight });
    }
    // RD block order is re-lettered independently inside each Room / DC:
    // every Room restarts at row A, so Room 1 may use A/B, Room 2 A/B as well.
    for (const hall of distribution) {
      let rowCounter = 0;
      const roomU = Number(hall.rackUHeight ?? site?.rackUHeight ?? 48);
      const racksPerColumn = Number(hall.racksPerColumn ?? site?.racksPerColumn ?? 0);
      for (let blockOffset = 0; blockOffset < (hall.blockIds || []).length; blockOffset += 1) {
        const group = groupById.get(hall.blockIds[blockOffset]);
        if (!group) continue;
        group.siteHallCode = hall.hallCode;
        group.siteHallIndex = hall.hallIndex;
        group.siteBlockIndex = blockOffset + 1;
        group.siteBuildingName = hall.buildingName || '';
        group.siteRoomName = hall.roomName || hall.hallCode;
        group.siteRacksPerColumn = racksPerColumn;
        group.siteRackUHeight = roomU;
        group.siteAvailableColumns = Number(hall.availableColumns) || 0;
        (group.rows || []).forEach(row => {
          const letter = rowLetter(rowCounter);
          rowCounter += 1;
          row.code = letter;
          row.label = `${letter} 排`;
          (row.slots || []).forEach((slot, index) => {
            slot.code = `${letter}${String(index + 1).padStart(2, '0')}`;
            if (slot.rack) {
              slot.rack.rackCode = slot.code;
              slot.rack.siteHallCode = hall.hallCode;
              slot.rack.siteBuildingName = hall.buildingName || '';
              slot.rack.siteRoomName = hall.roomName || hall.hallCode;
              slot.rack.rackUHeight = slot.rack.type === 'gpu' ? 48 : roomU;
            }
          });
        });
      }
    }
    syncSiteCapacitySlots(state, site);
    if (global.LayoutModel?.syncAislePlacement) global.LayoutModel.syncAislePlacement(state);
    return state;
  }

  function buildRecommended(result, siteInput) {
    if (!result || !result.valid) throw new Error('当前 BOM 尚无效，不能生成推荐落位。');
    if ((result.input?.platform || 'gb300') !== 'gb300') throw new Error('本期推荐落位只支持 GB300；B300 落位仍暂缓。');
    const state = buildLayoutState(result);
    const requirements = requirementsForLayout(state);
    const site = siteInput === undefined || siteInput === null
      ? defaultSite(requirements)
      : (Array.isArray(siteInput.buildings) ? siteInput : numericSite(siteInput));
    const siteCheck = evaluateSite(site, requirements);
    attachSite(state, siteCheck.site, siteCheck);
    if (global.LayoutModel?.syncAislePlacement) global.LayoutModel.syncAislePlacement(state);
    state.status = global.LayoutModel.validate(state);
    return state;
  }

  function normalizedStructuredSaved(saved) {
    const parsed = parseStructuredInput(saved);
    if (!parsed || !parsed.buildings.length) return null;
    let totalRooms = 0;
    const buildings = [];
    for (const building of parsed.buildings) {
      const name = str(building.name);
      if (!name) return null;
      const rooms = [];
      for (const room of building.rooms) {
        const roomName = str(room.name);
        if (!roomName) return null;
        if (!Number.isInteger(room.columns) || room.columns < 2) return null;
        if (!Number.isInteger(room.racksPerColumn) || room.racksPerColumn < 1) return null;
        if (!Number.isInteger(room.rackUHeight) || room.rackUHeight < 48) return null;
        totalRooms += 1;
        rooms.push({ name: roomName, columns: room.columns, racksPerColumn: room.racksPerColumn, rackUHeight: room.rackUHeight });
      }
      buildings.push({ name, rooms });
    }
    if (!totalRooms) return null;
    const allRooms = buildings.flatMap(building => building.rooms);
    return {
      buildings,
      dataHallCount: totalRooms,
      columnsPerHall: Math.max(...allRooms.map(room => room.columns)),
      racksPerColumn: Math.max(...allRooms.map(room => room.racksPerColumn)),
      rackUHeight: Math.max(...allRooms.map(room => room.rackUHeight))
    };
  }

  function saveSite(site) {
    try {
      if (!global.localStorage) return false;
      if (site && Array.isArray(site.buildings)) {
        const normalized = normalizedStructuredSaved(site);
        if (!normalized) return false;
        global.localStorage.setItem(SITE_KEY, JSON.stringify(Object.assign({}, normalized, { savedAt: new Date().toISOString() })));
        return true;
      }
      const normalized = numericSite(site);
      if (!Number.isInteger(normalized.dataHallCount) || !Number.isInteger(normalized.columnsPerHall) || !Number.isInteger(normalized.racksPerColumn) || !Number.isInteger(normalized.rackUHeight)) return false;
      global.localStorage.setItem(SITE_KEY, JSON.stringify({
        dataHallCount: normalized.dataHallCount,
        columnsPerHall: normalized.columnsPerHall,
        racksPerColumn: normalized.racksPerColumn,
        rackUHeight: normalized.rackUHeight,
        savedAt: new Date().toISOString()
      }));
      return true;
    } catch (error) { return false; }
  }

  function loadSite() {
    try {
      if (!global.localStorage) return null;
      const saved = JSON.parse(global.localStorage.getItem(SITE_KEY) || 'null');
      if (!saved) return null;
      if (Array.isArray(saved.buildings)) return normalizedStructuredSaved(saved);
      const site = numericSite(saved);
      if (!Number.isInteger(site.dataHallCount) || site.dataHallCount < 1) return null;
      if (!Number.isInteger(site.columnsPerHall) || site.columnsPerHall < 2) return null;
      if (!Number.isInteger(site.racksPerColumn) || site.racksPerColumn < 1) return null;
      if (!Number.isInteger(site.rackUHeight)) return null;
      // Migrate a legacy 42U saved site (previous release default) to the new
      // 48U default while keeping the user's Data Hall/column conditions.
      if (site.rackUHeight < 48) site.rackUHeight = 48;
      return site;
    } catch (error) { return null; }
  }

  function clearSite() {
    try { if (global.localStorage) global.localStorage.removeItem(SITE_KEY); } catch (error) { /* local only */ }
  }

  function sourceKeyFor(result) {
    return JSON.stringify({
      type: result.networkType,
      input: result.input,
      overrides: result.architectureOverrides || {},
      adjustment: result.adjustmentSignature || '',
      specialMaterials: result.specialMaterials || [],
      bomOverrides: result.bomOverrides || null
    });
  }

  function groupsOf(layout) {
    return layout?.aislePlan?.groups || [];
  }
  function hacGroups(layout) {
    return groupsOf(layout).filter(group => group.hasAisle && group.tier === 'hac');
  }
  function rackSummary(rack) {
    const count = Number(rack?.member) || 0;
    if (!rack) return '';
    if (rack.type === 'gpu') return `${count} GPU`;
    if (['spx', 'eth', 'oob', 'core'].includes(rack.type)) return `${count} 台交换机`;
    if (rack.type === 'hps') return `${count} 台 HPS 服务器`;
    if (rack.type === 'app') return `${count} 台普通服务器`;
    if (rack.type === 'custom') return `${rack.customLabel || rack.customModel || '特殊物料'} ×${count} 台`;
    if (rack.type === 'spare') return '扩容预留位';
    return `${count} 台设备`;
  }
  function pduText(rack) {
    const pdu = Number(rack?.pduCapacityKw);
    return Number.isFinite(pdu) && pdu > 0 ? `${pdu} kW` : 'RD未标注';
  }
  function slotCellText(slot) {
    if (!slot || slot.placeholder || !slot.rack) return `${slot?.code || ''} · 预留位\n非采购位`;
    const rack = slot.rack;
    const code = slot.code || rack.rackCode || '';
    return `${code}\n${rack.equipmentSummary || rack.modelSummary || rackSummary(rack)}\n设备额定 ${rack.power ?? 0} kW · PDU ${pduText(rack)}`;
  }

  const FIELD_HEADERS = ['机柜编号', '设备信息', '额定功率(kW)', 'PDU功率(kW)', '热通道', '机柜编号', '设备信息', '额定功率(kW)', 'PDU功率(kW)'];

  function equipText(slot) {
    if (!slot || slot.placeholder || !slot.rack) return '预留位（非采购）';
    return `${slot.rack.equipmentSummary || slot.rack.modelSummary || rackSummary(slot.rack)}`;
  }
  function ratedCell(slot) {
    if (!slot || slot.placeholder || !slot.rack) return '';
    return Number(slot.rack.power) || 0;
  }
  function pduCell(slot) {
    if (!slot || slot.placeholder || !slot.rack) return '';
    const pdu = Number(slot.rack.pduCapacityKw);
    return Number.isFinite(pdu) && pdu > 0 ? pdu : 'RD未标注';
  }
  function slotFields(slot) {
    return [slot?.code || '', equipText(slot), ratedCell(slot), pduCell(slot)];
  }

  function sheetSafeName(raw, used) {
    const base = String(raw || '').replace(/[\\/?*\[\]:]/g, '_').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Room';
    let name = base;
    let index = 2;
    while (used.has(name)) {
      const suffix = `_${index}`;
      name = `${base.slice(0, 31 - suffix.length)}${suffix}`;
      index += 1;
    }
    used.add(name);
    return name;
  }

  function hallBucketsOf(layout) {
    const groups = groupsOf(layout).filter(group => group.hasAisle);
    const buckets = [];
    const byCode = new Map();
    const distByHall = new Map(((layout?.siteCheck && layout.siteCheck.distribution) || []).map(hall => [hall.hallCode, hall]));
    for (const group of groups) {
      const hallCode = group.siteHallCode || '';
      const key = hallCode || '__default__';
      let bucket = byCode.get(key);
      if (!bucket) {
        const hall = distByHall.get(hallCode);
        bucket = {
          hallCode, hallIndex: group.siteHallIndex || buckets.length + 1, groups: [], racks: 0,
          buildingName: group.siteBuildingName || hall?.buildingName || '',
          roomName: group.siteRoomName || hall?.roomName || '',
          availableColumns: Number(group.siteAvailableColumns || hall?.availableColumns) || null
        };
        byCode.set(key, bucket);
        buckets.push(bucket);
      }
      bucket.groups.push(group);
      bucket.racks += (group.rows || []).reduce((sum, row) => sum + (row.slots || []).filter(slot => slot && slot.rack).length, 0);
    }
    const usedNames = new Set([SUMMARY_SHEET]);
    buckets.forEach((bucket, index) => {
      if (!bucket.hallCode) bucket.hallCode = `DH-${String(index + 1).padStart(2, '0')}`;
      if (!bucket.roomName) bucket.roomName = bucket.hallCode;
      bucket.hallIndex = bucket.hallIndex || index + 1;
      bucket.columns = bucket.groups.length * 2;
      bucket.rowCount = bucket.groups.length * 2;
      bucket.rowRange = bucket.groups.length ? `${rowLetter(0)}–${rowLetter(bucket.rowCount - 1)}` : '';
      const groupCaps = bucket.groups.map(group => Number(group.siteRacksPerColumn)).filter(n => Number.isInteger(n) && n > 0);
      bucket.racksPerColumn = groupCaps.length ? Math.max(...groupCaps) : Math.max(0, ...bucket.groups.map(group => Math.max(...(group.rows || []).map(row => (row.slots || []).length))));
      const us = bucket.groups.map(group => Number(group.siteRackUHeight)).filter(n => Number.isInteger(n) && n >= 1);
      bucket.rackUHeight = us.length ? Math.max(...us) : null;
      bucket.sheetName = sheetSafeName(bucket.hallCode, usedNames);
    });
    return buckets;
  }

  function verticalSheet(options) {
    const { sheetName, meta, groups, rowLength, capacityPerRow } = options;
    const aisleText = `热\n通\n道\n\n${Number(options.aisleMm) || 1500}\nmm`;
    const capacityOf = typeof options.capacityOf === 'function'
      ? options.capacityOf
      : group => Math.max(rowLength, Number(group.siteRacksPerColumn) || Number(capacityPerRow) || rowLength);
    const infos = groups.map(group => {
      const rowCountOf = row => {
        if (Number.isInteger(Number(row?.columnRackCount)) && Number(row.columnRackCount) >= 0) return Number(row.columnRackCount);
        return Math.max(Number(group.siteRacksPerColumn) || 0, rowLength, ...(group.rows || []).map(item => (item?.slots || []).length));
      };
      const leftCount = rowCountOf(group.rows[0]);
      const rightCount = rowCountOf(group.rows[1]);
      const capacity = Math.max(rowLength, Number(capacityOf(group)) || rowLength, leftCount, rightCount,
        ...(group.rows || []).map(row => (row?.slots || []).length));
      return { group, capacity, leftCount, rightCount, freeSlots: Math.max(0, capacity - rowLength) };
    });
    const maxCapacity = Math.max(1, ...infos.map(info => info.capacity));
    const stride = 10; // 4 left fields + aisle + 4 right fields + 1 separator
    const totalCols = Math.max(9, infos.length * stride - 1);
    const colLetter = index => { let n = index + 1; let result = ''; while (n > 0) { const mod = (n - 1) % 26; result = String.fromCharCode(65 + mod) + result; n = Math.floor((n - mod - 1) / 26); } return result; };
    const blankCell = () => C('');
    const makeRow = () => Array.from({ length: totalCols }, blankCell);
    const rows = [];
    const merges = [];
    infos.forEach((info, index) => {
      info.base = index * stride;
    });
    const fieldRow = makeRow();
    infos.forEach(info => FIELD_HEADERS.forEach((value, offset) => { fieldRow[info.base + offset] = C(value, 'section'); }));
    rows.push(fieldRow);
    const dataTopRow = 2;
    for (let i = 0; i < maxCapacity; i += 1) {
      const row = makeRow();
      infos.forEach(info => {
        if (i >= info.capacity) return;
        const { group, base } = info;
        const freeCell = (sourceRow, index) => {
          const slot = sourceRow.slots[index];
          const code = slot?.code || `${sourceRow.code || ''}${String(index + 1).padStart(2, '0')}`;
          return [code, '空闲柜位（机房预留，非采购）', '', ''];
        };
        const cellFor = (sourceRow, index) => {
          const slot = sourceRow?.slots?.[index];
          if (slot?.blocked) return ['', '', '', ''];
          if (slot?.rack) return slotFields(slot);
          if (slot?.actualCabinet) return [slot.code || '', '实际机柜（未配设备）', '', ''];
          if (index >= rowLength) return freeCell(sourceRow, index);
          return slotFields(slot);
        };
        const l = cellFor(group.rows[0], i);
        const r = cellFor(group.rows[1], i);
        const lBlocked = !!group.rows[0]?.slots?.[i]?.blocked;
        const rBlocked = !!group.rows[1]?.slots?.[i]?.blocked;
        row[base] = C(l[0], lBlocked ? 'blockedCell' : 'accent');
        row[base + 1] = C(l[1], lBlocked ? 'blockedCell' : 'wrap');
        row[base + 2] = C(l[2], lBlocked ? 'blockedCell' : 'number');
        row[base + 3] = C(l[3], lBlocked ? 'blockedCell' : 'wrap');
        row[base + 4] = i === 0 ? C(aisleText, 'highlight') : C('');
        row[base + 5] = C(r[0], rBlocked ? 'blockedCell' : 'accent');
        row[base + 6] = C(r[1], rBlocked ? 'blockedCell' : 'wrap');
        row[base + 7] = C(r[2], rBlocked ? 'blockedCell' : 'number');
        row[base + 8] = C(r[3], rBlocked ? 'blockedCell' : 'wrap');
      });
      rows.push(row);
    }
    infos.forEach(info => {
      const start = dataTopRow;
      const end = dataTopRow + info.capacity - 1;
      if (end >= start) merges.push(`${colLetter(info.base + 4)}${start}:${colLetter(info.base + 4)}${end}`);
    });
    rows.push([]);
    const metaRow = makeRow();
    metaRow[0] = C(`${meta} · 默认等于机房配置的每列柜位容量`, 'wrap');
    rows.push(metaRow);
    merges.push(`A${rows.length}:${colLetter(totalCols - 1)}${rows.length}`);
    const blockWidths = [10, 44, 14, 13, 8, 10, 44, 14, 13, 2];
    const widths = Array.from({ length: totalCols }, (_, i) => blockWidths[i % stride]);
    return {
      name: sheetName, widths, rows, merges, orientation: 'landscape', autofilter: false,
      freeze: { xSplit: 0, ySplit: 1, topLeftCell: 'A2', activePane: 'bottomLeft' },
      rowHeight: (index, row) => {
        if (index === 1) return 24;
        if (index === rows.length) return 26;
        return row && row.some(cell => typeof cell?.value === 'string' && cell.value.includes('空闲柜位')) ? 22 : 26;
      }
    };
  }

  function exportWorkbook(layout, result, options = {}) {
    if (!global.XLSXWriter) throw new Error('Excel 写入组件尚未加载。');
    if (!layout || !result) throw new Error('当前没有可下载的推荐落位。');
    if (global.HotAisleLayout?.annotateNetworkRoles) global.HotAisleLayout.annotateNetworkRoles(layout, { refreshSummaries: true });
    const groups = groupsOf(layout).filter(group => group.hasAisle);
    if (!groups.length) throw new Error('当前没有推荐热通道块；请先生成推荐落位。');
    const rowLength = Number(layout.aislePlan?.rowLength) || Math.max(1, ...groups.flatMap(group => group.rows.map(row => row.slots.length)));
    const aisleMm = Number(layout.settings?.aisleMm) || 1500;
    const fingerprint = sourceFingerprint(result);
    const aisleText = `热\n通\n道\n\n${aisleMm.toLocaleString('en-US')}\nmm`;
    const site = layout.siteConditions;
    let siteText = '';
    if (site && Array.isArray(site.buildings)) {
      const siteRooms = site.buildings.flatMap(building => building.rooms || []);
      siteText = ` · 机房条件 ${site.buildings.length} 个 DC / ${siteRooms.length} 个 Room / 合计 ${siteRooms.reduce((sum, room) => sum + (Number(room.columns) || 0), 0)} 列（各 Room 单独设置列数/每列柜位/U 高）`;
    } else if (site && Number.isFinite(Number(site.dataHallCount))) {
      siteText = ` · 机房条件 ${site.dataHallCount} Data Hall × ${site.columnsPerHall} 列 × ${site.racksPerColumn} 柜/列 × 机柜 U 高 ${site.rackUHeight ?? 48}U`;
    }
    const metaBase = `schema ${LAYOUT_SHEET_SCHEMA} · fingerprint ${fingerprint} · rev ${result.revision ?? 1}`;
    const buckets = hallBucketsOf(layout);
    const multiHall = buckets.length > 1;
    const groupCapOf = group => Math.max(rowLength, Number(group.siteRacksPerColumn) || Number(site?.racksPerColumn) || rowLength);
    const capacityPerRow = Math.max(rowLength, Number(layout.aislePlan?.rowCapacity) || Number(site?.racksPerColumn) || 0, ...groups.map(group => Math.max(groupCapOf(group), ...(group.rows || []).map(row => (row.slots || []).length))));
    const instruction = '修改：可将整台机柜（设备信息 + 额定功率 + PDU功率，连同原柜号一起复制）移动到本表任意行/任意列柜位，允许留空；每个热通道块标题下的“左列/右列实际机柜数（可修改）”行表示该列可用机柜数量，默认等于机房配置的每列柜位容量（例如 30），该列内任意不超过此数量的柜位均可放置机柜（该数量低于已放机柜的最高柜位时系统会按机房列容量自动补足并提示）。上传时系统按最终落位设备清单核对总 BOM，一致即可应用并重算柜号/位置。';
    const footer = '图例：整块热通道竖放；热通道列在两侧机柜列中间。保存后回到 Web 页面点击“上传修改后的 Excel”。可将整柜移动到任意柜位，系统只核对总 BOM 与落位设备清单一致。\nCDU 只计数量、不排位置。设备信息按“网络角色 + 设备类型”标记：GS0/GS1/GS2 东西向接入/Spine/Core，S0/S1/S2 南北向接入/Spine/Core，border Border Leaf，MS0/MS1/MS2 OOB 网络设备接入/汇聚/核心，BS0/BS1/BS2 服务器管理口接入/汇聚/核心；PDU 按 RD 标注。';

    if (!multiHall) {
      const sheet = verticalSheet({
        sheetName: LAYOUT_SHEET,
        title: 'GB300 推荐落位 · 竖放热通道布局',
        accent: instruction,
        meta: `${metaBase} · rowLength ${rowLength} · capacity ${Math.max(...groups.map(groupCapOf))} · blocks ${groups.length} · aisle ${aisleMm}mm${siteText}`,
        groups, rowLength, aisleMm, aisleText, capacityPerRow, capacityOf: groupCapOf,
        footer: `${footer}\n多 Data Hall：当前为单个 Data Hall；设置多个 Data Hall 后，下载工作簿会按 Data Hall 分表编排机柜（每个机房排号从 A 排重新开始）。`
      });
      return global.XLSXWriter.makeWorkbook([sheet], `GB300 推荐落位 rev${result.revision}`);
    }

    // Multi-Data-Hall workbook: one horizontal-tiled vertical-block sheet per Hall (no overview sheet).
    const sheets = [];
    for (const bucket of buckets) {
      const bucketCapacity = Math.max(rowLength, Number(bucket.racksPerColumn) || Number(capacityPerRow) || rowLength);
      const hallLabel = bucket.buildingName && bucket.roomName ? `${bucket.buildingName} / ${bucket.roomName} (${bucket.hallCode})` : bucket.hallCode;
      const hallMeta = `${metaBase} · dataHall ${bucket.hallCode} · rowLength ${rowLength} · capacity ${bucketCapacity} · blocks ${bucket.groups.length} · aisle ${aisleMm}mm${siteText} · 排号 ${bucket.rowRange}（本机房从 A 排开始）`;
      sheets.push(verticalSheet({
        sheetName: bucket.sheetName,
        title: `Data Hall ${hallLabel} · GB300 竖放热通道机柜编排`,
        accent: `${instruction} 本表仅包含 Data Hall ${bucket.hallCode} 的热通道块，排号从 A 排重新开始。`,
        meta: hallMeta,
        groups: bucket.groups, rowLength, aisleMm, aisleText, capacityPerRow, capacityOf: groupCapOf,
        footer: `${footer}\n本表对应 Data Hall ${bucket.hallCode}：${bucket.groups.length} 个热通道块 / ${bucket.columns} 列 / ${bucket.racks} 台实装机柜；行排号 ${bucket.rowRange}；机柜编号（如 A01）仅在本 Data Hall 内编排。`
      }));
    }
    return global.XLSXWriter.makeWorkbook(sheets, `GB300 推荐落位 rev${result.revision}`);
  }

  function toGrid(rows) {
    if (!Array.isArray(rows)) return [];
    return rows.map(row => (Array.isArray(row) ? row : []).map(value => (value && typeof value === 'object' && 'value' in value ? value.value : value)));
  }

  function parseWorkbookRows(grids, layout, result, options = {}) {
    const errors = [];
    const bomMismatches = [];
    const keys = Object.keys(grids || {});
    const groups = groupsOf(layout).filter(group => group.hasAisle);
    if (!groups.length) return { valid: false, errors: ['当前布局没有热通道块，无法解析推荐 Excel。'] };
    const buckets = hallBucketsOf(layout);
    const multiHall = buckets.length > 1;
    const sheetInputs = [];
    if (!multiHall) {
      const rawSheet = grids?.[LAYOUT_SHEET] || (keys.length === 1 ? grids[keys[0]] : null);
      if (!rawSheet) return { valid: false, errors: ['找不到“竖放布局”工作表；请从本页面重新下载最新的竖放布局 Excel。'] };
      sheetInputs.push({
        sheetName: LAYOUT_SHEET, hallCode: '', rows: toGrid(rawSheet),
        allowedGroups: new Set(groups.map(group => group.id)), summaryOnly: false
      });
    } else {
      if (grids?.[SUMMARY_SHEET]) sheetInputs.push({ sheetName: SUMMARY_SHEET, rows: toGrid(grids[SUMMARY_SHEET]), summaryOnly: true });
      let foundHallSheet = false;
      for (const bucket of buckets) {
        const raw = grids?.[bucket.sheetName];
        if (!raw) {
          errors.push(`缺少 Data Hall ${bucket.hallCode} 的机柜编排工作表（${bucket.sheetName}）；请从本页面重新下载多 Data Hall 推荐 Excel。`);
          continue;
        }
        foundHallSheet = true;
        sheetInputs.push({
          sheetName: bucket.sheetName, hallCode: bucket.hallCode, rows: toGrid(raw),
          allowedGroups: new Set(bucket.groups.map(group => group.id)), summaryOnly: false
        });
      }
      if (!foundHallSheet) {
        errors.push('找不到多 Data Hall 机柜编排工作表；请从本页面重新下载推荐 Excel。');
        return { valid: false, errors };
      }
    }

    const headRows = sheetInputs.flatMap(sheet => (sheet.rows || []).flat());
    const headText = headRows.filter(Boolean).join(' ');
    if (!headText.includes(LAYOUT_SHEET_SCHEMA)) errors.push(`文件不是最新的竖放布局格式（需要 ${LAYOUT_SHEET_SCHEMA}）；请重新下载推荐 Excel。`);
    const expectedFingerprint = sourceFingerprint(result);
    const acceptedFingerprints = new Set([expectedFingerprint]);
    if (result && result.layoutDerived) {
      if (result.layoutDerived.sourceFingerprint) acceptedFingerprints.add(String(result.layoutDerived.sourceFingerprint));
      acceptedFingerprints.add(sourceFingerprint(Object.assign({}, result, { adjustmentSignature: '' })));
    }
    const fp = (headText.match(/fingerprint\s+(fnv1a-[0-9a-f]{8})/i) || [])[1];
    if (!fp || !acceptedFingerprints.has(fp)) errors.push('这份 Excel 对应的 BOM 与当前 BOM 不同（源指纹不匹配）。请重新下载当前竖放布局 Excel 再修改上传。');
    if (errors.length) return { valid: false, errors };

    const groupById = new Map(groups.map(group => [group.id, group]));
    const rowLength = Number(layout?.aislePlan?.rowLength) || Math.max(1, ...groups.map(group => group.rows[0].slots.length));
    const capacityPerRow = Math.max(rowLength, Number(layout?.aislePlan?.rowCapacity) || 0, ...groups.map(group => Number(group.siteRacksPerColumn) || 0), ...groups.map(group => Math.max(...group.rows.map(row => row.slots.length))));
    const str = value => String(value ?? '').trim();
    const norm = value => String(value ?? '').replace(/\s+/g, ' ').trim();
    const stripSu = value => norm(String(value ?? '').replace(/^SU\d+(?:\s*[–-]\s*SU\d+)?\s*·\s*/, ''));
    const round3 = value => Math.round(Number(value || 0) * 1000) / 1000;
    const workbookSheets = options && options.sheets ? options.sheets : null;
    const cellBlockedAt = (sheetName, rowIndex, colIndex) => {
      if (!workbookSheets || !global.XLSX?.utils?.encode_cell) return false;
      const ws = workbookSheets[sheetName];
      if (!ws) return false;
      const cell = ws[global.XLSX.utils.encode_cell({ r: rowIndex, c: colIndex })];
      const style = cell && cell.s;
      if (!style || style.patternType !== 'solid') return false;
      const fg = style.fgColor || {};
      if (fg.theme === 1) return true;
      let rgb = String(fg.rgb || '').replace(/^#/, '');
      if (/^[0-9A-Fa-f]{8}$/.test(rgb)) rgb = rgb.slice(2);
      if (/^[0-9A-Fa-f]{6}$/.test(rgb)) {
        const red = parseInt(rgb.slice(0, 2), 16);
        const green = parseInt(rgb.slice(2, 4), 16);
        const blue = parseInt(rgb.slice(4, 6), 16);
        return red <= 60 && green <= 60 && blue <= 60;
      }
      return false;
    };
    const pduValue = raw => {
      const text = String(raw ?? '').replace(/\s*kW/i, '').trim();
      if (!text || /^(RD未标注|待确认|待工程确认|未确认)$/.test(text)) return null;
      const value = Number(text);
      return Number.isFinite(value) && value > 0 ? value : NaN;
    };

    const classifier = global.HotAisleLayout?.classifyComponent;
    const templates = new Map();
    const roleSet = new Set();
    const roleByCode = new Map();
    const roleCodeByRole = new Map();
    const normalizeCode = code => {
      const value = String(code || '').trim();
      return value.toLowerCase() === 'border' ? 'border' : value.toUpperCase();
    };
    for (const rack of layout.racks || []) {
      if (!rack || rack.type === 'cdu') continue;
      for (const part of rack.components || []) {
        const classified = classifier ? classifier(rack.type, part.label) : null;
        if (!classified) continue;
        roleSet.add(classified.role);
        const code = classified.roleCode || '';
        if (code) {
          roleCodeByRole.set(classified.role, code);
          if (!roleByCode.has(code)) roleByCode.set(code, classified.role);
        }
        const template = { label: part.label, role: classified.role, model: classified.model, unit: part.unit || '台' };
        const keys = [`${classified.role} · ${classified.model}`];
        if (code) keys.push(`${code} · ${classified.model}`);
        for (const key of keys) if (!templates.has(key)) templates.set(key, template);
      }
    }
    const knownRoles = [...roleSet].sort((a, b) => b.length - a.length);

    const parseDeviceText = raw => {
      const text = stripSu(raw).replace(/\s*·\s*\d+-Plane\s*冗余\s*$/i, '').trim();
      const tokens = [];
      let pos = 0;
      let pendingRole = null;
      let pendingCode = null;
      while (pos < text.length) {
        while (pos < text.length && /[\s/]/.test(text[pos])) pos += 1;
        if (pos >= text.length) break;
        let codeMatch = text.slice(pos).match(/^(GS\d+|S\d+|MS\d+|BS\d+)(?:\s*·\s*|\s+)/i);
        if (!codeMatch) codeMatch = text.slice(pos).match(/^border(?:\s*·\s*|\s+(?!Leaf\b))/i);
        let matchedCode = null;
        if (codeMatch) {
          matchedCode = normalizeCode(codeMatch[1] || 'border');
          pos += codeMatch[0].length;
        }
        if (pos >= text.length) break;
        let matchedRole = null;
        for (const role of knownRoles) {
          if (!text.startsWith(role, pos)) continue;
          const rest = text.slice(pos + role.length);
          const separator = rest.match(/^\s*·\s*/);
          if (!separator) continue;
          matchedRole = role;
          pos += role.length + separator[0].length;
          break;
        }
        if (matchedRole) pendingRole = matchedRole;
        const rest = text.slice(pos);
        const match = rest.match(/^([\s\S]+?)\s*×\s*(\d+)\s*(?:台|个)?(?=$|\s*(?:\/|·))/);
        if (!match) return { error: `无法识别设备信息：“${text.slice(pos)}”` };
        const phrase = match[1].trim().replace(/^[·\s/]+|[·\s/]+$/g, '');
        const qty = Number(match[2]);
        if (!phrase || !Number.isFinite(qty) || qty < 0) return { error: `设备信息数量无效：“${text.slice(pos)}”` };
        pos += match[0].length;
        const standalone = /^(?:GB300 NVL72|HPS 服务器|普通服务器|扩容预留位)/.test(phrase);
        let role = null, model = null, key, code = null;
        if (standalone) {
          role = null; model = null; key = phrase; pendingRole = null; pendingCode = null;
        } else if (matchedRole) {
          role = matchedRole;
          model = phrase;
          code = matchedCode || roleCodeByRole.get(matchedRole) || '';
          key = code ? `${code} · ${model}` : `${role} · ${model}`;
          pendingRole = role; pendingCode = code || null;
        } else if (matchedCode || pendingCode) {
          code = matchedCode || pendingCode;
          role = roleByCode.get(code) || null;
          model = phrase;
          key = `${code} · ${model}`;
          pendingRole = null; pendingCode = code;
        } else {
          key = phrase;
        }
        tokens.push({ key, role, model, code, qty });
      }
      if (!tokens.length) return { error: '设备信息为空' };
      return { tokens };
    };

    const aggregateTokens = tokens => {
      const map = new Map();
      for (const token of tokens) map.set(token.key, (map.get(token.key) || 0) + token.qty);
      return map;
    };
    const rackKeyOfMap = map => JSON.stringify([...map.entries()].sort((a, b) => a[0].localeCompare(b[0])));

    const oldSlotRack = new Map();
    const beforePosition = new Map();
    const rackKeyById = new Map();
    const expectedDevices = new Map();
    const poolByRackKey = new Map();
    for (const group of groups) {
      group.rows.forEach((row, rowIndex) => {
        row.slots.forEach((slot, index) => {
          if (!slot.rack) return;
          oldSlotRack.set(`${group.id}|${slot.code}`, slot.rack);
          beforePosition.set(slot.rack.id, { groupId: group.id, side: rowIndex === 0 ? 'A' : 'B', slot: index + 1 });
        });
      });
    }
    for (const rack of layout.racks || []) {
      if (!rack || rack.type === 'cdu') continue;
      const parsedRack = parseDeviceText(rack.equipmentSummary || rack.modelSummary || '');
      if (parsedRack.error) return { valid: false, errors: [`当前推荐布局机柜 ${rack.id} 的设备信息无法解析：${parsedRack.error}`] };
      const map = aggregateTokens(parsedRack.tokens);
      for (const [key, qty] of map) expectedDevices.set(key, (expectedDevices.get(key) || 0) + qty);
      const rackKey = rackKeyOfMap(map);
      rackKeyById.set(rack.id, rackKey);
      if (!poolByRackKey.has(rackKey)) poolByRackKey.set(rackKey, []);
      poolByRackKey.get(rackKey).push(rack);
    }

    const cells = [];
    const blockedByGroup = new Map();
    const seenGroups = new Set();
    const capacityByGroup = new Map();
    const columnCounts = new Map();
    const addPlacementCell = (sheet, groupId, side, slot, rawCode, rawEquip, ratedRaw, pduRaw, at, line) => {
      const rawEquipText = String(rawEquip ?? '');
      const equipment = stripSu(rawEquipText);
      const ratedText = String(ratedRaw ?? '').replace(/\s*kW/i, '').trim();
      const placeholder = !equipment || /空闲柜位|实际机柜（未配设备）/i.test(rawEquipText) || /^预留位（非采购）$/.test(equipment);
      if (placeholder) {
        if (!equipment && (ratedText || str(pduRaw))) errors.push(`${at}：只有额定/PDU 功率但没有设备信息，无法识别机柜。`);
        else if (equipment && !/空闲柜位/.test(rawEquipText) && (ratedText || str(pduRaw))) errors.push(`${at}：空闲/预留位不能填写额定功率或 PDU。`);
        return;
      }
      const code = str(rawCode);
      if (code && !/^[A-Z]{1,2}\d{2}$/.test(code)) {
        errors.push(`${at}：机柜编号必须是列字母+两位数字格式（如 A01、AA01），当前为“${code}”。`);
        return;
      }
      const rated = Number(ratedText);
      if (ratedText === '' || !Number.isFinite(rated) || rated < 0) {
        errors.push(`${at}（${code || '未填柜号'}）：额定功率必须为非负 kW 数字，当前为“${String(ratedRaw ?? '')}”。`);
        return;
      }
      const pdu = pduValue(pduRaw);
      if (Number.isNaN(pdu)) {
        errors.push(`${at}（${code || '未填柜号'}）：PDU 功率应为正 kW 数值或“RD未标注”，当前为“${String(pduRaw ?? '')}”。`);
        return;
      }
      const parsedText = parseDeviceText(equipment);
      if (parsedText.error) { errors.push(`${at}（${code || '未填柜号'}）：${parsedText.error}`); return; }
      const deviceMap = aggregateTokens(parsedText.tokens);
      cells.push({
        sheetName: sheet.sheetName, hallCode: sheet.hallCode, groupId, side, slot,
        code, equipment, rated, pdu: pdu === null ? null : round3(pdu),
        tokens: parsedText.tokens, deviceMap, rackKey: rackKeyOfMap(deviceMap), at, line
      });
    };
    for (const sheet of sheetInputs) {
      if (sheet.summaryOnly) continue;
      const rows = sheet.rows || [];
      const metaText = rows.flat().filter(Boolean).join(' ');
      const declaredCapacity = Number((metaText.match(/capacity\s+(\d+)/i) || [])[1]);
      const sheetBaseCapacity = Number.isInteger(declaredCapacity) && declaredCapacity > 0
        ? Math.min(capacityPerRow, declaredCapacity)
        : capacityPerRow;
      const orderedGroups = sheet.allowedGroups
        ? [...sheet.allowedGroups].map(groupId => groupById.get(groupId)).filter(Boolean)
        : groups;
      const headerBlocks = [];
      for (let r = 0; r < rows.length; r += 1) {
        const row = rows[r] || [];
        for (let c = 0; c < row.length; c += 1) {
          if (
            str(row[c]) === '机柜编号' && str(row[c + 1]) === '设备信息'
            && str(row[c + 2]).startsWith('额定功率') && str(row[c + 3]).startsWith('PDU功率')
            && str(row[c + 4]) === '热通道' && str(row[c + 5]) === '机柜编号'
          ) {
            headerBlocks.push({ r, c });
            c += 5;
          }
        }
      }
      if (headerBlocks.length) {
        headerBlocks.sort((a, b) => a.r - b.r || a.c - b.c);
        if (headerBlocks.length !== orderedGroups.length) {
          errors.push(`${sheet.sheetName} 横向排列的机柜块数量 ${headerBlocks.length} 与当前布局热通道块数量 ${orderedGroups.length} 不一致；请重新下载机柜落位 Excel。`);
          continue;
        }
        const readCapacity = Math.max(1, sheetBaseCapacity);
        headerBlocks.forEach((block, blockIndex) => {
          const group = orderedGroups[blockIndex];
          if (seenGroups.has(group.id)) { errors.push(`${sheet.sheetName} 热通道块 ${group.id} 重复。`); return; }
          seenGroups.add(group.id);
          capacityByGroup.set(group.id, readCapacity);
          const blockedForGroup = { A: new Set(), B: new Set() };
          for (let slotIndex = 0; slotIndex < readCapacity; slotIndex += 1) {
            const rowIndex = block.r + 1 + slotIndex;
            const row = rows[rowIndex] || [];
            for (const [offset, side] of [[0, 'A'], [5, 'B']]) {
              const startCol = block.c + offset;
              const blocked = [0, 1, 2, 3].some(delta => cellBlockedAt(sheet.sheetName, rowIndex, startCol + delta));
              if (blocked) {
                blockedForGroup[side].add(slotIndex);
                continue;
              }
              const at = `${sheet.sheetName} ${group.id} ${side === 'A' ? '左列' : '右列'} 柜位 ${slotIndex + 1}`;
              addPlacementCell(sheet, group.id, side, slotIndex + 1, row[startCol], row[startCol + 1], row[startCol + 2], row[startCol + 3], at, rowIndex + 1);
            }
          }
          if (blockedForGroup.A.size || blockedForGroup.B.size) blockedByGroup.set(group.id, blockedForGroup);
        });
        continue;
      }
      const headerCells = [];
      for (let r = 0; r < rows.length; r += 1) {
        const row = rows[r] || [];
        for (let c = 0; c < row.length; c += 1) {
          const text = str(row[c]);
          if (text.includes('柜位/排')) headerCells.push({ r, c, text });
        }
      }
      for (const header of headerCells) {
        const { r, c: base, text } = header;
        const id = text.split(' · ')[0].trim();
        const group = groupById.get(id);
        if (!group) { errors.push(`${sheet.sheetName} 第 ${r + 1} 行：未知的热通道块“${id}”。`); continue; }
        const configRow = rows[r + 1] || [];
        const hasColumnConfig = str(configRow[base]).includes('列实际机柜数');
        let declaredLeft = null;
        let declaredRight = null;
        if (hasColumnConfig) {
          const parseCount = (value, label) => {
            const raw = str(value);
            if (raw === '') { errors.push(`${sheet.sheetName} 第 ${r + 2} 行：${label}不能为空（请填写非负整数）。`); return null; }
            const num = Number(raw);
            if (!Number.isInteger(num) || num < 0 || num > 200) { errors.push(`${sheet.sheetName} 第 ${r + 2} 行：${label}必须为 0–200 的整数，当前为“${raw}”。`); return null; }
            return num;
          };
          declaredLeft = parseCount(configRow[base + 1], '左列实际机柜数');
          declaredRight = parseCount(configRow[base + 3], '右列实际机柜数');
        }
        const configuredMax = Math.max(sheetBaseCapacity, declaredLeft || 0, declaredRight || 0);
        if (sheet.allowedGroups && !sheet.allowedGroups.has(id)) {
          errors.push(`${sheet.sheetName} 第 ${r + 1} 行：热通道块 ${id} 不属于 Data Hall ${sheet.hallCode}。`);
          continue;
        }
        if (seenGroups.has(id)) { errors.push(`${sheet.sheetName} 第 ${r + 1} 行：热通道块 ${id} 重复。`); continue; }
        seenGroups.add(id);
        const startRow = r + (hasColumnConfig ? 3 : 2);
        let blockEnd = rows.length;
        for (let j = startRow; j < rows.length; j += 1) {
          const probe = rows[j] || [];
          const span = [];
          for (let k = 0; k < 9; k += 1) span.push(str(probe[base + k]));
          const blank = span.every(value => value === '');
          const first = str(probe[base]);
          if (blank || first.includes('柜位/排') || first.startsWith('机房空闲柜位') || first.startsWith('图例：') || str(probe[0]).startsWith('schema ')) { blockEnd = j; break; }
        }
        const groupCapacityMatch = text.match(/容量\s*(\d+)/);
        const groupCapacity = Number(groupCapacityMatch?.[1]) || 0;
        const blockCapacity = Math.max(0, blockEnd - startRow);
        const readCapacity = Math.min(configuredMax, groupCapacity || blockCapacity || configuredMax);
        capacityByGroup.set(group.id, readCapacity);
        if (hasColumnConfig) {
          columnCounts.set(`${id}|0`, { value: declaredLeft, label: '左列实际机柜数', line: r + 2 });
          columnCounts.set(`${id}|1`, { value: declaredRight, label: '右列实际机柜数', line: r + 2 });
        }
        let lastRow = startRow - 1;
        const blockedForGroup = { A: new Set(), B: new Set() };
        for (let slotIndex = 0; slotIndex < readCapacity; slotIndex += 1) {
          const rowIndex = startRow + slotIndex;
          lastRow = rowIndex;
          const row = rows[rowIndex] || [];
          for (const [offset, side] of [[0, 'A'], [5, 'B']]) {
            const startCol = base + offset;
            const blocked = [0, 1, 2, 3].some(delta => cellBlockedAt(sheet.sheetName, rowIndex, startCol + delta));
            if (blocked) { blockedForGroup[side].add(slotIndex); continue; }
            const at = `${sheet.sheetName} 第 ${rowIndex + 1} 行 ${text.split(' · ')[0]} ${side === 'A' ? '左列' : '右列'}`;
            addPlacementCell(sheet, id, side, slotIndex + 1, row[startCol], row[startCol + 1], row[startCol + 2], row[startCol + 3], at, rowIndex + 1);
          }
        }
        if (blockedForGroup.A.size || blockedForGroup.B.size) blockedByGroup.set(id, blockedForGroup);
      }
    }

    for (const group of groups) if (!seenGroups.has(group.id)) errors.push(`缺少热通道块 ${group.id}（请保留整块表及合并的热通道列）。`);

    // Validate per-column usable cabinet counts against the highest occupied slot position.
    // Legacy workbooks (before the column-capacity wording) defaulted this row to occupied rack
    // count instead of Room capacity; treat those values as legacy defaults and expand them to
    // the Room per-column capacity (e.g. 30). New workbooks honor edited per-column counts but
    // still auto-raise values lower than a placed rack position.
    const legacyColumnDefaults = !headText.includes('默认等于机房配置的每列柜位容量');
    const maxSlotByColumn = new Map();
    for (const cell of cells) {
      const key = `${cell.groupId}|${cell.side === 'A' ? 0 : 1}`;
      maxSlotByColumn.set(key, Math.max(maxSlotByColumn.get(key) || 0, cell.slot));
    }
    const columnRackCounts = {};
    const columnAdjustments = [];
    for (const [key, entry] of columnCounts.entries()) {
      if (entry.value === null) continue;
      const [groupId, rowIndex] = key.split('|');
      const group = groupById.get(groupId);
      const row = group?.rows?.[Number(rowIndex)];
      const required = maxSlotByColumn.get(key) || 0;
      const configuredCapacity = Math.max(
        Number(group?.siteRacksPerColumn) || 0,
        Number(layout.aislePlan?.rowCapacity) || 0,
        Number(layout.siteConditions?.racksPerColumn) || 0,
        rowLength || 0,
        row?.slots?.length || 0
      );
      if (legacyColumnDefaults) {
        const target = Math.max(configuredCapacity || 0, required, entry.value);
        if (target !== entry.value) {
          columnAdjustments.push({ key, groupId, rowCode: row?.code || (Number(rowIndex) === 0 ? 'A' : 'B'), label: entry.label, from: entry.value, to: target, reason: '旧版列机柜数默认值按机房每列容量修正' });
        }
        columnRackCounts[key] = target;
      } else if (required > entry.value) {
        const target = Math.max(required, configuredCapacity || required);
        columnAdjustments.push({ key, groupId, rowCode: row?.code || (Number(rowIndex) === 0 ? 'A' : 'B'), label: entry.label, from: entry.value, to: target, reason: '低于已放置的最高柜位' });
        columnRackCounts[key] = target;
      } else {
        columnRackCounts[key] = entry.value;
      }
    }

    const actualDevices = new Map();
    for (const cell of cells) {
      for (const [key, qty] of cell.deviceMap) actualDevices.set(key, (actualDevices.get(key) || 0) + qty);
    }
    const allDeviceKeys = new Set([...expectedDevices.keys(), ...actualDevices.keys()]);
    for (const key of allDeviceKeys) {
      if (/^扩容预留位/.test(key)) continue;
      const expectedCount = expectedDevices.get(key) || 0;
      const actualCount = actualDevices.get(key) || 0;
      if (expectedCount === actualCount) continue;
      bomMismatches.push(`落位设备清单与 BOM 不一致：${key} 应有 ${expectedCount} 台，实际 ${actualCount} 台。`);
    }
    if (errors.length) return { valid: false, errors: errors.concat(bomMismatches), bomMismatches };

    const assigned = new Map();
    const usedRackIds = new Set();
    for (const cell of cells) {
      const candidate = oldSlotRack.get(`${cell.groupId}|${cell.code}`);
      if (!candidate || usedRackIds.has(candidate.id) || candidate.type === 'cdu') continue;
      if (rackKeyById.get(candidate.id) !== cell.rackKey) continue;
      assigned.set(cell, candidate);
      usedRackIds.add(candidate.id);
    }
    const remainingPools = new Map();
    for (const [key, list] of poolByRackKey) remainingPools.set(key, list.filter(rack => !usedRackIds.has(rack.id)));

    const usedIds = new Set((layout.racks || []).map(rack => rack.id));
    let newCounter = 0;
    const newRacks = [];
    const rackUpdates = {};
    const templateGpu = (layout.racks || []).find(rack => rack && rack.type === 'gpu');
    const componentForToken = token => {
      if (/^GB300 NVL72/i.test(token.key)) return null;
      if (/^HPS 服务器/.test(token.key)) return { label: token.key, qty: token.qty, unit: '台', role: 'HPS 服务器' };
      if (/^普通服务器/.test(token.key)) {
        const match = token.key.match(/^普通服务器（(.+)）$/);
        const spec = match ? match[1] : token.key.replace(/^普通服务器/, '').trim();
        return { label: `普通服务器 · ${spec}`, qty: token.qty, unit: '台', role: '普通服务器' };
      }
      if (/^扩容预留位/.test(token.key)) return { label: '预留扩容位', qty: token.qty, unit: '台', role: '预留扩容位' };
      const template = templates.get(token.key);
      const label = template?.label || token.key;
      const role = token.role || template?.role || '特殊物料';
      const roleCode = global.HotAisleLayout?.roleCodeFor ? global.HotAisleLayout.roleCodeFor(label, role) : '';
      return Object.assign({ label, qty: token.qty, unit: '台', role }, roleCode ? { roleCode } : {});
    };
    const createRackFromCell = cell => {
      let type = 'custom';
      if (cell.tokens.some(token => /^GB300 NVL72/i.test(token.key))) type = 'gpu';
      else if (cell.tokens.some(token => /^扩容预留位/.test(token.key))) type = 'spare';
      else if (cell.tokens.some(token => token.role === '东西向 Leaf' || token.role === '东西向 Spine')) type = 'spx';
      else if (cell.tokens.some(token => /^HPS 服务器/.test(token.key) || /^南北向 HPS /.test(token.role || ''))) type = 'hps';
      else if (cell.tokens.some(token => /^普通服务器/.test(token.key) || /^南北向 普通服务器 /.test(token.role || ''))) type = 'app';
      else if (cell.tokens.some(token => /^OOB/.test(token.role || ''))) type = 'oob';
      else if (cell.tokens.some(token => /^(?:东西向 SuperSpine|共享核心|南北向 Border Leaf|防火墙)/.test(token.role || ''))) type = 'core';
      else if (cell.tokens.some(token => token.role)) type = 'eth';
      newCounter += 1;
      let id = `upload-rack-${String(newCounter).padStart(3, '0')}`;
      while (usedIds.has(id)) { newCounter += 1; id = `upload-rack-${String(newCounter).padStart(3, '0')}`; }
      usedIds.add(id);
      const detail = global.LayoutModel?.DETAILS?.[type] || {};
      let components = cell.tokens.map(componentForToken).filter(Boolean);
      let member = cell.tokens.reduce((sum, token) => sum + token.qty, 0);
      let ru = 0;
      if (type === 'gpu') {
        components = templateGpu && Array.isArray(templateGpu.components)
          ? JSON.parse(JSON.stringify(templateGpu.components))
          : [{ label: 'GPU（GB300 NVL72）', qty: 72, unit: 'GPU', role: 'GPU' }];
        member = 72; ru = 48;
      } else if (type === 'spare') {
        member = 1; ru = 0;
      } else {
        for (const token of cell.tokens) {
          if (/^HPS 服务器|^普通服务器/.test(token.key)) ru += token.qty;
          else if (/SN4700|SN2201/.test(token.key)) ru += token.qty;
          else if (/Q3400/.test(token.key)) ru += token.qty * 4;
          else if (/SN56(?:00|10)/.test(token.key)) ru += token.qty * 2;
          else ru += token.qty * 2;
        }
      }
      return {
        id, type, label: cell.code || `上传机柜 ${newCounter}`, model: detail.label || type,
        qty: 1, member, power: cell.rated, pduCapacityKw: cell.pdu,
        ru, components, cooling: detail.cooling, color: detail.color,
        groupId: cell.groupId, roomId: '', rowId: cell.code || '', position: cell.slot,
        source: '上传自由摆放 Excel', freeEquipment: cell.equipment
      };
    };
    for (const cell of cells) {
      if (assigned.has(cell)) continue;
      const pool = remainingPools.get(cell.rackKey) || [];
      const rack = pool.shift();
      if (rack && !usedRackIds.has(rack.id)) {
        assigned.set(cell, rack);
        usedRackIds.add(rack.id);
        remainingPools.set(cell.rackKey, pool);
      } else {
        const created = createRackFromCell(cell);
        newRacks.push(created);
        assigned.set(cell, created);
        usedRackIds.add(created.id);
      }
    }

    const placementGroups = {};
    for (const group of groups) {
      const groupCapacity = Number(capacityByGroup.get(group.id)) || capacityPerRow;
      const blocked = blockedByGroup.get(group.id);
      placementGroups[group.id] = {
        columns: groupCapacity,
        rows: { A: Array(groupCapacity).fill(null), B: Array(groupCapacity).fill(null) },
        blocked: {
          A: blocked ? [...blocked.A].sort((a, b) => a - b) : [],
          B: blocked ? [...blocked.B].sort((a, b) => a - b) : []
        }
      };
    }
    let changed = 0;
    const assignments = [];
    for (const cell of cells) {
      const rack = assigned.get(cell);
      placementGroups[cell.groupId].rows[cell.side][cell.slot - 1] = rack.id;
      if (newRacks.includes(rack)) {
        changed += 1;
      } else {
        const previous = beforePosition.get(rack.id);
        if (!previous || previous.groupId !== cell.groupId || previous.side !== cell.side || previous.slot !== cell.slot) changed += 1;
        const update = {};
        if (Number(rack.power) !== cell.rated) update.power = cell.rated;
        const prevPdu = Number.isFinite(Number(rack.pduCapacityKw)) && Number(rack.pduCapacityKw) > 0 ? round3(rack.pduCapacityKw) : null;
        if (prevPdu !== cell.pdu) update.pduCapacityKw = cell.pdu;
        if (Object.keys(update).length) rackUpdates[rack.id] = update;
      }
      assignments.push({ groupId: cell.groupId, side: cell.side, slot: cell.slot, rackId: rack.id, code: cell.code, line: cell.line, equipment: cell.equipment, rated: cell.rated, pdu: cell.pdu });
    }
    const removedRackIds = (layout.racks || [])
      .filter(rack => rack && rack.type !== 'cdu' && !usedRackIds.has(rack.id))
      .map(rack => rack.id);
    const positioned = cells.length;
    return {
      valid: bomMismatches.length === 0, errors: bomMismatches.slice(), bomMismatches, assignments, groups: placementGroups,
      newRacks, rackUpdates, removedRackIds,
      columnRackCounts: columnCounts.size ? columnRackCounts : null,
      columnAdjustments,
      freePlacement: {
        active: true, schema: 'aolani.rack-free-placement/v1', capacity: capacityPerRow,
        fingerprint: expectedFingerprint, groups: placementGroups,
        verified: { rackCount: positioned, expectedRackCount: layout.racks.filter(rack => rack.type !== 'cdu').length, deviceTypes: expectedDevices.size }
      },
      labels: {}, pduUpdates: {}, changed, positioned,
      sourceFingerprint: expectedFingerprint, schema: SCHEMA,
      hacCount: hacGroups(layout).length, blockCount: groups.length,
      verified: { racks: positioned, deviceTypes: expectedDevices.size, units: [...expectedDevices.values()].reduce((sum, value) => sum + value, 0) }
    };
  }

  // Per-column usable cabinet capacity edited from uploaded placement Excel.
  // The count is the number of usable cabinet positions in that column (defaults to the
  // Room's racksPerColumn capacity, e.g. 30). Racks may occupy any slot within the count;
  // empty positions are not generated as asset Rack rows.
  function applyColumnRackCounts(layout) {
    if (!layout || !layout.aislePlan || !Array.isArray(layout.aislePlan.groups)) return layout;
    const overrides = layout.columnRackCounts && typeof layout.columnRackCounts === 'object' ? layout.columnRackCounts : {};
    let hasAnyExplicit = false;
    for (const group of layout.aislePlan.groups) {
      if (!group || group.hasAisle === false || !Array.isArray(group.rows)) continue;
      const configuredCapacity = Number(group.siteRacksPerColumn) || Number(layout.aislePlan?.rowCapacity) || Number(layout.siteConditions?.racksPerColumn) || Number(layout.aislePlan?.rowLength) || 1;
      let groupHasExplicit = false;
      group.rows.forEach((row, rowIndex) => {
        if (!row || !Array.isArray(row.slots)) return;
        for (const slot of row.slots) {
          if (slot && slot.actualCabinet) {
            delete slot.actualCabinet;
            if (!slot.rack && slot.placeholder === true) {
              slot.available = true;
              slot.label = '空闲柜位';
              slot.detail = '机房每列容量中的空闲柜位（规划未使用，非采购，可后续编辑/扩容）';
            }
          }
        }
        const key = `${group.id}|${rowIndex}`;
        const hasOverride = Object.prototype.hasOwnProperty.call(overrides, key);
        if (hasOverride) { hasAnyExplicit = true; groupHasExplicit = true; }
        const requested = Number(overrides[key]);
        const fallbackCapacity = Math.max(1, configuredCapacity || row.slots.length || 1);
        let count = hasOverride && Number.isInteger(requested) && requested >= 0 ? requested : fallbackCapacity;
        let lastOccupied = -1;
        row.slots.forEach((slot, index) => { if (slot && slot.rack) lastOccupied = index; });
        if (lastOccupied >= count) count = lastOccupied + 1;
        row.columnRackCount = count;
        row.columnRackCountExplicit = hasOverride;
        if (!Number.isInteger(group.siteRacksPerColumn) || group.siteRacksPerColumn < 1) group.siteRacksPerColumn = fallbackCapacity;
        while (row.slots.length < count) {
          const index = row.slots.length;
          row.slots.push({
            type: 'empty', placeholder: true, available: true, label: '空闲柜位',
            code: `${row.code || ''}${String(index + 1).padStart(2, '0')}`,
            detail: `机房每列容量中的空闲柜位（规划未使用，非采购，可后续编辑/扩容）`
          });
        }
        if (row.slots.length > count) row.slots.length = count;
      });
      if (groupHasExplicit) {
        const rowCounts = (group.rows || []).map((row) => Number.isInteger(Number(row?.columnRackCount)) ? Number(row.columnRackCount) : (row?.slots || []).length);
        const groupCapacity = Math.max(1, ...rowCounts);
        group.siteRacksPerColumn = groupCapacity;
        group.siteRowCapacity = groupCapacity;
      }
    }
    const groups = (layout.aislePlan.groups || []).filter(group => group && group.hasAisle !== false);
    const counts = groups.flatMap(group => (group.rows || []).map(row => {
      const count = Number(row?.columnRackCount);
      return Number.isInteger(count) && count >= 0 ? count : (Array.isArray(row?.slots) ? row.slots.length : 0);
    }));
    const maxSlots = counts.length ? Math.max(...counts) : 0;
    if (maxSlots) {
      if (hasAnyExplicit) {
        const minSlots = Math.min(...counts);
        layout.aislePlan.rowCapacity = maxSlots;
        if (layout.freePlacement?.active) {
          layout.aislePlan.rowLength = minSlots;
          layout.aislePlan.planRowLength = minSlots;
          layout.aislePlan.freeSlotsPerRow = Math.max(0, maxSlots - minSlots);
        }
      } else {
        layout.aislePlan.rowCapacity = Math.max(Number(layout.aislePlan.rowCapacity) || 0, maxSlots);
      }
    }
    return layout;
  }

  function saveDraft(result, layout) {
    try {
      if (!global.localStorage || !layout) return false;
      const labels = {};
      const pdus = {};
      for (const rack of layout.racks || []) {
        labels[rack.id] = rack.label;
        pdus[rack.id] = Number.isFinite(Number(rack.pduCapacityKw)) && Number(rack.pduCapacityKw) > 0 ? Number(rack.pduCapacityKw) : null;
      }
      global.localStorage.setItem(DRAFT_KEY, JSON.stringify({
        schema: SCHEMA,
        fingerprint: sourceFingerprint(result),
        placement: layout.placement || null,
        freePlacement: layout.freePlacement || null,
        racks: layout.racks || [],
        detailOverrides: layout.detailOverrides && typeof layout.detailOverrides === 'object' ? layout.detailOverrides : null,
        columnRackCounts: layout.columnRackCounts && typeof layout.columnRackCounts === 'object' ? layout.columnRackCounts : null,
        labels, pdus,
        upload: layout.upload || null,
        savedAt: new Date().toISOString()
      }));
      return true;
    } catch (error) { return false; }
  }

  function loadDraft(result) {
    try {
      if (!global.localStorage) return null;
      const saved = JSON.parse(global.localStorage.getItem(DRAFT_KEY) || 'null');
      if (!saved || saved.schema !== SCHEMA || saved.fingerprint !== sourceFingerprint(result)) return null;
      if (saved.freePlacement && !Array.isArray(saved.racks)) {
        global.localStorage.removeItem(DRAFT_KEY);
        return null;
      }
      if (!saved.placement && !saved.freePlacement
        && !(Array.isArray(saved.racks) && saved.racks.length)
        && !(saved.labels && Object.keys(saved.labels).length)
        && !(saved.detailOverrides && Object.keys(saved.detailOverrides).length)
        && !(saved.columnRackCounts && Object.keys(saved.columnRackCounts).length)) return null;
      return saved;
    } catch (error) { return null; }
  }

  function clearDraft() {
    try { if (global.localStorage) global.localStorage.removeItem(DRAFT_KEY); } catch (error) { /* local only */ }
  }

  global.LayoutRecommendation = {
    SCHEMA, PLACEMENT_SCHEMA, SHEET, LAYOUT_SHEET, LAYOUT_SHEET_SCHEMA, SUMMARY_SHEET,
    baselineSettings, sourceFingerprint, rowLetter, buildRecommended, exportWorkbook,
    parseWorkbookRows, hacGroups, groupsOf, hallBucketsOf, TYPE_LABEL,
    saveDraft, loadDraft, clearDraft, DRAFT_KEY,
    SITE_KEY, requirementsForLayout, defaultSite, evaluateSite, checkSite,
    attachSite, syncSiteCapacitySlots, applyColumnRackCounts, saveSite, loadSite, clearSite
  };
})(typeof window !== 'undefined' ? window : globalThis);
