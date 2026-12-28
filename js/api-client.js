(function (global) {
  'use strict';

  const NF = global.NF = global.NF || {};
  const API_ROOT = '/api/v1';
  let fallbackToastTimer;

  function apiUrl(path) {
    return API_ROOT + (String(path).startsWith('/') ? path : '/' + path);
  }

  function csrfHeaders(method, headers) {
    if (method === 'GET' || method === 'HEAD') return headers;
    const csrf = NF.auth?.getCsrf?.();
    if (csrf && !headers['X-CSRF-Token']) headers['X-CSRF-Token'] = csrf;
    return headers;
  }

  function raw(path, options) {
    const settings = Object.assign({}, options || {});
    settings.method = String(settings.method || 'GET').toUpperCase();
    settings.credentials = 'same-origin';
    settings.headers = csrfHeaders(settings.method, Object.assign({}, settings.headers || {}));
    return global.fetch(apiUrl(path), settings);
  }

  async function parseResponse(response) {
    const text = await response.text();
    if (!text) return null;
    try { return JSON.parse(text); } catch (error) { return text; }
  }

  function responseError(response, data) {
    const detail = data && typeof data === 'object' ? data.detail : null;
    let message;
    if (typeof detail === 'string') message = detail;
    else if (detail !== null && detail !== undefined) message = JSON.stringify(detail);
    else if (typeof data === 'string' && data) message = data;
    else message = response.statusText || `HTTP ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    return error;
  }

  function notifyUnauthorized(path, status) {
    if (status !== 401 || path === '/auth/login') return;
    document.dispatchEvent(new CustomEvent('nf:auth-required'));
  }

  async function request(method, path, body, formData) {
    const headers = {};
    const settings = { method, headers };
    if (body !== undefined) {
      if (formData) settings.body = body;
      else {
        headers['Content-Type'] = 'application/json';
        settings.body = JSON.stringify(body);
      }
    }
    const response = await raw(path, settings);
    const data = await parseResponse(response);
    if (!response.ok) {
      notifyUnauthorized(path, response.status);
      throw responseError(response, data);
    }
    return data;
  }

  async function probe() {
    try {
      const response = await global.fetch(apiUrl('/auth/me'), { credentials: 'same-origin' });
      if (response.status === 404) return { mode: 'offline' };
      let data;
      try { data = await response.json(); } catch (error) { return { mode: 'offline' }; }
      if (response.status === 200) {
        return { mode: 'online', user: data.user, csrf: data.csrf_token, permissions: Array.isArray(data.permissions) ? data.permissions : [] };
      }
      if (response.status === 401) return { mode: 'auth' };
      return { mode: 'offline' };
    } catch (error) {
      return { mode: 'offline' };
    }
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
  }

  function toast(message, isError) {
    if (global.BOMStudio?.toast) {
      global.BOMStudio.toast(String(message));
      return;
    }
    let element = document.getElementById('nfToast');
    if (!element) {
      element = document.createElement('div');
      element.id = 'nfToast';
      element.className = 'toast nf-toast';
      element.setAttribute('role', 'status');
      element.setAttribute('aria-live', 'polite');
      document.body.append(element);
    }
    element.textContent = String(message);
    element.classList.toggle('nf-toast-error', Boolean(isError));
    element.classList.add('show');
    clearTimeout(fallbackToastTimer);
    fallbackToastTimer = global.setTimeout(() => element.classList.remove('show'), 2600);
  }

  NF.api = {
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body, false),
    patch: (path, body) => request('PATCH', path, body, false),
    del: (path) => request('DELETE', path),
    upload: (path, formData) => request('POST', path, formData, true),
    raw
  };
  NF.probe = probe;
  NF.escapeHtml = escapeHtml;
  NF.toast = toast;
})(typeof window !== 'undefined' ? window : globalThis);
