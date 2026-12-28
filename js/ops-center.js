(function (global) {
  'use strict';

  const RISK = {
    critical: { label: '严重', tone: 'critical' },
    high: { label: '高危', tone: 'high' },
    warning: { label: '告警', tone: 'warning' },
    info: { label: '信息', tone: 'info' }
  };
  const CATEGORY = {
    authentication: '认证',
    authorization: '授权',
    accounting: '记账'
  };
  const state = {
    monitor: null,
    summary: null,
    accounts: [],
    accountsTotal: 0,
    accountsLoaded: false,
    overviewLoaded: false,
    overviewLoading: false,
    events: [],
    eventsLoaded: false,
    eventsLoading: false,
    filters: { q: '', category: '', risk_level: '' },
    total: 0,
    limit: 50,
    offset: 0,
    errors: { monitor: '', summary: '', accounts: '', events: '' },
    expandedEvents: new Set()
  };
  let root = null;
  let initialized = false;
  let requestVersion = 0;
  let eventsVersion = 0;

  function esc(value) {
    const helper = global.NF?.escapeHtml;
    if (typeof helper === 'function') return helper(value);
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
  }

  function notify(message, isError) {
    if (typeof global.NF?.toast === 'function') global.NF.toast(message, isError);
  }

  function authenticated() {
    const auth = global.NF?.auth;
    try {
      return Boolean(auth && auth.isAuthenticated?.() && !auth.isOffline?.());
    } catch (error) {
      return false;
    }
  }

  function request(path) {
    const api = global.NF?.api;
    if (!api || typeof api.get !== 'function') return Promise.reject(new Error('云端接口尚未就绪，请刷新后重试'));
    return api.get(path);
  }

  function errorMessage(error) {
    return error?.message || '网络请求失败，请稍后重试';
  }

  function displayValue(value) {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'object') {
      try { return JSON.stringify(value); } catch (error) { return String(value); }
    }
    return String(value);
  }

  function numberValue(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : fallback;
  }

  function formatDateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString('zh-CN', { hour12: false });
  }

  function selected(value, expected) {
    return String(value) === String(expected) ? ' selected' : '';
  }

  function riskBadge(value) {
    const meta = RISK[value] || { label: value || '未知', tone: 'info' };
    return `<span class="oc-badge oc-badge--${meta.tone}">${esc(meta.label)}</span>`;
  }

  function accountBadge(value) {
    const tone = value === 'active' || value === 'enabled' ? 'mint' : value === 'disabled' || value === 'locked' ? 'critical' : 'info';
    return `<span class="oc-badge oc-badge--${tone}">${esc(displayValue(value))}</span>`;
  }

  function resultText(value) {
    const labels = { success: '成功', succeeded: '成功', failure: '失败', failed: '失败', accept: '通过', accept_add: '通过', reject: '拒绝', error: '错误' };
    return labels[value] || displayValue(value);
  }

  function profilesText(profiles) {
    if (!Array.isArray(profiles) || !profiles.length) return '—';
    return profiles.map((profile) => {
      if (profile && typeof profile === 'object') return profile.name || profile.profile || profile.role || displayValue(profile);
      return profile;
    }).join(' / ');
  }

  function safeExternalUrl(value) {
    if (!value) return '';
    try {
      const url = new URL(String(value), global.location?.origin || 'http://localhost');
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
    } catch (error) {
      return '';
    }
  }

  function headerMarkup(withAction) {
    return `<header class="oc-header">
      <div class="oc-heading"><span class="oc-kicker">OPERATIONS &amp; ASSURANCE</span><h2 id="ocTitle">运维中心</h2><p>重点监控入口与 TACACS+ 身份、权限和命令审计。</p></div>
      ${withAction ? '<button class="btn btn-small oc-button" type="button" data-oc-action="refresh">刷新</button>' : ''}
    </header>`;
  }

  function mainElement() {
    return root?.querySelector('[data-oc-main]') || null;
  }

  function renderGate() {
    const main = mainElement();
    if (!main) return;
    main.innerHTML = `${headerMarkup(false)}<section class="oc-gate" role="status"><span class="oc-gate-mark" aria-hidden="true">AUTH</span><h3>请先登录后使用运维中心</h3><p>登录后可查看 Nightingale 监控配置与全局 TACACS+ 审计数据。</p><button class="btn btn-primary btn-small oc-button" type="button" data-oc-action="login">登录云端</button></section>`;
  }

  function renderOnline() {
    const main = mainElement();
    if (!main) return;
    main.innerHTML = `${headerMarkup(true)}
      <div class="oc-layout">
        <div data-oc-monitor></div>
        <section class="oc-card oc-tacacs" aria-labelledby="ocTacacsTitle">
          <header class="oc-section-head"><div><span class="oc-kicker">IDENTITY &amp; COMMAND AUDIT</span><h2 id="ocTacacsTitle">TACACS+ 账号与高危操作审计</h2><p>聚合认证、授权、记账事件，优先暴露高风险设备操作。</p></div><span class="oc-sync-note">采集器每 60 秒同步</span></header>
          <div data-oc-summary></div>
          <div data-oc-accounts></div>
          <div data-oc-events></div>
        </section>
      </div>`;
  }

  function mount() {
    if (initialized) return root;
    root = document.getElementById('opsCenterRoot');
    if (!root) return null;
    root.classList.add('oc-root');
    root.innerHTML = '<div data-oc-main></div>';
    root.addEventListener('click', onClick);
    root.addEventListener('submit', onSubmit);
    root.addEventListener('keydown', onKeydown);
    document.addEventListener('nf:auth-changed', refresh);
    initialized = true;
    return root;
  }

  function inlineError(message) {
    return message ? `<p class="oc-inline-error" role="alert">${esc(message)}</p>` : '';
  }

  function renderHeaderState() {
    const button = root?.querySelector('[data-oc-action="refresh"]');
    if (!button) return;
    const busy = state.overviewLoading || state.eventsLoading;
    button.disabled = busy;
    button.textContent = busy ? '刷新中…' : '刷新';
  }

  function renderMonitor() {
    const host = root?.querySelector('[data-oc-monitor]');
    if (!host) return;
    const data = state.monitor || {};
    const loaded = state.monitor !== null;
    const configured = Boolean(data.configured);
    const dashboardsUrl = safeExternalUrl(data.dashboards_url);
    const statusLabels = { deferred: '待接入', online: '正常', degraded: '异常' };
    const loading = state.overviewLoading && !state.overviewLoaded;
    const configBadge = loading && !loaded ? '读取中' : state.errors.monitor && !loaded ? '不可用' : configured ? '已配置' : '未配置';
    const message = state.errors.monitor || data.message || (loading ? '正在读取监控配置…' : '夜莺监控用于统一查看网络与服务运行态势。');
    host.innerHTML = `<section class="oc-card oc-monitor" aria-labelledby="ocMonitorTitle">
      <div class="oc-monitor-copy">
        <span class="oc-kicker">PRIMARY MONITORING</span>
        <div class="oc-monitor-title"><h2 id="ocMonitorTitle">重点监控 · Nightingale 夜莺</h2><span class="oc-badge oc-badge--${configured && loaded ? 'mint' : 'info'}">${configBadge}</span></div>
        ${inlineError(state.errors.monitor)}
        <p class="oc-monitor-message">${esc(message)}</p>
        ${loaded && !configured ? '<p class="oc-config-warning">未配置 NIGHTINGALE_BASE_URL</p>' : ''}
        <div class="oc-monitor-meta"><span>服务地址</span><code>${esc(displayValue(data.base_url))}</code><span>状态</span><strong>${esc(statusLabels[data.status] || displayValue(data.status))}</strong></div>
      </div>
      <div class="oc-monitor-action">${dashboardsUrl ? `<a class="btn btn-primary btn-small oc-button" href="${esc(dashboardsUrl)}" target="_blank" rel="noopener noreferrer">打开夜莺监控<span aria-hidden="true">↗</span></a>` : '<span class="oc-link-placeholder">监控地址待配置</span>'}</div>
    </section>`;
  }

  function statCard(label, value, note, extraClass) {
    return `<article class="oc-stat${extraClass ? ` ${extraClass}` : ''}"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></article>`;
  }

  function renderSummary() {
    const host = root?.querySelector('[data-oc-summary]');
    if (!host) return;
    if (state.overviewLoading && !state.overviewLoaded && !state.summary) {
      host.innerHTML = '<div class="oc-state" role="status">正在汇总 TACACS+ 指标…</div>';
      return;
    }
    const data = state.summary || {};
    const risk = data.by_risk || {};
    const categories = data.by_category || {};
    const critical = numberValue(risk.critical, 0);
    const high = numberValue(risk.high, 0);
    const warning = numberValue(risk.warning, 0);
    const authentication = numberValue(categories.authentication, 0);
    const authorization = numberValue(categories.authorization, 0);
    const accounting = numberValue(categories.accounting, 0);
    host.innerHTML = `${inlineError(state.errors.summary)}<div class="oc-stat-grid">
      ${statCard('账号数', numberValue(data.accounts, 0).toLocaleString('zh-CN'), 'TACACS+ 账号')}
      ${statCard('事件总数', numberValue(data.events, 0).toLocaleString('zh-CN'), '认证 / 授权 / 记账')}
      ${statCard('高危', (critical + high).toLocaleString('zh-CN'), `严重 ${critical} · 高危 ${high}`, 'oc-stat--danger')}
      ${statCard('告警', warning.toLocaleString('zh-CN'), 'warning 风险事件', 'oc-stat--warning')}
      ${statCard('审计类别', `${authentication} / ${authorization} / ${accounting}`, '认证 / 授权 / 记账', 'oc-stat--compact')}
      ${statCard('最近事件时间', formatDateTime(data.last_event_at), '服务端最后入库时间', 'oc-stat--time')}
    </div>`;
  }

  function accountRow(account) {
    const resultClass = ['failure', 'failed', 'reject', 'error'].includes(account.last_auth_result) ? 'oc-result--failure'
      : ['success', 'succeeded', 'accept', 'accept_add'].includes(account.last_auth_result) ? 'oc-result--success' : 'oc-result--neutral';
    return `<tr><td><span class="oc-code">${esc(displayValue(account.username))}</span></td><td class="oc-wrap">${esc(profilesText(account.profiles))}</td><td>${accountBadge(account.status)}</td><td class="${resultClass}">${esc(resultText(account.last_auth_result))}</td><td>${esc(formatDateTime(account.last_auth_at))}</td><td>${esc(formatDateTime(account.updated_at))}</td></tr>`;
  }

  function renderAccounts() {
    const host = root?.querySelector('[data-oc-accounts]');
    if (!host) return;
    let body;
    if (state.overviewLoading && !state.accountsLoaded) body = '<tr><td colspan="6"><div class="oc-state">正在加载账号…</div></td></tr>';
    else if (!state.accounts.length) body = '<tr><td colspan="6"><div class="oc-empty">暂无 TACACS 账号</div></td></tr>';
    else body = state.accounts.map(accountRow).join('');
    host.innerHTML = `<section class="oc-subsection" aria-labelledby="ocAccountsTitle"><div class="oc-subsection-head"><h3 id="ocAccountsTitle">账号与 Profile</h3><span>共 ${esc(state.accountsTotal.toLocaleString('zh-CN'))} 个账号</span></div>${inlineError(state.errors.accounts)}<div class="oc-table-wrap" tabindex="0" aria-label="TACACS 账号列表，可横向滚动"><table class="oc-table oc-account-table"><thead><tr><th>用户名</th><th>Profile / 角色</th><th>状态</th><th>最近认证结果</th><th>最近认证时间</th><th>更新时间</th></tr></thead><tbody>${body}</tbody></table></div></section>`;
  }

  function filterMarkup() {
    const categoryOptions = [['', '全部类别'], ['authentication', '认证 authentication'], ['authorization', '授权 authorization'], ['accounting', '记账 accounting']].map(([value, label]) => `<option value="${value}"${selected(state.filters.category, value)}>${label}</option>`).join('');
    const riskOptions = [['', '全部风险'], ['critical', '严重 critical'], ['high', '高危 high'], ['warning', '告警 warning'], ['info', '信息 info']].map(([value, label]) => `<option value="${value}"${selected(state.filters.risk_level, value)}>${label}</option>`).join('');
    return `<form class="oc-filter" data-oc-filter><label class="oc-filter-field oc-filter-field--keyword"><span>关键字</span><input type="search" name="q" value="${esc(state.filters.q)}" placeholder="账号 / 设备 IP / 命令" maxlength="200" /></label><label class="oc-filter-field"><span>类别</span><select name="category">${categoryOptions}</select></label><label class="oc-filter-field"><span>风险等级</span><select name="risk_level">${riskOptions}</select></label><button class="btn btn-primary btn-small oc-button oc-query" type="submit"${state.eventsLoading ? ' disabled' : ''}>查询</button></form>`;
  }

  function eventMessage(event) {
    return String(event.command || event.raw_line || event.service || '—');
  }

  function expandedText(event) {
    return [
      `客户端 IP：${displayValue(event.client_ip)}`,
      `端口：${displayValue(event.port)}`,
      `Profile：${displayValue(event.profile)}`,
      `Service：${displayValue(event.service)}`,
      `来源文件：${displayValue(event.source_file)}`,
      '原始日志：',
      displayValue(event.raw_line)
    ].join('\n');
  }

  function eventRow(event, index) {
    const key = String(event.id ?? `${state.offset}-${index}`);
    const expanded = state.expandedEvents.has(key);
    const message = eventMessage(event);
    const truncated = message.length > 120 ? `${message.slice(0, 119)}…` : message;
    const simulation = event.is_simulation ? '<span class="oc-simulation" title="模拟审计数据">模拟</span>' : '';
    const mainRow = `<tr class="oc-event-row" data-oc-event-key="${esc(key)}" tabindex="0" role="button" aria-expanded="${expanded}" aria-label="展开或收起事件详情"><td><time datetime="${esc(event.event_time || '')}">${esc(formatDateTime(event.event_time))}</time></td><td><span class="oc-code">${esc(displayValue(event.username))}</span></td><td>${esc(displayValue(event.device_ip))}</td><td><span title="${esc(displayValue(event.category))}">${esc(CATEGORY[event.category] || displayValue(event.category))}</span></td><td>${esc(resultText(event.result))}</td><td>${riskBadge(event.risk_level)}</td><td><div class="oc-event-message"><span title="${esc(message)}">${esc(truncated)}</span>${simulation}</div></td></tr>`;
    const detailRow = expanded ? `<tr class="oc-event-detail"><td colspan="7"><pre>${esc(expandedText(event))}</pre></td></tr>` : '';
    return mainRow + detailRow;
  }

  function paginationMarkup() {
    const start = state.events.length ? state.offset + 1 : 0;
    const end = state.events.length ? state.offset + state.events.length : 0;
    const previousDisabled = state.eventsLoading || state.offset <= 0;
    const nextDisabled = state.eventsLoading || !state.events.length || state.offset + state.events.length >= state.total;
    return `<footer class="oc-pagination"><span>共 ${esc(state.total.toLocaleString('zh-CN'))} 条 · 第 ${esc(start)}-${esc(end)} 条</span><div class="oc-page-actions"><button class="btn btn-small oc-button" type="button" data-oc-page="previous"${previousDisabled ? ' disabled' : ''}>上一页</button><button class="btn btn-small oc-button" type="button" data-oc-page="next"${nextDisabled ? ' disabled' : ''}>下一页</button></div></footer>`;
  }

  function renderEvents() {
    const host = root?.querySelector('[data-oc-events]');
    if (!host) return;
    let body;
    if (state.eventsLoading && !state.eventsLoaded) body = '<tr><td colspan="7"><div class="oc-state">正在加载审计事件…</div></td></tr>';
    else if (!state.events.length) body = '<tr><td colspan="7"><div class="oc-empty">暂无 TACACS 日志（采集器每 60 秒同步）</div></td></tr>';
    else body = state.events.map(eventRow).join('');
    host.innerHTML = `<section class="oc-subsection oc-events" aria-labelledby="ocEventsTitle"><div class="oc-subsection-head"><h3 id="ocEventsTitle">事件审计</h3><span>点击事件行查看原始日志</span></div>${filterMarkup()}${inlineError(state.errors.events)}<div class="oc-table-wrap" tabindex="0" aria-label="TACACS 事件列表，可横向滚动"><table class="oc-table oc-event-table"><thead><tr><th>时间</th><th>账号</th><th>设备 IP</th><th>类别</th><th>结果</th><th>风险</th><th>命令 / 消息</th></tr></thead><tbody>${body}</tbody></table></div>${paginationMarkup()}</section>`;
  }

  function renderOverview() {
    renderMonitor();
    renderSummary();
    renderAccounts();
    renderHeaderState();
  }

  function eventsPath() {
    const query = new URLSearchParams({ limit: String(state.limit), offset: String(state.offset) });
    Object.entries(state.filters).forEach(([key, value]) => {
      if (value) query.set(key, value);
    });
    return `/ops/tacacs/events?${query.toString()}`;
  }

  async function loadEvents(generation) {
    const expectedGeneration = generation ?? requestVersion;
    const version = ++eventsVersion;
    state.eventsLoading = true;
    state.errors.events = '';
    renderEvents();
    renderHeaderState();
    try {
      const result = await request(eventsPath());
      if (expectedGeneration !== requestVersion || version !== eventsVersion) return;
      state.events = Array.isArray(result?.items) ? result.items : [];
      state.total = numberValue(result?.total, state.events.length);
      state.limit = numberValue(result?.limit, state.limit) || 50;
      state.offset = numberValue(result?.offset, state.offset);
      state.eventsLoaded = true;
    } catch (error) {
      if (expectedGeneration !== requestVersion || version !== eventsVersion) return;
      state.errors.events = errorMessage(error);
    } finally {
      if (expectedGeneration === requestVersion && version === eventsVersion) {
        state.eventsLoading = false;
        renderEvents();
        renderHeaderState();
      }
    }
  }

  async function loadOverview(generation) {
    state.overviewLoading = true;
    renderOverview();
    const results = await Promise.allSettled([
      request('/ops/monitor'),
      request('/ops/tacacs/summary'),
      request('/ops/tacacs/accounts')
    ]);
    if (generation !== requestVersion) return;
    const [monitor, summary, accounts] = results;
    if (monitor.status === 'fulfilled') state.monitor = monitor.value || {};
    else state.errors.monitor = errorMessage(monitor.reason);
    if (summary.status === 'fulfilled') state.summary = summary.value || {};
    else state.errors.summary = errorMessage(summary.reason);
    if (accounts.status === 'fulfilled') {
      state.accounts = Array.isArray(accounts.value?.items) ? accounts.value.items : [];
      state.accountsTotal = numberValue(accounts.value?.total, state.accounts.length);
      state.accountsLoaded = true;
    } else state.errors.accounts = errorMessage(accounts.reason);
    state.overviewLoaded = true;
    state.overviewLoading = false;
    renderOverview();
  }

  function resetData() {
    state.monitor = null;
    state.summary = null;
    state.accounts = [];
    state.accountsTotal = 0;
    state.accountsLoaded = false;
    state.overviewLoaded = false;
    state.overviewLoading = false;
    state.events = [];
    state.eventsLoaded = false;
    state.eventsLoading = false;
    state.total = 0;
    state.offset = 0;
    state.expandedEvents.clear();
    state.errors = { monitor: '', summary: '', accounts: '', events: '' };
  }

  async function refresh() {
    const host = mount();
    if (!host) return;
    if (!authenticated()) {
      requestVersion += 1;
      eventsVersion += 1;
      resetData();
      renderGate();
      return;
    }
    if (!host.querySelector('[data-oc-monitor]')) {
      resetData();
      renderOnline();
    }
    const generation = ++requestVersion;
    state.errors = { monitor: '', summary: '', accounts: '', events: '' };
    renderOverview();
    renderEvents();
    await Promise.all([loadOverview(generation), loadEvents(generation)]);
    if (generation === requestVersion) renderHeaderState();
  }

  function toggleEvent(key) {
    if (state.expandedEvents.has(key)) state.expandedEvents.delete(key);
    else state.expandedEvents.add(key);
    const rows = Array.from(root.querySelectorAll('[data-oc-event-key]'));
    const row = rows.find((item) => item.dataset.ocEventKey === key);
    if (!row) return;
    renderEvents();
    const nextRow = Array.from(root.querySelectorAll('[data-oc-event-key]')).find((item) => item.dataset.ocEventKey === key);
    nextRow?.focus({ preventScroll: true });
  }

  function onClick(event) {
    const row = event.target.closest('[data-oc-event-key]');
    if (row) {
      toggleEvent(row.dataset.ocEventKey);
      return;
    }
    const page = event.target.closest('[data-oc-page]');
    if (page && !page.disabled) {
      state.offset = Math.max(0, state.offset + (page.dataset.ocPage === 'next' ? 1 : -1) * state.limit);
      loadEvents();
      return;
    }
    const button = event.target.closest('[data-oc-action]');
    if (!button || button.disabled) return;
    if (button.dataset.ocAction === 'refresh') refresh();
    else if (button.dataset.ocAction === 'login') {
      if (typeof global.NF?.auth?.requireAuth === 'function') global.NF.auth.requireAuth();
      else notify('登录组件尚未就绪，请先完成登录', true);
    }
  }

  function onSubmit(event) {
    if (!event.target.matches('[data-oc-filter]')) return;
    event.preventDefault();
    if (state.eventsLoading) return;
    const data = new FormData(event.target);
    state.filters = {
      q: String(data.get('q') || '').trim(),
      category: String(data.get('category') || ''),
      risk_level: String(data.get('risk_level') || '')
    };
    state.offset = 0;
    loadEvents();
  }

  function onKeydown(event) {
    const row = event.target.closest('[data-oc-event-key]');
    if (!row || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    toggleEvent(row.dataset.ocEventKey);
  }

  function init() {
    refresh();
  }

  global.OpsCenter = { onShow: refresh, refresh };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
