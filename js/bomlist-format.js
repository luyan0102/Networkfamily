/* Generic BOMList normalization / formatting for Rack Layout upload.
 * Mirrors the server parser heuristics for common NVIDIA NCP BOMList variants:
 * blank Qty header, Spare/Subtotal Qty, auxiliary Servers/Firewall/SW-TO-Firewall
 * sheets, multi-scenario workbooks and missing-required-field prompts.
 * Works fully offline using the browser SheetJS (global.XLSX).
 */
(function (global) {
  'use strict';

  const HEADER_ALIASES = {
    cat1: ['cat1', 'section', '类别', '分类', '分区'],
    cat2: ['cat2', 'subsection', '子类', '子项'],
    opn: ['opn'],
    mlnx_opn: ['mlnx opn', 'model', '型号', '设备型号'],
    qty: ['qty', 'quantity', '数量', '台数', '使用数量', '数量小计'],
    description: ['description', '描述', '说明', 'configuration', '配置', '规格'],
    type: ['type', '类型', '物料类型'],
    comment: ['comment', 'comment1', 'comment2', '备注', 'remark', 'remarks'],
    spare_qty: ['spare', '备件', '备品'],
    subtotal_qty: ['subtotal qty', 'subtotal quantity', '数量小计', '小计数量']
  };
  const ALIASES = {};
  Object.keys(HEADER_ALIASES).forEach((field) => HEADER_ALIASES[field].forEach((alias) => { ALIASES[alias] = field; }));
  const HEADER_WORDS = new Set([
    'cat1', 'cat2', 'opn', 'mlnx opn', 'qty', 'quantity', 'description', 'type', 'comment',
    'spare', 'subtotal qty', 'configuration', 'remark', 'server name', 'server'
  ]);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function text(value) {
    if (value === null || value === undefined) return '';
    return String(value).trim();
  }
  function headerText(value) {
    return text(value).replace(/\s+/g, ' ').toLowerCase().replace(/\s*\(\d+\)$/, '').trim();
  }
  function optionalNumber(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    const number = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').replace(/\s+/g, ''));
    return Number.isFinite(number) && number >= 0 ? number : null;
  }
  function positiveQuantity(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return { qty: 0, valid: false };
    const number = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').replace(/\s+/g, ''));
    return Number.isFinite(number) && number > 0 ? { qty: number, valid: true } : { qty: 0, valid: false };
  }

  function headerMap(row) {
    const mapping = {};
    (row || []).forEach((value, index) => {
      const field = ALIASES[headerText(value)];
      if (field && mapping[field] === undefined) mapping[field] = index;
    });
    if (mapping.qty === undefined && mapping.description !== undefined) {
      const models = ['mlnx_opn', 'opn'].map((key) => mapping[key]).filter((index) => index !== undefined);
      if (models.length) {
        for (let index = Math.max(...models) + 1; index < mapping.description; index += 1) {
          if (index < (row || []).length && !headerText(row[index])) { mapping.qty = index; break; }
        }
      }
    }
    return mapping;
  }

  function serverHeaderMap(row) {
    const headers = (row || []).map(headerText);
    const indexOf = (...names) => { for (let i = 0; i < headers.length; i += 1) if (names.includes(headers[i])) return i; return undefined; };
    const config = indexOf('configuration', 'configuration details', '配置');
    const qty = indexOf('quantity', 'qty', '数量', '台数');
    if (config === undefined || qty === undefined) return null;
    let brand = indexOf('server name', '服务器名称', 'server', '服务器', '名称');
    if (brand === undefined) {
      const nonempty = headers.map((value, index) => (value ? index : -1)).filter((index) => index >= 0);
      if (!nonempty.length) return null;
      brand = nonempty[0];
    }
    if (brand === config) return null;
    const remark = indexOf('remark', 'remarks', '备注', 'comment', '说明');
    const name = (brand + 1 < config && !headers[brand + 1]) ? brand + 1 : undefined;
    return { brand, name, configuration: config, qty, remark };
  }

  function isHeaderLike(row) {
    let hits = 0;
    (row || []).forEach((value) => {
      const normalized = headerText(value);
      if (ALIASES[normalized] || HEADER_WORDS.has(normalized)) hits += 1;
    });
    return hits >= 3;
  }

  function addQuestion(questions, fieldKey, question, options) {
    questions.push({ field_key: fieldKey, question, options: Array.isArray(options) ? options : [] });
  }

  function appendRow(values, sheetName, sourceRow, collector) {
    const rows = collector.rows;
    const questions = collector.questions;
    const issues = collector.issues;
    const section = text(values.section);
    const subsection = text(values.subsection);
    const opn = text(values.opn);
    const mlnx = text(values.mlnx_opn);
    const description = text(values.description);
    const directModel = mlnx || opn || text(values.model);
    const qtySupplied = text(values.qty) !== '';
    if (!directModel && !qtySupplied) return;
    const modelFromDescription = !directModel;
    const model = directModel || description.slice(0, 100);
    const { qty, valid: qtyValid } = positiveQuantity(values.qty);
    if (!qtyValid) {
      addQuestion(questions, `row:${sourceRow}:qty`, `第 ${sourceRow} 行（${model || section}）数量无法识别或缺失，请确认正确数量`);
      issues.push(`${sheetName} 第 ${sourceRow} 行数量无法识别或缺失`);
    }
    if (!model) {
      addQuestion(questions, `row:${sourceRow}:model`, `第 ${sourceRow} 行（${section}）型号无法识别或缺失，请确认正确型号`);
      issues.push(`${sheetName} 第 ${sourceRow} 行型号无法识别或缺失`);
    }
    const typeValue = text(values.type).toLowerCase();
    let role = 'other';
    const haystack = `${typeValue} ${section} ${description}`.toLowerCase();
    if (['switch', '交换机'].some((k) => haystack.includes(k))) role = 'switch';
    else if (['transceiver', 'module', '模块'].some((k) => haystack.includes(k))) role = 'module';
    else if (['cable', 'fiber', 'utp', 'mpo', 'lc', '线缆'].some((k) => haystack.includes(k))) role = 'cable';
    else if (['server', 'rack', 'gb300', 'gb200', 'nvl72', '服务器'].some((k) => haystack.includes(k))) role = 'server';
    else if (['software', 'license', '服务', '软件'].some((k) => haystack.includes(k))) role = 'software';
    const confidence = qtyValid && model && !modelFromDescription ? (typeValue ? 0.95 : 0.7) : 0.4;
    const extra = { sheet: sheetName };
    const spare = optionalNumber(values.spare_qty);
    if (spare !== null) extra.spare_qty = spare;
    const subtotal = optionalNumber(values.subtotal_qty);
    if (subtotal !== null) extra.subtotal_qty = subtotal;
    rows.push({
      section, subsection, role, model, opn, mlnx_opn: mlnx, description, qty,
      unit: text(values.unit) || 'EA', type: text(values.type), u_height: null, power_w: null,
      comment: text(values.comment), source_row: sourceRow, confidence, extra_json: extra
    });
  }

  function nvl72Kind(row) {
    const textValue = ['model', 'mlnx_opn', 'opn', 'description'].map((key) => text(row?.[key])).join(' ').toUpperCase();
    if (/GB300\s*NVL72|GB300NVL72/.test(textValue)) return 'gb300';
    if (/GB200\s*NVL72|GB200NVL72/.test(textValue)) return 'gb200';
    return '';
  }

  function portFormFromText(value, kind) {
    const blob = text(value).toLowerCase();
    if (kind === 'hps') {
      if (/4\s*[x×]\s*400|400\s*g\s*[x×]\s*4|4\s*[x×]\s*400\s*g/.test(blob)) return { form: '400Gx4', explicit: true };
      if (/4\s*[x×]\s*200|200\s*g\s*[x×]\s*4/.test(blob)) return { form: '200Gx4', explicit: true };
      if (/2\s*[x×]\s*400|400\s*g\s*[x×]\s*2/.test(blob)) return { form: '400Gx2', explicit: true };
      return { form: '400Gx2', explicit: false };
    }
    if (/4\s*[x×]\s*200|200\s*g\s*[x×]\s*4/.test(blob)) return { form: '200Gx4', explicit: true };
    if (/2\s*[x×]\s*200|200\s*g\s*[x×]\s*2/.test(blob)) return { form: '200Gx2', explicit: true };
    if (/4\s*[x×]\s*100|100\s*g\s*[x×]\s*4/.test(blob)) return { form: '100Gx4', explicit: true };
    if (/2\s*[x×]\s*100|100\s*g\s*[x×]\s*2/.test(blob)) return { form: '100Gx2', explicit: true };
    return { form: '200Gx2', explicit: false };
  }

  function deriveOverrides(rows) {
    const sums = { compute: {}, converged: {}, border: {}, oob: {} };
    const flags = { compute: false, converged: false, hps: false, control: false, oob: false };
    let firewallQty = 0;
    const add = (bucket, key, qty) => { sums[bucket][key] = (sums[bucket][key] || 0) + qty; };
    const active = (row) => {
      const section = text(row.section).toLowerCase();
      const subsection = text(row.subsection).toLowerCase();
      return !/spare|备件|备品/.test(section) && !/^spare\b/.test(subsection);
    };
    for (const row of rows || []) {
      if (!active(row)) continue;
      const qty = Number(row.qty) || 0;
      if (qty <= 0) continue;
      const section = text(row.section).toLowerCase();
      const subsection = text(row.subsection).toLowerCase();
      const model = ['model', 'opn', 'mlnx_opn'].map((key) => text(row[key])).join(' ').toUpperCase();
      const desc = `${text(row.description)} ${text(row.comment)}`.toLowerCase();
      const rowType = text(row.type).toLowerCase();
      const isSwitch = ['switch', '交换机'].includes(rowType);
      const modelDesc = `${model} ${desc}`.toLowerCase();
      const firewallModel = /^(fg-|fortigate|pa-|srx)/.test(text(row.model).toLowerCase());
      const firewallSection = (section.includes('firewall') || section.includes('防火墙')) && (model + desc).toLowerCase().includes('firewall');
      if ((firewallModel || firewallSection) && !/support|forticare|service|光模块|运费|license/.test(modelDesc)) {
        firewallQty += qty;
        continue;
      }
      if (!isSwitch) continue;
      if (section.includes('compute fabric')) {
        flags.compute = true;
        if (/superspine|super[- ]?spine/.test(`${subsection} ${desc}`)) add('compute', 'superspines', qty);
        else if (subsection.includes('spine')) add('compute', 'spines', qty);
        else if (subsection.includes('leaf')) add('compute', 'leaves', qty);
        continue;
      }
      if ((section.includes('converged eth') || section.includes('converged ethernet') || section.includes('ethernet network')) && !section.includes('hps') && !section.includes('control plane')) {
        flags.converged = true;
        if (subsection.includes('border')) {
          if (model.includes('4700')) add('border', 'internet', qty);
          else if (model.includes('5610') || model.includes('5600')) add('border', 'lease', qty);
          else add('border', 'internet', qty);
        } else if (subsection.includes('spine')) add('converged', 'ciSpine', qty);
        else if (subsection.includes('leaf')) add('converged', 'ciLeaf', qty);
        continue;
      }
      if (section.includes('hps')) {
        if (subsection.includes('leaf')) { flags.hps = true; add('converged', 'hpsLeaf', qty); }
        else if (subsection.includes('spine')) { flags.hps = true; add('converged', 'hpsSpine', qty); }
        continue;
      }
      if (section.includes('control plane')) {
        if (subsection.includes('leaf')) { flags.control = true; add('converged', 'cpLeaf', qty); }
        else if (subsection.includes('spine')) { flags.control = true; add('converged', 'cpSpine', qty); }
        continue;
      }
      if (section.includes('oob')) {
        flags.oob = true;
        if (subsection.includes('leaf')) add('oob', 'suMgmtLeaf', qty);
        else if (subsection.includes('spine')) add('oob', 'oobSpine', qty);
        else if (subsection.includes('core')) add('oob', 'oobCore', qty);
      }
    }
    const overrides = {};
    if (flags.compute) {
      overrides.compute = { leaves: Math.round(sums.compute.leaves || 0), spines: Math.round(sums.compute.spines || 0), superspines: Math.round(sums.compute.superspines || 0) };
    }
    if (flags.converged || flags.hps || flags.control) {
      overrides.converged = {
        ciLeaf: Math.round(sums.converged.ciLeaf || 0), ciSpine: Math.round(sums.converged.ciSpine || 0),
        hpsLeaf: Math.round(sums.converged.hpsLeaf || 0), hpsSpine: Math.round(sums.converged.hpsSpine || 0),
        cpLeaf: Math.round(sums.converged.cpLeaf || 0), cpSpine: Math.round(sums.converged.cpSpine || 0),
        border: { lease: Math.round(sums.border.lease || 0), internet: Math.round(sums.border.internet || 0), firewall: Math.round(firewallQty) }
      };
    }
    if (flags.oob) {
      overrides.oob = {
        suMgmtLeaf: Math.round(sums.oob.suMgmtLeaf || 0), oobSpine: Math.round(sums.oob.oobSpine || 0),
        oobCore: Math.round(sums.oob.oobCore || 0), oobForOob: 0
      };
    }
    return overrides;
  }

  function architectureOverridesFor(result, overrides) {
    const mapped = {};
    if (overrides.compute) {
      if (overrides.compute.leaves !== undefined) mapped.computeLeaf = Math.max(0, Math.round(Number(overrides.compute.leaves) || 0));
      if (overrides.compute.spines !== undefined) mapped.computeSpine = Math.max(0, Math.round(Number(overrides.compute.spines) || 0));
      if (overrides.compute.superspines !== undefined) mapped.superSpine = Math.max(0, Math.round(Number(overrides.compute.superspines) || 0));
    }
    if (overrides.converged) {
      const cv = overrides.converged;
      if (cv.ciLeaf !== undefined) mapped.ciLeaf = Math.max(0, Math.round(Number(cv.ciLeaf) || 0));
      if (cv.ciSpine !== undefined) mapped.ciSpine = Math.max(0, Math.round(Number(cv.ciSpine) || 0));
      if (cv.hpsLeaf !== undefined) mapped.hpsLeaf = Math.max(0, Math.round(Number(cv.hpsLeaf) || 0));
      if (cv.hpsSpine !== undefined) mapped.hpsSpine = Math.max(0, Math.round(Number(cv.hpsSpine) || 0));
      if (cv.cpLeaf !== undefined) mapped.controlLeaf = Math.max(0, Math.round(Number(cv.cpLeaf) || 0));
      if (cv.cpSpine !== undefined) mapped.controlSpine = Math.max(0, Math.round(Number(cv.cpSpine) || 0));
      const border = cv.border || {};
      if (border.lease !== undefined) mapped.borderLease = Math.max(0, Math.round(Number(border.lease) || 0));
      if (border.internet !== undefined) mapped.borderInternet = Math.max(0, Math.round(Number(border.internet) || 0));
      if (border.firewall !== undefined) mapped.borderFirewall = Math.max(0, Math.round(Number(border.firewall) || 0));
    }
    if (overrides.oob) {
      const oob = overrides.oob;
      if (oob.suMgmtLeaf !== undefined) mapped.oobMgmtLeaf = Math.max(0, Math.round(Number(oob.suMgmtLeaf) || 0));
      if (oob.oobSpine !== undefined) {
        const total = Math.max(0, Math.round(Number(oob.oobSpine) || 0));
        const other = Math.max(0, Math.round(Number(result.oob?.otherSpine) || 0));
        mapped.oobOtherSpine = other;
        mapped.oobSpine = Math.max(0, total - other);
      }
      if (oob.oobCore !== undefined) mapped.oobCore = Math.max(0, Math.round(Number(oob.oobCore) || 0));
      if (oob.oobForOob !== undefined) mapped.oobForOob = Math.max(0, Math.round(Number(oob.oobForOob) || 0));
    }
    return mapped;
  }

  function applyOverrides(result, overrides) {
    if (!result || !overrides) return result;
    const mapped = architectureOverridesFor(result, overrides);
    const networkType = String(result.networkType || result.input?.networkType || 'roce').toLowerCase();
    const engine = networkType === 'ib' ? global.BOMEngineIB : global.BOMEngine;
    if (result.input && engine && typeof engine.calculate === 'function') {
      const auto = global.BOMArchitecture?.automaticValues ? global.BOMArchitecture.automaticValues(result) : null;
      const nextOverrides = Object.assign({}, result.architectureOverrides || {});
      Object.keys(mapped).forEach((key) => {
        if (auto && mapped[key] === auto[key]) delete nextOverrides[key];
        else nextOverrides[key] = mapped[key];
      });
      const input = Object.assign({}, result.input, { architectureOverrides: nextOverrides });
      const recalculated = engine.calculate(input);
      recalculated.networkType = result.networkType || recalculated.networkType || input.networkType || networkType;
      recalculated.revision = result.revision;
      recalculated.bomOverrides = overrides;
      return recalculated;
    }
    if (overrides.compute) {
      result.compute = Object.assign({}, result.compute || {}, overrides.compute);
      result.compute.switchCount = (Number(result.compute.leaves) || 0) + (Number(result.compute.spines) || 0) + (Number(result.compute.superspines) || 0);
    }
    if (overrides.converged) {
      const border = overrides.converged.border || {};
      const merged = Object.assign({}, result.converged || {}, overrides.converged);
      merged.border = Object.assign({}, result.converged?.border || {}, border);
      merged.switchCount = ['ciLeaf', 'ciSpine', 'hpsLeaf', 'hpsSpine', 'cpLeaf', 'cpSpine'].reduce((sum, key) => sum + (Number(merged[key]) || 0), 0)
        + (Number(merged.border.lease) || 0) + (Number(merged.border.internet) || 0) + (Number(merged.border.firewall) || 0);
      result.converged = merged;
    }
    if (overrides.oob) {
      result.oob = Object.assign({}, result.oob || {}, overrides.oob);
      result.oob.switchCount = ['suMgmtLeaf', 'oobSpine', 'oobCore', 'oobForOob'].reduce((sum, key) => sum + (Number(result.oob[key]) || 0), 0);
      result.oob.leafTotal = (Number(result.oob.suMgmtLeaf) || 0) + (Number(result.oob.inFlight || 0) || 0);
    }
    result.bomOverrides = overrides;
    return result;
  }

  function deriveFormat(rows, networkHints, meta) {
    const metaObj = meta || {};
    const gpuRows = [];
    let platform = '';
    rows.forEach((row) => {
      const kind = nvl72Kind(row);
      if (!kind) return;
      gpuRows.push(row);
      if (kind === 'gb300') platform = 'gb300';
      else if (platform !== 'gb300') platform = 'gb200';
    });
    let gpuQty = null;
    if (gpuRows.length) {
      gpuQty = Math.round(gpuRows.reduce((sum, row) => sum + Math.max(0, Number(row.qty) || 0), 0));
      if (gpuQty <= 0) gpuQty = null;
    }
    const rowBlob = (row) => ['section', 'subsection', 'model', 'opn', 'mlnx_opn', 'description', 'type', 'comment'].map((key) => text(row[key])).join(' ').toLowerCase();
    const allBlob = rows.map(rowBlob).join(' ');
    const hints = new Set(networkHints || []);
    const ibSignal = hints.has('ib') || allBlob.includes('ib xdr') || allBlob.includes('infiniband') || /\bq3400\b|\bmms4a20\b|\bmms4a00\b|quantum[- ]?3/.test(allBlob);
    const roceSignal = hints.has('roce') || allBlob.includes('spectrum-x') || /\broce\b/.test(allBlob);
    let networkType = '';
    // Compute Fabric switch model/description wins over stale template markers such as "IB XDR".
    const computeSwitchBlob = rows
      .filter((row) => text(row.section).toLowerCase().includes('compute fabric') && ['switch', '交换机'].includes(text(row.type).toLowerCase()))
      .map((row) => ['model', 'opn', 'mlnx_opn', 'description', 'comment', 'subsection'].map((key) => text(row[key])).join(' '))
      .join(' ').toLowerCase();
    if (/q3400|quantum|infiniband/.test(computeSwitchBlob)) networkType = 'ib';
    else if (/sn5610|sn5600|spectrum/.test(computeSwitchBlob)) networkType = 'roce';
    else if (ibSignal) networkType = 'ib';
    else if (roceSignal) networkType = 'roce';
    const hpsRows = [];
    const appRows = [];
    rows.forEach((row) => {
      if (nvl72Kind(row)) return;
      const blob = rowBlob(row);
      const typ = text(row.type).toLowerCase();
      if (blob.includes('ufm') || blob.includes('mua9702')) return;
      if (!typ.includes('server') && !(!typ && (blob.includes('server') || blob.includes('服务器')))) return;
      if (/\bhps\b|weka|storage appliance|high performance storage|高性能存储/.test(blob)) hpsRows.push(row);
      else appRows.push(row);
    });
    const hpsQty = hpsRows.length ? Math.round(hpsRows.reduce((sum, row) => sum + Math.max(0, Number(row.qty) || 0), 0)) : null;
    const appQty = appRows.length ? Math.round(appRows.reduce((sum, row) => sum + Math.max(0, Number(row.qty) || 0), 0)) : null;
    const hpsPort = portFormFromText(hpsRows.map(rowBlob).join(' '), 'hps');
    const appPort = portFormFromText(appRows.map(rowBlob).join(' '), 'app');
    const switchBlob = rows.filter((row) => text(row.type).toLowerCase().includes('switch')).map((row) => `${text(row.model)} ${text(row.opn)}`.toUpperCase()).join(' ');
    const switchModel = /SN5600|MSN5600/.test(switchBlob) ? 'SN5600' : 'SN5610';
    const missing = [];
    const warnings = [];
    if (platform === 'gb200') {
      missing.push({ field: 'platform', label: '计算平台', message: `检测到 GB200 NVL72（${gpuQty || 0} 柜）；当前平台仅开放 GB300 NVL72 推荐落位，可继续格式化存档，但不能生成 GB300 推荐落位。`, blocking: true });
    } else if (!platform) {
      missing.push({ field: 'platform', label: '计算平台', message: '未识别到 GB300 NVL72 / GB200 NVL72 GPU 整柜行，请确认计算平台并补充 GPU 整柜数量。', options: [{ value: 'gb300', label: 'GB300 NVL72' }], blocking: true });
    }
    if (gpuQty === null) missing.push({ field: 'racks', label: 'GPU 机柜数量', message: '未识别到 NVL72 GPU 整柜数量，请补充 GPU 机柜数量（台/柜）。', blocking: true });
    if (!networkType) missing.push({ field: 'networkType', label: '网络技术', message: '无法判断计算网络技术（IB XDR / RoCE），请选择。', options: [{ value: 'ib', label: 'InfiniBand · Quantum-3' }, { value: 'roce', label: 'RoCE · Spectrum-X' }], blocking: true });
    if (hpsQty === null) missing.push({ field: 'hpsServers', label: 'HPS 服务器数量', message: '未识别到 HPS 服务器（Weka / HPS / Storage Appliance）数量；如无 HPS 请填写 0。', allow_zero: true, blocking: true });
    if (appQty === null) missing.push({ field: 'appServers', label: '普通服务器数量', message: '未识别到普通/管理/对象存储服务器数量；如无普通服务器请填写 0。', allow_zero: true, blocking: true });
    if (hpsRows.length && !hpsPort.explicit) warnings.push('HPS 端口形态未在 BOM 中明确，默认按 2×400G（400Gx2），可在格式化窗口修改。');
    if (appRows.length && !appPort.explicit) warnings.push('普通服务器端口形态默认按 200G×2（200Gx2），可在格式化窗口修改。');
    if (!hpsRows.length && hpsQty === null) warnings.push('当前 BOM 中未识别到 HPS 服务器行；如项目无 HPS，请在格式化窗口确认填 0。');
    const inputs = {
      platform, networkType, racks: gpuQty, hpsServers: hpsQty, hpsPortForm: hpsPort.form,
      appServers: appQty, appPortForm: appPort.form, switchModel,
      appServerGroups: appQty !== null ? [{ form: appPort.form, qty: appQty }] : []
    };
    return {
      schema: 'nf.bom-format/v1', platform, platform_supported: platform === 'gb300', network_type: networkType,
      racks: gpuQty, hps_servers: hpsQty, hps_port_form: hpsPort.form, app_servers: appQty,
      app_port_form: appPort.form, switch_model: switchModel, inputs, overrides: deriveOverrides(rows), missing, warnings,
      detected: { gpu_rows: gpuRows.length, hps_rows: hpsRows.length, app_rows: appRows.length, gpu_qty: gpuQty },
      source: {
        selected_sheet: metaObj.selected_sheet || null,
        scenario_sheets: metaObj.scenario_sheets || [],
        ignored_sheets: metaObj.ignored_sheets || []
      }
    };
  }

  function looksLikeAdjustmentTemplate(workbook) {
    if (!workbook || !Array.isArray(workbook.SheetNames)) return false;
    if (workbook.SheetNames.some((name) => /^bom\s*调整$/i.test(String(name).trim()))) return true;
    const utils = global.XLSX?.utils;
    if (!utils) return false;
    const normalize = (value) => String(value ?? '').trim().toLowerCase().replace(/[\s_\-()（）/]/g, '');
    for (const name of workbook.SheetNames) {
      const rows = utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: true, defval: '', blankrows: true }).slice(0, 15);
      for (const row of rows) {
        let hasCategory = false;
        let hasQty = false;
        (row || []).forEach((cell) => {
          const value = normalize(cell);
          if (['category', 'code', '类别', '分类', '分类代码'].includes(value)) hasCategory = true;
          if (['qty', 'quantity', '数量'].includes(value)) hasQty = true;
        });
        if (hasCategory && hasQty) return true;
      }
    }
    return false;
  }

  function analyzeWorkbook(workbook, options = {}) {
    const utils = (options.XLSX || global.XLSX)?.utils;
    if (!utils) throw new Error('Excel 读取组件尚未加载');
    const preferredSheet = options.preferredSheet || null;
    const sheetNames = workbook.SheetNames || [];
    const sheetReports = [];
    const metadata = {};
    for (const sheetName of sheetNames) {
      const grid = utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: '', blankrows: true });
      const local = { rows: [], questions: [], issues: [] };
      let header = null;
      let mode = null;
      let section = '';
      let subsection = '';
      let headerFound = false;
      let nonemptyRows = 0;
      let maxCols = 0;
      let keywordSeen = false;
      const hints = new Set();
      grid.forEach((row, rowIndex) => {
        const rowNo = rowIndex + 1;
        const texts = (row || []).map(text);
        if (texts.some(Boolean)) {
          nonemptyRows += 1;
          maxCols = Math.max(maxCols, texts.filter(Boolean).length);
          if (rowNo <= 20) {
            const raw = texts.join(' ').toLowerCase();
            if (raw.includes('ib xdr') || raw.includes('infiniband')) hints.add('ib');
            if (raw.includes('spectrum-x') || raw.includes('spectrum x') || raw.includes('roce')) hints.add('roce');
            if (/型号|model|描述|description|数量|qty|quantity|物料|opn|bom/.test(raw)) keywordSeen = true;
          }
        }
        if (header === null) {
          if (rowNo <= 30) {
            const serverHeader = serverHeaderMap(row);
            if (serverHeader) { header = serverHeader; mode = 'server'; headerFound = true; return; }
            const candidate = headerMap(row);
            if (Object.keys(candidate).length >= 3) { header = candidate; mode = 'generic'; headerFound = true; return; }
          }
          return;
        }
        if (!texts.some(Boolean)) return;
        if (mode === 'server') {
          const dup = serverHeaderMap(row);
          if (dup && JSON.stringify(dup) === JSON.stringify(header)) return;
          const cell = (key) => { const idx = header[key]; return idx === undefined ? '' : row[idx]; };
          const brand = text(cell('brand'));
          const name = text(cell('name'));
          const config = text(cell('configuration'));
          const remark = text(cell('remark'));
          if (!(brand || name || config || text(cell('qty')))) return;
          const model = name || brand || config.slice(0, 100);
          const commentParts = [];
          if (brand && brand !== model) commentParts.push(brand);
          if (remark) commentParts.push(remark);
          appendRow({
            section: 'Servers', subsection: name || brand || 'Server', mlnx_opn: model, model,
            description: config || model, qty: cell('qty'), type: 'Server', comment: commentParts.join(' · '), unit: 'EA'
          }, sheetName, rowNo, local);
          return;
        }
        const remap = headerMap(row);
        if (JSON.stringify(remap) === JSON.stringify(header) || isHeaderLike(row)) return;
        const values = {};
        Object.entries(header).forEach(([field, index]) => { values[field] = row[index]; });
        const cat1Text = text(values.cat1);
        if (/总数|合计|小计|可复用总数|\btotal\b|grand total/i.test(cat1Text)) {
          const qtyCheck = optionalNumber(values.qty);
          if (qtyCheck === null || qtyCheck === 0) return;
        }
        section = cat1Text || section;
        subsection = text(values.cat2) || subsection;
        values.section = section;
        values.subsection = subsection;
        appendRow(values, sheetName, rowNo, local);
      });
      const nvlRows = local.rows.filter((row) => nvl72Kind(row));
      sheetReports.push({
        name: sheetName, rows: local.rows, questions: local.questions, issues: local.issues,
        header_found: headerFound, nvl72_rows: nvlRows, network_hints: hints,
        looks_like_bom: !headerFound && nonemptyRows >= 2 && maxCols >= 2 && keywordSeen,
        nonempty_rows: nonemptyRows
      });
    }
    const scenarioReports = sheetReports.filter((item) => item.nvl72_rows.length);
    const scenarioNames = scenarioReports.map((item) => item.name);
    let selectedReport = null;
    const extraQuestions = [];
    const extraIssues = [];
    let metaExtra = {};
    let chosenReports = [];
    if (scenarioReports.length) {
      if (preferredSheet) selectedReport = scenarioReports.find((item) => item.name === preferredSheet) || null;
      if (!selectedReport) {
        selectedReport = scenarioReports.slice().sort((a, b) => {
          const sumQty = (item) => item.nvl72_rows.reduce((sum, row) => sum + Math.max(0, Number(row.qty) || 0), 0);
          return (sumQty(b) - sumQty(a)) || (b.rows.length - a.rows.length);
        })[0];
      }
      const ignored = scenarioReports.filter((item) => item !== selectedReport).map((item) => item.name);
      if (scenarioReports.length > 1 && !preferredSheet) {
        addQuestion(extraQuestions, 'file:sheet',
          `检测到多个 BOM 场景工作表：${scenarioReports.map((item) => `${item.name}（${Math.round(item.nvl72_rows.reduce((sum, row) => sum + Math.max(0, Number(row.qty) || 0), 0))} 柜 / ${item.rows.length} 行）`).join('；')}。当前已默认按主表「${selectedReport.name}」解析；可在格式化窗口切换场景工作表。`,
          scenarioNames);
      }
      if (ignored.length) extraIssues.push(`检测到多个 BOM 场景工作表；当前采用「${selectedReport.name}」，未纳入：${ignored.join('、')}。`);
      metaExtra = { selected_sheet: selectedReport.name, scenario_sheets: scenarioNames, ignored_sheets: ignored, sheet_candidates: scenarioNames };
      chosenReports = [selectedReport].concat(sheetReports.filter((item) => !scenarioReports.includes(item) && item.header_found));
    } else {
      if (preferredSheet) chosenReports = sheetReports.filter((item) => item.name === preferredSheet && item.header_found);
      if (!chosenReports.length) chosenReports = sheetReports.filter((item) => item.header_found);
      metaExtra = {
        selected_sheet: chosenReports.length === 1 ? chosenReports[0].name : null,
        scenario_sheets: [], ignored_sheets: [], sheet_candidates: []
      };
    }
    const rows = [];
    const questions = [];
    const issues = [];
    chosenReports.forEach((item) => { rows.push(...item.rows); questions.push(...item.questions); issues.push(...item.issues); });
    questions.push(...extraQuestions);
    issues.push(...extraIssues);
    const chosenNames = new Set(chosenReports.map((item) => item.name));
    sheetReports.forEach((item) => {
      if (chosenNames.has(item.name) || item.header_found) return;
      if (item.looks_like_bom) {
        addQuestion(questions, `sheet:${item.name}:format`,
          `工作表「${item.name}」包含表格/物料数据，但未识别到完整 BOM 表头（至少需要 型号/OPN、数量/Qty，建议包含描述、类型、备注）。请补充列头后重新上传，或按标准 BOMList 格式整理该表；若该表不属于 BOM，可忽略此问题。`);
        issues.push(`工作表「${item.name}」未识别到完整 BOM 表头（请补充必要列：型号/OPN、数量/Qty，建议描述、类型、备注）`);
      }
    });
    const hints = new Set();
    chosenReports.forEach((item) => item.network_hints.forEach((hint) => hints.add(hint)));
    metaExtra.network_hints = Array.from(hints).sort();
    metaExtra.sheet_reports = sheetReports.map((item) => ({ name: item.name, header_found: item.header_found, row_count: item.rows.length, selected: chosenNames.has(item.name) }));
    const format = deriveFormat(rows, hints, metaExtra);
    const typeCounts = {};
    const sectionCounts = {};
    rows.forEach((row) => {
      if (row.type) typeCounts[row.type] = (typeCounts[row.type] || 0) + 1;
      if (row.section) sectionCounts[row.section] = (sectionCounts[row.section] || 0) + 1;
    });
    const summary = {
      row_count: rows.length,
      total_qty: Math.round(rows.reduce((sum, row) => sum + (Number(row.qty) || 0), 0) * 10000) / 10000,
      type_counts: typeCounts, section_counts: sectionCounts,
      question_count: questions.length, issue_count: issues.length,
      metadata, format
    };
    return {
      kind: rows.length || chosenReports.length ? 'bomlist' : 'unknown',
      rows, questions, issues, summary, format, meta: { sheets: sheetNames, metadata, format, ...metaExtra }
    };
  }

  function validateDraft(draft) {
    const errors = [];
    if (!draft) return ['没有可转换的 BOMList 格式信息'];
    if (draft.platform !== 'gb300') {
      errors.push(draft.platform === 'gb200'
        ? '检测到 GB200 NVL72：当前平台仅开放 GB300 NVL72 推荐落位，不能生成推荐 BOM。'
        : '请选择计算平台（当前推荐落位仅支持 GB300 NVL72）。');
    }
    if (!['ib', 'roce'].includes(String(draft.networkType || ''))) errors.push('请选择网络技术（InfiniBand · Quantum-3 / RoCE · Spectrum-X）。');
    const racks = Number(draft.racks);
    if (!Number.isInteger(racks) || racks < 1) errors.push('请填写有效的 GPU 机柜数量（正整数）。');
    const hpsRaw = String(draft.hpsServers ?? '').trim();
    const hps = Number(hpsRaw);
    if (hpsRaw === '' || !Number.isInteger(hps) || hps < 0) errors.push('请填写 HPS 服务器数量（≥0；如无 HPS 请填 0）。');
    const appRaw = String(draft.appServers ?? '').trim();
    const app = Number(appRaw);
    if (appRaw === '' || !Number.isInteger(app) || app < 0) errors.push('请填写普通服务器数量（≥0；如无请填 0）。');
    return errors;
  }

  function inputPatch(draft, projectName) {
    return {
      platform: draft.platform,
      networkType: draft.networkType,
      projectName,
      racks: Number(draft.racks),
      hpsServers: Number(draft.hpsServers),
      hpsPortForm: draft.hpsPortForm,
      appServerGroups: [{ form: draft.appPortForm, qty: Number(draft.appServers) }],
      switchModel: draft.switchModel
    };
  }

  global.BOMListFormat = {
    analyzeWorkbook, deriveFormat, deriveOverrides, applyOverrides, validateDraft, inputPatch, looksLikeAdjustmentTemplate,
    headerMap, serverHeaderMap, nvl72Kind
  };
})(typeof window !== 'undefined' ? window : globalThis);
