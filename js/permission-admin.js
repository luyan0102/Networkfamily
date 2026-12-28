/* Admin-only role/user permission grant management (PART 3 delivery + PART 4 ops:config). */
(function (global) {
  'use strict';
  const NF = global.NF = global.NF || {};
  const state = { initialized: false, panel: null, data: null, users: [], loading: false, busy: '', error: '', notice: '', form: { subject_type: 'user', subject_id: '', permission: 'delivery:access' } };
  const esc = (value) => NF.escapeHtml ? NF.escapeHtml(value) : String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PERMISSION_LABELS = {
    'delivery:access': '实施交付（PART 3 全流程，非最终管理员确认）',
    'ops:config': '运维配置（Nightingale 同步 / 监控配置）'
  };
  const SUBJECT_LABELS = { role: '角色', user: '用户' };

  function authenticated() { try { return Boolean(NF.auth?.isAuthenticated?.() && !NF.auth?.isOffline?.()); } catch (error) { return false; } }
  function isAdmin() { try { return Boolean(NF.auth?.hasRole?.('admin')); } catch (error) { return false; } }
  function canManage() { return authenticated() && isAdmin(); }
  function toast(message, error) { NF.toast?.(message, error); }

  function ensurePanel() {
    if (state.panel?.isConnected) return state.panel;
    const host = document.getElementById('permissionAdminRoot');
    if (!host) return null;
    let panel = document.getElementById('permissionAdminPanel');
    if (!panel) {
      panel = document.createElement('section');
      panel.id = 'permissionAdminPanel';
      panel.className = 'pa-panel';
      panel.setAttribute('aria-labelledby', 'permissionAdminTitle');
      panel.innerHTML = '<div data-pa-body></div>';
      host.append(panel);
    }
    state.panel = panel;
    return panel;
  }

  function subjectLabel(type, id) {
    if (type === 'role') return `${id}（角色）`;
    const user = state.users.find((item) => String(item.id) === String(id));
    return user ? `${user.display_name || user.username} · ${user.username}` : id;
  }

  function formSubjectOptions(type) {
    if (type === 'role') {
      return (state.data?.roles || []).map((role) => `<option value="${esc(role)}"${state.form.subject_id === role ? ' selected' : ''}>${esc(role)}</option>`).join('');
    }
    return state.users.map((user) => `<option value="${esc(user.id)}"${String(state.form.subject_id) === String(user.id) ? ' selected' : ''}>${esc(user.display_name || user.username)} · ${esc(user.username)}${user.status && user.status !== 'active' ? ` (${esc(user.status)})` : ''}</option>`).join('');
  }

  function render() {
    const panel = ensurePanel();
    if (!panel) return;
    const visible = canManage();
    panel.hidden = !visible;
    if (!visible) return;
    const body = panel.querySelector('[data-pa-body]');
    if (!body) return;
    if (state.loading && !state.data) {
      body.innerHTML = '<p class="pa-empty" role="status">正在读取权限配置…</p>';
      return;
    }
    if (state.error) {
      body.innerHTML = `<p class="pa-error" role="alert">${esc(state.error)}</p>`;
      return;
    }
    const data = state.data || {};
    const grants = Array.isArray(data.grants) ? data.grants : [];
    const grantable = Array.isArray(data.grantable) ? data.grantable : [];
    const rolePermissions = data.rolePermissions || {};
    if (!state.form.permission || !grantable.includes(state.form.permission)) state.form.permission = grantable[0] || '';
    const subjectOptions = formSubjectOptions(state.form.subject_type);
    const grantRows = grants.map((grant) => `<tr data-pa-grant="${esc(grant.id)}">
      <td><span class="pa-badge">${esc(SUBJECT_LABELS[grant.subject_type] || grant.subject_type)}</span><strong>${esc(subjectLabel(grant.subject_type, grant.subject_id))}</strong></td>
      <td><code>${esc(grant.permission)}</code><small>${esc(PERMISSION_LABELS[grant.permission] || '')}</small></td>
      <td><small>${esc(grant.created_at ? new Date(grant.created_at).toLocaleString('zh-CN', { hour12: false }) : '—')}</small></td>
      <td><button class="btn btn-ghost btn-small" type="button" data-pa-action="delete" data-pa-id="${esc(grant.id)}"${state.busy ? ' disabled' : ''}>移除授权</button></td>
    </tr>`).join('');
    const roleRows = Object.entries(rolePermissions).map(([role, perms]) => `<tr><td><code>${esc(role)}</code></td><td>${role === 'admin' ? '<span class="pa-badge">全部权限</span>' : (perms.length ? perms.map((p) => `<code>${esc(p)}</code>`).join(' ') : '仅默认登录用户权限')}</td><td><small>${role === 'admin' ? '仅管理员可访问 PART 1 / PART 2 / 资产' : '默认：' + (role === 'ops' ? '运维配置' : 'PART 4 运维 + 告警操作')}</small></td></tr>`).join('');
    body.innerHTML = `<header class="pa-head">
        <div><span class="eyebrow">ADMIN · PERMISSION GRANTS</span><h2 id="permissionAdminTitle">权限授权管理</h2><p>PART 1 BOM 测算 / PART 2 设计规划 / 资产管理仅管理员可用；PART 3 实施交付权限独立按需授予；PART 4 项目运维默认所有登录用户可访问；最终“确认进入运维”仍仅管理员。</p></div>
        <button class="btn btn-ghost btn-small" type="button" data-pa-action="refresh"${state.loading ? ' disabled' : ''}>刷新权限</button>
      </header>
      ${state.notice ? `<p class="pa-notice" role="status">${esc(state.notice)}</p>` : ''}
      ${state.error ? `<p class="pa-error" role="alert">${esc(state.error)}</p>` : ''}
      <div class="pa-grid">
        <article class="pa-card">
          <h3>新增授权</h3>
          <form class="pa-form" data-pa-form>
            <label><span>授权对象类型</span><select name="subject_type"><option value="user"${state.form.subject_type === 'user' ? ' selected' : ''}>用户</option><option value="role"${state.form.subject_type === 'role' ? ' selected' : ''}>角色</option></select></label>
            <label><span>授权对象</span><select name="subject_id">${subjectOptions || '<option value="">暂无可选对象</option>'}</select></label>
            <label><span>权限</span><select name="permission">${grantable.map((p) => `<option value="${esc(p)}"${state.form.permission === p ? ' selected' : ''}>${esc(p)} · ${esc(PERMISSION_LABELS[p] || '')}</option>`).join('')}</select></label>
            <button class="btn btn-primary btn-small" type="submit"${state.busy || !subjectOptions ? ' disabled' : ''}>${state.busy === 'create' ? '授权中…' : '添加授权'}</button>
          </form>
          <p class="pa-hint">当前可授予权限仅包含 ${esc(grantable.join(' / ') || '—')}；PART 1 / PART 2 / 资产管理保持管理员专属。告警操作默认所有登录用户拥有，无需额外授权。</p>
        </article>
        <article class="pa-card">
          <h3>角色默认权限（只读）</h3>
          <div class="pa-table-wrap"><table class="pa-table"><thead><tr><th>角色</th><th>默认权限</th><th>说明</th></tr></thead><tbody>${roleRows}</tbody></table></div>
        </article>
      </div>
      <article class="pa-card pa-grants">
        <div class="pa-card-head"><h3>已授予的角色 / 用户权限</h3><span>${state.loading ? '加载中…' : `共 ${grants.length} 条`}</span></div>
        <div class="pa-table-wrap"><table class="pa-table"><thead><tr><th>授权对象</th><th>权限</th><th>授予时间</th><th>操作</th></tr></thead><tbody>${grantRows || '<tr><td colspan="4" class="pa-empty-cell">尚无额外授权。管理员可通过上方表单为具体用户或角色授予实施交付 / 运维配置权限。</td></tr>'}</tbody></table></div>
      </article>`;
  }

  async function refresh() {
    if (!canManage()) { state.data = null; state.error = ''; render(); return; }
    state.loading = true; state.error = ''; state.notice = ''; render();
    try {
      const [permissions, users] = await Promise.all([
        NF.api.get('/permissions'),
        NF.api.get('/users?limit=500').catch(() => ({ items: [] }))
      ]);
      state.data = permissions || {};
      state.users = Array.isArray(users?.items) ? users.items : [];
      const roles = state.data.roles || [];
      if (!state.form.permission || !(state.data.grantable || []).includes(state.form.permission)) state.form.permission = (state.data.grantable || [])[0] || '';
      if (state.form.subject_type === 'role') {
        if (!roles.includes(state.form.subject_id)) state.form.subject_id = roles.includes('viewer') ? 'viewer' : (roles[0] || '');
      } else {
        if (!state.users.some((user) => String(user.id) === String(state.form.subject_id))) state.form.subject_id = state.users[0]?.id || '';
      }
    } catch (error) {
      state.error = error.message || '读取权限配置失败';
    } finally {
      state.loading = false; render();
    }
  }

  async function createGrant(payload) {
    if (state.busy) return;
    state.busy = 'create'; state.error = ''; state.notice = '';
    try {
      await NF.api.post('/permissions/grants', payload);
      state.notice = `已授予 ${subjectLabel(payload.subject_type, payload.subject_id)}：${payload.permission}`;
      toast(state.notice, false);
      state.busy = '';
      await refresh();
    } catch (error) {
      state.error = error.message || '授权失败';
      state.notice = ''; state.busy = ''; render();
    }
  }

  async function deleteGrant(id) {
    if (state.busy) return;
    state.busy = `delete-${id}`; state.error = ''; state.notice = '';
    try {
      await NF.api.del(`/permissions/grants/${encodeURIComponent(id)}`);
      state.notice = '已移除授权';
      toast(state.notice, false);
      state.busy = '';
      await refresh();
    } catch (error) {
      state.error = error.message || '移除授权失败';
      state.busy = ''; render();
    }
  }

  function onClick(event) {
    const button = event.target.closest('[data-pa-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.paAction;
    if (action === 'refresh') return refresh();
    if (action === 'delete') return deleteGrant(button.dataset.paId);
  }

  function onChange(event) {
    const target = event.target;
    if (!target.closest('[data-pa-form]')) return;
    if (target.name === 'subject_type') {
      state.form.subject_type = target.value;
      const roles = state.data?.roles || [];
      state.form.subject_id = target.value === 'role' ? (roles.includes('viewer') ? 'viewer' : (roles[0] || '')) : (state.users[0]?.id || '');
      render();
    } else if (target.name === 'subject_id') {
      state.form.subject_id = target.value;
    } else if (target.name === 'permission') {
      state.form.permission = target.value;
    }
  }

  function onSubmit(event) {
    if (!event.target.matches('[data-pa-form]')) return;
    event.preventDefault();
    const data = new FormData(event.target);
    const payload = { subject_type: String(data.get('subject_type') || 'user'), subject_id: String(data.get('subject_id') || ''), permission: String(data.get('permission') || '') };
    if (!payload.subject_id || !payload.permission) return;
    createGrant(payload);
  }

  function init() {
    if (state.initialized || !document.getElementById('permissionAdminRoot')) return;
    state.initialized = true;
    const panel = ensurePanel();
    if (!panel) return;
    panel.addEventListener('click', onClick);
    panel.addEventListener('change', onChange);
    panel.addEventListener('submit', onSubmit);
    document.addEventListener('nf:auth-changed', () => { state.data = null; state.users = []; refresh(); });
    document.addEventListener('nf:workspace-changed', (event) => { if (event.detail?.name === 'projects' && canManage() && !state.data) refresh(); });
    render();
  }

  global.PermissionAdmin = { refresh, mount: init };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})(window);
