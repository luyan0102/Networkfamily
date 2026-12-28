(function (root, factory) {
  const api = factory(root.ProjectConnectionModel || (typeof require === 'function' ? require('./project-connection-model.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.ProjectImplementationModel = api;
})(typeof window !== 'undefined' ? window : globalThis, function (Connections) {
  'use strict';

  const FIELDS = ['install_status', 'cable_ref', 'installed_by', 'installed_at', 'verified_by', 'verified_at',
    'notes', 'actual_a_port', 'actual_b_port', 'module_a_serial', 'module_b_serial'];
  const STATUSES = ['pending', 'in_progress', 'installed', 'verified', 'blocked'];
  const emptyDocument = () => ({ links: {} });
  const text = (value) => String(value ?? '').trim();

  function normalizeFields(input) {
    const result = {};
    FIELDS.forEach((field) => {
      const value = text(input?.[field]);
      if (value) result[field] = value; else result[field] = null;
    });
    return result;
  }

  function normalizeDocument(input) {
    const links = input?.links && typeof input.links === 'object' && !Array.isArray(input.links) ? input.links : {};
    return { links: Object.fromEntries(Object.entries(links).map(([linkId, fields]) => [String(linkId), normalizeFields(fields)])) };
  }

  function setLink(input, linkId, fields) {
    if (!text(linkId)) throw new Error('实施记录必须绑定持久链路 ID');
    const document = normalizeDocument(input);
    document.links[String(linkId)] = normalizeFields(fields);
    return document;
  }

  function parts(response) {
    const body = response?.implementation || response || {};
    return {
      revision: response?.revision || body.revision || null,
      document: normalizeDocument(response?.document_json || response?.document || body.document_json || body.document),
      lockVersion: response?.lock_version ?? body.lock_version,
      status: response?.status || body.status || 'published'
    };
  }

  function rows(planDocument, implementationDocument, query, status) {
    const implementation = normalizeDocument(implementationDocument);
    const needle = text(query).toLocaleLowerCase();
    return (planDocument?.links || []).filter((link) => {
      const record = implementation.links[link.id] || normalizeFields();
      if (status && (record.install_status || '') !== status) return false;
      if (!needle) return true;
      const ports = [link.a, link.b].map((endpoint) => planDocument.ports.find((port) => port.id === endpoint.port_id)?.name || '');
      const devices = [link.a, link.b].map((endpoint) => planDocument.devices.find((device) => device.id === endpoint.device_id)?.name || '');
      return [...Object.values(record).filter(Boolean), link.name, link.id, ...ports, ...devices].join(' ').toLocaleLowerCase().includes(needle);
    }).map((link) => ({ link, fields: implementation.links[link.id] || normalizeFields() }));
  }

  function validateDocument(input, allowedLinkIds) {
    const document = normalizeDocument(input);
    const allowed = allowedLinkIds ? new Set(allowedLinkIds.map(String)) : null;
    const errors = [];
    Object.entries(document.links).forEach(([linkId, fields]) => {
      if (allowed && !allowed.has(linkId)) errors.push({ path: `links.${linkId}`, code: 'unknown_link', message: '实施记录引用了已发布规划之外的链路 ID' });
      if (fields.install_status && !STATUSES.includes(fields.install_status)) {
        errors.push({ path: `links.${linkId}.install_status`, code: 'status', message: `未知安装状态：${fields.install_status}` });
      }
    });
    return errors;
  }

  function putDocument(document, implementationLockVersion) {
    if (implementationLockVersion === null || implementationLockVersion === undefined) throw new Error('实施锁版本缺失，请重新加载实施记录');
    return { expected_lock_version: implementationLockVersion, document: normalizeDocument(document) };
  }

  function toDateTimeLocal(value) {
    const raw = text(value);
    if (!raw) return '';
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) throw new Error('实施时间格式无效');
    const pad = (number) => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function fromDateTimeLocal(value) {
    const raw = text(value);
    if (!raw) return null;
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) throw new Error('实施时间格式无效');
    return date.toISOString();
  }

  return { FIELDS, STATUSES, emptyDocument, normalizeFields, normalizeDocument, setLink, parts, rows, validateDocument, putDocument,
    toDateTimeLocal, fromDateTimeLocal, paginate: Connections.paginate, issueRows: Connections.issueRows, jsonDiff: Connections.jsonDiff };
});
