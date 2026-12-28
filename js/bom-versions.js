/* Persistent immutable design BOM snapshots, separate from rack-layout projects. */
(function (global) {
  'use strict';
  const SCHEMA = 'aolani.bom-version/v1';
  const INDEX = 'aolani.bom-version.index.v1';
  const PREFIX = 'aolani.bom-version.';
  const ACTIVE_KEY = 'aolani.bom-version.active.v1';
  const CLEANUP_KEY = 'aolani.bom-version-cleanup.v1';
  const ORIGIN_LABELS = {
    studio: { short: 'BOM计算', label: 'BOM 计算冻结' },
    'upload-adjust': { short: '上传版本', label: '上传版本 · BOM调整' },
    'upload-bomlist': { short: '上传版本', label: '上传版本 · BOMList' },
    'upload-cloud': { short: '上传版本', label: '上传版本 · 云端BOMList' },
    'third-party': { short: '第三方', label: '第三方导入 BOM' },
    import: { short: '导入快照', label: '导入项目快照' }
  };
  const clone = (value) => JSON.parse(JSON.stringify(value));
  function inferOrigin(name) {
    const text = String(name || '');
    if (/第三方/.test(text)) return 'third-party';
    if (/物料调整|BOM调整/.test(text)) return 'upload-adjust';
    if (/BOMList格式化|BOMList\s*格式化/i.test(text)) return 'upload-bomlist';
    if (/格式化导入|云端.*格式化/.test(text)) return 'upload-cloud';
    if (/导入|源快照|源版本/.test(text)) return 'import';
    return 'studio';
  }
  function normalizeOrigin(origin, name) {
    return Object.prototype.hasOwnProperty.call(ORIGIN_LABELS, origin) ? origin : inferOrigin(name);
  }
  function originMeta(origin, name) {
    const code = normalizeOrigin(origin, name);
    return Object.assign({ origin: code }, ORIGIN_LABELS[code]);
  }
  function originLabel(versionOrMeta) {
    if (!versionOrMeta) return ORIGIN_LABELS.studio.label;
    const meta = originMeta(versionOrMeta.origin, versionOrMeta.name);
    return meta.label;
  }
  function originShort(versionOrMeta) {
    if (!versionOrMeta) return ORIGIN_LABELS.studio.short;
    const meta = originMeta(versionOrMeta.origin, versionOrMeta.name);
    return meta.short;
  }
  function normalizeMeta(version) {
    if (!version || typeof version !== 'object') return version;
    const meta = originMeta(version.origin, version.name);
    return Object.assign({}, version, { origin: meta.origin, originLabel: meta.label });
  }
  function list() {
    try {
      const data = JSON.parse(localStorage.getItem(INDEX) || '{"versions":[]}');
      if (!Array.isArray(data.versions)) data.versions = [];
      data.versions = data.versions.map(normalizeMeta);
      return data;
    } catch (error) { return { versions: [] }; }
  }
  function read(id) {
    const raw = localStorage.getItem(PREFIX + id);
    if (!raw) throw new Error('无效的 BOM 版本或已经不存在');
    const data = JSON.parse(raw);
    if (data.schema !== SCHEMA || !data.result?.valid || !data.id) throw new Error('BOM 版本数据结构不可接受');
    return normalizeMeta(data);
  }
  function fingerprint(versionOrResult) {
    const result = versionOrResult.result || versionOrResult;
    return JSON.stringify({
      networkType: versionOrResult.profile || result.networkType,
      input: versionOrResult.input || result.input,
      overrides: versionOrResult.overrides || result.architectureOverrides || {},
      adjustment: result.adjustmentSignature || '',
      specialMaterials: result.specialMaterials || [],
      bomOverrides: result.bomOverrides || versionOrResult.bomOverrides || null
    });
  }
  function uniqueName(base, existingNames) {
    let candidate = global.ProjectStore ? global.ProjectStore.safeName(base) : String(base || 'GB300 Project').trim().slice(0, 100);
    if (!candidate) candidate = 'GB300 Project';
    if (!existingNames.has(candidate)) return candidate;
    let index = 2;
    while (true) {
      const suffix = `（${index}）`;
      const head = candidate.slice(0, Math.max(1, 100 - suffix.length));
      const next = `${head}${suffix}`;
      if (!existingNames.has(next)) return next;
      index += 1;
    }
  }
  function create(result, name, projectId, options = {}) {
    if (!result || !result.valid || !result.input || !result.bom) throw new Error('当前没有有效的 BOM 可保存');
    const rawName = global.ProjectStore ? global.ProjectStore.safeName(name || result.input.projectName) : String(name || result.input.projectName || 'GB300 Project').trim().slice(0, 100);
    const requestedOrigin = normalizeOrigin(options.origin || inferOrigin(rawName), rawName);
    const fp = fingerprint(result);
    const index = list();
    // Reuse an exact duplicate (same name, same origin, same BOM content) instead of
    // creating a second identical entry. Different content with the same display name
    // receives a unique suffix so the source dropdown never shows duplicate names.
    for (const meta of index.versions) {
      if (meta.name !== rawName) continue;
      if (normalizeOrigin(meta.origin, meta.name) !== requestedOrigin) continue;
      let existing = null;
      try { existing = read(meta.id); } catch (error) { existing = null; }
      if (existing && fingerprint(existing) === fp) return existing;
    }
    const existingNames = new Set(index.versions.map(item => item.name));
    const finalName = uniqueName(rawName, existingNames);
    const id = global.crypto?.randomUUID?.() || `bom-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const now = new Date().toISOString();
    const meta = originMeta(requestedOrigin, finalName);
    const version = {
      schema: SCHEMA, schemaVersion: 1,
      id, name: finalName, projectId: projectId || null,
      status: 'frozen',
      origin: meta.origin,
      originLabel: meta.label,
      originDetail: options.originDetail ? String(options.originDetail) : '',
      createdAt: now,
      generatorRevision: result.revision,
      profile: result.networkType,
      stats: clone(result.stats || {}),
      input: clone(result.input),
      overrides: clone(result.architectureOverrides || {}),
      result: clone(result)
    };
    localStorage.setItem(PREFIX + id, JSON.stringify(version));
    index.versions.unshift({
      id, name: version.name, projectId: version.projectId, status: 'frozen',
      origin: version.origin, originLabel: version.originLabel, originDetail: version.originDetail,
      createdAt: now, generatorRevision: result.revision, profile: result.networkType,
      racks: result.arch.racks, gpus: result.arch.gpus
    });
    localStorage.setItem(INDEX, JSON.stringify(index));
    return version;
  }
  function get(id) { return read(id); }
  function rename(id, name) {
    const data = read(id);
    data.name = global.ProjectStore.safeName(name);
    delete data.originLabel;
    const normalized = normalizeMeta(data);
    localStorage.setItem(PREFIX + id, JSON.stringify(normalized));
    const index = list();
    const meta = index.versions.find((v) => v.id === id);
    if (meta) meta.name = normalized.name;
    localStorage.setItem(INDEX, JSON.stringify(index));
  }
  function remove(id) {
    try {
      if (!id) return false;
      localStorage.removeItem(PREFIX + id);
      const index = list();
      index.versions = (index.versions || []).filter((v) => v.id !== id);
      localStorage.setItem(INDEX, JSON.stringify(index));
      try {
        if (localStorage.getItem(ACTIVE_KEY) === id && typeof localStorage.removeItem === 'function') localStorage.removeItem(ACTIVE_KEY);
      } catch (error) { /* active key cleanup best-effort */ }
      return true;
    } catch (error) { return false; }
  }
  function clearAll() {
    let removed = 0;
    try {
      if (!global.localStorage) return 0;
      const keys = [];
      for (let i = 0; i < global.localStorage.length; i += 1) {
        const key = global.localStorage.key(i);
        if (key && key.startsWith(PREFIX)) keys.push(key);
      }
      for (const key of keys) {
        if (typeof global.localStorage.removeItem === 'function') {
          global.localStorage.removeItem(key);
          removed += 1;
        }
      }
      return removed;
    } catch (error) { return 0; }
  }
  // One-time cleanup for old local BOM snapshots saved before v39. This clears the
  // previous messy local version list once per browser profile, leaving current
  // BOM Studio live calculation intact; saved projects fall back to an import snapshot.
  function cleanupLegacyLocalVersions() {
    try {
      if (!global.localStorage) return 0;
      if (global.localStorage.getItem(CLEANUP_KEY) === 'v1') return 0;
      const removed = clearAll();
      global.localStorage.setItem(CLEANUP_KEY, 'v1');
      return removed;
    } catch (error) { return 0; }
  }
  if (typeof window !== 'undefined' && global.localStorage) cleanupLegacyLocalVersions();
  global.BomVersions = {
    SCHEMA, INDEX, PREFIX, ACTIVE_KEY, CLEANUP_KEY, ORIGIN_LABELS,
    list, read, get, create, rename, remove, clearAll, cleanupLegacyLocalVersions,
    fingerprint, inferOrigin, originLabel, originShort
  };
})(typeof window !== 'undefined' ? window : globalThis);
