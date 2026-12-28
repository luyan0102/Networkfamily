(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.ProjectConnectionModel = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const text = (value) => String(value ?? '').trim();
  const emptyDocument = () => ({ devices: [], ports: [], links: [] });

  function persistentId(prefix) {
    const uuid = globalThis.crypto?.randomUUID?.();
    const suffix = uuid || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    return `${prefix}-${suffix}`;
  }

  function laneValue(value, port) {
    if (value === '' || value === null || value === undefined) return null;
    const lane = Number(value);
    const count = Number(port?.breakout_lanes || 1);
    if (!Number.isInteger(lane) || lane < 1 || lane > count) {
      throw new Error(`lane 必须为 1-${count} 的整数，整口连接请留空`);
    }
    return lane;
  }

  function normalizeDocument(input) {
    const source = input && typeof input === 'object' ? input : {};
    const document = {
      devices: (Array.isArray(source.devices) ? source.devices : []).map((item) => ({
        id: text(item.id) || persistentId('device'),
        kind: text(item.kind), name: text(item.name), model: text(item.model) || null,
        rack_code: text(item.rack_code) || null, source_ref: text(item.source_ref) || null,
        notes: text(item.notes) || null,
        site_added: item.site_added === undefined || item.site_added === null
          ? (item.source_ref === 'site-added' ? undefined : false)
          : Boolean(item.site_added)
      })),
      ports: [], links: []
    };
    document.ports = (Array.isArray(source.ports) ? source.ports : []).map((item) => {
      const device = document.devices.find((entry) => entry.id === text(item.device_id));
      return {
        id: text(item.id) || persistentId('port'), device_id: text(item.device_id),
        name: text(item.name), role: text(item.role) || (device?.kind === 'server' ? 'nic_port' : 'switch_port'),
        nic_id: text(item.nic_id) || null, speed: text(item.speed) || null,
        breakout_lanes: Math.max(1, Number.parseInt(item.breakout_lanes, 10) || 1)
      };
    });
    document.links = (Array.isArray(source.links) ? source.links : []).map((item) => ({
      id: text(item.id) || persistentId('link'), name: text(item.name), kind: text(item.kind),
      a: normalizeEndpoint(item.a, document), b: normalizeEndpoint(item.b, document),
      media: text(item.media) || null, notes: text(item.notes) || null, source: text(item.source) || null
    }));
    return document;
  }

  const DEVICE_FIELDS = ['kind', 'name', 'model', 'rack_code', 'source_ref', 'notes', 'site_added'];

  function canonicalDevice(device) {
    return normalizeDocument({ devices: [device], ports: [], links: [] }).devices[0];
  }

  function mergePrefillDevices(document, previewDevices) {
    const resultDocument = clone(document && typeof document === 'object' ? document : emptyDocument());
    if (!Array.isArray(resultDocument.devices)) resultDocument.devices = [];
    const byId = new Map(resultDocument.devices.map((device) => [text(device.id), device]));
    const added = [];
    const existing = [];
    const conflicts = [];
    (Array.isArray(previewDevices) ? previewDevices : []).forEach((source, index) => {
      const id = text(source?.id);
      if (!id) {
        conflicts.push({ id: '', index, code: 'missing_deterministic_id', fields: ['id'], message: '源设备缺少确定性 ID，未合并；不完整条目仍保留在预览中' });
        return;
      }
      const incoming = canonicalDevice(source);
      const local = byId.get(id);
      if (!local) {
        resultDocument.devices.push(incoming);
        byId.set(id, incoming);
        added.push(clone(incoming));
        return;
      }
      const canonicalLocal = canonicalDevice(local);
      const fields = DEVICE_FIELDS.filter((field) => JSON.stringify(canonicalLocal[field]) !== JSON.stringify(incoming[field]));
      if (fields.length) {
        conflicts.push({ id, index, code: 'field_mismatch', fields, message: `设备 ${id} 的 ${fields.join('、')} 与 Rack 来源不同，已保留草稿原值`, existing: clone(local), incoming: clone(incoming) });
      } else existing.push(clone(local));
    });
    return { document: resultDocument, added, existing, conflicts };
  }

  function normalizeEndpoint(input, document) {
    const endpoint = input && typeof input === 'object' ? input : {};
    const port = document.ports.find((item) => item.id === text(endpoint.port_id));
    let lane = null;
    try { lane = laneValue(endpoint.lane, port); } catch (error) { lane = endpoint.lane; }
    return { device_id: text(endpoint.device_id), port_id: text(endpoint.port_id), lane };
  }

  function validateDocument(input) {
    const document = normalizeDocument(input);
    const errors = [];
    const add = (path, code, message) => errors.push({ path, code, message });
    const unique = (items, kind) => {
      const seen = new Set();
      items.forEach((item, index) => {
        if (!item.id) add(`${kind}[${index}].id`, 'required', '缺少持久 ID');
        else if (seen.has(item.id)) add(`${kind}[${index}].id`, 'duplicate', `重复 ID: ${item.id}`);
        seen.add(item.id);
      });
    };
    unique(document.devices, 'devices'); unique(document.ports, 'ports'); unique(document.links, 'links');
    document.devices.forEach((device, index) => {
      if (!['switch', 'server'].includes(device.kind)) add(`devices[${index}].kind`, 'kind', '设备类型必须为 switch 或 server');
      if (!device.name) add(`devices[${index}].name`, 'required', '设备名称必填');
    });
    document.ports.forEach((port, index) => {
      const device = document.devices.find((item) => item.id === port.device_id);
      if (!device) add(`ports[${index}].device_id`, 'reference', '端口设备不存在');
      if (!port.name) add(`ports[${index}].name`, 'required', '端口名称必填');
      if (!['switch_port', 'nic_port'].includes(port.role)) add(`ports[${index}].role`, 'role', '未知端口角色');
      if (device && ((port.role === 'switch_port' && device.kind !== 'switch') || (port.role === 'nic_port' && device.kind !== 'server'))) {
        add(`ports[${index}].role`, 'kind_mismatch', '端口角色与设备类型不匹配');
      }
      if (port.role === 'switch_port' && port.nic_id) add(`ports[${index}].nic_id`, 'nic_forbidden', 'nic_id 仅适用于 nic_port');
    });
    const wholePorts = new Map();
    const laneUsage = new Map();
    document.links.forEach((link, index) => {
      const path = `links[${index}]`;
      validateLink(document, link, path, add);
      ['a', 'b'].forEach((side) => {
        const endpoint = link[side];
        const port = document.ports.find((item) => item.id === endpoint.port_id);
        if (!port) return;
        let lane;
        try { lane = laneValue(endpoint.lane, port); } catch (error) { return; }
        const wholeOwner = wholePorts.get(port.id);
        if (lane === null) {
          const laneEntry = [...laneUsage.entries()].find(([key]) => key.startsWith(`${port.id}:`));
          const owner = wholeOwner || laneEntry?.[1];
          if (owner) add(`${path}.${side}.lane`, 'port_conflict', `whole-port conflict with ${owner}`);
          else wholePorts.set(port.id, link.id);
        } else {
          const key = `${port.id}:${lane}`;
          if (wholeOwner) add(`${path}.${side}.lane`, 'port_conflict', `whole-port conflict with ${wholeOwner}`);
          else if (laneUsage.has(key)) add(`${path}.${side}.lane`, 'port_conflict', `lane conflict with ${laneUsage.get(key)}`);
          else laneUsage.set(key, link.id);
        }
      });
    });
    return errors;
  }

  function validateLink(document, link, path, add) {
    if (!['switch_interconnect', 'server_access'].includes(link.kind)) add(`${path}.kind`, 'kind', '未知连线类型');
    if (!link.name) add(`${path}.name`, 'required', '连线名称必填');
    if (link.a.device_id === link.b.device_id) add(path, 'self_link', '连线两端不能是同一设备');
    ['a', 'b'].forEach((side) => {
      const endpoint = link[side];
      const device = document.devices.find((item) => item.id === endpoint.device_id);
      const port = document.ports.find((item) => item.id === endpoint.port_id);
      if (!device) add(`${path}.${side}.device_id`, 'reference', '端点设备不存在');
      if (!port) add(`${path}.${side}.port_id`, 'reference', '端点端口不存在');
      if (device && port && port.device_id !== device.id) add(`${path}.${side}.port_id`, 'mismatch', '端口不属于所选设备');
      try { laneValue(endpoint.lane, port); } catch (error) { add(`${path}.${side}.lane`, 'lane', error.message); }
      const expected = link.kind === 'server_access' ? (side === 'a' ? 'server' : 'switch') : 'switch';
      if (device && device.kind !== expected) add(`${path}.${side}.device_id`, 'kind', `${side.toUpperCase()} 端必须是 ${expected}`);
    });
  }

  const portsForDevice = (document, deviceId, role) => document.ports.filter((port) => port.device_id === String(deviceId) && (!role || port.role === role));
  function nicIds(document, serverId) {
    return [...new Set(portsForDevice(document, serverId, 'nic_port').map((port) => port.nic_id).filter(Boolean))].sort();
  }

  function filterLinks(document, kind, query) {
    const needle = text(query).toLocaleLowerCase();
    return document.links.filter((link) => {
      if (kind && link.kind !== kind) return false;
      if (!needle) return true;
      const ports = [link.a, link.b].map((endpoint) => document.ports.find((port) => port.id === endpoint.port_id)?.name || '');
      const devices = [link.a, link.b].map((endpoint) => document.devices.find((device) => device.id === endpoint.device_id)?.name || '');
      return [link.name, link.media, link.source, link.notes, ...ports, ...devices].join(' ').toLocaleLowerCase().includes(needle);
    });
  }

  function paginate(items, requestedPage, pageSize) {
    const size = Math.max(1, Number(pageSize) || 10);
    const total = items.length;
    const pages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(pages, Math.max(1, Number(requestedPage) || 1));
    const start = (page - 1) * size;
    return { items: items.slice(start, start + size), total, page, pages, start: total ? start + 1 : 0, end: Math.min(start + size, total) };
  }

  function issueRows(payload) {
    const detail = payload?.data?.detail ?? payload?.detail ?? payload;
    let rows = Array.isArray(detail) ? detail : detail?.errors || payload?.errors || [];
    if (!Array.isArray(rows)) rows = rows ? [rows] : [];
    const fallbackMessage = typeof detail === 'string' ? detail : detail?.msg || detail?.message || detail?.error || payload?.message;
    if (!rows.length && fallbackMessage) rows = [{ msg: fallbackMessage }];
    return rows.map((issue, index) => {
      const loc = Array.isArray(issue.loc) ? issue.loc : String(issue.path || issue.loc || '').split('.').filter(Boolean);
      return {
        row: issue.row ?? issue.row_number ?? loc.find((part) => /^\d+$/.test(String(part))) ?? index + 1,
        sheet: issue.sheet || issue.worksheet || '工作表未标注',
        field: issue.field || issue.path || loc.filter((part) => !['body', 'query', 'document', 'document_json'].includes(part)).join('.') || '整行',
        message: issue.msg || issue.message || issue.error || JSON.stringify(issue),
        code: issue.type || issue.code || 'validation_error'
      };
    });
  }

  function revisionParts(response) {
    const revision = response?.revision || response || {};
    return {
      revision,
      document: normalizeDocument(response?.document_json || response?.document || revision.document_json || revision.document),
      lockVersion: response?.lock_version ?? revision.lock_version,
      status: response?.status || revision.status || 'draft',
      notes: response?.notes ?? revision.notes ?? ''
    };
  }

  function jsonDiff(before, after, prefix) {
    const differences = [];
    const walk = (left, right, path) => {
      if (JSON.stringify(left) === JSON.stringify(right)) return;
      if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) {
        differences.push({ path: path || 'document', before: left, after: right }); return;
      }
      [...new Set([...Object.keys(left), ...Object.keys(right)])].sort().forEach((key) => walk(left[key], right[key], path ? `${path}.${key}` : key));
    };
    walk(before, after, prefix || 'document');
    return differences;
  }

  return { clone, text, emptyDocument, persistentId, laneValue, normalizeDocument, mergePrefillDevices, validateDocument,
    portsForDevice, nicIds, filterLinks, paginate, issueRows, revisionParts, jsonDiff };
});
