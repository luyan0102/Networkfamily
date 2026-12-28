/* Data Hall contract, normalisers and validation. */
(function (global) {
  'use strict';
  const SCHEMA = 'aolani.data-hall/v1';
  const STORAGE = 'aolani.data-hall.projects.v1';
  const SCHEMA_FIELDS = ['schema', 'metadata', 'identity', 'space', 'rack', 'rows', 'utilities', 'evidence'];
  const positive = (v, label, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || (max !== undefined && n > max)) throw new Error(`${label} 必须为 ${min}${max ? '–' + max : '+'} 范围内的数字`);
    return n;
  };
  const validIsoDate = (value) => {
    const text = String(value || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const [year, month, day] = text.split('-').map(Number);
    const check = new Date(Date.UTC(year, month - 1, day));
    return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
  };

  function collectRows(data) {
    const rows = [];
    const source = Array.isArray(data.rows) ? data.rows : [];
    for (let i = 0; i < source.length; i++) {
      const r = source[i];
      rows.push({
        id: String(r.id || i + 1), label: String(r.label || `Row ${i + 1}`),
        maxRacks: positive(Number(r.maxRacks), `Row ${i + 1} 柜位上限`, 1, 64),
        zone: r.zone || '', status: r.status || 'available',
        startRackNo: Number(r.startRackNo ?? i + 1),
        hotAisleSide: r.hotAisleSide || r.aisleSide || null,
        hotAisleXmm: r.hotAisleXmm !== undefined && r.hotAisleXmm !== null ? Number(r.hotAisleXmm) : null,
        hotAisleWidthMm: r.hotAisleWidthMm !== undefined && r.hotAisleWidthMm !== null ? positive(r.hotAisleWidthMm, `Row ${i + 1} 热通道宽毫米`, 300, 6000) : null
      });
    }
    return rows;
  }

  function normalizePlatformInputs(input) {
    const value = input && typeof input === 'object' ? input : {};
    const out = {};
    for (const [key, label] of [['density', '每柜 HGX 节点数'], ['powerKw', '单节点规划功耗'], ['ru', '单节点 U 位']]) {
      const raw = value[key];
      out[key] = raw === undefined || raw === null || String(raw).trim() === ''
        ? null
        : positive(Number(raw), `平台工程输入 ${label}`, key === 'density' || key === 'ru' ? 1 : 0.01, key === 'density' ? 128 : 50000);
    }
    if (out.density !== null && !Number.isInteger(out.density)) throw new Error('每柜 HGX 节点数必须为正整数');
    if (out.ru !== null && !Number.isInteger(out.ru)) throw new Error('单节点 U 位必须为整数');
    return out;
  }

  function normalize(data) {
    if (!data || typeof data !== 'object') throw new Error('需要 Data Hall 对象');
    if (data.schema !== SCHEMA) throw new Error('不支持的数据结构版本：应为 ' + SCHEMA);
    const m = data.space || {}, rack = data.rack || {}, utilities = data.utilities || {};
    const hall = {
      schema: SCHEMA,
      schemaVersion: 1,
      metadata: { projectId: data.metadata?.projectId || null, version: data.metadata?.version || 1, surveyBy: data.metadata?.surveyBy || '', surveyDate: data.metadata?.surveyDate || data.metadata?.date || '' },
      identity: { name: String(data.identity?.name || '').trim(), site: String(data.identity?.site || '').trim(), hallId: String(data.identity?.hallId || '').trim() },
      space: { widthMm: positive(m.widthMm, '机房宽度（毫米）', 2000, 200000), depthMm: positive(m.depthMm, '机房深度（毫米）', 2000, 250000), aisleMm: positive(m.aisleMm, '主通道宽度（毫米）', 600, 6000), maxRacksPerRow: positive(m.maxRacksPerRow, '每行机柜上限', 1, 64) },
      rack: { ru: positive(rack.ru, '标准机柜 U 位', 1, 64), widthMm: positive(rack.widthMm, '机柜宽度（毫米）', 350, 1500), depthMm: positive(rack.depthMm, '机柜深度（毫米）', 600, 2200) },
      rows: collectRows(data),
      ...(data.platformInputs ? { platformInputs: normalizePlatformInputs(data.platformInputs) } : {}),
      cabinetTemplates: Array.isArray(data.cabinetTemplates) ? data.cabinetTemplates.map((t) => ({...t})) : [],
      rackAssignments: Array.isArray(data.rackAssignments) ? data.rackAssignments.map((r) => ({...r})) : [],
      utilities: { itPowerMw: positive(utilities.itPowerMw, 'IT可用功率MW', 0.001, 1000), coolingMw: positive(utilities.coolingMw, '液冷冷却能力MW', 0.001, 1500), redundancy: utilities.redundancy || '验证输入（实测/配电单）', notes: utilities.notes || '' },
      evidence: { source: data.evidence?.source || '用户填写', version: data.evidence?.version || 'draft', confirmedBy: data.evidence?.confirmedBy || '', note: data.evidence?.note || '' }
    };
    const errors = [];
    if (!hall.identity.name) errors.push('机房名称（identity.name）必填');
    if (!hall.identity.site) errors.push('站点/园区名称（identity.site）必填');
    if (!hall.identity.hallId) errors.push('机房 ID（identity.hallId）必填');
    // A Data Hall must declare its row ledger; generated rows may not be invented.
    if (!hall.rows.length) errors.push('必须至少声明一条 Row（行）台账');
    // Same evidence gate for form, Excel and JSON imports.
    if (!hall.metadata.surveyBy) errors.push('缺少勘测/数据来源人（metadata.surveyBy）');
    if (!validIsoDate(hall.metadata.surveyDate)) errors.push('勘测日期必须是有效的 YYYY-MM-DD 日期');
    if (!hall.evidence.confirmedBy) errors.push('缺少正式确认人（evidence.confirmedBy）');
    if (String(hall.evidence.source || '').toLowerCase() === 'template') errors.push('模板来源不能作为正式机房数据；请改为现场测量或已确认的项目参数');
    const rowKeys = new Set();
    hall.rows.forEach((row) => {
      if (rowKeys.has(row.id)) errors.push(`Row 编号重复: ${row.id}`);
      rowKeys.add(row.id);
    });
    const templateIds = new Set();
    hall.cabinetTemplates.forEach((t) => {
      if (!t.id || templateIds.has(t.id)) errors.push('柜型模板 ID 重复:' + t.id);
      templateIds.add(t.id);
      if (!t.label) errors.push('柜型模板缺少名称：' + t.id);
      const components = Array.isArray(t.components) ? t.components : [];
      components.forEach((c, i) => {
        if (!c.kind || !String(c.model || '').trim()) errors.push(`柜型 ${t.id} 第 ${i+1} 项缺少设备类型或型号`);
        if (c.qty === undefined || Number(c.qty) <= 0 || !Number.isFinite(Number(c.ru))) errors.push(`柜型 ${t.id} 的设备数量或 U 位无效`);
      });
      if (t.pduPowerKw !== undefined && (!t.pduPowerKw || Number(t.pduPowerKw) < 0)) errors.push(`柜型 ${t.id} 的 PDU 功率不能为负`);
    });
    const instanceIds = new Set();
    hall.rackAssignments.forEach((r) => {
      if (!r.rowId || !r.rackId) errors.push('机柜实例缺少 rackId 或 rowId');
      if (instanceIds.has(r.rackId)) errors.push('机柜实例 id 重复: ' + r.rackId);
      instanceIds.add(r.rackId);
      if (!r.cabinetTemplateId || !templateIds.has(r.cabinetTemplateId)) errors.push(`机柜 ${r.rackId} 未引用存在的 cabinetTemplateId`);
      const slot = Number(r.position ?? r.slot ?? 1);
      if (!Number.isInteger(slot) || slot < 1) errors.push(`机柜 ${r.rackId} 的位置必须是正整数`);
      if (r.pduPowerKw !== undefined && Number(r.pduPowerKw) < 0) errors.push(`机柜 ${r.rackId} 的 PDU 功率不能为负`);
    });
    for (const r of hall.rackAssignments) {
      const row = hall.rows.find((row_) => String(row_.id) === String(r.rowId));
      if (!row) { errors.push(`机柜 ${r.rackId} 引用了不存在的行 ${r.rowId}`); continue; }
      if (row.maxRacks < 1) errors.push(`Row ${row.id} 没有可用柜位`);
    }
    for (const row of hall.rows) {
      const actual = hall.rackAssignments.filter(r=>String(r.rowId)===String(row.id));
      if (actual.length>row.maxRacks) errors.push(`Row ${row.id} 超过最大柜位数 ${actual.length} / ${row.maxRacks}`);
    }
    return { hall, errors, valid: errors.length === 0 };
  }

  function fromSettings(value) {
    return {
      schema: SCHEMA,
      metadata: { version: 1, surveyBy: '项目工程参数', surveyDate: new Date().toISOString().slice(0, 10) },
      identity: { name: value.roomName, site: 'Project Site', hallId: value.roomId },
      space: { widthMm: value.widthMm, depthMm: value.depthMm, aisleMm: value.aisleMm, maxRacksPerRow: value.maxRacksPerRow },
      rack: { ru: value.ruin, widthMm: value.widthMmPerRack, depthMm: value.depthMmPerRack },
      utilities: { itPowerMw: value.sitePowerMw, coolingMw: 25, redundancy: 'site-verified / project conditions' },
      evidence: { source: 'Project parameter source', confirmedBy: '用户确认', note: '作为阶段规划输入，实际安装仍需工程核验。' }
    };
  }

  function template() {
    return {
      schema: SCHEMA,
      metadata: { version: 1, surveyBy: '', surveyDate: '' },
      identity: { name: 'DC1 · Data Hall A', site: 'Example Campus', hallId: 'DC1-MH-A' },
      space: { widthMm: 18000, depthMm: 41000, aisleMm: 1500, maxRacksPerRow: 16 },
      rack: { ru: 48, widthMm: 600, depthMm: 1200 },
      rows: [{ id: 'A', label: 'A排', maxRacks: 16, zone: 'Compute / network', status: 'available' }],
      utilities: { itPowerMw: 25, coolingMw: 25, redundancy: 'cold/hot aisle + N+1', notes: '示例数据，仅用于演示。' },
      evidence: { source: 'template', confirmedBy: '', note: '示例不是现场数据，使用前必须修改并确认。' }
    };
  }

  function list() {
    try { return JSON.parse(localStorage.getItem(STORAGE) || '[]'); } catch (error) { return []; }
  }
  function save(hall) {
    const parsed = normalize(hall);
    if (!parsed.valid) throw new Error(parsed.errors.join('；'));
    const records = list().filter((r) => r.identity?.hallId !== parsed.hall.identity.hallId);
    records.unshift(parsed.hall);
    localStorage.setItem(STORAGE, JSON.stringify(records.slice(0, 30)));
    return parsed.hall;
  }
  function remove(id) {
    localStorage.setItem(STORAGE, JSON.stringify(list().filter((r) => r.identity?.hallId !== id)));
  }
  function toRackSettings(hall) {
    const evidenceOk = !!(hall.metadata && hall.metadata.surveyBy && validIsoDate(hall.metadata.surveyDate) &&
      hall.evidence && hall.evidence.confirmedBy && String(hall.evidence.source || '').toLowerCase() !== 'template');
    return {
      roomName: hall.identity.name, roomId: hall.identity.hallId,
      widthMm: hall.space.widthMm, depthMm: hall.space.depthMm,
      widthMmPerRack: hall.rack.widthMm, depthMmPerRack: hall.rack.depthMm,
      aisleMm: hall.space.aisleMm, maxRacksPerRow: hall.space.maxRacksPerRow,
      sitePowerMw: hall.utilities.itPowerMw, coolingMw: hall.utilities.coolingMw,
      ruin: hall.rack.ru,
      rows: (hall.rows || []).map((row) => ({ id: row.id, label: row.label, maxRacks: row.maxRacks })),
      evidenceOk,
      dataHall: hall,
      ...(hall.platformInputs ? { platformInputs: { ...hall.platformInputs } } : {})
    };
  }

  global.DataHall = { SCHEMA, STORAGE, SCHEMA_FIELDS, normalize, fromSettings, template, list, save, remove, toRackSettings };
})(typeof window !== 'undefined' ? window : globalThis);
