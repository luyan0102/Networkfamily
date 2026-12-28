/* XLSX data-hall adapter: real local export and validated import. */
(function (global) {
  'use strict';
  const S = () => global.XLSXWriter.NS;
  const C = (value, style = 'value') => global.XLSXWriter.dataCell(value, S()[style]);
  const str = (v) => String(v ?? '');
  const n = (v) => Number(v);
  const HEADER = {
    row: ['rowId', 'label', 'maxRacks', 'startRackNo', 'hotAisleXmm', 'hotAisleWidthMm', 'zone'],
    templates: ['cabinetTemplateId', 'label', 'type', 'capacityRU', 'pduPowerKw', 'description'],
    instances: ['rackId', 'rowId', 'slot', 'cabinetTemplateId', 'rackLabel', 'pduPowerKw', 'status'],
    components: ['cabinetTemplateId', 'deviceId', 'kind', 'model', 'description', 'qty', 'ruEach', 'ruTotal', 'powerEachKw', 'powerTotalKw', 'note']
  };

  function keyFields(hall) {
    return [
      ['identity.name', hall.identity.name, '机房全称'],
      ['identity.site', hall.identity.site, '站点 / 园区'],
      ['identity.hallId', hall.identity.hallId, '机房代号（不落位图内可修改）'],
      ['space.widthMm', hall.space.widthMm, '房间宽度（毫米mm）'],
      ['space.depthMm', hall.space.depthMm, '房间深度（毫米mm）'],
      ['space.aisleMm', hall.space.aisleMm, '主通道宽度（毫米mm）'],
      ['space.maxRacksPerRow', hall.space.maxRacksPerRow, '每行机柜上限（柜）'],
      ['rack.ru', hall.rack.ru, '机柜 U 位'],
      ['rack.widthMm', hall.rack.widthMm, '机柜宽度（mm）'],
      ['rack.depthMm', hall.rack.depthMm, '机柜深度（mm）'],
      ['utilities.itPowerMw', hall.utilities.itPowerMw, 'IT 供电（MW）'],
      ['utilities.coolingMw', hall.utilities.coolingMw, '冷却能力（MW）'],
      ['metadata.surveyDate', hall.metadata.surveyDate, '勘测日期 YYYY-MM-DD'],
      ['metadata.surveyBy', hall.metadata.surveyBy, '数据来源人 / 勘测人'],
      ['evidence.confirmedBy', hall.evidence.confirmedBy, '正式确认人'],
      ['evidence.source', hall.evidence.source, '证据来源']
    ];
  }

  function table(head, rows) {
    return [head.map(v => C(v, 'header')), ...rows.map(row => row.map(value => C(value)))];
  }
  function build(hall) {
    const templates = Array.isArray(hall.cabinetTemplates) ? hall.cabinetTemplates : [];
    const rackAssignments = Array.isArray(hall.rackAssignments) ? hall.rackAssignments : [];
    return [
      {
        name: 'Data Hall', width: [30, 22, 58], rows: [
          [C('机房 Data Hall', 'title')],
          [C('现场数据输入，尺寸为毫米。CDU 按当前要求暂不作机架内容；仅供参考。', 'subtitle')],
          ['field', 'value', 'guide'].map(v => C(v, 'header')),
          ...keyFields(hall).map(([key, v, guide]) => [C(key, 'label'), C(v), C(guide)])
        ], merges: ['A1:C1', 'A2:C2']
      },
      {
        name: 'Rack Rows', width: [18, 20, 12, 15, 18, 20, 30], autofilter: true, frozen: true,
        rows: table(HEADER.row, (hall.rows || []).map(r => [r.id || r.rowId, r.label, r.maxRacks, r.startRackNo ?? 1, r.hotAisleXmm ?? '', r.hotAisleWidthMm ?? '', r.zone || '']))
      },
      {
        name: 'Cabinet Templates', width: [26, 28, 18, 14, 18, 48], autofilter: true, frozen: true,
        rows: table(HEADER.templates, templates.map(t => [t.cabinetTemplateId || t.id, t.label, t.type, t.capacityRU ?? 42, t.pduPowerKw ?? 0, t.description || '可复用的混合设备柜型。']))
      },
      {
        name: 'Cabinets', width: [22, 16, 10, 26, 24, 18, 14], autofilter: true, frozen: true,
        rows: table(HEADER.instances, rackAssignments.map(r => [r.rackId || r.id, r.rowId, r.position ?? r.slot, r.cabinetTemplateId, r.label, r.pduPowerKw ?? 0, r.status || 'planned']))
      },
      {
        name: 'Components', width: [25, 14, 14, 22, 40, 9, 10, 10, 14, 16, 30], autofilter: true, frozen: true,
        rows: table(HEADER.components, templates.flatMap(t => (t.components || []).map(c => [
          t.cabinetTemplateId || t.id, c.id || c.deviceId || c.model, c.kind, c.model, c.description || '', c.qty || 1,
          c.ru ?? c.ruEach ?? 0, (c.qty || 1) * (c.ru ?? c.ruEach ?? 0), c.powerKw ?? c.powerEachKw ?? 0,
          (c.qty || 1) * (c.powerKw ?? c.powerEachKw ?? 0), c.note || ''
        ])))
      },
      {
        name: 'Instructions', width: [35, 105],
        rows: [
          [C('NetworkFamily 机房与机柜规划模板', 'title')],
          [C('这是一份多工作表可编辑输入。', 'subtitle')],
          [C('Data Hall', 'label'), C('机房基础信息与空间资料。')],
          [C('Rack Rows', 'label'), C('每个实际列/排的 ID、最大机柜量、起始机位号与热通道 X/宽。')],
          [C('Cabinet Templates', 'label'), C('可复用机柜模板，不是“每列只有一种设备”：允许服务器与接入/叶交换机同柜。')],
          [C('Components', 'label'), C('模板成员清单：设备 ID、类别、型号、数量、单项 U 位、每设备功耗与备注。')],
          [C('Cabinets', 'label'), C('模板实例与现场位置：cabinetTemplateId 引用模板组；slot 是所在排的实际列号（不是 U 位）。')],
          [C('PDU 功率', 'label'), C('PDU 功率可在 Cabinets 中标记。布置后每个机柜 RU、PDU 超过计划条件会校验。')],
          [C('先验规则', 'label'), C('导入仍可修改行列位置，但模板 ID、位电量每列属性必须完整、可追踪，不能用空表名伪装真实现场。')],
          [C('CDU', 'label'), C('按当前网络部分要求，暂不把 CDU 补充到布局图。物理条件在 Utilities 部分维护。')]
        ]
      }
    ];
  }

  function exportESX(hall, options) {
    const template = Boolean(options && options.template);
    if (!template) {
      const check = global.DataHall.normalize(hall);
      if (!check.valid) throw new Error('机房输入不完整：' + check.errors.join('；'));
    }
    // A template is deliberately incomplete: it must be downloadable before the
    // evidence gate is satisfied, otherwise the shipped "download template"
    // control can never work.
    return global.XLSXWriter.makeWorkbook(build(hall), hall.identity.name);
  }

  function convertTable(rows) {
    return (Array.isArray(rows) ? rows : []).map(row => (Array.isArray(row) ? row : []).map(v => v && typeof v === 'object' && 'value' in v ? v.value : v));
  }

  function parseKeyRows(rows) {
    return convertTable(rows).filter(r => str(r[0]).startsWith('identity.') || str(r[0]).startsWith('space.') || str(r[0]).startsWith('rack.') || str(r[0]).startsWith('utilities.') || str(r[0]).startsWith('metadata.') || str(r[0]).startsWith('evidence.'));
  }
  function readRows(rows, columns) {
    return convertTable(rows).filter(r => r.length).filter(values => values[0] !== columns[0]).map(values => Object.fromEntries(columns.map((col, i) => [col, values[i] ?? ''])));
  }
  function decodeFieldRows(rows) {
    const hall = { identity: {}, space: {}, rack: {}, utilities: {}, metadata: {}, evidence: {}, rows: [], cabinetTemplates: [], rackAssignments: [] };
    parseKeyRows(rows).forEach(([key, value]) => {
      if (!key || !String(key).includes('.')) return;
      const [domain, field] = String(key).split('.');
      hall[domain][field] = ['space', 'rack', 'utilities'].includes(domain) ? n(value) : str(value);
    });
    return hall;
  }

  function importRows(rows) {
    if (!rows || typeof rows !== 'object') throw new Error('不支持的工作表结构');
    const namedSheets = Array.isArray(rows) ? Object.fromEntries(rows.map(sheet => [sheet.name, sheet.rows])) : rows;
    rows = namedSheets;
    const hall = decodeFieldRows(rows['Data Hall'] || []);
    hall.schema = global.DataHall.SCHEMA;
    hall.cabinetTemplates = readRows(rows['Cabinet Templates'] || [], HEADER.templates).map(t => ({ ...t, id: t.cabinetTemplateId, components: [] }));
    const instance = readRows(rows.Cabinets || [], HEADER.instances);
    hall.rows = readRows(rows['Rack Rows'] || [], HEADER.row).map(row => ({ id: row.rowId, label: row.label, maxRacks: n(row.maxRacks), startRackNo: n(row.startRackNo) || 1, hotAisleXmm: row.hotAisleXmm === '' ? null : n(row.hotAisleXmm), hotAisleWidthMm: row.hotAisleWidthMm === '' ? null : n(row.hotAisleWidthMm), zone: row.zone || '' }));
    // Fallback is computed only after rows exist; an explicit value always wins.
    const declared = Number(hall.space.maxRacksPerRow);
    if (!Number.isFinite(declared) || declared <= 0) hall.space.maxRacksPerRow = Math.max(1, ...hall.rows.map(r => Number(r.maxRacks) || 0));
    hall.rackAssignments = instance.map(r => ({ ...r, id: r.rackId, position: n(r.slot) }));
    for (const c of readRows(rows.Components || [], HEADER.components)) {
      const target = hall.cabinetTemplates.find(t => t.cabinetTemplateId === c.cabinetTemplateId);
      if (target) target.components.push({ kind: c.kind, model: c.model, description: c.description, qty: n(c.qty), ru: n(c.ruEach), powerKw: n(c.powerEachKw), note: c.note });
    }
    // All channels finish at this single normalizer.
    // The remaining hall model handles row, geography and power fidelity.
    return global.DataHall.normalize(hall);
  }

  global.DataHallExcel = { build, exportESX, readRows, importRows };
})(typeof window !== 'undefined' ? window : globalThis);
