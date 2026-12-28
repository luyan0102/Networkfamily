/* PART 4 operations dashboard: project/room KPIs, unified alerts, topology guide. */
(function (global) {
  'use strict';
  const NF = global.NF = global.NF || {};
  const state = {
    projects: [], projectId: '', room: '', alerts: [], summary: null, topology: null, monitor: null,
    loading: false, busy: '', error: '', filters: { source: '', severity: '', status: 'open', q: '' },
    refreshSeconds: 30, timer: null, selectedAlertId: '', initialized: false, root: null, host: null, request: 0
  };
  const esc = (value) => NF.escapeHtml ? NF.escapeHtml(value) : String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = (value) => Number(value || 0).toLocaleString('en-US');
  const SEVERITY = { critical: '严重', high: '高危', warning: '告警', info: '信息' };
  const SOURCE = { tacacs: 'TACACS', switch: 'Switch', syslog: 'Syslog', nightingale: 'Nightingale' };
  const STATUS = { open: '未处理', acknowledged: '已确认', in_progress: '处理中', closed: '已关闭' };
  const fmtTime = (value) => { if (!value) return '—'; const d = new Date(value); return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('zh-CN', { hour12: false }); };

  function authenticated() { try { return Boolean(NF.auth?.isAuthenticated?.() && !NF.auth?.isOffline?.()); } catch (error) { return false; } }
  function hasPerm(p) { try { return Boolean(NF.auth?.hasPermission?.(p)); } catch (error) { return false; } }
  function isAdmin() { try { return Boolean(NF.auth?.hasRole?.('admin')); } catch (error) { return false; } }
  function toast(msg, error) { NF.toast?.(msg, error); }

  function queryString(extra) {
    const params = new URLSearchParams();
    if (state.projectId) params.set('project_id', state.projectId);
    if (state.room) params.set('room', state.room);
    Object.entries(Object.assign({}, state.filters, extra || {})).forEach(([k, v]) => { if (v !== '' && v !== null && v !== undefined) params.set(k, v); });
    return params.toString();
  }

  function ensureRoot() {
    if (state.root?.isConnected) return state.host;
    const workspace = document.getElementById('workspace-ops');
    if (!workspace) return null;
    let host = document.getElementById('opsAlertsRoot');
    if (!host) { host = document.createElement('div'); host.id = 'opsAlertsRoot'; const legacy = document.getElementById('opsCenterRoot'); if (legacy) workspace.insertBefore(host, legacy); else workspace.append(host); }
    if (!host.querySelector('[data-oa-root]')) host.innerHTML = '<div class="oa-root" data-oa-root></div>';
    state.root = host.querySelector('[data-oa-root]');
    state.host = host;
    return host;
  }

  function severityBadge(value) { const label = SEVERITY[value] || value || '信息'; return `<span class="oa-badge oa-badge--${esc(value || 'info')}">${esc(label)}</span>`; }
  function sourceBadge(value) { return `<span class="oa-source">${esc(SOURCE[value] || value || '未知')}</span>`; }
  function statusBadge(value) { return `<span class="oa-status oa-status--${esc(value || 'open')}">${esc(STATUS[value] || value || '未处理')}</span>`; }

  function activeAlert() { return state.alerts.find((a) => String(a.id) === String(state.selectedAlertId)) || null; }
  function topologyAlerts() { return Array.isArray(state.topology?.alerts) ? state.topology.alerts : []; }
  function highlightNodeIds() {
    const alert = activeAlert();
    if (alert) {
      const ref = topologyAlerts().find((a) => String(a.id) === String(alert.id));
      if (ref && Array.isArray(ref.match_nodes) && ref.match_nodes.length) return new Set(ref.match_nodes);
    }
    return new Set();
  }

  function renderTopology() {
    const topo = state.topology;
    if (!topo) return '<div class="oa-empty">选择项目后加载项目资产机架位 / 端口连接表拓扑。</div>';
    const allNodes = Array.isArray(topo.nodes) ? topo.nodes : [];
    const allEdges = Array.isArray(topo.edges) ? topo.edges : [];
    const allRacks = allNodes.filter((node) => node.type === 'rack');
    const racks = state.room ? allRacks.filter((node) => node.room === state.room) : allRacks;
    const allowedRackCodes = state.room ? new Set(racks.map((node) => node.rack_code)) : null;
    const nodes = allowedRackCodes
      ? allNodes.filter((node) => node.type === 'rack' ? allowedRackCodes.has(node.rack_code) : (!node.rack_code || allowedRackCodes.has(node.rack_code)))
      : allNodes;
    const allowedIds = new Set(nodes.map((node) => node.id));
    const edges = allowedRackCodes ? allEdges.filter((edge) => allowedIds.has(edge.from) && allowedIds.has(edge.to)) : allEdges;
    const highlighted = highlightNodeIds();
    const rackSpaces = nodes.filter((node) => node.type === 'device' && node.source === 'asset_rack');
    const connDevices = nodes.filter((node) => node.type === 'device' && node.source === 'connection');
    const links = edges.filter((edge) => edge.kind === 'link');
    const byRack = new Map();
    nodes.forEach((node) => {
      if (!node.rack_code) return;
      if (!byRack.has(node.rack_code)) byRack.set(node.rack_code, []);
      byRack.get(node.rack_code).push(node);
    });
    const rackCards = racks.slice(0, 120).map((rack) => {
      const members = byRack.get(rack.rack_code) || [];
      const assetMembers = members.filter((m) => m.source === 'asset_rack');
      const connMembers = members.filter((m) => m.source === 'connection');
      const hot = highlighted.has(rack.id) || members.some((m) => highlighted.has(m.id));
      const roles = [...new Set(assetMembers.map((m) => m.role_code).filter(Boolean))].slice(0, 6);
      return `<article class="oa-rack${hot ? ' is-hot' : ''}" data-oa-node="${esc(rack.id)}" data-oa-rack="${esc(rack.rack_code)}">
        <strong>${esc(rack.label)}</strong><small>${esc(rack.room || '')}</small>
        <div class="oa-rack-tags">${roles.map((role) => `<span>${esc(role)}</span>`).join('')}${connMembers.length ? `<span class="conn">连接设备 ${connMembers.length}</span>` : ''}</div>
        <small>资产机位 ${assetMembers.length} · U位设备</small>
      </article>`;
    }).join('');
    const linkRows = links.slice(0, 80).map((edge) => {
      const a = nodes.find((node) => node.id === edge.from);
      const b = nodes.find((node) => node.id === edge.to);
      const hot = highlighted.has(edge.from) || highlighted.has(edge.to);
      return `<li class="${hot ? 'is-hot' : ''}"><code>${esc(a?.label || edge.from)}</code><span>↔</span><code>${esc(b?.label || edge.to)}</code><small>${esc(edge.label || '')}</small></li>`;
    }).join('');
    const matched = activeAlert() ? [...highlighted].map((id) => nodes.find((node) => node.id === id)).filter(Boolean) : [];
    const matchBlock = activeAlert() ? `<div class="oa-topo-match"><strong>告警定位：</strong>${esc(activeAlert().title)} ${activeAlert().device_ip ? `· ${esc(activeAlert().device_ip)}` : ''} ${activeAlert().rack_code ? `· 机柜 ${esc(activeAlert().rack_code)}` : ''}<div class="oa-match-list">${matched.length ? matched.slice(0, 12).map((node) => `<span class="oa-node-chip${highlighted.has(node.id) ? ' is-hot' : ''}">${esc(node.label)}</span>`).join('') : '<span class="oa-muted">未直接命中设备 IP / 机柜，可按机柜与端口连接表人工定位</span>'}</div></div>` : '';
    return `<div class="oa-topo-head"><strong>拓扑视图指引</strong><span>项目资产机架位 ${n(racks.length)} 柜 / ${n(rackSpaces.length)} 机位 · 连接设备 ${n(connDevices.length)} · 端口连接 ${n(links.length)}</span>${topo.revision ? `<span class="oa-revision">已发布连接修订 #${esc(topo.revision.revision_no || '')}</span>` : '<span class="oa-muted">尚无已发布连接表</span>'}</div>
      ${matchBlock}
      <div class="oa-topo-grid">${rackCards || '<div class="oa-empty">项目版本暂无资产机架位机柜数据。</div>'}</div>
      <div class="oa-topo-links"><h5>端口连接 / 对端关系（${n(links.length)}）</h5>${linkRows ? `<ul>${linkRows}</ul>` : '<p class="oa-muted">尚无端口连接表或连接链路。</p>'}</div>`;
  }

  function renderAlertRows() {
    if (state.loading && !state.alerts.length) return '<tr><td colspan="7" class="oa-empty-cell">正在读取告警数据…</td></tr>';
    if (!state.alerts.length) return '<tr><td colspan="7" class="oa-empty-cell">当前筛选条件下没有告警。可调整来源/级别/状态，或由 collector 写入告警。</td></tr>';
    const canOperate = hasPerm('alerts:operate') || isAdmin();
    const activeId = state.selectedAlertId;
    return state.alerts.map((alert) => `<tr class="${String(alert.id) === String(activeId) ? 'is-selected' : ''}" data-oa-alert-row="${esc(alert.id)}">
      <td>${severityBadge(alert.severity)}<small>${sourceBadge(alert.source)}</small></td>
      <td><strong>${esc(alert.title || '未命名告警')}</strong><small>${esc(alert.message || '')}</small></td>
      <td><code>${esc(alert.device_ip || '—')}</code><small>${esc(alert.rack_code || '')}${alert.asset_no ? ` · ${esc(alert.asset_no)}` : ''}</small></td>
      <td>${statusBadge(alert.status)}<small>${esc(alert.assignee || '未指派')}</small></td>
      <td><small>${esc(alert.notes || '—')}</small><small>${fmtTime(alert.last_seen_at)}</small></td>
      <td><div class="oa-row-actions">
        <button type="button" class="btn btn-small" data-oa-action="locate" data-oa-id="${esc(alert.id)}">定位拓扑</button>
        ${canOperate ? `
          ${alert.status === 'open' ? `<button type="button" class="btn btn-small" data-oa-action="ack" data-oa-id="${esc(alert.id)}">确认</button>` : ''}
          <button type="button" class="btn btn-small" data-oa-action="assign" data-oa-id="${esc(alert.id)}">指派</button>
          <button type="button" class="btn btn-small" data-oa-action="note" data-oa-id="${esc(alert.id)}">备注</button>
          ${alert.status !== 'closed' ? `<button type="button" class="btn btn-small" data-oa-action="close" data-oa-id="${esc(alert.id)}">关闭</button>` : `<button type="button" class="btn btn-small" data-oa-action="reopen" data-oa-id="${esc(alert.id)}">重新打开</button>`}
        ` : ''}
      </div></td>
    </tr>`).join('');
  }

  function renderTrend() {
    const trend = Array.isArray(state.summary?.trend) ? state.summary.trend.slice(-14) : [];
    const head = `<div class="oa-section-head"><div><span class="eyebrow">TREND · 告警趋势</span><h3>最近 7 天告警趋势（按天 / 按级别）</h3></div><span class="oa-muted">${state.room ? `机房 ${esc(state.room)}` : '当前筛选范围'}</span></div>`;
    if (!trend.length) return `<section class="oa-trend-card" aria-label="告警趋势">${head}<div class="oa-empty">当前筛选条件下最近 7 天没有告警记录。</div></section>`;
    const totals = trend.map((day) => ['critical', 'high', 'warning', 'info'].reduce((sum, key) => sum + Number(day[key] || 0), 0));
    const max = Math.max(1, ...totals);
    const bars = trend.map((day, index) => {
      const total = totals[index];
      const height = total ? Math.max(8, Math.round((total / max) * 100)) : 3;
      const segments = ['critical', 'high', 'warning', 'info'].map((severity) => {
        const count = Number(day[severity] || 0);
        if (!count || !total) return '';
        return `<i class="oa-trend-seg oa-trend-seg--${severity}" style="height:${Math.max(6, Math.round((count / total) * 100))}%" title="${SEVERITY[severity]} ${count} 条"></i>`;
      }).join('');
      const date = String(day.date || '').slice(5);
      return `<div class="oa-trend-col" title="${esc(day.date || '')} · 共 ${total} 条"><b>${total}</b><div class="oa-trend-bar" style="height:${height}%">${segments || '<i class="oa-trend-seg oa-trend-seg--info"></i>'}</div><span>${esc(date)}</span></div>`;
    }).join('');
    const legend = Object.entries(SEVERITY).map(([key, label]) => `<span><i class="oa-trend-dot oa-trend-seg--${key}"></i>${label}</span>`).join('');
    return `<section class="oa-trend-card" aria-label="告警趋势">${head}<div class="oa-trend-chart" role="img" aria-label="最近 7 天告警趋势柱状图">${bars}</div><div class="oa-trend-legend">${legend}</div></section>`;
  }

  function render(host) {
    const root = host.querySelector('[data-oa-root]');
    if (!root) return;
    if (!authenticated()) {
      root.innerHTML = `<section class="oa-gate"><span class="eyebrow">PART 4 · 项目运维</span><h2>请先登录云端后使用项目运维</h2><p>所有登录用户默认拥有项目运维权限；实施交付权限与项目运维权限分开授予。</p></section>`;
      return;
    }
    const project = state.projects.find((item) => String(item.id) === String(state.projectId));
    const summary = state.summary || {};
    const bySeverity = summary.by_severity || {};
    const topoNodes = Array.isArray(state.topology?.nodes) ? state.topology.nodes : [];
    const allRacks = topoNodes.filter((node) => node.type === 'rack');
    const rooms = [...new Set(allRacks.map((node) => node.room).filter(Boolean))];
    const roomRackCodes = state.room ? new Set(allRacks.filter((node) => node.room === state.room).map((node) => node.rack_code)) : null;
    const rackCount = roomRackCodes ? roomRackCodes.size : allRacks.length;
    const deviceCount = topoNodes.filter((node) => node.type === 'device' && (!roomRackCodes || roomRackCodes.has(node.rack_code))).length;
    const projectsOptions = ['<option value="">全部项目 / 未按项目过滤</option>', ...state.projects.map((item) => `<option value="${esc(item.id)}"${String(item.id) === String(state.projectId) ? ' selected' : ''}>${esc(item.name)}${item.code ? ` (${esc(item.code)})` : ''}${item.stage ? ` · ${esc(item.stage)}` : ''}</option>`)].join('');
    const roomOptions = ['<option value="">全部机房</option>', ...rooms.map((room) => `<option value="${esc(room)}"${String(room) === String(state.room) ? ' selected' : ''}>${esc(room)}</option>`)].join('');
    const canConfig = hasPerm('ops:config') || isAdmin();
    const monitor = state.monitor || {};
    root.innerHTML = `<header class="oa-header">
        <div><span class="eyebrow">PART 4 · 项目运维 · OPERATIONS DASHBOARD</span><h2>项目运维 · 监控大屏</h2><p>所有登录用户默认可访问并操作告警（确认 / 备注 / 指派 / 关闭 / 重开 / 导出，写审计）；监控配置仅管理员或授权运维维护。</p></div>
        <div class="oa-toolbar">
          <label><span>项目</span><select data-oa-project>${projectsOptions}</select></label>
          <label><span>机房</span><select data-oa-room${state.projectId ? '' : ' disabled'}>${roomOptions}</select></label>
          <label><span>自动刷新</span><select data-oa-refresh>${[15, 30, 60].map((sec) => `<option value="${sec}"${state.refreshSeconds === sec ? ' selected' : ''}>${sec}s</option>`).join('')}<option value="0"${state.refreshSeconds === 0 ? ' selected' : ''}>关闭</option></select></label>
          <button class="btn btn-small" type="button" data-oa-action="refresh">刷新</button>
          ${canConfig ? `<button class="btn btn-small" type="button" data-oa-action="nightingale-sync"${state.busy ? ' disabled' : ''}>${state.busy === 'nightingale-sync' ? '拉取中…' : '拉取 Nightingale 告警'}</button>` : ''}
          <button class="btn btn-small" type="button" data-oa-action="export">导出告警 Excel</button>
        </div>
      </header>
      ${state.error ? `<p class="oa-error" role="alert">${esc(state.error)}</p>` : ''}
      <section class="oa-kpis" aria-label="核心指标">
        <article><span>告警总数</span><b>${n(summary.total)}</b><small>未关闭 ${n(summary.open)}</small></article>
        <article class="oa-kpi--critical"><span>严重 critical</span><b>${n(bySeverity.critical)}</b><small>高危 ${n(bySeverity.high)}</small></article>
        <article><span>资产机柜 / 设备</span><b>${n(rackCount)} / ${n(deviceCount)}</b><small>${state.room ? `机房 ${esc(state.room)}` : '来自项目机架位与连接表'}${topoNodes.length && !rooms.length ? ' · 暂无房间信息' : ''}</small></article>
        <article><span>Nightingale</span><b>${monitor.api_configured ? 'API 已配置' : (monitor.configured ? '仅入口' : '未配置')}</b><small>${esc(monitor.status || 'deferred')} · ${esc(monitor.base_url || '待配置')}</small></article>
      </section>
      ${renderTrend()}
      <section class="oa-main-grid">
        <article class="oa-alerts-card">
          <div class="oa-section-head"><div><span class="eyebrow">KEY DEVICE ALERTS · 大屏下方告警列表</span><h3>关键设备告警（TACACS / Switch / Syslog / Nightingale）</h3></div><span class="oa-muted">${state.loading ? '加载中…' : `共 ${n(state.alerts.length)} 条`}</span></div>
          <form class="oa-filters" data-oa-filters>
            <label><span>来源</span><select name="source"><option value="">全部</option>${Object.entries(SOURCE).map(([k, v]) => `<option value="${k}"${state.filters.source === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
            <label><span>级别</span><select name="severity"><option value="">全部</option>${Object.entries(SEVERITY).map(([k, v]) => `<option value="${k}"${state.filters.severity === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
            <label><span>状态</span><select name="status"><option value="">全部</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${state.filters.status === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
            <label class="grow"><span>搜索设备 / 标题 / 备注</span><input name="q" value="${esc(state.filters.q)}" placeholder="设备 IP / 机柜 / 告警标题" /></label>
            <button class="btn btn-primary btn-small" type="submit">应用筛选</button>
          </form>
          <div class="oa-table-wrap" tabindex="0" aria-label="关键设备告警列表"><table class="oa-table"><thead><tr><th>级别 / 来源</th><th>告警内容</th><th>设备 / 资产</th><th>状态 / 处理人</th><th>备注 / 最近时间</th><th>操作</th></tr></thead><tbody>${renderAlertRows()}</tbody></table></div>
        </article>
        <article class="oa-topology-card">${renderTopology()}</article>
      </section>`;
  }

  async function loadProjects() {
    if (!authenticated()) return;
    try {
      const result = await NF.api.get('/ops/projects');
      state.projects = Array.isArray(result?.items) ? result.items : [];
      if (state.projectId && !state.projects.some((p) => String(p.id) === String(state.projectId))) state.projectId = '';
      if (!state.projectId && state.projects.length) {
        const operations = state.projects.find((p) => p.stage === 'operations');
        state.projectId = (operations || state.projects[0]).id;
      }
    } catch (error) { state.error = error.message || '读取项目列表失败'; }
  }

  async function refresh(silent) {
    const host = ensureRoot(); if (!host) return;
    if (!authenticated()) { render(host); return; }
    if (!host.querySelector('[data-oa-root]')) render(host);
    const ticket = ++state.request;
    if (!silent) state.loading = true;
    state.error = '';
    if (!state.projects.length) await loadProjects();
    const alertsPath = `/ops/alerts?${queryString({ limit: 100 })}`;
    const summaryPath = `/ops/alerts/summary?${queryString({ hours: 168 })}`;
    const topologyPath = state.projectId ? `/ops/topology-guide?project_id=${encodeURIComponent(state.projectId)}` : null;
    const tasks = [
      NF.api.get(alertsPath), NF.api.get(summaryPath), NF.api.get('/ops/monitor'),
      topologyPath ? NF.api.get(topologyPath) : Promise.resolve(null)
    ];
    const results = await Promise.allSettled(tasks);
    if (ticket !== state.request) return;
    const errors = [];
    if (results[0].status === 'fulfilled') state.alerts = Array.isArray(results[0].value?.items) ? results[0].value.items : []; else errors.push(results[0].reason);
    if (results[1].status === 'fulfilled') state.summary = results[1].value || {}; else errors.push(results[1].reason);
    if (results[2].status === 'fulfilled') state.monitor = results[2].value || {};
    if (results[3].status === 'fulfilled') state.topology = results[3].value || null;
    if (errors.length) state.error = errors[0]?.message || '读取运维数据失败';
    state.loading = false;
    if (state.selectedAlertId && !state.alerts.some((a) => String(a.id) === String(state.selectedAlertId))) state.selectedAlertId = '';
    render(host);
  }

  async function patchAlert(id, payload) {
    if (state.busy) return;
    state.busy = 'patch';
    try {
      await NF.api.patch(`/ops/alerts/${encodeURIComponent(id)}`, payload);
      toast('告警已更新');
      await refresh(true);
    } catch (error) { state.error = error.message || '告警更新失败'; render(ensureRoot()); }
    finally { state.busy = ''; }
  }

  async function exportAlerts() {
    try {
      const response = await NF.api.raw(`/ops/alerts/export.xlsx?${queryString()}`, { headers: { Accept: '*/*' } });
      if (!response.ok) throw new Error(`导出失败（HTTP ${response.status}）`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'ops-alerts.xlsx'; anchor.hidden = true;
      document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { toast(error.message || '导出失败', true); }
  }

  async function syncNightingale() {
    if (state.busy) return;
    state.busy = 'nightingale-sync'; render(ensureRoot());
    try {
      const result = await NF.api.post(`/ops/nightingale/sync${state.projectId ? `?project_id=${encodeURIComponent(state.projectId)}` : ''}`, {});
      toast(`Nightingale 已拉取：新增 ${result?.inserted || 0} / 更新 ${result?.updated || 0}`);
      await refresh(true);
    } catch (error) { state.error = error.message || 'Nightingale 拉取失败'; }
    finally { state.busy = ''; render(ensureRoot()); }
  }

  function onClick(event) {
    const button = event.target.closest('[data-oa-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.oaAction;
    const id = button.dataset.oaId;
    const alert = state.alerts.find((item) => String(item.id) === String(id));
    if (action === 'refresh') return refresh();
    if (action === 'export') return exportAlerts();
    if (action === 'nightingale-sync') return syncNightingale();
    if (action === 'locate') { state.selectedAlertId = id; render(ensureRoot()); ensureRoot().querySelector('.oa-topology-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (!alert) return;
    if (action === 'ack') return patchAlert(id, { status: 'acknowledged' });
    if (action === 'close') return patchAlert(id, { status: 'closed' });
    if (action === 'reopen') return patchAlert(id, { status: 'open' });
    if (action === 'assign') {
      const assignee = global.prompt('指派处理人（可留空清除）', alert.assignee || '');
      if (assignee === null) return;
      return patchAlert(id, { assignee: assignee.trim() });
    }
    if (action === 'note') {
      const notes = global.prompt('处置备注', alert.notes || '');
      if (notes === null) return;
      return patchAlert(id, { notes });
    }
  }

  function onChange(event) {
    const target = event.target;
    if (target.matches('[data-oa-project]')) { state.projectId = target.value; state.room = ''; refresh(); }
    if (target.matches('[data-oa-room]')) { state.room = target.value; refresh(); }
    if (target.matches('[data-oa-refresh]')) { state.refreshSeconds = Number(target.value) || 0; schedule(); }
  }

  function onSubmit(event) {
    if (!event.target.matches('[data-oa-filters]')) return;
    event.preventDefault();
    const data = new FormData(event.target);
    state.filters = { source: String(data.get('source') || ''), severity: String(data.get('severity') || ''), status: String(data.get('status') || ''), q: String(data.get('q') || '').trim() };
    refresh();
  }

  function schedule() {
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
    if (!state.refreshSeconds || !authenticated()) return;
    const active = global.WorkspaceNavigation?.getCurrent?.() === 'ops';
    if (!active) return;
    state.timer = setInterval(() => { if (global.WorkspaceNavigation?.getCurrent?.() === 'ops' && !document.hidden) refresh(true); }, state.refreshSeconds * 1000);
  }

  function init() {
    if (state.initialized || !document.getElementById('workspace-ops')) return;
    state.initialized = true;
    const host = ensureRoot();
    if (!host) return;
    host.addEventListener('click', onClick);
    host.addEventListener('change', onChange);
    host.addEventListener('submit', onSubmit);
    document.addEventListener('nf:auth-changed', () => { state.projects = []; state.projectId = ''; state.room = ''; refresh(); schedule(); });
    document.addEventListener('nf:workspace-changed', (event) => {
      if (event.detail?.name === 'ops') { refresh(); schedule(); } else if (state.timer) { clearInterval(state.timer); state.timer = null; }
    });
    refresh();
  }

  global.OpsAlerts = { refresh, mount: init };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})(window);
