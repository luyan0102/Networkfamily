/* Single CSV item/row model shared by CSV downloads and the XLSX flat BOM view. */
(function (global) {
  'use strict';
  const TAG_ZH = { doc: '文档表格', derived: '推导', input: '输入', assumption: '规划假设', optional: '可选', tbd: '待定', manual: '人工覆盖', included: '机柜自带', spare: '备件预留' };
  const TAG_EN = { doc: 'Doc Table', derived: 'Derived', input: 'Input', assumption: 'Planning Assumption', optional: 'Optional', tbd: 'TBD', manual: 'Manual override', included: 'Included in rack', spare: 'Spare plan' };
  const UNIT_EN = { '台': 'units', '柜': 'racks', '个': 'pcs', '条': 'cables', '套': 'sets', '端口': 'ports', '批': 'lot', '待定': 'TBD' };
  const fmt = (value) => Number(value).toLocaleString('en-US');
  const domainLabel = (domain, en) => en ? (domain === 'server' ? 'Server' : 'Network') : (domain === 'server' ? '服务器' : '网络');

  function itemRow(group, item, index, lang) {
    const en = lang === 'en';
    const translation = item.en || {};
    return en ? [
      item.linkGroupEn ? `${item.category || group.id.split(' · ')[0]} · ${item.linkGroupEn}` : (group.nameEn || group.name),
      domainLabel(group.domain, true),
      item.itemUid || `${group.id}-${String(index + 1).padStart(3, '0')}`,
      global.Materials.classify(item).en,
      translation.model || item.model,
      translation.description || item.description,
      item.qty === null || item.qty === undefined ? 'TBD' : item.qty,
      translation.unit || UNIT_EN[item.unit] || item.unit,
      translation.basis || item.basis,
      TAG_EN[item.tag] || item.tag
    ] : [
      item.linkGroup ? `${item.category || group.id.split(' · ')[0]} · ${item.linkGroup}` : group.name,
      domainLabel(group.domain, false),
      item.itemUid || `${group.id}-${String(index + 1).padStart(3, '0')}`,
      global.Materials.classify(item).cn,
      item.model,
      item.description,
      item.qty === null || item.qty === undefined ? '待定' : item.qty,
      item.unit,
      item.basis,
      TAG_ZH[item.tag] || item.tag
    ];
  }

  function buildRows(result, groups, options) {
    const opts = options || {}, lang = opts.lang === 'en' ? 'en' : 'zh', en = lang === 'en';
    const r = result, custom = r.networkType === 'custom';
    const planeEn = custom ? 'User-defined physical topology' : r.networkType === 'ib' ? 'Quantum-3 InfiniBand' : r.arch.plane === 'quad' ? 'Quad-Plane' : 'Dual-Plane';
    const ctEn = custom ? 'Custom' : r.arch.computeTier === 'two' ? 'Two-Tier' : 'Three-Tier';
    const vtEn = custom ? 'Custom' : r.arch.convergedTier === 'two' ? 'Two-Tier' : 'Three-Tier';
    const rows = [], blank = () => rows.push(['']);
    rows.push(en ? ['BOM SUMMARY'] : ['BOM 摘要']);
    rows.push(en ? ['Project', r.input.projectName] : ['项目', r.input.projectName]);
    rows.push(en ? ['BOM View', opts.viewEn || 'All BOM'] : ['BOM 视图', opts.viewZh || '全部 BOM']);
    rows.push(en ? ['Architecture', custom ? 'User-defined physical topology · not an NV RA derivation' : `${planeEn} · Compute ${ctEn} · Converged ${vtEn}`] : ['架构', custom ? '用户自定义物理拓扑 · 不套用 NV RA' : `${r.arch.planeLabel} · 计算网 ${r.arch.computeTierLabel} · 融合网 ${r.arch.convergedTierLabel}`]);
    rows.push(en ? ['Scale', custom ? `${fmt(r.stats.totalSwitchCount)} switches / ${fmt(r.stats.serverCount)} endpoints / ${fmt(r.compute.totalLinks)} links` : `${fmt(r.arch.racks)} racks / ${fmt(r.arch.gpus)} GPUs`] : ['规模', custom ? `${fmt(r.stats.totalSwitchCount)} 台网络设备 / ${fmt(r.stats.serverCount)} 台端点 / ${fmt(r.compute.totalLinks)} 条逻辑链路` : `${fmt(r.arch.racks)} 柜 / ${fmt(r.arch.gpus)} GPU`]);
    if (custom) {
      rows.push(en ? ['Network switches', fmt(r.stats.totalSwitchCount)] : ['网络设备', `${fmt(r.stats.totalSwitchCount)} 台`]);
      rows.push(en ? ['Servers / endpoints', fmt(r.stats.serverCount)] : ['服务器 / 端点', `${fmt(r.stats.serverCount)} 台`]);
    } else {
      rows.push(en ? ['HPS servers', `${fmt(r.converged.hpsQty)} (${r.converged.hpsSpec.label})`] : ['HPS 服务器', `${fmt(r.converged.hpsQty)} 台（${r.converged.hpsSpec.label}）`]);
      rows.push(en ? ['Other servers', `${fmt(r.converged.appQty)} (${r.converged.appGroups.length} type${r.converged.appGroups.length === 1 ? '' : 's'})`] : ['其他服务器', `${fmt(r.converged.appQty)} 台（${r.converged.appGroups.length} 类）`]);
    }
    rows.push(en ? ['Network BOM lines', r.stats.networkLines] : ['网络 BOM 行数', r.stats.networkLines]);
    rows.push(en ? ['Server BOM lines', r.stats.serverLines] : ['服务器 BOM 行数', r.stats.serverLines]);
    rows.push(en ? ['Switches (Compute / Converged / OOB)', `${r.compute.switchCount} / ${r.converged.switchCount} / ${r.oob.switchCount}`] : ['交换机（计算 / 融合 / OOB）', `${r.compute.switchCount} / ${r.converged.switchCount} / ${r.oob.switchCount}`]);
    rows.push(en ? ['Control Leaf ports', `${r.converged.requiredCpPorts} / ${r.converged.cpCapacity}`] : ['Control Leaf 端口', `${r.converged.requiredCpPorts} / ${r.converged.cpCapacity}`]);
    rows.push(en ? ['Generated', opts.generatedAt || new Date().toLocaleString('en-US')] : ['生成时间', opts.generatedAt || new Date().toLocaleString('zh-CN')]);
    blank();
    rows.push(en ? ['BOM DETAIL'] : ['BOM 明细']);
    rows.push(en
      ? ['Section', 'Domain', 'Item ID', 'Type', 'Model / Specification', 'Description', 'Qty', 'Unit', 'Basis', 'Tag']
      : ['分区', '域', '编号', '物料类型', '型号 / 规格', '说明', '数量', '单位', '计算依据', '标记']);
    global.Materials.organizeLinkRows(groups).forEach((group) => {
      rows.push([en ? `【${group.nameEn || group.name}】` : `【${group.name}】`, '', '', '', en ? `${group.items.length} items` : `${group.items.length} 项`, '', '', '', '']);
      group.items.forEach((item, index) => rows.push(itemRow(group, item, index, lang)));
      blank();
    });
    if (!en && r.notes && r.notes.length) {
      rows.push(['BOM 备注']);
      r.notes.forEach((note) => rows.push([note.title, note.body]));
    }
    return rows;
  }

  function cell(value) {
    const original = value === null || value === undefined ? '' : String(value);
    const safe = typeof value !== 'number' && /^\s*[=+\-@]/.test(original) ? `'${original}` : original;
    return `"${safe.replace(/"/g, '""')}"`;
  }
  function buildCsv(result, groups, options) {
    return '\uFEFF' + buildRows(result, groups, options).map((row) => row.map(cell).join(',')).join('\r\n');
  }
  global.CsvBomExport = { itemRow, buildRows, buildCsv, cell };
})(typeof window !== 'undefined' ? window : globalThis);
