/* Glue between the existing BOM editor and the X6 physical drawing module. */
(function (global) {
  const sessions = new WeakMap();
  const $ = (id) => document.getElementById(id);

  function render(graph, options) {
    const x = global.X6Fabric;
    if (!x || !global.X6) return null;
    const root = $('ptNetworks');
    if (!root) return null;
    const custom = graph.mode === 'custom';
    root.hidden = false;
    $('ptCanvasWrap').hidden = true;
    document.querySelector('.pt-shell').dataset.mode = custom ? 'custom' : 'ra';
    let host = $('x6MainCanvas');
    if (!host) {
      host = document.createElement('div');
      host.id = 'x6MainCanvas';
      host.className = 'x6-stage';
    }
    let palette = null;
    if (custom) {
      palette = document.createElement('div');
      palette.id = 'ptStencilPanel';
      palette.className = 'x6-stencil-panel';
      palette.setAttribute('role', 'group');
      palette.setAttribute('aria-label', '设备模板面板，拖入画布快速创建设备');
    }
    root.replaceChildren(getToolbar(graph, custom), host);
    if (palette) root.appendChild(palette);
    const state = global.PhysicalTopology._state;
    const previous = sessions.get(host);
    if (previous) previous.destroy();
    const plainOn = !!(global.TopologyDesigner && global.TopologyDesigner.plainDisplay && global.TopologyDesigner.plainDisplay());
    const styles = custom
      ? { section: 'custom', autoFit: false, plain: plainOn }
      : {
          section: options.domain || global.PhysicalTopology._state.domain || 'eastwest',
          selectedSu: options.selectedSu || 1,
          pairPages: options.pairPages || global.PhysicalTopology._state.pairPages || {},
              };
    const expanded = $('physicalTopology')?.classList.contains('topology-fullscreen');
    const normalHeight = custom ? 640 : 820;
    host.dataset.normalHeight = String(normalHeight);
    const drawingHeight = expanded ? Math.max(520, ($('physicalTopology').clientHeight || global.innerHeight) - 330) : normalHeight;
    const api = x.render(host, graph, Object.assign(styles, {
      selected: options.selected,
      height: drawingHeight,
      paletteHost: palette,
      onDropTemplate(payload) {
        const designer = global.TopologyDesigner;
        try {
          if (designer && typeof designer.dropTemplate === 'function') designer.dropTemplate(payload);
        } catch (cause) { $('ptValidation').innerHTML = `<div class="pt-errors">${String(cause.message || cause)}</div>`; }
      },
      onConnect({ sourceId, targetId }) {
        const designer = global.TopologyDesigner;
        try {
          if (designer && typeof designer.connectFromCanvas === 'function') designer.connectFromCanvas(sourceId, targetId);
        } catch (cause) { $('ptValidation').innerHTML = `<div class="pt-errors">${String(cause.message || cause)}</div>`; }
      },
      onSelect(selection) {
        const kind = selection.kind === 'edge' ? (custom ? 'custom-link' : 'edge') : (custom ? 'custom-node' : 'node');
        const id = selection.kind === 'edge' ? selection.id : (selection.sourceId || selection.id);
        state.selected = { kind, id };
        const workspace = document.querySelector('.pt-workspace');
        if (workspace?.classList.contains('panel-collapsed')) {
          workspace.classList.remove('panel-collapsed');
          $('ptInspectorToggle').textContent = '收起属性';
          $('ptInspectorToggle').setAttribute('aria-expanded', 'true');
          resize();
        }
        if (global.PhysicalTopology) global.PhysicalTopology.renderInspector();

      },
      onMove({ sourceId, x, y, dx, dy }) {
        const node = graph.nodes.find(n => n.id === sourceId);
        if (!node) return;
        node.x = Math.max(0, Math.round((x + dx) / 10) * 10);
        node.y = Math.max(0, Math.round((y + dy) / 10) * 10);
        state.dirty = true;
        if (global.PhysicalTopology?.renderInspector) global.PhysicalTopology.renderInspector();
      },
      onError(error) {
        $('ptValidation').innerHTML = `<div class="pt-errors">${String(error.message || error)}</div>`;
      }
    }));
    sessions.set(host, api);
    if ($('ptZoomText')) $('ptZoomText').textContent = `${Math.round(api.getScale() * 100)}%`;
        return api;
  }

  function getToolbar(graph, custom) {
    const el = document.createElement('div');
    el.className = 'x6-sheet-tools';
    const result = graph.baseResult;
    const su = result?.arch?.su || 0;
    const selected = global.PhysicalTopology?._state?.selectedSu || 1;
    const plainOn = !!(global.TopologyDesigner && global.TopologyDesigner.plainDisplay && global.TopologyDesigner.plainDisplay());
    const densityToggle = custom
      ? `<button type="button" data-plain-toggle="1" class="btn btn-ghost btn-small" aria-pressed="${plainOn}" title="简略：角色色块 + 名称 + 台数；详细：设备前板与端口规格">${plainOn ? '简略展示' : '详细前板'}</button>`
      : '';
    el.innerHTML = `<span class="legend-item"><i class="x6-legend-spine"></i>Spine / Core 分组示意</span><span class="legend-item"><i class="x6-legend-leaf"></i>Leaf Pair / 下联</span><span class="legend-item"><i class="x6-legend-server"></i>服务器与分组</span>
      ${su > 0 ? `<label class="su-picker">SU 视图<select id="ptSuSelector" aria-label="选择要展开的 SU">${Array.from({ length: su }, (_, i) => `<option value="${i + 1}" ${i + 1 === selected ? 'selected' : ''}>SU-${i + 1}</option>`).join('')}</select><small>其他 SU 保持原规则，不重复计入 BOM</small></label>` : ''}
      ${densityToggle}<button type="button" data-action="fit" class="btn btn-ghost btn-small">适配图纸</button>`;

    /* Same-role hardware is represented by a small, honest sample. */    if (!custom && result?.converged) {
      const cv = result.converged;
      el.querySelector('.su-picker')?.insertAdjacentHTML('beforebegin', `<span class="pair-pickers">${[['ci', 'CI', cv.ciLeaf], ['hps', 'HPS', cv.hpsLeaf], ['control', 'Control', cv.cpLeaf]].map(([role, title, quantity]) => {
        const pairs = Math.ceil(quantity / 2);
        const current = global.PhysicalTopology._state.pairPages?.[role] || 0;
        return `<label>${title} Pair <select data-pair-role="${role}" aria-label="选择 ${title} 的第几对 Leaf">${Array.from({ length: pairs }, (_, index) => `<option value="${index}" ${index === current ? 'selected' : ''}>${index + 1}/${pairs}</option>`).join('')}</select></label>`;
      }).join('')}</span>`);
      el.querySelectorAll('[data-pair-role]').forEach(select => select.addEventListener('change', (event) => {
        global.PhysicalTopology._state.pairPages = global.PhysicalTopology._state.pairPages || {};
        global.PhysicalTopology._state.pairPages[event.target.dataset.pairRole] = Number(event.target.value) || 0;
        global.PhysicalTopology._redraw();
      }));
    }
    el.querySelector('[data-plain-toggle]')?.addEventListener('click', (event) => {
      event.preventDefault();
      if (global.TopologyDesigner && typeof global.TopologyDesigner.togglePlainDisplay === 'function') global.TopologyDesigner.togglePlainDisplay();
    });
    const pairPickers = el.querySelector('.pair-pickers');
    if (pairPickers) pairPickers.style.display = (global.PhysicalTopology._state.domain || 'eastwest') === 'converged' ? 'inline-flex' : 'none';
    if (!custom) {
      el.querySelector('.su-picker')?.insertAdjacentHTML('beforebegin', `<div class="x6-domain-tabs" role="group" aria-label="拓扑域">${[['eastwest', '东西向'], ['converged', 'Converged'], ['oob', 'OOB']].map(([id, label]) => `<button type="button" data-domain="${id}" class="${(global.PhysicalTopology._state.domain || 'eastwest') === id ? 'active' : ''}" aria-pressed="${(global.PhysicalTopology._state.domain || 'eastwest') === id}">${label}</button>`).join('')}</div>`);
      el.querySelectorAll('[data-domain]').forEach(button => button.addEventListener('click', () => {
        global.PhysicalTopology._state.domain = button.dataset.domain;
        global.PhysicalTopology._redraw();
      }));
    }
    el.querySelector('#ptSuSelector')?.addEventListener('change', (event) => {
      global.PhysicalTopology._state.selectedSu = Number(event.target.value) || 1;
      global.PhysicalTopology._redraw();
    });
    return el;
  }

  function fit() {
    const host = document.getElementById('x6MainCanvas');
    const api = host && sessions.get(host);
    if (api) api.fit();
  }
  function zoom(delta) {
    const host = document.getElementById('x6MainCanvas');
    const api = host && sessions.get(host);
    if (api) api.zoom(delta);
  }
  function resize() {
    const host = document.getElementById('x6MainCanvas');
    const api = host && sessions.get(host);
    if (!host || !api) return;
    const width = host.clientWidth;
    const expanded = $('physicalTopology')?.classList.contains('topology-fullscreen');
    const height = expanded ? Math.max(520, ($('physicalTopology').clientHeight || global.innerHeight) - 330) : Number(host.dataset.normalHeight) || host.clientHeight || 730;
    host.style.height = `${height}px`;
    if (width < 32) return;
    const mount = host.querySelector('.x6-fabric-mount');
    if (mount) { mount.style.width = `${width}px`; mount.style.height = `${height}px`; }
    api.getGraph().resize(width, height);
    api.fit();
    if ($('ptZoomText')) $('ptZoomText').textContent = `${Math.round(api.getScale() * 100)}%`;
  }
  function exportSvg() {
    const host = document.getElementById('x6MainCanvas');
    const api = host && sessions.get(host);
    return api ? api.exportSvg() : null;
  }
  function getScale() {
    const host = document.getElementById('x6MainCanvas');
    const api = host && sessions.get(host);
    return api ? api.getScale() : 1;
  }
  function destroy() {
    const host = document.getElementById('x6MainCanvas');
    if (host && sessions.has(host)) { sessions.get(host).destroy(); sessions.delete(host); }
  }
  global.X6Integration = { render, fit, zoom, getScale, resize, exportSvg, destroy };
})(window);
