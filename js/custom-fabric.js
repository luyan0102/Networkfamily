/* Custom, vendor-neutral physical topology and deterministic BOM engine. No DOM. */
(function (global) {
  'use strict';

  const SCHEMA = 'physical-topology-v1';
  const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
  const GRAPH_FIELDS = new Set(['schema', 'mode', 'sourceInput', 'projectName', 'nodes', 'links', 'models', 'media', 'custom']);
  const NODE_FIELDS = new Set(['id', 'label', 'model', 'qty', 'x', 'y', 'role', 'kind', 'note', 'description']);
  const LINK_FIELDS = new Set(['id', 'source', 'target', 'count', 'media', 'mediaId', 'countMode', 'cable', 'kind', 'label', 'description']);
  const BLOCKED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
  const CATEGORIES = [
    { id: 'N1', name: 'N1 · 自定义网络设备', nameEn: 'N1 · Custom Network Devices', domain: 'network', color: 'mint' },
    { id: 'N2', name: 'N2 · 自定义光模块', nameEn: 'N2 · Custom Optics', domain: 'network', color: 'purple' },
    { id: 'N3', name: 'N3 · 自定义线缆', nameEn: 'N3 · Custom Cabling', domain: 'network', color: 'cyan' },
    { id: 'N4', name: 'N4 · 电源与附件', nameEn: 'N4 · Power & Accessories', domain: 'network', color: 'amber' },
    { id: 'S1', name: 'S1 · 自定义服务器与端点', nameEn: 'S1 · Custom Servers & Endpoints', domain: 'server', color: 'slate' }
  ];

  function failure(message, code, details) {
    const error = new Error(message);
    error.code = code || 'CUSTOM_FABRIC_ERROR';
    if (details !== undefined) error.details = details;
    return error;
  }

  function isObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }

  function own(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }

  // JSON-only copying rejects executable values, accessors with non-plain containers,
  // cycles, non-finite numbers and prototype-pollution keys.
  function clone(value, path, seen) {
    const at = path || '$';
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw failure(`${at} 必须是有限数值。`, 'INVALID_NUMBER');
      return value;
    }
    if (value === undefined) return undefined;
    if (typeof value !== 'object') throw failure(`${at} 含不可序列化或不可执行导入的字段类型。`, 'NON_SERIALIZABLE');
    const refs = seen || new Set();
    if (refs.has(value)) throw failure(`${at} 存在循环引用，拓扑必须可序列化为 JSON。`, 'CYCLIC_VALUE');
    refs.add(value);
    if (Object.getOwnPropertySymbols(value).length) throw failure(`${at} 不能含 Symbol 字段。`, 'NON_SERIALIZABLE');
    let result;
    if (Array.isArray(value)) {
      result = [];
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !own(descriptor, 'value')) throw failure(`${at}[${index}] 不能是稀疏项或可执行 getter。`, 'NON_SERIALIZABLE');
        if (descriptor.value === undefined) throw failure(`${at}[${index}] 不能是 undefined。`, 'NON_SERIALIZABLE');
        result.push(clone(descriptor.value, `${at}[${index}]`, refs));
      }
    } else {
      if (!isObject(value)) throw failure(`${at} 必须是普通 JSON 对象。`, 'INVALID_OBJECT');
      result = {};
      Object.keys(value).forEach((key) => {
        if (BLOCKED_KEYS.has(key)) throw failure(`${at}.${key} 是非法字段。`, 'UNSAFE_FIELD');
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !own(descriptor, 'value')) throw failure(`${at}.${key} 不能是可执行 getter/setter。`, 'NON_SERIALIZABLE');
        const entry = clone(descriptor.value, `${at}.${key}`, refs);
        if (entry !== undefined) result[key] = entry;
      });
    }
    refs.delete(value);
    return result;
  }

  function stable(value) {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (isObject(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
    return JSON.stringify(value);
  }

  function catalog() { return global.TopologyCatalog || null; }
  function catalogEntry(kind, id) {
    const c = catalog();
    if (!c) return null;
    const table = kind === 'device' ? c.DEVICES : c.MEDIA;
    if (typeof c[kind] === 'function') {
      const found = c[kind](id);
      if (isObject(found)) return found;
    }
    return table && own(table, id) && isObject(table[id]) ? table[id] : null;
  }

  function text(value, field, fallback) {
    if ((value === undefined || value === null) && fallback !== undefined) return fallback;
    if (typeof value !== 'string' || !value.trim()) throw failure(`${field} 必须是非空字符串。`, 'INVALID_TEXT');
    return value.trim();
  }

  function id(value, field) {
    const result = text(value, field);
    if (!ID_RE.test(result)) throw failure(`${field} 只能包含字母、数字、点、下划线和连字符，且必须以字母或数字开头。`, 'INVALID_ID');
    return result;
  }

  function integer(value, field, minimum) {
    if (!Number.isSafeInteger(value) || value < minimum) {
      const relation = minimum === 0 ? '大于等于 0' : '大于 0';
      throw failure(`${field} 必须是${relation}的安全整数。`, 'INVALID_INTEGER');
    }
    return value;
  }

  function positiveNumber(value, field) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw failure(`${field} 必须是大于 0 的有限数值。`, 'INVALID_NUMBER');
    }
    return value;
  }

  function coordinate(value, field) {
    if (value === undefined) return 0;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw failure(`${field} 必须是有限数值。`, 'INVALID_COORDINATE');
    return value;
  }

  function checkFields(raw, allowed, where) {
    Object.keys(raw).forEach((key) => {
      if (!allowed.has(key)) throw failure(`${where} 含非法字段“${key}”。`, 'UNKNOWN_FIELD');
    });
  }

  function aliasNumber(raw, names, field) {
    let found;
    names.forEach((name) => {
      if (raw[name] === undefined) return;
      if (typeof raw[name] !== 'number' || !Number.isFinite(raw[name])) throw failure(`${field} 必须是有限数值。`, 'INVALID_NUMBER');
      if (found !== undefined && found !== raw[name]) throw failure(`${field} 的别名值互相冲突。`, 'CONFLICTING_ALIAS');
      found = raw[name];
    });
    return found;
  }

  function normalizeModel(spec, options) {
    const opts = options || {};
    if (typeof spec === 'string') {
      const found = catalogEntry('device', spec);
      if (!found) throw failure(`目录中不存在设备型号“${spec}”。`, 'UNKNOWN_MODEL');
      return normalizeModel(Object.assign({}, clone(found), { catalog: true }), { allowReplace: true, origin: 'catalog' });
    }
    if (!isObject(spec)) throw failure('设备型号必须是型号 ID 或完整 JSON 对象。', 'INVALID_MODEL');
    const raw = clone(spec, 'model');
    const modelId = id(raw.id, '型号 id');
    const builtIn = catalogEntry('device', modelId);
    const allowReplace = opts.allowReplace === true || raw.allowReplace === true;
    if (builtIn && !allowReplace) {
      throw failure(`型号“${modelId}”已存在于默认目录；覆盖默认 NVIDIA 型号必须显式设置 allowReplace: true。`, 'MODEL_EXISTS');
    }
    if (!isObject(raw.data)) throw failure(`型号“${modelId}”缺少完整 data 端口规格。`, 'INCOMPLETE_MODEL');
    const kind = raw.kind;
    if (!['switch', 'server', 'endpoint'].includes(kind)) throw failure(`型号“${modelId}”的 kind 必须是 switch、server 或 endpoint。`, 'INVALID_MODEL_KIND');
    const label = text(raw.label, `型号 ${modelId} 的 label`);
    const dataCount = raw.data.count !== undefined ? raw.data.count : (raw.data.portCount !== undefined ? raw.data.portCount : raw.data.ports);
    integer(dataCount, `型号 ${modelId} 的 data.count`, 0);
    let nativeRate = aliasNumber(raw.data, ['nativeRate', 'speed', 'rate'], `型号 ${modelId} 的 data.nativeRate`);
    if (nativeRate === undefined && dataCount === 0) nativeRate = 0;
    if (nativeRate === undefined || nativeRate < 0 || (dataCount > 0 && nativeRate <= 0)) {
      throw failure(`型号 ${modelId} 的 data.nativeRate 必须为非负速率；有数据端口时必须大于 0。`, 'INVALID_RATE');
    }
    const dataInterface = text(raw.data.interface || raw.data.connector, `型号 ${modelId} 的 data.interface`, dataCount === 0 ? 'None' : undefined);
    const management = raw.management === undefined ? {} : raw.management;
    if (!isObject(management)) throw failure(`型号 ${modelId} 的 management 必须是对象。`, 'INVALID_MANAGEMENT');
    const managementCount = management.count === undefined ? 0 : management.count;
    integer(managementCount, `型号 ${modelId} 的 management.count`, 0);
    integer(raw.powerCords === undefined ? 0 : raw.powerCords, `型号 ${modelId} 的 powerCords`, 0);
    if (management.required !== undefined && typeof management.required !== 'boolean') integer(management.required, `型号 ${modelId} 的 management.required`, 0);

    const out = Object.assign({}, raw);
    // Preserve an explicit approval so a serializable replacement definition can be
    // passed to addNode/normalizeGraph later without requiring the flag again.
    if (!out.allowReplace) delete out.allowReplace;
    out.id = modelId;
    out.label = label;
    out.kind = kind;
    out.catalog = opts.origin ? opts.origin === 'catalog' : false;
    out.data = Object.assign({}, raw.data, {
      count: dataCount,
      nativeRate,
      interface: dataInterface,
      text: text(raw.data.text, `型号 ${modelId} 的 data.text`, dataCount > 0 ? `${dataCount}×${nativeRate}G ${dataInterface}` : '无数据端口')
    });
    out.management = Object.assign({}, management, {
      count: managementCount,
      text: text(management.text, `型号 ${modelId} 的 management.text`, managementCount > 0 ? `${managementCount}×独立管理口` : '无独立管理口')
    });
    out.powerCords = raw.powerCords === undefined ? 0 : raw.powerCords;
    return out;
  }

  function createModel(spec) { return normalizeModel(spec); }

  function nextId(records, prefix) {
    let index = 1;
    while (own(records, `${prefix}-${index}`)) index += 1;
    return `${prefix}-${index}`;
  }

  function normalizeCable(raw, path) {
    let value = raw;
    if (typeof value === 'string') value = { name: value };
    if (!isObject(value)) throw failure(`${path} 必须是线缆名称或 JSON 描述对象。`, 'INVALID_CABLE');
    const out = clone(value, path);
    const name = text(out.name || out.model || out.label, `${path}.name`);
    const perLink = aliasNumber(out, ['perLink', 'quantityPerLink', 'cablesPerLink', 'countPerLink'], `${path}.perLink`);
    let perEndpoint = aliasNumber(out, ['perEndpoint'], `${path}.perEndpoint`);
    if (perEndpoint === undefined && typeof out.endpoints === 'number') perEndpoint = positiveNumber(out.endpoints, `${path}.endpoints`);
    if (perLink !== undefined) integer(perLink, `${path}.perLink`, 1);
    if (perEndpoint !== undefined) integer(perEndpoint, `${path}.perEndpoint`, 1);
    if (perLink !== undefined && perEndpoint !== undefined) throw failure(`${path} 不能同时声明 perLink 和 perEndpoint。`, 'AMBIGUOUS_CABLE');
    if (perLink === undefined && perEndpoint === undefined) out.perLink = 1;
    else if (perLink !== undefined) out.perLink = perLink;
    else out.perEndpoint = perEndpoint;
    out.name = name;
    out.label = name;
    out.unit = text(out.unit, `${path}.unit`, '条');
    return out;
  }

  function normalizeMedia(spec, options) {
    const opts = options || {};
    if (typeof spec === 'string') {
      const found = catalogEntry('media', spec);
      if (!found) throw failure(`目录中不存在介质“${spec}”。`, 'UNKNOWN_MEDIA');
      return normalizeMedia(Object.assign({}, clone(found), { catalog: true }), { origin: 'catalog', fallbackId: spec });
    }
    if (!isObject(spec)) throw failure('介质必须是介质 ID 或完整 JSON 对象。', 'INVALID_MEDIA');
    const raw = clone(spec, 'media');
    const mediaId = id(raw.id || raw.mediaId || opts.fallbackId || opts.generatedId, '介质 id');
    const speed = aliasNumber(raw, ['speed', 'nativeRate', 'rate'], `介质 ${mediaId} 的 speed`);
    positiveNumber(speed, `介质 ${mediaId} 的 speed`);
    const links = aliasNumber(raw, ['linksPerModule', 'logicalLinksPerModule', 'portsPerModule'], `介质 ${mediaId} 的 linksPerModule`);
    // DAC is the intentional exception to ratio == cagesPerLink: no separate
    // optic (moduleRatio=0) still consumes a physical cage (cagesPerLink=1).
    let ratio = aliasNumber(raw, ['moduleRatio', 'ratio'], `介质 ${mediaId} 的 moduleRatio/ratio`);
    let cagesPerLink = aliasNumber(raw, ['cagesPerLink', 'cageRate'], `介质 ${mediaId} 的 cagesPerLink/cageRate`);
    let linksPerModule = links;
    const isCatalog = opts.origin === 'catalog';
    const management = raw.management === true;
    if (ratio === undefined && cagesPerLink !== undefined) ratio = cagesPerLink;
    if (linksPerModule === undefined && ratio !== undefined && ratio > 0) linksPerModule = Math.round(1 / ratio);
    if (ratio === undefined && linksPerModule !== undefined) ratio = 1 / linksPerModule;
    if (linksPerModule === undefined) linksPerModule = 1;
    if (ratio === undefined) ratio = management ? 0 : 1;
    if (cagesPerLink === undefined) cagesPerLink = ratio;
    if (![1, 2].includes(linksPerModule)) throw failure(`介质 ${mediaId} 的 linksPerModule 只能是 1 或 2。`, 'INVALID_MODULE_PACKING');
    if ((isCatalog || management) && linksPerModule === 1 && ratio === 0 && [0, 1].includes(cagesPerLink)) {
      // Catalog DAC and management media deliberately consume no separate optic.
    } else {
      if (![0.5, 1].includes(ratio) || ![0.5, 1].includes(cagesPerLink)) throw failure(`介质 ${mediaId} 的 moduleRatio/cagesPerLink 只能是 0.5 或 1。`, 'INVALID_MODULE_RATIO');
      if (ratio !== 1 / linksPerModule || cagesPerLink !== ratio) throw failure(`介质 ${mediaId} 的 linksPerModule 与 moduleRatio/cagesPerLink 不匹配（双端口应为 2 + 0.5，单端口应为 1 + 1）。`, 'INVALID_MODULE_PACKING');
    }
    const module = text(raw.module || raw.moduleLabel || raw.name || raw.label, `介质 ${mediaId} 的 module/moduleLabel`);
    const label = text(raw.label || raw.name || raw.moduleLabel || raw.module, `介质 ${mediaId} 的 name/label`);
    const cableInput = raw.cables !== undefined ? raw.cables : (raw.cable !== undefined ? [raw.cable] : []);
    if (!Array.isArray(cableInput) && typeof cableInput !== 'string') throw failure(`介质 ${mediaId} 的 cables 必须是数组。`, 'INVALID_CABLES');
    const cables = (Array.isArray(cableInput) ? cableInput : [cableInput]).map((entry, index) => normalizeCable(entry, `介质 ${mediaId}.cables[${index}]`));
    const cableNames = new Set();
    cables.forEach((cable) => {
      if (cableNames.has(cable.name)) throw failure(`介质 ${mediaId} 含重复线缆“${cable.name}”。`, 'DUPLICATE_CABLE');
      cableNames.add(cable.name);
    });
    if (raw.cables !== undefined && raw.cable !== undefined) {
      const selected = typeof raw.cable === 'string' ? raw.cable : raw.cable.name;
      if (!cableNames.has(selected)) throw failure(`介质 ${mediaId} 的默认 cable 未出现在 cables 中。`, 'UNDECLARED_CABLE');
    }

    const out = Object.assign({}, raw);
    delete out.mediaId;
    delete out.catalog;
    delete out.ratio;
    delete out.cageRate;
    delete out.cable;
    out.id = mediaId;
    out.label = label;
    out.name = label;
    out.catalog = isCatalog;
    out.speed = speed;
    out.linksPerModule = linksPerModule;
    out.moduleRatio = ratio;
    out.cagesPerLink = cagesPerLink;
    out.module = module;
    out.moduleEn = text(raw.moduleEn, `介质 ${mediaId} 的 moduleEn`, module);
    out.management = management;
    out.cables = cables;
    if (cables.length) out.defaultCable = text(raw.defaultCable || (typeof raw.cable === 'string' ? raw.cable : null), `介质 ${mediaId} 的 defaultCable`, cables[0].name);
    if (out.supported !== undefined) {
      if (!Array.isArray(out.supported) || out.supported.some((entry) => typeof entry !== 'string' || !entry)) {
        throw failure(`介质 ${mediaId} 的 supported 必须是型号 ID 字符串数组。`, 'INVALID_SUPPORTED');
      }
      out.supported = out.supported.slice();
    }
    // Validate endpoint override shapes now; actual interface/family checks use each device.
    ['source', 'target'].forEach((side) => {
      const override = endpointOverride(out, side);
      if (override !== null && !isObject(override)) throw failure(`介质 ${mediaId} 的 ${side} endpoint 必须是对象。`, 'INVALID_ENDPOINT_MEDIA');
      if (override) {
        if (override.linksPerModule !== undefined && ![1, 2].includes(override.linksPerModule)) throw failure(`介质 ${mediaId} 的 ${side}.linksPerModule 只能是 1 或 2。`, 'INVALID_MODULE_PACKING');
        const endpointRatio = override.moduleRatio !== undefined ? override.moduleRatio : override.ratio;
        if (endpointRatio !== undefined && ![0.5, 1].includes(endpointRatio)) throw failure(`介质 ${mediaId} 的 ${side}.moduleRatio 只能是 0.5 或 1。`, 'INVALID_MODULE_RATIO');
      }
    });
    return out;
  }

  function endpointOverride(media, side) {
    if (media.endpoints && media.endpoints[side] !== undefined) return media.endpoints[side];
    if (media[`${side}Endpoint`] !== undefined) return media[`${side}Endpoint`];
    if (media[`${side}Spec`] !== undefined) return media[`${side}Spec`];
    if (isObject(media[side]) && ['module', 'moduleLabel', 'linksPerModule', 'moduleRatio', 'ratio', 'interface', 'family'].some((key) => media[side][key] !== undefined)) return media[side];
    return null;
  }

  function endpointSpec(media, side, model) {
    const override = endpointOverride(media, side) || {};
    const linksPerModule = override.linksPerModule !== undefined ? override.linksPerModule : media.linksPerModule;
    const ratio = override.moduleRatio !== undefined ? override.moduleRatio : (override.ratio !== undefined ? override.ratio : media.moduleRatio);
    const cagesPerLink = override.cagesPerLink !== undefined ? override.cagesPerLink : (override.cageRate !== undefined ? override.cageRate : (ratio === media.moduleRatio ? media.cagesPerLink : ratio));
    if (![1, 2].includes(linksPerModule) || ![0.5, 1, 0].includes(ratio) || ![0.5, 1, 0].includes(cagesPerLink)) {
      throw failure(`介质 ${media.id} 的 ${side} 端模块/笼位规格非法。`, 'INVALID_ENDPOINT_MEDIA');
    }
    if (ratio > 0 && (linksPerModule !== 1 / ratio || cagesPerLink !== ratio)) {
      throw failure(`介质 ${media.id} 的 ${side} 端 linksPerModule、moduleRatio 与 cagesPerLink 不一致。`, 'INVALID_MODULE_PACKING');
    }
    return {
      speed: override.speed !== undefined ? positiveNumber(override.speed, `介质 ${media.id} 的 ${side}.speed`) : media.speed,
      linksPerModule,
      moduleRatio: ratio,
      cagesPerLink,
      module: text(override.module || override.moduleLabel || media.module, `介质 ${media.id} 的 ${side}.module`),
      moduleEn: text(override.moduleEn || media.moduleEn, `介质 ${media.id} 的 ${side}.moduleEn`, override.module || override.moduleLabel || media.module),
      description: override.description || media.description || '',
      interface: override.interface || media.interface || null,
      family: override.family || media.family || null,
      vendor: override.vendor || media.vendor || null,
      partNumber: override.partNumber || override.sku || media.partNumber || media.sku || null
    };
  }

  function selectCable(media, cable) {
    if (!media.cables.length) {
      if (cable !== undefined && cable !== null) throw failure(`介质 ${media.id} 未声明线缆，不能选择 cable。`, 'UNDECLARED_CABLE');
      return null;
    }
    if (cable === undefined || cable === null) return media.defaultCable || media.cables[0].name;
    const selected = normalizeCable(cable, `介质 ${media.id} 的 cable`);
    const declared = media.cables.find((entry) => entry.name === selected.name);
    if (!declared) throw failure(`线缆“${selected.name}”未在介质 ${media.id} 的 cables 中声明；请使用完整实际线缆描述。`, 'UNDECLARED_CABLE');
    // A string is shorthand for the full declaration; an object must not silently override it.
    if (isObject(cable) && stable(declared) !== stable(selected)) throw failure(`线缆“${selected.name}”的描述与介质声明不一致，不能静默覆盖。`, 'CABLE_MISMATCH');
    return declared.name;
  }

  function cableDescriptor(media, name) {
    return media.cables.find((entry) => entry.name === name) || null;
  }

  function normalizeFamily(value) { return String(value || '').trim().toLowerCase(); }
  function normalizeInterface(value) { return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function genericFamily(value) { return ['', 'custom', 'generic', 'any'].includes(normalizeFamily(value)); }

  function checkCompatibility(sourceModel, targetModel, media) {
    const source = endpointSpec(media, 'source', sourceModel);
    const target = endpointSpec(media, 'target', targetModel);
    if (source.speed !== target.speed) throw failure(`介质 ${media.id} 两端速率 ${source.speed}G / ${target.speed}G 不一致。`, 'SPEED_MISMATCH');
    if (!media.management && normalizeInterface(source.interface || sourceModel.data.interface) !== normalizeInterface(target.interface || targetModel.data.interface)) {
      // Different receptacles need either complete endpoint declarations or an
      // explicit supported list covering both models (catalog DAC is the latter).
      const explicitlySupported = media.supported && media.supported.includes(sourceModel.id) && media.supported.includes(targetModel.id);
      if ((!source.interface || !target.interface) && !explicitlySupported) throw failure(`介质 ${media.id} 端点接口 ${sourceModel.data.interface} / ${targetModel.data.interface} 不同，但未完整声明 source/target 端接口，拒绝猜测兼容性。`, 'INTERFACE_MISMATCH');
    }
    [['源', sourceModel, source], ['目的', targetModel, target]].forEach(([side, model, endpoint]) => {
      const modelFamily = model.family || model.area;
      if (!media.management && !genericFamily(modelFamily) && !genericFamily(endpoint.family) && normalizeFamily(modelFamily) !== normalizeFamily(endpoint.family)) {
        throw failure(`${side}端型号 ${model.id} 的技术族“${modelFamily}”与介质 ${media.id} 的“${endpoint.family}”不匹配。`, 'FAMILY_MISMATCH');
      }
      const physicalInterface = media.management && model.management.interface ? model.management.interface : model.data.interface;
      if (endpoint.interface && normalizeInterface(endpoint.interface) !== normalizeInterface(physicalInterface)) {
        throw failure(`${side}端型号 ${model.id} 的接口 ${physicalInterface} 与介质 ${media.id} 要求的 ${endpoint.interface} 不兼容。`, 'INTERFACE_MISMATCH');
      }
      if (media.supported && media.supported.length && (!media.catalog || model.catalog) && !media.supported.includes(model.id)) {
        throw failure(`${side}端型号 ${model.id} 不在介质 ${media.id} 的 supported 列表中。`, 'UNSUPPORTED_MODEL');
      }
      if (!media.management && model.data.count <= 0) throw failure(`${side}端型号 ${model.id} 没有可连接的数据端口。`, 'NO_DATA_PORTS');
    });
  }

  function resolveGraphModel(graph, modelInput) {
    if (typeof modelInput === 'string') {
      if (own(graph.models, modelInput)) return graph.models[modelInput];
      return normalizeModel(modelInput);
    }
    return normalizeModel(modelInput);
  }

  function resolveGraphMedia(graph, mediaInput) {
    if (typeof mediaInput === 'string') {
      if (own(graph.media, mediaInput)) return graph.media[mediaInput];
      return normalizeMedia(mediaInput);
    }
    if (!isObject(mediaInput)) throw failure('addLink.media 必须是介质 ID 或完整介质对象。', 'INVALID_MEDIA');
    const requestedId = mediaInput.id || mediaInput.mediaId;
    return normalizeMedia(mediaInput, requestedId ? {} : { generatedId: nextId(graph.media, 'custom-media') });
  }

  function editableGraph(graph) {
    if (!isObject(graph) || !Array.isArray(graph.nodes) || !Array.isArray(graph.links) || !isObject(graph.models) || !isObject(graph.media)) {
      throw failure('graph 结构不完整；请先使用 emptyGraph() 或 normalizeGraph()。', 'INVALID_GRAPH');
    }
  }

  function emptyGraph(baseInput) {
    const input = baseInput === undefined ? {} : clone(baseInput, 'baseInput');
    if (!isObject(input)) throw failure('baseInput 必须是 JSON 对象。', 'INVALID_INPUT');
    return {
      schema: SCHEMA,
      mode: 'custom',
      sourceInput: input,
      projectName: text(input.projectName, 'projectName', '自定义网络拓扑'),
      nodes: [],
      links: [],
      models: {},
      media: {},
      custom: true
    };
  }

  function addNode(graph, options) {
    editableGraph(graph);
    if (!isObject(options)) throw failure('addNode 参数必须是对象。', 'INVALID_NODE');
    const raw = clone(options, 'node');
    checkFields(raw, new Set(['model', 'label', 'qty', 'x', 'y', 'role', 'id', 'note', 'description']), 'addNode');
    if (raw.model === undefined) throw failure('addNode 缺少 model。', 'MISSING_MODEL');
    const model = resolveGraphModel(graph, raw.model);
    if (own(graph.models, model.id) && stable(graph.models[model.id]) !== stable(model)) {
      throw failure(`型号“${model.id}”已在图中定义，不能用同名不同规格静默替换。`, 'MODEL_CONFLICT');
    }
    const nodeId = id(raw.id || nextId(Object.fromEntries(graph.nodes.map((node) => [node.id, true])), 'node'), '节点 id');
    if (graph.nodes.some((node) => node.id === nodeId)) throw failure(`节点 id“${nodeId}”已存在。`, 'DUPLICATE_NODE');
    integer(raw.qty, `节点 ${nodeId} 的 qty`, 1);
    const node = {
      id: nodeId,
      label: text(raw.label, `节点 ${nodeId} 的 label`, model.label),
      model: model.id,
      qty: raw.qty,
      x: coordinate(raw.x, `节点 ${nodeId} 的 x`),
      y: coordinate(raw.y, `节点 ${nodeId} 的 y`),
      kind: model.kind
    };
    ['role', 'note', 'description'].forEach((key) => { if (raw[key] !== undefined) node[key] = text(raw[key], `节点 ${nodeId} 的 ${key}`); });
    const hadModel = own(graph.models, model.id);
    graph.models[model.id] = model;
    graph.nodes.push(node);
    const validation = validateGraph(graph);
    if (!validation.valid) {
      graph.nodes.pop();
      if (!hadModel) delete graph.models[model.id];
      const error = failure(validation.errors.join('\n'), 'INVALID_NODE', validation.errors);
      error.errors = validation.errors;
      throw error;
    }
    return node;
  }

  function sameMediaDefinition(a, b) {
    const left = clone(a);
    const right = clone(b);
    delete left.id;
    delete left.mediaId;
    delete right.id;
    delete right.mediaId;
    return stable(left) === stable(right);
  }

  function addLink(graph, options) {
    editableGraph(graph);
    if (!isObject(options)) throw failure('addLink 参数必须是对象。', 'INVALID_LINK');
    const raw = clone(options, 'link');
    checkFields(raw, new Set(['source', 'target', 'count', 'media', 'countMode', 'cable', 'id', 'kind', 'label', 'description']), 'addLink');
    const source = graph.nodes.find((node) => node.id === raw.source);
    const target = graph.nodes.find((node) => node.id === raw.target);
    if (!source || !target) throw failure('addLink.source/target 必须引用现有节点。', 'MISSING_ENDPOINT');
    if (source.id === target.id) throw failure('链路 source 与 target 必须是不同节点，禁止自环。', 'SELF_LINK');
    integer(raw.count, '链路 count/per-source', 1);
    const sourceModel = graph.models[source.model];
    const targetModel = graph.models[target.model];
    if (!sourceModel || !targetModel) throw failure('链路端点缺少完整模型定义。', 'MISSING_MODEL');
    if (raw.media === undefined) throw failure('addLink 缺少 media。', 'MISSING_MEDIA');
    const media = resolveGraphMedia(graph, raw.media);
    if (own(graph.media, media.id) && stable(graph.media[media.id]) !== stable(media)) {
      throw failure(`介质“${media.id}”已在图中定义，不能用同名不同规格静默替换。`, 'MEDIA_CONFLICT');
    }
    const kind = raw.kind || (media.management ? 'management' : 'data');
    if (!['data', 'management'].includes(kind) || (kind === 'management') !== media.management) {
      throw failure(`链路 kind 必须与介质 ${media.id} 的 management 属性一致，管理连接不能混入数据笼位。`, 'MEDIA_KIND_MISMATCH');
    }
    checkCompatibility(sourceModel, targetModel, media);
    const countMode = raw.countMode === undefined ? 'per-source' : (raw.countMode === 'perSource' ? 'per-source' : raw.countMode);
    if (!['per-source', 'total'].includes(countMode)) throw failure('countMode 只能是 per-source 或 total。', 'INVALID_COUNT_MODE');
    if (countMode === 'per-source') integer(raw.count * source.qty, '链路总数', 1);
    const duplicate = graph.links.find((edge) => {
      const samePair = (edge.source === source.id && edge.target === target.id) || (edge.source === target.id && edge.target === source.id);
      return samePair && (edge.mediaId === media.id || (graph.media[edge.mediaId] && sameMediaDefinition(graph.media[edge.mediaId], media)));
    });
    if (duplicate) throw failure(`节点 ${source.id} 与 ${target.id} 之间已存在相同介质 ${media.id} 的连接“${duplicate.id}”，拒绝重复计数。`, 'DUPLICATE_LINK');
    const records = Object.fromEntries(graph.links.map((link) => [link.id, true]));
    const linkId = id(raw.id || nextId(records, 'link'), '链路 id');
    if (graph.links.some((link) => link.id === linkId)) throw failure(`链路 id“${linkId}”已存在。`, 'DUPLICATE_LINK');
    const link = {
      id: linkId,
      source: source.id,
      target: target.id,
      count: raw.count,
      mediaId: media.id,
      countMode,
      cable: selectCable(media, raw.cable),
      kind
    };
    ['label', 'description'].forEach((key) => { if (raw[key] !== undefined) link[key] = text(raw[key], `链路 ${linkId} 的 ${key}`); });
    const hadMedia = own(graph.media, media.id);
    graph.media[media.id] = media;
    graph.links.push(link);
    const validation = validateGraph(graph);
    if (!validation.valid) {
      graph.links.pop();
      if (!hadMedia) delete graph.media[media.id];
      const error = failure(validation.errors.join('\n'), 'INVALID_LINK', validation.errors);
      error.errors = validation.errors;
      throw error;
    }
    return link;
  }

  function normalizeGraph(input) {
    let supplied = input;
    if (typeof supplied === 'string') {
      try { supplied = JSON.parse(supplied); }
      catch (error) { throw failure(`导入 JSON 无法解析：${error.message}`, 'INVALID_JSON'); }
    }
    if (!isObject(supplied)) throw failure('导入拓扑必须是 JSON 对象或 {graph} 包装对象。', 'INVALID_GRAPH');
    const raw = clone(supplied, 'graphInput');
    const source = raw.graph !== undefined ? raw.graph : raw;
    if (!isObject(source)) throw failure('wrapper.graph 必须是 JSON 对象。', 'INVALID_GRAPH');
    checkFields(source, GRAPH_FIELDS, 'graph');
    if (source.schema !== undefined && source.schema !== SCHEMA) throw failure(`拓扑 schema 必须是 ${SCHEMA}。`, 'INVALID_SCHEMA');
    if (source.mode !== undefined && source.mode !== 'custom') throw failure('自定义拓扑 mode 必须是 custom。', 'INVALID_MODE');
    if (source.custom !== undefined && source.custom !== true) throw failure('自定义拓扑 custom 必须为 true。', 'INVALID_MODE');
    if (!Array.isArray(source.nodes) || !Array.isArray(source.links)) throw failure('拓扑必须包含 nodes 与 links 数组。', 'INVALID_GRAPH');
    if (source.models !== undefined && !isObject(source.models)) throw failure('graph.models 必须是按型号 ID 索引的对象。', 'INVALID_MODELS');
    if (source.media !== undefined && !isObject(source.media)) throw failure('graph.media 必须是按介质 ID 索引的对象。', 'INVALID_MEDIA');
    if (source.sourceInput !== undefined && !isObject(source.sourceInput)) throw failure('graph.sourceInput 必须是 JSON 对象。', 'INVALID_INPUT');
    const graph = {
      schema: SCHEMA,
      mode: 'custom',
      sourceInput: clone(source.sourceInput || {}, 'graph.sourceInput'),
      projectName: text(source.projectName, 'graph.projectName', '自定义网络拓扑'),
      nodes: [],
      links: [],
      models: {},
      media: {},
      custom: true
    };

    Object.entries(source.models || {}).forEach(([key, spec]) => {
      if (id(key, 'models key') !== key) throw failure(`models key“${key}”非法。`, 'INVALID_ID');
      if (!isObject(spec)) throw failure(`型号 ${key} 的定义不完整。`, 'INCOMPLETE_MODEL');
      if (spec.id !== undefined && spec.id !== key) throw failure(`型号 key“${key}”与定义 id“${spec.id}”不一致。`, 'MODEL_ID_MISMATCH');
      const model = normalizeModel(Object.assign({}, spec, { id: key }), { allowReplace: true, origin: spec.catalog === true ? 'catalog' : 'custom' });
      graph.models[key] = model;
    });
    Object.entries(source.media || {}).forEach(([key, spec]) => {
      if (id(key, 'media key') !== key) throw failure(`media key“${key}”非法。`, 'INVALID_ID');
      if (!isObject(spec)) throw failure(`介质 ${key} 的定义不完整。`, 'INCOMPLETE_MEDIA');
      if (spec.id !== undefined && spec.id !== key) throw failure(`介质 key“${key}”与定义 id“${spec.id}”不一致。`, 'MEDIA_ID_MISMATCH');
      graph.media[key] = normalizeMedia(Object.assign({}, spec, { id: key }), { origin: spec.catalog === true ? 'catalog' : 'custom' });
    });

    source.nodes.forEach((entry, index) => {
      if (!isObject(entry)) throw failure(`nodes[${index}] 必须是对象。`, 'INVALID_NODE');
      checkFields(entry, NODE_FIELDS, `nodes[${index}]`);
      let model;
      if (typeof entry.model === 'string') {
        if (!own(graph.models, entry.model)) {
          if (!catalogEntry('device', entry.model)) throw failure(`节点 ${entry.id || index + 1} 引用了不完整或缺失的模型“${entry.model}”。`, 'MISSING_MODEL');
          graph.models[entry.model] = normalizeModel(entry.model);
        }
        model = graph.models[entry.model];
      } else if (isObject(entry.model)) {
        model = normalizeModel(entry.model);
        if (own(graph.models, model.id) && stable(graph.models[model.id]) !== stable(model)) throw failure(`节点 ${entry.id || index + 1} 的模型 ${model.id} 与 models 定义冲突。`, 'MODEL_CONFLICT');
        graph.models[model.id] = model;
      } else throw failure(`nodes[${index}].model 必须是完整模型或模型 ID。`, 'MISSING_MODEL');
      const nodeId = id(entry.id || `node-${index + 1}`, `nodes[${index}].id`);
      if (graph.nodes.some((node) => node.id === nodeId)) throw failure(`节点 id“${nodeId}”重复。`, 'DUPLICATE_NODE');
      integer(entry.qty, `节点 ${nodeId} 的 qty`, 1);
      if (entry.kind !== undefined && entry.kind !== model.kind) throw failure(`节点 ${nodeId} 的 kind 与模型 ${model.id} 不一致。`, 'NODE_KIND_MISMATCH');
      const node = {
        id: nodeId,
        label: text(entry.label, `节点 ${nodeId} 的 label`, model.label),
        model: model.id,
        qty: entry.qty,
        x: coordinate(entry.x, `节点 ${nodeId} 的 x`),
        y: coordinate(entry.y, `节点 ${nodeId} 的 y`),
        kind: model.kind
      };
      ['role', 'note', 'description'].forEach((key) => { if (entry[key] !== undefined) node[key] = text(entry[key], `节点 ${nodeId} 的 ${key}`); });
      graph.nodes.push(node);
    });

    source.links.forEach((entry, index) => {
      if (!isObject(entry)) throw failure(`links[${index}] 必须是对象。`, 'INVALID_LINK');
      checkFields(entry, LINK_FIELDS, `links[${index}]`);
      const linkId = id(entry.id || `link-${index + 1}`, `links[${index}].id`);
      if (graph.links.some((link) => link.id === linkId)) throw failure(`链路 id“${linkId}”重复。`, 'DUPLICATE_LINK');
      const sourceNode = graph.nodes.find((node) => node.id === entry.source);
      const targetNode = graph.nodes.find((node) => node.id === entry.target);
      if (!sourceNode || !targetNode) throw failure(`链路 ${linkId} 的 source/target 必须是现有节点。`, 'MISSING_ENDPOINT');
      if (sourceNode.id === targetNode.id) throw failure(`链路 ${linkId} 禁止自环。`, 'SELF_LINK');
      integer(entry.count, `链路 ${linkId} 的 count/per-source`, 1);
      let media;
      const mediaInput = entry.mediaId !== undefined ? entry.mediaId : entry.media;
      if (entry.mediaId !== undefined && entry.media !== undefined && entry.mediaId !== entry.media) throw failure(`链路 ${linkId} 同时提供冲突的 mediaId/media。`, 'MEDIA_CONFLICT');
      if (typeof mediaInput === 'string') {
        if (!own(graph.media, mediaInput)) {
          if (!catalogEntry('media', mediaInput)) throw failure(`链路 ${linkId} 引用了缺失介质“${mediaInput}”。`, 'MISSING_MEDIA');
          graph.media[mediaInput] = normalizeMedia(mediaInput);
        }
        media = graph.media[mediaInput];
      } else if (isObject(mediaInput)) {
        media = normalizeMedia(mediaInput, { generatedId: mediaInput.id ? undefined : nextId(graph.media, 'custom-media') });
        if (own(graph.media, media.id) && stable(graph.media[media.id]) !== stable(media)) throw failure(`链路 ${linkId} 的介质 ${media.id} 与 media 定义冲突。`, 'MEDIA_CONFLICT');
        graph.media[media.id] = media;
      } else throw failure(`链路 ${linkId} 缺少介质。`, 'MISSING_MEDIA');
      const countMode = entry.countMode === undefined ? 'per-source' : (entry.countMode === 'perSource' ? 'per-source' : entry.countMode);
      if (!['per-source', 'total'].includes(countMode)) throw failure(`链路 ${linkId} 的 countMode 只能是 per-source 或 total。`, 'INVALID_COUNT_MODE');
      if (countMode === 'per-source') integer(entry.count * sourceNode.qty, `链路 ${linkId} 的链路总数`, 1);
      const kind = entry.kind || (media.management ? 'management' : 'data');
      if (!['data', 'management'].includes(kind) || (kind === 'management') !== media.management) throw failure(`链路 ${linkId} 的 kind 与介质 ${media.id} 不一致。`, 'MEDIA_KIND_MISMATCH');
      checkCompatibility(graph.models[sourceNode.model], graph.models[targetNode.model], media);
      const duplicate = graph.links.find((edge) => {
        const samePair = (edge.source === sourceNode.id && edge.target === targetNode.id) || (edge.source === targetNode.id && edge.target === sourceNode.id);
        return samePair && (edge.mediaId === media.id || sameMediaDefinition(graph.media[edge.mediaId], media));
      });
      if (duplicate) throw failure(`链路 ${linkId} 与 ${duplicate.id} 是同一对设备/媒介的重复连接。`, 'DUPLICATE_LINK');
      const link = {
        id: linkId,
        source: sourceNode.id,
        target: targetNode.id,
        count: entry.count,
        mediaId: media.id,
        countMode,
        cable: selectCable(media, entry.cable),
        kind
      };
      ['label', 'description'].forEach((key) => { if (entry[key] !== undefined) link[key] = text(entry[key], `链路 ${linkId} 的 ${key}`); });
      graph.links.push(link);
    });
    return graph;
  }

  function safeProduct(a, b, field) { return integer(a * b, field, 0); }

  function linkDetails(graph, link) {
    const sourceNode = graph.nodes.find((node) => node.id === link.source);
    const targetNode = graph.nodes.find((node) => node.id === link.target);
    const sourceModel = graph.models[sourceNode.model];
    const targetModel = graph.models[targetNode.model];
    const media = graph.media[link.mediaId];
    const linkTotal = link.countMode === 'total' ? link.count : safeProduct(link.count, sourceNode.qty, `链路 ${link.id} 的 linkTotal`);
    function end(side, node, model) {
      const endpoint = endpointSpec(media, side, model);
      const perUnitLinks = side === 'source' && link.countMode === 'per-source' ? link.count : linkTotal / node.qty;
      const cagesPerUnit = link.kind === 'management' ? 0 : Math.ceil(perUnitLinks * endpoint.cagesPerLink);
      const managementPerUnit = link.kind === 'management' ? Math.ceil(perUnitLinks) : 0;
      const modulesPerUnit = link.kind === 'management' || endpoint.moduleRatio === 0 ? 0 : Math.ceil(perUnitLinks / endpoint.linksPerModule);
      return {
        nodeId: node.id,
        model: model.id,
        qty: node.qty,
        perUnitLinks,
        cagesPerUnit,
        cages: safeProduct(cagesPerUnit, node.qty, `链路 ${link.id} 的笼位数`),
        managementPerUnit,
        modulesPerUnit,
        modules: safeProduct(modulesPerUnit, node.qty, `链路 ${link.id} 的模块数`),
        endpoint
      };
    }
    return {
      id: link.id,
      mediaId: media.id,
      media,
      kind: link.kind,
      countMode: link.countMode,
      count: link.count,
      cable: link.cable,
      linkTotal,
      source: end('source', sourceNode, sourceModel),
      target: end('target', targetNode, targetModel)
    };
  }

  function managementRequirement(model) {
    const required = model.management.required;
    if (required === true) return model.management.count || 1;
    if (Number.isSafeInteger(required)) return required;
    return 0;
  }

  function validateNormalized(graph) {
    const errors = [];
    const warnings = [];
    const links = [];
    const budgets = graph.nodes.map((node) => {
      const model = graph.models[node.model];
      return {
        nodeId: node.id,
        label: node.label,
        model: model.id,
        kind: model.kind,
        qty: node.qty,
        dataUsed: 0,
        dataCapacity: model.data.count,
        dataText: model.data.text,
        interface: model.data.interface,
        managementUsed: 0,
        managementCapacity: model.management.count,
        managementText: model.management.text,
        dataOver: 0,
        managementOver: 0,
        modules: 0
      };
    });
    graph.links.forEach((link) => {
      let detail;
      try { detail = linkDetails(graph, link); }
      catch (error) { errors.push(error.message); return; }
      links.push(detail);
      [detail.source, detail.target].forEach((end) => {
        const budget = budgets.find((entry) => entry.nodeId === end.nodeId);
        budget.dataUsed += end.cagesPerUnit;
        budget.managementUsed += end.managementPerUnit;
        budget.modules += end.modules;
      });
    });
    budgets.forEach((budget) => {
      budget.dataOver = Math.max(0, budget.dataUsed - budget.dataCapacity);
      budget.managementOver = Math.max(0, budget.managementUsed - budget.managementCapacity);
      if (budget.dataOver > 0) {
        errors.push(`节点 ${budget.label}（型号 ${budget.model}）：每台数据笼位需求 ${budget.dataUsed} > 上限 ${budget.dataCapacity}，超出 ${budget.dataOver} 个笼位。`);
      }
      if (budget.managementOver > 0) {
        errors.push(`节点 ${budget.label}（型号 ${budget.model}）：每台管理口需求 ${budget.managementUsed} > 上限 ${budget.managementCapacity}，超出 ${budget.managementOver} 个管理口。`);
      }
      const model = graph.models[budget.model];
      const required = managementRequirement(model);
      if (required > 0 && budget.managementUsed < required) {
        warnings.push(`型号 ${budget.model} 声明每台需要 ${required} 个管理连接，当前每台仅连接 ${budget.managementUsed} 个；无外接管理时请确认带内管理/本地管理方案。`);
      }
    });
    return { valid: errors.length === 0, errors, warnings, budgets, links };
  }

  function validateGraph(graph) {
    let normalized;
    try { normalized = normalizeGraph(graph); }
    catch (error) { return { valid: false, errors: [error.message], warnings: [], budgets: [], links: [] }; }
    const result = validateNormalized(normalized);
    result.graph = normalized;
    return result;
  }

  function isWifiEndpoint(node, model) {
    const declared = model.endpointType || model.accessType || node.role;
    return model.wireless === true || (typeof declared === 'string' && ['wifi', 'wi-fi', 'wireless', 'wlan', 'ap', 'access-point'].includes(declared.toLowerCase()));
  }

  function formatNumber(value) {
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
  }

  function makeItem(category, model, description, qty, unit, basis, tag, typeKey, en) {
    return { category, model, description, qty, unit, basis, tag, manualKey: '', itemUid: '', en, typeKey };
  }

  function addBomWarnings(graph, options, warnings) {
    if (options.includeCabling === false) return;
    graph.links.forEach((link) => {
      if (!graph.media[link.mediaId].cables.length) warnings.push(`链路 ${link.id} 的介质 ${link.mediaId} 未声明 cables；BOM 未生成该行线缆，请补充实际线缆描述。`);
    });
  }

  function buildBom(inputGraph, options) {
    const graph = normalizeGraph(inputGraph);
    const suppliedOptions = options === undefined ? {} : clone(options, 'options');
    if (!isObject(suppliedOptions)) throw failure('buildBom options 必须是 JSON 对象。', 'INVALID_OPTIONS');
    const source = graph.sourceInput || {};
    const includeOptics = suppliedOptions.includeOptics !== undefined ? suppliedOptions.includeOptics !== false : source.includeOptics !== false;
    const includeCabling = suppliedOptions.includeCabling !== undefined ? suppliedOptions.includeCabling !== false : source.includeCabling !== false;
    const projectName = suppliedOptions.projectName || graph.projectName;
    const input = Object.assign({}, source, suppliedOptions, { projectName, includeOptics, includeCabling });
    let validation = validateNormalized(graph);
    if (!validation.valid) {
      const error = failure(`自定义拓扑非法，无法生成 BOM：\n${validation.errors.join('\n')}`, 'INVALID_GRAPH', validation.errors);
      error.errors = validation.errors;
      error.validation = validation;
      throw error;
    }
    const warnings = validation.warnings.slice();
    addBomWarnings(graph, { includeCabling }, warnings);
    validation = Object.assign({}, validation, { warnings, errors: [] });

    const switchCount = graph.nodes.filter((node) => graph.models[node.model].kind === 'switch').reduce((sum, node) => sum + node.qty, 0);
    const serverQty = graph.nodes.filter((node) => graph.models[node.model].kind === 'server').reduce((sum, node) => sum + node.qty, 0);
    const endpointServers = graph.nodes.filter((node) => graph.models[node.model].kind === 'endpoint' && !isWifiEndpoint(node, graph.models[node.model])).reduce((sum, node) => sum + node.qty, 0);
    const totalLinks = validation.links.filter((detail) => detail.kind === 'data').reduce((sum, detail) => sum + detail.linkTotal, 0);
    const requiredOptics = validation.links.reduce((sum, detail) => sum + detail.source.modules + detail.target.modules, 0);
    const items = [];

    // Device lines aggregate only by the resolved model id and full stored model spec.
    const devices = new Map();
    graph.nodes.forEach((node) => {
      const model = graph.models[node.model];
      if (!devices.has(model.id)) devices.set(model.id, { model, qty: 0, nodes: [] });
      const record = devices.get(model.id);
      record.qty += node.qty;
      record.nodes.push(node);
    });
    devices.forEach(({ model, qty, nodes }) => {
      const category = model.kind === 'switch' ? 'N1' : 'S1';
      const endpointServer = model.kind === 'endpoint' && nodes.some((node) => !isWifiEndpoint(node, model));
      const typeKey = model.kind === 'switch' ? 'switch' : (model.kind === 'server' || endpointServer ? 'server' : 'endpoint');
      const description = model.description || `${model.data.text}；${model.management.text}`;
      const basis = nodes.map((node) => `${node.label}[${node.id}] = ${node.qty} 台`).join('；');
      const item = makeItem(category, model.label, description, qty, '台', basis, 'manual', typeKey, {
        model: model.modelEn || model.labelEn || model.label,
        description: model.descriptionEn || description,
        basis: nodes.map((node) => `${node.id} = ${node.qty}`).join('; '),
        unit: 'units'
      });
      item.manualKey = `device:${model.id}`;
      item.modelId = model.id;
      item.vendor = model.vendor || null;
      item.family = model.family || model.area || null;
      items.push(item);
      const powerCords = model.powerCords * qty;
      if (powerCords > 0) {
        const power = makeItem('N4', model.powerCordLabel || `${model.label} 电源线`, model.powerCordDescription || `按型号 ${model.id} 声明的 ${model.powerCords} 根/台`, powerCords, '条', `${powerCords} = ${model.powerCords} 根/台 × ${qty} 台`, 'derived', 'power', {
          model: model.powerCordLabelEn || `${model.modelEn || model.label} Power Cord`,
          description: model.powerCordDescriptionEn || `${model.powerCords} cords per ${model.id}`,
          basis: `${model.powerCords} × ${qty}`, unit: 'cords'
        });
        power.manualKey = `power:${model.id}`;
        power.modelId = model.id;
        items.push(power);
      }
    });

    if (includeOptics) {
      const optics = new Map();
      validation.links.forEach((detail) => {
        [['source', detail.source], ['target', detail.target]].forEach(([side, end]) => {
          if (detail.kind === 'management' || end.modules <= 0) return;
          const endpoint = end.endpoint;
          const identity = {
            mediaId: detail.mediaId,
            deviceModel: end.model,
            module: endpoint.module,
            moduleEn: endpoint.moduleEn,
            speed: endpoint.speed,
            linksPerModule: endpoint.linksPerModule,
            moduleRatio: endpoint.moduleRatio,
            cagesPerLink: endpoint.cagesPerLink,
            interface: endpoint.interface || graph.models[end.model].data.interface,
            family: endpoint.family,
            vendor: endpoint.vendor,
            partNumber: endpoint.partNumber
          };
          const key = stable(identity);
          if (!optics.has(key)) optics.set(key, { identity, qty: 0, basis: [], nodes: new Set(), description: endpoint.description });
          const optic = optics.get(key);
          optic.qty += end.modules;
          optic.nodes.add(end.nodeId);
          optic.basis.push(`${detail.id}/${side} ${end.nodeId}（${end.model}）：${end.qty} × ceil(${formatNumber(end.perUnitLinks)}/${end.endpoint.linksPerModule}) = ${end.modules}`);
        });
      });
      optics.forEach((optic) => {
        const e = optic.identity;
        const item = makeItem('N2', e.module, optic.description || `${e.speed}G；每模块 ${e.linksPerModule} 条逻辑链路；按每台设备分别向上取整`, optic.qty, '个', optic.basis.join('；'), 'derived', 'optic', {
          model: e.moduleEn,
          description: `Custom topology; independently rounded at every source/target device; ${e.linksPerModule} links per module`,
          basis: optic.basis.join('; '), unit: 'pcs'
        });
        item.mediaId = e.mediaId;
        item.deviceModels = [e.deviceModel];
        item.linksPerModule = e.linksPerModule;
        item.moduleRatio = e.moduleRatio;
        item.family = e.family;
        items.push(item);
      });
    }

    if (includeCabling) {
      const cables = new Map();
      validation.links.forEach((detail) => {
        if (!detail.cable) return;
        const definition = cableDescriptor(detail.media, detail.cable);
        if (!definition) return;
        const perLink = definition.perLink || 0;
        const perEndpoint = definition.perEndpoint || 0;
        const qty = perLink ? safeProduct(detail.linkTotal, perLink, `链路 ${detail.id} 的线缆数`) : safeProduct(safeProduct(detail.linkTotal, 2, `链路 ${detail.id} 的端点数`), perEndpoint, `链路 ${detail.id} 的线缆数`);
        const identity = {
          mediaId: detail.mediaId,
          cable: definition,
          sourceModel: detail.source.model,
          targetModel: detail.target.model,
          kind: detail.kind
        };
        const key = stable(identity);
        if (!cables.has(key)) cables.set(key, { definition, identity, qty: 0, basis: [] });
        const record = cables.get(key);
        record.qty += qty;
        record.basis.push(perLink
          ? `${detail.id}：${detail.linkTotal} 条逻辑链路 × ${perLink}/链路 = ${qty}`
          : `${detail.id}：${detail.linkTotal} 条链路 × 2 端 × ${perEndpoint}/端 = ${qty}`);
      });
      cables.forEach(({ definition, identity, qty, basis }) => {
        const item = makeItem('N3', definition.name, definition.description || `与介质 ${identity.mediaId} 配套；按声明的链路/端点数量计算`, qty, definition.unit, basis.join('；'), 'derived', 'cable', {
          model: definition.nameEn || definition.modelEn || definition.name,
          description: definition.descriptionEn || definition.description || `Declared cable for ${identity.mediaId}`,
          basis: basis.join('; '), unit: definition.unitEn || 'cables'
        });
        item.mediaId = identity.mediaId;
        item.deviceModels = [identity.sourceModel, identity.targetModel];
        item.family = definition.family || graph.media[identity.mediaId].family || null;
        items.push(item);
      });
    }

    const order = new Map(CATEGORIES.map((category, index) => [category.id, index]));
    items.sort((a, b) => order.get(a.category) - order.get(b.category));
    const ordinals = {};
    items.forEach((item) => {
      ordinals[item.category] = (ordinals[item.category] || 0) + 1;
      item.itemUid = `${item.category}-${String(ordinals[item.category]).padStart(3, '0')}`;
      if (!item.manualKey) item.manualKey = `${item.typeKey}:${item.itemUid}`;
    });
    const groups = CATEGORIES.map((category) => Object.assign({}, category, { items: items.filter((item) => item.category === category.id) })).filter((group) => group.items.length);
    const totalOptics = items.filter((item) => item.typeKey === 'optic').reduce((sum, item) => sum + item.qty, 0);

    return {
      valid: true,
      networkType: 'custom',
      input,
      arch: {
        racks: 0,
        gpus: 0,
        planeLabel: 'Custom topology',
        tierLabel: 'Custom',
        computeTierLabel: 'Custom',
        convergedTierLabel: 'Custom',
        su: 0
      },
      compute: { switchCount, leaves: 0, spines: 0, totalLinks, totalOptics, requiredOptics },
      converged: { switchCount: 0, appQty: serverQty, hpsQty: endpointServers },
      oob: { switchCount: 0 },
      bom: { items, groups },
      stats: {
        lines: items.length,
        networkLines: items.length,
        serverLines: 0,
        totalSwitchCount: switchCount,
        totalOptics,
        totalRacks: 0,
        gpus: 0,
        serverCount: serverQty + endpointServers,
        appServers: serverQty,
        hpsServers: endpointServers
      },
      warnings,
      errors: [],
      topology: { schema: SCHEMA, mode: 'custom', graph, validation }
    };
  }

  const api = { createModel, normalizeModel, emptyGraph, addNode, addLink, normalizeGraph, validateGraph, buildBom };
  global.CustomFabric = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
