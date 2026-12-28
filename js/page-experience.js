/* Page presentation, navigation and accessible interaction only.
 * Do not calculate architecture, change revisions, or draw a second topology here.
 * Coordination: docs/collaboration/presentation-review.md.
 */
(function (global) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const q = (selector, base) => (base || document).querySelector(selector);
  const qa = (selector, base) => [...(base || document).querySelectorAll(selector)];
  let frame = 0;
  const later = (callback) => {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; callback(); });
  };
  const motion = () => global.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';

  function tabSet(list, tabs, onSelect) {
    if (!list || !tabs.length) return;
    function current() { return tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') || tabs[0]; }
    function sync() { tabs.forEach((tab) => { tab.tabIndex = tab === current() ? 0 : -1; }); }
    list.addEventListener('click', (event) => { if (event.target.closest('[role="tab"]')) later(sync); });
    list.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const tab = event.target.closest('[role="tab"]');
      if (!tab) return;
      const index = tabs.indexOf(tab);
      const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1]
        : tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      onSelect(next); next.focus(); sync();
    });
    sync();
  }

  function setupTabs() {
    const workspaces = qa('[data-workspace]');
    workspaces.forEach((button, index) => {
      const name = button.dataset.workspace;
      const panel = $('workspace-' + name);
      button.id = 'workspaceTab-' + name;
      button.setAttribute('aria-controls', panel.id);
      // BOM already contains its own aside/main landmarks. An enclosing
      // region or tabpanel would make its native main landmark non-top-level.
      if (name === 'bom') panel.removeAttribute('role');
      else panel.setAttribute('role', 'tabpanel');
      if (name === 'bom') {
        panel.removeAttribute('aria-labelledby');
        panel.removeAttribute('tabindex');
      } else {
        panel.setAttribute('aria-labelledby', button.id);
        panel.tabIndex = 0;
      }
      const title = [...button.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)?.textContent.trim() || button.textContent.trim();
      const detail = q('small', button)?.textContent.trim() || '';
      const titleSpan = document.createElement('span');
      titleSpan.className = ['bom', 'rack', 'projects'].includes(name) ? 'project-nav-title' : 'nf-workspace-title';
      titleSpan.textContent = title;
      button.replaceChildren(titleSpan);
      if (detail) { const small = document.createElement('small'); small.textContent = detail; button.append(small); }
    });
    tabSet(q('.project-nav-items'), workspaces, (button) => global.WorkspaceNavigation?.switchTo(button.dataset.workspace));

    const tabs = qa('.tabs [data-tab]');
    tabs.forEach((button) => {
      const panel = $('tab-' + button.dataset.tab);
      button.id = 'resultTab-' + button.dataset.tab;
      button.setAttribute('aria-controls', panel.id);
      panel.setAttribute('aria-labelledby', button.id);
    });
    tabSet(q('.tabs'), tabs, (button) => global.BOMStudio?.switchTab(button.dataset.tab));
  }

  function closeExport(restoreFocus) {
    const menu = $('exportCsvMenu');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    $('exportCsvBtn').setAttribute('aria-expanded', 'false');
    if (restoreFocus) $('exportCsvBtn').focus();
  }
  function setupExport() {
    const trigger = $('exportCsvBtn');
    const menu = $('exportCsvMenu');
    if (!trigger || !menu) return;
    trigger.setAttribute('aria-controls', menu.id);
    trigger.title = '导出当前 BOM：CSV、Excel 或共享架构 JSON';
    const items = qa('button', menu);
    items.forEach((button) => {
      const description = q('small', button);
      if (description) {
        const kind = [
          button.dataset.format || 'item',
          button.dataset.excelLang || button.dataset.lang,
          button.dataset.pricing,
        ].filter(Boolean).join('-') || 'item';
        description.id = `${menu.id}-${kind}-description`;
        button.setAttribute('aria-describedby', description.id);
      }
    });
    trigger.addEventListener('click', () => {
      // The original handler has already toggled hidden when this listener runs.
      if (!menu.hidden) items[0].focus({ preventScroll: true });
    });
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeExport(true); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = Math.max(0, items.indexOf(document.activeElement));
      const target = event.key === 'Home' ? items[0] : event.key === 'End' ? items[items.length - 1]
        : items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
      target.focus();
    });
    trigger.addEventListener('keydown', (event) => {
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      if (menu.hidden) trigger.click();
      (event.key === 'ArrowDown' ? items[0] : items[items.length - 1]).focus();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || menu.hidden) return;
      event.preventDefault(); event.stopPropagation(); closeExport(true);
    });
    document.addEventListener('click', (event) => { if (!event.target.closest('#exportMenuWrap')) closeExport(false); });
    document.addEventListener('focusin', (event) => {
      if (!menu.hidden && !event.target.closest('#exportMenuWrap')) closeExport(false);
    });
    qa('[data-workspace]').forEach((button) => button.addEventListener('click', () => closeExport(false)));
    const json = $('exportJsonBtn');
    if (json) {
      const label = [...json.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() === 'JSON');
      if (label) label.textContent = ' BOM JSON';
      json.title = '下载完整的当前 BOM 数据包（包含共享架构数据）';
      json.setAttribute('aria-label', '下载完整的当前 BOM 数据包 JSON');
    }
    const architectureDescription = qa('small', menu).find((node) => node.textContent.includes('架构会话'));
    if (architectureDescription) architectureDescription.textContent = '包含设计输入、拓扑与校验，供协作使用';
  }

  function syncChrome() {
    const name = global.WorkspaceNavigation?.getCurrent() || 'bom';
    q('.app-shell')?.setAttribute('data-current-workspace', name);
    qa('[data-workspace]').forEach((button) => {
      button.tabIndex = button.getAttribute('aria-selected') === 'true' ? 0 : -1;
    });
    qa('.tabs [data-tab]').forEach((button) => {
      const panel = $('tab-' + button.dataset.tab);
      button.tabIndex = button.getAttribute('aria-selected') === 'true' ? 0 : -1;
      const hint = q('.scroll-hint', panel);
      if (hint) hint.id = 'scrollHint-' + button.dataset.tab;
    });
    const edit = $('editTopologyBtn');
    // The retired logical diagram used to be this button's target. It now opens
    // the physical topology editor, which is the only place nodes are edited.
    if (edit) {
      edit.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        global.BOMStudio?.openPhysicalEditor();
      }, true);
    }
    const actions = q('.architecture-primary-controls');
    if (actions) actions.setAttribute('role', 'group');
    if (actions && !q('.edit-control-note', actions)) {
      const span = document.createElement('span');
      span.className = 'edit-control-note'; span.id = 'architectureEditNote';
      span.textContent = '逻辑节点编辑；端口与介质请在「物理拓扑」中保存';
      edit?.setAttribute('aria-describedby', span.id);
      actions.prepend(span);
    }
    const sourceHall = $('workspace-rack');
    if (sourceHall && !sourceHall.hidden) syncRackControls();
  }

  function wrapWorkspaceSwitch() {
    const navigation = global.WorkspaceNavigation;
    if (!navigation || navigation.switchTo.__presentationWrapped) return;
    const original = navigation.switchTo;
    const wrapped = (...args) => {
      const result = original(...args);
      syncChrome();
      if (args[1]?.resetScroll !== false) global.scrollTo({ top: 0, behavior: 'instant' });
      if (args[0] === 'projects') buildProjectEmptyState();
      return result;
    };
    wrapped.__presentationWrapped = true;
    navigation.switchTo = wrapped;
  }

  function setupResultJump() {
    q('.mobile-results-jump')?.addEventListener('click', (event) => {
      event.preventDefault();
      const hero = $('hero');
      if (!hero) return;
      const headerHeight = q('.topbar')?.getBoundingClientRect().height || 0;
      hero.style.scrollMarginTop = `${headerHeight + 16}px`;
      hero.scrollIntoView({ behavior: motion(), block: 'start' });
      const title = $('heroTitle');
      title?.setAttribute('tabindex', '-1');
      title?.focus({ preventScroll: true });
    });
  }

  // Mobile: keep the result entry persistent and fold secondary inputs by default.
  function setupMobileNav() {
    const form = $('designForm');
    const sidebar = q('.sidebar');
    if (!form || !sidebar) return;
    const media = global.matchMedia('(max-width: 760px)');
    let cue = null;
    let secondary = [];
    let toggle = null;
    const apply = () => {
      const mobile = media.matches;
      const sections = qa('.field-group', form);
      if (mobile) {
        if (!cue) {
          cue = document.createElement('nav');
          cue.className = 'mobile-cue';
          cue.setAttribute('aria-label', '移动端快捷导航');
          cue.innerHTML = '<button type="button" data-cue="inputs">编辑参数</button><button type="button" data-cue="results">查看结果</button>';
          document.body.append(cue);
          cue.addEventListener('click', (event) => {
            const target = event.target.closest('[data-cue]');
            if (!target) return;
            if (target.dataset.cue === 'inputs') sidebar.scrollIntoView({ behavior: 'smooth', block: 'start' });
            else $('hero')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        }
        // Sections 03-06 are secondary on first visit; 01-02 stay visible.
        secondary = sections.slice(2);
        if (!toggle) {
          toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'mobile-secondary-toggle';
          toggle.setAttribute('aria-expanded', 'false');
          toggle.textContent = '显示网络 / 服务器 / Shuffle / BOM 范围输入';
          toggle.addEventListener('click', () => {
            const expand = toggle.getAttribute('aria-expanded') !== 'true';
            toggle.setAttribute('aria-expanded', String(expand));
            toggle.textContent = expand ? '收起次要输入' : '显示网络 / 服务器 / Shuffle / BOM 范围输入';
            secondary.forEach((section) => { section.hidden = !expand; });
          });
          sections[1]?.after(toggle);
        }
        if (!secondary.length) secondary = sections.slice(2);
        // Collapse only on the first mobile application, never fight the user's expand choice.
        if (toggle.getAttribute('aria-expanded') !== 'true') {
          secondary.forEach((section) => { section.hidden = true; });
          toggle.hidden = false;
        }
      } else {
        cue?.remove(); cue = null;
        toggle?.remove(); toggle = null;
        secondary.forEach((section) => { section.hidden = false; });
        secondary = [];
      }
      syncCue();
    };
    const syncCue = () => {
      if (cue) cue.hidden = (global.WorkspaceNavigation?.getCurrent?.() || 'bom') !== 'bom';
    };
    apply();
    media.addEventListener('change', apply);
    document.addEventListener('nf:workspace-changed', syncCue);
  }

  function setupSidebar() {
    const sidebar = q('.sidebar');
    const form = $('designForm');
    if (sidebar && form) {
      const sections = qa('.field-group', form);
      const nav = document.createElement('nav');
      nav.className = 'input-section-nav'; nav.setAttribute('aria-label', '快速前往设计输入分组');
      sections.forEach((section, index) => {
        section.id = section.id || ('designSection-' + (index + 1));
        const label = section.querySelector('.group-title')?.textContent.trim().replace(/^\d+\s*/, '') || '';
        const button = document.createElement('button');
        button.type = 'button'; button.textContent = String(index + 1).padStart(2, '0');
        button.title = `前往 ${label}`; button.setAttribute('aria-label', `前往 ${label}`);
        button.setAttribute('aria-pressed', String(index === 0));
        button.addEventListener('click', () => {
          const target = section.getBoundingClientRect().top - sidebar.getBoundingClientRect().top + sidebar.scrollTop - 10;
          sidebar.scrollTo({ top: Math.max(0, target), behavior: motion() });
          qa('button', nav).forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
        });
        nav.append(button);
      });
      sidebar.insertBefore(nav, form);
      // Freeze is a prerequisite to Rack Layout, not an unlabeled end-of-form action.
      const snapshot = q('.bom-version-save', form);
      sections[0]?.after(snapshot);
      if (snapshot) {
        q('p', snapshot).textContent = '作为 Rack 布局的固定输入；后续设计修改不影响该快照。';
        $('savedBomStatus')?.setAttribute('role', 'status');
      }
      const note = document.createElement('p');
      note.className = 'sidebar-scroll-note';
      note.id = 'sidebarScrollNote'; note.textContent = '六组输入，可使用下方编号快速跳转';
      q('.sidebar-head > div', sidebar)?.append(note);
      form.setAttribute('aria-describedby', note.id);
      // 自定义设计在侧边栏与两套 NV RD 并列；切换基础时让编号导航与提示文案跟上。
      const defaultNote = note.textContent;
      document.addEventListener('bomstudio:network', (event) => {
        const custom = !!(event && event.detail && event.detail.networkType === 'custom');
        qa('button', nav).forEach((button, index) => {
          const section = sections[index];
          button.disabled = custom && !!section && section.hidden;
        });
        note.textContent = custom
          ? '自定义设计模式：RD 参数分组已收起，输入来自拓扑画布'
          : defaultNote;
        updateSidebar();
      });
      const ctaButton = $('generateBtn');
      if (ctaButton) {
        q('span', ctaButton).textContent = '查看 BOM 结果';
        q('p', ctaButton.parentElement).textContent = '设计已实时计算。点击查看结果；人工编辑或冻结版本仍使用各自按钮。';
        ctaButton.title = '查看最新计算结果；不改变输入、人工覆盖或已冻结版本';
        ctaButton.addEventListener('click', () => {
          global.BOMStudio?.switchTab('bom');
          q('.tabs')?.scrollIntoView({ block: 'start', behavior: motion() });
          const heading = q('#tab-bom .bom-title h3');
          heading?.setAttribute('tabindex', '-1'); heading?.focus({ preventScroll: true });
        });
      }
      function updateSidebar() {
        sidebar.dataset.overflowing = String(sidebar.scrollHeight > sidebar.clientHeight + 2);
        if (sidebar.scrollTop < 4) return;
        const top = sidebar.getBoundingClientRect().top + 64;
        let active = 0;
        sections.forEach((section, index) => { if (section.getBoundingClientRect().top <= top) active = index; });
        qa('button', nav).forEach((button, index) => button.setAttribute('aria-pressed', String(active === index)));
      }
      sidebar.addEventListener('scroll', () => later(updateSidebar), { passive: true });
      global.addEventListener('resize', () => later(updateSidebar));
      updateSidebar();
    }
    $('bomBody')?.addEventListener('keydown', (event) => {
      const row = event.target.closest('.group-row[role="button"]');
      if (!row || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault(); row.click();
    });
    const generateForm = $('designForm');
    generateForm?.addEventListener('submit', () => {
      const result = global.BOMStudio?.getResult();
      if (result?.valid) global.BOMStudio.toast('BOM 已实时更新，点击查看结果');
    });
  }

  function syncResult() {
    const result = global.BOMStudio?.getResult();
    if (!result?.valid) return;
    qa('.badge', $('heroBadges')).forEach((badge) => {
      const text = badge.textContent.trim();
      badge.hidden = text.startsWith('HPS') || text.startsWith('普通');
    });
    qa('.kpi', $('kpiGrid')).forEach((card) => {
      const label = q('.kpi-label', card)?.textContent.trim();
      if (label === '光模块总量') {
        card.hidden = !result.input.includeOptics;
        if (result.input.includeOptics) card.removeAttribute('aria-label');
        else card.setAttribute('aria-label', '光模块未纳入当前 BOM');
      }
      if (label === 'Control Leaf 端口') q('.kpi-label', card).textContent = 'Control Leaf 下行利用率';
    });
    qa('.group-row', $('bomBody')).forEach((row) => {
      const expanded = !row.nextElementSibling?.classList.contains('group-row') && row.nextElementSibling?.style.display !== 'none';
      const name = row.textContent.replace(/^\s*[−+]\s*/, '').trim();
      row.tabIndex = 0; row.setAttribute('role', 'button'); row.setAttribute('aria-expanded', String(expanded));
      row.setAttribute('aria-label', `${name}，${expanded ? '收起' : '展开'}分组`);
    });
    const collapse = $('collapseBtn');
    if (collapse) {
      collapse.setAttribute('aria-controls', 'bomBody');
      const expanded = q('.group-row[aria-expanded="true"]', $('bomBody'));
      collapse.textContent = expanded ? '全部折叠' : '全部展开';
      collapse.setAttribute('aria-expanded', String(Boolean(expanded)));
    }
    // Only present these controls on compact screens; the same existing cells
    // remain visible on desktop and drive the expanded text, without new data.
    qa('.item-row', $('bomBody')).forEach((row, index) => {
      const modelCell = q('.col-model', row);
      if (!modelCell || q('.ui-details-toggle', modelCell)) return;
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'ui-details-toggle';
      button.textContent = '说明与依据'; button.setAttribute('aria-expanded', 'false');
      const detailId = `bom-item-detail-${index}`;
      const detail = document.createElement('tr');
      detail.className = 'ui-item-detail'; detail.id = detailId; detail.hidden = true;
      const cell = document.createElement('td'); cell.colSpan = 6;
      const description = q('.col-desc', row)?.textContent.trim() || '当前行没有附加说明';
      const basis = q('.col-basis', row)?.textContent.trim() || '无附加计算依据';
      [['说明', description], ['计算依据', basis]].forEach(([label, text]) => {
        const title = document.createElement('strong'); title.textContent = label;
        const paragraph = document.createElement('p'); paragraph.textContent = text;
        cell.append(title, paragraph);
      });
      detail.append(cell); row.after(detail);
      button.setAttribute('aria-controls', detail.id); modelCell.append(button);
    });
    qa('[data-cat]', $('bomMeta')).forEach((button) => {
      const active = button.classList.contains('active');
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function setupItemDetails() {
    $('bomBody')?.addEventListener('click', (event) => {
      const button = event.target.closest('.ui-details-toggle');
      if (!button) return;
      const detail = $(button.getAttribute('aria-controls'));
      if (!detail) return;
      detail.hidden = !detail.hidden;
      button.setAttribute('aria-expanded', String(!detail.hidden));
      button.textContent = detail.hidden ? '说明与依据' : '收起明细';
    });
  }



  function syncRackControls() {
    if (!$('layoutInputPanel')) return;
    $('bomSourceSummary')?.setAttribute('role', 'status');
    $('hallSourceSummary')?.setAttribute('role', 'status');
    // The source session's explicit done state is authoritative, not a BOM name.
    const hasSource = $('stepBom')?.classList.contains('done');
    const hasHall = $('stepHall')?.classList.contains('done');
    const ready = !$('layoutResultView')?.hidden;
    const choose = q('[data-layout-action="choose-bom"]');
    if (choose) {
      choose.disabled = !$('layoutBomVersion')?.value;
      choose.title = choose.disabled ? '请先冻结一个 BOM，再在此列表中选择' : '将所选冻结版本设置为 Rack 布局的来源';
    }
    ['export-bom', 'start-layout'].forEach((name) => {
      const button = q(`[data-layout-action="${name}"]`);
      if (!button) return;
      button.disabled = name === 'export-bom' ? !hasSource : !(hasSource && hasHall);
      if (button.disabled) {
        if (!button.dataset.prerequisiteTitle) button.dataset.prerequisiteTitle = button.title;
        button.title = !hasSource ? '请先选择并使用冻结的 BOM 版本' : '请先录入并保存实际 Data Hall';
      } else if (button.dataset.prerequisiteTitle !== undefined) { button.title = button.dataset.prerequisiteTitle; }
    });
    ['stepBom', 'stepHall', 'stepPlace'].forEach((id) => { $(id)?.removeAttribute('aria-current'); });
    $('stepBom')?.classList.toggle('active', !hasSource);
    $('stepHall')?.classList.toggle('active', hasSource && !hasHall);
    (ready ? $('stepPlace') : hasSource && !hasHall ? $('stepHall') : !hasSource ? $('stepBom') : null)?.setAttribute('aria-current', 'step');
  }

  function buildProjectEmptyState() {
    const target = $('projectList');
    if (!target) return;
    if (q('.empty-library', target) && !q('[data-workspace-jump]', target)) {
      target.insertAdjacentHTML('beforeend', '<button class="btn btn-primary btn-small library-next" type="button" data-workspace-jump="bom">前往 BOM Studio，冻结第一版 BOM →</button>');
    }
    q('[data-workspace-jump]', target)?.addEventListener('click', (event) => global.WorkspaceNavigation?.switchTo(event.currentTarget.dataset.workspaceJump));
  }

  function setupRack() {
    $('layoutStudio')?.addEventListener('change', () => syncRackControls());
    $('layoutStudio')?.addEventListener('click', () => syncRackControls());
    // Prerequisite availability is transactional UI state, not animation.
    // Refresh it directly after the matching DOM/state change, never in a later frame.
    const observer = new MutationObserver(() => { syncRackControls(); buildProjectEmptyState(); });
    if ($('layoutStudio')) observer.observe($('layoutStudio'), { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class'] });
    if ($('projectList')) observer.observe($('projectList'), { subtree: true, childList: true });
    document.addEventListener('keydown', (event) => {
      const label = event.target.closest('.input-source-tools label[role="button"], .rl-import[role="button"]');
      if (!label || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      q('input[type="file"]', label)?.click();
    });
    const attributes = new MutationObserver(() => later(() => {
      qa('.input-source-tools label').forEach((label) => {
        label.setAttribute('role', 'button'); label.tabIndex = 0;
        label.setAttribute('aria-label', label.textContent.trim());
      });
      q('.rl-import')?.setAttribute('role', 'button');
      if (q('.rl-import')) q('.rl-import').tabIndex = 0;
    }));
    if ($('workspace-rack')) attributes.observe($('workspace-rack'), { subtree: true, childList: true });
  }

  function setupBackToTop() {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'to-top'; button.id = 'pageBackToTop';
    button.textContent = '↑ 返回顶部'; button.hidden = true;
    button.setAttribute('aria-label', '返回页面顶部');
    button.addEventListener('click', () => {
      global.scrollTo({ top: 0, behavior: motion() });
      q('.project-nav-items [aria-selected="true"]')?.focus({ preventScroll: true });
    });
    document.body.append(button);
    global.addEventListener('scroll', () => later(() => {
      const content = qa('.workspace-view').find((node) => !node.hidden);
      button.hidden = !content || content.getBoundingClientRect().bottom < global.innerHeight + 120 || global.scrollY < global.innerHeight * 1.5;
    }), { passive: true });
  }

  function init() {
    try {
      wrapWorkspaceSwitch(); setupTabs(); setupExport(); setupSidebar(); setupResultJump(); setupMobileNav(); setupItemDetails(); setupRack(); setupBackToTop();
      syncChrome(); syncResult(); syncRackControls(); buildProjectEmptyState();
      if (q('.project-nav-items')) new MutationObserver(() => syncChrome()).observe(q('.project-nav-items'), { subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
      qa('.tab-panel').forEach((panel) => new MutationObserver(() => syncChrome()).observe(panel, { attributes: true, attributeFilter: ['hidden'] }));
      ['heroBadges', 'kpiGrid', 'bomBody', 'bomMeta'].forEach((id) => {
        if ($(id)) new MutationObserver(() => later(syncResult)).observe($(id), { childList: true, subtree: true });
      });
    } catch (error) { console.error('Page presentation initialization:', error); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
