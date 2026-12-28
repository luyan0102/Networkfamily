/* Persistent offline project snapshots. No server, auth or cross-tab live sync assumptions. */
(function (global) {
  'use strict';

  const SCHEMA = 'aolani.bom-rack-project/v1';
  const INDEX = 'aolani.bom-rack-project.index.v1';
  const PREFIX = 'aolani.bom-rack-project.';
  const VERSION_PREFIX = 'aolani.bom-rack-project-version.';
  const VERSION_SCHEMA = 'aolani.project-version/v1';
  const MAX_NAME = 100;

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function safeName(value) { return String(value || 'GB300 Project').trim().slice(0, MAX_NAME) || 'GB300 Project'; }
  function memoryRead() { return global.localStorage; }
  function bytesToBase64(bytes) {
    if (typeof global.btoa === 'function') {
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      return global.btoa(binary);
    }
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    throw new Error('当前环境不支持版本快照编码');
  }
  function base64ToBytes(text) {
    if (typeof global.atob === 'function') {
      const binary = global.atob(text);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(text, 'base64'));
    throw new Error('当前环境不支持版本快照解码');
  }
  function encodeSnapshot(project) {
    const json = JSON.stringify(project);
    if (global.fflate && typeof global.fflate.gzipSync === 'function' && typeof global.fflate.strToU8 === 'function') {
      const gz = global.fflate.gzipSync(global.fflate.strToU8(json), { level: 6 });
      return { encoding: 'gzip-base64', data: bytesToBase64(gz) };
    }
    return { project };
  }
  function decodeSnapshot(raw) {
    const snapshot = JSON.parse(raw);
    if (snapshot.schema !== VERSION_SCHEMA) throw new Error('项目历史版本数据结构不可接受');
    let project = snapshot.project;
    if (snapshot.encoding === 'gzip-base64' && snapshot.data) {
      if (!global.fflate || typeof global.fflate.gunzipSync !== 'function') throw new Error('压缩版本快照组件尚未加载');
      const json = global.fflate.strFromU8(global.fflate.gunzipSync(base64ToBytes(snapshot.data)));
      project = JSON.parse(json);
    }
    if (!project) throw new Error('项目历史版本快照为空');
    return { snapshot, project };
  }
  function newId() {
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    return `project-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  }
  function list() {
    try {
      const data = JSON.parse(memoryRead().getItem(INDEX) || '{"records":[]}');
      return Array.isArray(data.records) ? data : { records: [] };
    } catch (error) {
      return { records: [], storageError: error.message };
    }
  }
  function writeIndex(index) {
    index.records.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    memoryRead().setItem(INDEX, JSON.stringify({ schemaVersion: 1, records: index.records }));
  }
  function read(id) {
    if (!id || !/^[a-zA-Z0-9-]+$/.test(id)) throw new Error('项目 ID 无效');
    const raw = memoryRead().getItem(PREFIX + id);
    if (!raw) return null;
    const project = JSON.parse(raw);
    if (project.schema !== SCHEMA) throw new Error('项目结构版本不兼容');
    if (!project.source || !project.layout) throw new Error('项目缺少网络 BOM 或机柜布局');
    if (!project.sourceBomId || !project.dataHall?.identity?.hallId) throw new Error('该项目缺少可验证的源 BOM 版本或 Data Hall；请先补全输入');
    return project;
  }
  // Content fingerprint of the frozen network source, not just its display numbers.
  function sourceFingerprint(result) {
    if (!result) return '';
    const pick = result.networkType + '|' + result.revision + '|' + JSON.stringify(result.input || {}) + '|' +
      JSON.stringify(result.architectureOverrides || {}) + '|' + JSON.stringify(result.architectureAuto || {}) + '|' +
      (result.adjustmentSignature || '') + '|' + JSON.stringify(result.specialMaterials || []) + '|' + JSON.stringify(result.bomOverrides || null);
    let hash = 0;
    for (let i = 0; i < pick.length; i++) { hash = ((hash << 5) - hash + pick.charCodeAt(i)) | 0; }
    return `${result.networkType}:${result.revision}:${(hash >>> 0).toString(16)}`;
  }

  function create({ result, layout, name, id, rootMetadata = {} }) {
    if (!result || !result.valid) throw new Error('当前没有有效的 BOM revision');
    if (!layout || !layout.schema) throw new Error('还没有有效的机柜布局');
    const isB300Layout = result.input && result.input.platform === 'b300';
    const status = isB300Layout && global.B300Planning ? global.B300Planning.validate(layout) : global.LayoutModel ? global.LayoutModel.validate(layout) : layout.status;
    if (!status.valid) throw new Error('机柜布局校验未通过，请先修正错误并保存。');
    // The layout must be generated from this exact source, not another network or revision.
    const sourceType = result.networkType || (result.arch && result.arch.plane === 'ib' ? 'ib' : 'roce');
    const layoutType = layout.backbone?.networkType || (layout.input && layout.input.networkType) || '';
    if (layoutType && layoutType !== sourceType) throw new Error(`源 BOM 为 ${sourceType}，布局来自 ${layoutType}；不能混用网络方案。`);
    if (isB300Layout && Number(layout.backbone.nodes) !== Number(result.arch.servers)) {
      throw new Error(`源 BOM ${result.arch.servers} 个 HGX 节点与布局骨干 ${layout.backbone.nodes} 个不一致。`);
    }
    if (!isB300Layout && layout.backbone && Number(layout.backbone.racks) !== Number(result.arch.racks)) {
      throw new Error(`源 BOM ${result.arch.racks} 柜与布局骨干 ${layout.backbone.racks} 柜不一致。`);
    }
    if (layout.sourceBomId && rootMetadata.sourceBomId && layout.sourceBomId !== rootMetadata.sourceBomId) {
      throw new Error('布局绑定的源 BOM 版本与当前选择不一致，请重新生成或显式换源。');
    }
    const expectedInputKey = JSON.stringify({
      type: sourceType,
      input: result.input,
      overrides: result.architectureOverrides || {},
      adjustment: result.adjustmentSignature || '',
      specialMaterials: result.specialMaterials || [],
      bomOverrides: result.bomOverrides || null
    });
    if (layout.inputKey && layout.inputKey !== expectedInputKey) {
      throw new Error('布局的输入指纹与冻结源不一致，请按当前冻结源重新生成。');
    }
    const hall = rootMetadata.hall;
    if (hall) {
      const normalized = global.DataHall ? global.DataHall.normalize(hall) : null;
      if (normalized && !normalized.valid) throw new Error('Data Hall 未通过证据/结构校验：' + normalized.errors.join('；'));
    }
    const now = new Date().toISOString();
    const previous = id ? read(id) : null;
    const project = {
      schema: SCHEMA,
      id: previous ? previous.id : newId(),
      name: safeName(name || (previous && previous.name) || result.input.projectName),
      createdAt: previous ? previous.createdAt : now,
      updatedAt: now,
      networkType: result.networkType,
      category: 'project-start', stage: 'planning-design', workspace: 'rack-layout',
      sourceBomId: rootMetadata.sourceBomId || null,
      dataHall: rootMetadata.hall || null,
      source: {
        result: clone(result),
        revision: result.revision,
        fingerprint: sourceFingerprint(result),
        profile: result.networkType,
        input: clone(result.input),
        overrides: clone(result.architectureOverrides || {}),
        architectureAuto: clone(result.architectureAuto || {}),
        presentationSession: global.ArchitectureSync && global.ArchitectureSync.PRESENTATION_SESSION
      },
      layout: clone(layout),
      summary: {
        gpuRacks: layout.backbone ? layout.backbone.racks : result.arch.racks,
        totalRacks: layout.racks.length,
        revision: result.revision,
        valid: status.valid,
        powerMw: status.stats && status.stats.powerMw,
        roomName: layout.settings.roomName
      },
      changeLog: [...(previous?.changeLog || []), { revision: result.revision, at: now, type: previous ? 'revise' : 'create', layoutValid: status.valid }].slice(-100)
    };
    // Every save creates a new immutable project version snapshot; previous versions stay loadable.
    let history = Array.isArray(previous?.versionHistory) ? clone(previous.versionHistory) : [];
    if (previous && !previous.versionNo) {
      const legacyId = `${project.id}-v1`;
      const legacySnapshot = Object.assign({}, clone(previous), { versionNo: 1, versionId: legacyId, versionHistory: [] });
      if (!memoryRead().getItem(VERSION_PREFIX + legacyId)) {
        const encoded = encodeSnapshot(legacySnapshot);
        memoryRead().setItem(VERSION_PREFIX + legacyId, JSON.stringify(Object.assign({
          schema: VERSION_SCHEMA, projectId: project.id, versionNo: 1, versionId: legacyId,
          savedAt: previous.updatedAt || now
        }, encoded)));
      }
      history = [{ versionNo: 1, versionId: legacyId, savedAt: previous.updatedAt || now, name: previous.name, sourceBomId: previous.sourceBomId || null, revision: previous.source?.revision }];
    }
    const nextVersionNo = previous ? (Number(previous.versionNo) || history.length || 1) + 1 : 1;
    const versionId = `${project.id}-v${nextVersionNo}`;
    project.versionNo = nextVersionNo;
    project.versionId = versionId;
    history = [...history.filter(item => item.versionNo !== nextVersionNo), {
      versionNo: nextVersionNo, versionId, savedAt: now, name: project.name,
      sourceBomId: project.sourceBomId || null, revision: project.source?.revision,
      totalRacks: project.summary?.totalRacks, networkType: project.networkType
    }];
    project.versionHistory = history;
    memoryRead().setItem(PREFIX + project.id, JSON.stringify(project));
    const versionPayload = Object.assign({}, project, { versionHistory: history });
    const encoded = encodeSnapshot(versionPayload);
    memoryRead().setItem(VERSION_PREFIX + versionId, JSON.stringify(Object.assign({
      schema: VERSION_SCHEMA, projectId: project.id, versionNo: nextVersionNo, versionId, savedAt: now
    }, encoded)));
    const index = list();
    const remainder = index.records.filter((r) => r.id !== project.id);
    const record = {
      id: project.id, name: project.name, updatedAt: now, createdAt: project.createdAt,
      networkType: project.networkType, versionNo: nextVersionNo, versionCount: history.length, ...project.summary
    };
    index.records = [record, ...remainder];
    writeIndex(index);
    return project;
  }
  function load(id) { return read(id); }

  function versionHistory(projectId) {
    try {
      const current = read(projectId);
      if (Array.isArray(current.versionHistory) && current.versionHistory.length) return clone(current.versionHistory);
      return current.versionId ? [{ versionNo: current.versionNo || 1, versionId: current.versionId, savedAt: current.updatedAt, name: current.name, sourceBomId: current.sourceBomId || null }] : [];
    } catch (error) { return []; }
  }

  function loadVersion(projectId, versionIdOrNo) {
    const key = String(versionIdOrNo || '');
    if (!projectId || !key) throw new Error('缺少项目或版本编号');
    const current = read(projectId);
    const history = Array.isArray(current.versionHistory) ? current.versionHistory : [];
    const entry = history.find(item => String(item.versionId) === key || String(item.versionNo) === key);
    if (!entry) throw new Error('找不到该项目的指定历史版本');
    const raw = memoryRead().getItem(VERSION_PREFIX + entry.versionId);
    if (raw) {
      const decoded = decodeSnapshot(raw);
      if (String(decoded.snapshot.projectId) !== String(projectId)) throw new Error('项目历史版本数据结构不可接受');
      return decoded.project;
    }
    if (current.versionId === entry.versionId) return current;
    throw new Error('项目历史版本快照不存在或已损坏');
  }

  function exportProject(project) {
    return {
      schema: SCHEMA,
      schemaVersion: 1,
      projectId: project.id,
      projectName: project.name,
      exportedAt: new Date().toISOString(),
      source: project.source,
      sourceBomId: project.sourceBomId,
      sourceVersion: project.sourceVersion,
      dataHall: project.dataHall,
      layout: project.layout,
      changeLog: project.changeLog || []
    };
  }

  global.ProjectStore = { SCHEMA, INDEX, PREFIX, VERSION_PREFIX, VERSION_SCHEMA, list, read, create, load, versionHistory, loadVersion, exportProject, safeName, sourceFingerprint };
})(typeof window !== 'undefined' ? window : globalThis);
