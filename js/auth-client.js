(function (global) {
  'use strict';

  const NF = global.NF = global.NF || {};
  const STORAGE_KEY = 'nf_project';
  const state = { mode: 'unknown', user: null, csrf: null, project: null, offline: false, permissions: [] };
  let initPromise = null;
  let loginBusy = false;
  let logoutBusy = false;

  const $ = (id) => document.getElementById(id);

  function normalizeProject(project) {
    if (!project || project.id === undefined || project.id === null || project.id === '') return null;
    return {
      id: project.id,
      name: String(project.name || project.code || ''),
      code: project.code === undefined ? null : project.code
    };
  }

  function readProject(userId) {
    if (!userId) return null;
    try {
      const value = global.localStorage.getItem(STORAGE_KEY);
      if (!value) return null;
      const record = JSON.parse(value);
      if (!record || record.userId !== userId) return null;
      return normalizeProject(record.project || record);
    } catch (error) {
      return null;
    }
  }

  function writeProject() {
    try {
      if (state.user?.id && state.project) {
        global.localStorage.setItem(STORAGE_KEY, JSON.stringify({ userId: state.user.id, project: state.project }));
      } else {
        global.localStorage.removeItem(STORAGE_KEY);
      }
    } catch (error) {}
  }

  function emit(name, detail) {
    document.dispatchEvent(new CustomEvent(name, { detail }));
  }

  function emitAuthChanged() {
    emit('nf:auth-changed', { mode: state.mode, user: state.user, offline: state.offline });
  }

  function emitProjectChanged() {
    emit('nf:project-changed', { projectId: state.project?.id || null, project: state.project });
  }

  function ensureUserBox() {
    let box = $('nfUserBox');
    if (box) return box;
    const topbar = document.querySelector('.topbar');
    if (!topbar) return null;
    box = document.createElement('div');
    box.id = 'nfUserBox';
    box.className = 'nf-user-box';
    topbar.append(box);
    return box;
  }

  function chip(text, className, id) {
    const element = document.createElement('span');
    element.className = className;
    if (id) element.id = id;
    element.textContent = text;
    return element;
  }

  function openProjects() {
    global.WorkspaceNavigation?.switchTo('projects');
  }

  async function logout() {
    if (logoutBusy) return;
    logoutBusy = true;
    const button = $('nfLogoutButton');
    if (button) button.disabled = true;
    try {
      await NF.api.post('/auth/logout', {});
    } catch (error) {
      if (error.status !== 401) {
        NF.toast(error.message || '退出登录失败', true);
        logoutBusy = false;
        if (button) button.disabled = false;
        return;
      }
    }
    state.mode = 'auth';
    state.user = null;
    state.csrf = null;
    state.offline = false;
    state.project = null;
    state.permissions = [];
    writeProject();
    renderUserBox();
    showLoginOverlay();
    emitAuthChanged();
    emitProjectChanged();
    global.location.reload();
  }

  function renderUserBox() {
    const box = ensureUserBox();
    if (!box) return;
    box.replaceChildren();
    if (state.mode === 'unknown') return;
    if (state.offline || state.mode === 'offline') {
      box.append(chip('离线模式', 'nf-mode-chip'));
      return;
    }
    if (state.mode !== 'online' && state.mode !== 'auth') return;

    const name = state.user?.display_name || state.user?.username || '未登录';
    box.append(chip(name, 'nf-user-name'));
    const project = chip(state.project?.name || '未选择项目', 'nf-project-chip', 'nfProjectChip');
    project.setAttribute('role', 'button');
    project.tabIndex = 0;
    project.title = '选择云端项目';
    project.addEventListener('click', openProjects);
    project.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openProjects();
    });
    box.append(project);

    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'nf-auth-action';
    if (state.mode === 'online') {
      action.id = 'nfLogoutButton';
      action.textContent = '退出登录';
      action.addEventListener('click', logout);
    } else {
      action.textContent = '登录';
      action.addEventListener('click', requireAuth);
    }
    box.append(action);
  }

  function ensureLoginOverlay() {
    let overlay = $('nfLoginOverlay');
    if (overlay) return overlay;
    if (!document.body) return null;
    overlay = document.createElement('div');
    overlay.id = 'nfLoginOverlay';
    overlay.className = 'nf-login-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'nfLoginTitle');
    overlay.setAttribute('aria-describedby', 'nfLoginDescription');
    overlay.innerHTML = `
      <section class="nf-login-card">
        <div class="nf-login-brand"><strong>NetworkFamily</strong><span>云端工作区</span></div>
        <span class="nf-login-kicker">CLOUD WORKSPACE</span>
        <h2 id="nfLoginTitle">登录云端工作区</h2>
        <p id="nfLoginDescription">使用账号访问云端项目、资产与运维功能。</p>
        <form id="nfLoginForm" class="nf-login-form">
          <label class="nf-login-field" for="nfLoginUsername"><span>用户名</span><input id="nfLoginUsername" name="username" type="text" autocomplete="username" required maxlength="100" /></label>
          <label class="nf-login-field" for="nfLoginPassword"><span>密码</span><input id="nfLoginPassword" name="password" type="password" autocomplete="current-password" required maxlength="1024" /></label>
          <p id="nfLoginError" class="nf-login-error" role="alert" hidden></p>
          <button id="nfLoginSubmit" class="btn btn-primary nf-login-submit" type="submit">登录</button>
        </form>
        <p class="nf-login-note">本地离线模式不显示此窗口</p>
      </section>`;
    document.body.append(overlay);
    $('nfLoginForm').addEventListener('submit', login);
    return overlay;
  }

  function showLoginOverlay() {
    if (state.offline) return;
    const overlay = ensureLoginOverlay();
    if (!overlay) return;
    overlay.hidden = false;
    document.body.classList.add('nf-auth-locked');
    const shell = document.querySelector('.app-shell');
    if (shell) shell.inert = true;
    global.requestAnimationFrame(() => {
      if (!overlay.hidden) $('nfLoginUsername')?.focus({ preventScroll: true });
    });
  }

  function hideLoginOverlay() {
    const overlay = $('nfLoginOverlay');
    if (overlay) overlay.hidden = true;
    document.body.classList.remove('nf-auth-locked');
    const shell = document.querySelector('.app-shell');
    if (shell) shell.inert = false;
    const password = $('nfLoginPassword');
    if (password) password.value = '';
    const error = $('nfLoginError');
    if (error) {
      error.hidden = true;
      error.textContent = '';
    }
  }

  function loginError(message) {
    const element = $('nfLoginError');
    if (!element) return;
    element.textContent = message;
    element.hidden = !message;
  }

  async function login(event) {
    event.preventDefault();
    if (loginBusy) return;
    const username = $('nfLoginUsername').value.trim();
    const password = $('nfLoginPassword').value;
    if (!username || !password) {
      loginError('请输入用户名和密码');
      return;
    }
    loginBusy = true;
    loginError('');
    const submit = $('nfLoginSubmit');
    submit.disabled = true;
    submit.textContent = '登录中…';
    try {
      const response = await global.fetch('/api/v1/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const text = await response.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (error) { data = null; }
      if (!response.ok) {
        const detail = data?.detail;
        const message = response.status === 401 ? '用户名或密码错误'
          : typeof detail === 'string' ? detail
            : detail ? JSON.stringify(detail) : '登录失败，请稍后重试';
        throw new Error(message);
      }
      state.mode = 'online';
      state.user = data?.user || null;
      state.csrf = data?.csrf_token || null;
      state.permissions = Array.isArray(data?.permissions) ? data.permissions : [];
      state.offline = false;
      state.project = readProject(state.user?.id || null);
      $('nfLoginPassword').value = '';
      renderUserBox();
      hideLoginOverlay();
      $('nfLoginForm').reset();
      emitAuthChanged();
      emitProjectChanged();
    } catch (error) {
      loginError(error.message || '无法连接登录服务，请稍后重试');
      $('nfLoginPassword').focus();
    } finally {
      loginBusy = false;
      submit.disabled = false;
      submit.textContent = '登录';
    }
  }

  function applyProbe(result) {
    const previousUserId = state.user?.id || null;
    const previousProjectId = state.project?.id || null;
    state.mode = result.mode;
    state.user = result.mode === 'online' ? result.user || null : null;
    state.csrf = result.mode === 'online' ? result.csrf || null : null;
    state.permissions = result.mode === 'online' && Array.isArray(result.permissions) ? result.permissions : [];
    state.offline = result.mode === 'offline';
    if (state.mode === 'online' && state.user?.id) {
      if (state.user.id !== previousUserId || !state.project) {
        state.project = readProject(state.user.id);
      }
    } else {
      state.project = null;
      writeProject();
    }
    renderUserBox();
    if (state.mode === 'auth') showLoginOverlay();
    else hideLoginOverlay();
    emitAuthChanged();
    if ((state.project?.id || null) !== previousProjectId) emitProjectChanged();
    return state;
  }

  async function refresh() {
    ensureUserBox();
    ensureLoginOverlay();
    const result = NF.probe ? await NF.probe() : { mode: 'offline' };
    return applyProbe(result);
  }

  function handleUnauthorized() {
    state.mode = 'auth';
    state.user = null;
    state.csrf = null;
    state.offline = false;
    state.project = null;
    state.permissions = [];
    writeProject();
    renderUserBox();
    showLoginOverlay();
    emitAuthChanged();
    emitProjectChanged();
  }

  function trapFocus(event) {
    const overlay = $('nfLoginOverlay');
    if (event.key !== 'Tab' || !overlay || overlay.hidden) return;
    const focusable = Array.from(overlay.querySelectorAll('input:not([disabled]), button:not([disabled]), [tabindex="0"]'));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function init() {
    if (initPromise) return initPromise;
    state.project = null;
    renderUserBox();
    ensureLoginOverlay();
    document.addEventListener('nf:auth-required', handleUnauthorized);
    document.addEventListener('keydown', trapFocus);
    initPromise = refresh();
    return initPromise;
  }

  function setProject(project) {
    const normalized = normalizeProject(project);
    if (!normalized) throw new Error('无效项目');
    state.project = normalized;
    writeProject();
    renderUserBox();
    emitProjectChanged();
  }

  function clearProject() {
    state.project = null;
    writeProject();
    renderUserBox();
    emitProjectChanged();
  }

  function hasRole(...roles) {
    const assigned = Array.isArray(state.user?.roles) ? state.user.roles
      : state.user?.role ? [state.user.role] : [];
    if (assigned.includes('admin')) return roles.length > 0;
    return roles.flat().some((role) => assigned.includes(role));
  }

  function requireAuth() {
    if (state.mode === 'auth') showLoginOverlay();
    return isAuthenticated();
  }

  function isAuthenticated() {
    return state.mode === 'online' && Boolean(state.user);
  }

  function hasPermission(permission) {
    if (hasRole('admin')) return true;
    return Array.isArray(state.permissions) && state.permissions.includes(permission);
  }

  const auth = {
    init,
    refresh,
    isAuthenticated,
    getUser: () => state.user,
    getCsrf: () => state.csrf,
    isOffline: () => state.offline,
    getProjectId: () => state.project?.id || null,
    getProject: () => state.project,
    setProject,
    clearProject,
    hasRole,
    hasPermission,
    getPermissions: () => [...(state.permissions || [])],
    can: (role) => hasRole(role),
    requireAuth
  };
  Object.defineProperties(auth, {
    mode: { get: () => state.mode },
    user: { get: () => state.user },
    csrf: { get: () => state.csrf },
    project: { get: () => state.project },
    offline: { get: () => state.offline },
    state: { get: () => state }
  });
  NF.auth = auth;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
