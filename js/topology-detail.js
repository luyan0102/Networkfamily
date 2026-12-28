/* Dense-but-readable fabric views. Presentation only: no extra hardware or BOM. */
(function (global) {
  'use strict';
  const C = global.TopologyCatalog;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const range = (count) => Array.from({ length: Math.max(0, Math.round(count)) }, (_, i) => i + 1);
  const whole = (value) => Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0;
  const nodeOf = (graph, id) => (graph && Array.isArray(graph.nodes) ? graph.nodes : []).find((node) => node.id === id) || null;
  const isB300 = (graph) => !!(graph && graph.mode !== 'custom' && ((graph.baseResult && graph.baseResult.input && graph.baseResult.input.platform === 'b300') || /^b300:/.test(graph.profile || '')));
  const b300Source = (graph) => graph && ((graph.baseResult && graph.baseResult.networkType === 'ib') || graph.profile === 'ib' || /:ib$/.test(graph.profile || ''))
    ? 'NVIDIA HGX B300 Systems with Quantum-3 InfiniBand · RD-12520-001-V4.1'
    : 'NVIDIA HGX B300 Servers with Spectrum-X · NVIS138-NCPRA-B300 v2';
  const b300Readonly = 'B300 RD 图谱 · 只读；数量、型号和关系跟随独立引擎。参数请在左侧表单修改，本视图不提供编辑或保存到 BOM。';

  function switchTile(label, model, nodeId, extra) {
    return `<button type="button" class="pt-detail-switch" data-node-id="${esc(nodeId)}" title="${esc(extra || label)}"><span>${esc(label)}</span><small>${esc(model)}</small></button>`;
  }

  function completeSwitches(label, count, model, nodeId, kind) {
    const device = C.device(model);
    const quantity = whole(count);
    const modelText = model || '型号未提供';
    const deviceText = device && device.data ? device.data.text : modelText;
    const management = device && device.management ? `${device.management.count} 独立管理口` : '管理规格未提供';
    return `<section class="pt-detail-switch-section ${kind || ''}">
      <header class="pt-detail-subhead"><h4>${esc(label)}</h4><span>${quantity} 台 · ${esc(deviceText)} · ${esc(management)}</span></header>
      <div class="pt-detail-switch-grid" tabindex="0" aria-label="${esc(label)}全部设备列表">
        ${range(quantity).map((i) => switchTile(String(i).padStart(3, '0'), modelText, nodeId, `${label} #${i} · ${deviceText}`)).join('')}
      </div>
    </section>`;
  }

  function b300ComputeLinks(c, ib) {
    const nativeNode = whole(c.nativeNodeLeafLinks == null ? c.trayLeafLinks : c.nativeNodeLeafLinks);
    const nativeUplink = whole(c.nativeLeafSpineLinks == null ? c.leafSpineLinks : c.nativeLeafSpineLinks);
    const rate = whole(c.logicalRateGbps) || (ib ? 800 : 400);
    return `Node–Leaf ${nativeNode}×${rate}G · Leaf–Spine ${nativeUplink}×${rate}G${ib ? '' : `（RD 表中 Leaf–Spine 为 ${whole(c.leafSpineLinks)} 条 400G 等效）`}`;
  }

  function renderB300Eastwest(graph, options) {
    const result = graph.baseResult || {};
    const a = result.arch || {}, c = result.compute || {};
    const ib = result.networkType === 'ib' || graph.profile === 'ib' || /:ib$/.test(graph.profile || '');
    const suCount = Math.max(1, whole(a.su));
    const selectedSu = Math.min(suCount, Math.max(1, whole(options && options.su) || 1));
    const nodesPerSU = whole(a.nodesPerSU);
    const leaf = nodeOf(graph, 'compute-leaf'), spine = nodeOf(graph, 'compute-spine'), core = nodeOf(graph, 'super-spine');
    const server = nodeOf(graph, 'gpu-racks');
    const serverModel = server && server.model || 'HGXB300NVL8';
    const coreQty = whole(c.superspines == null ? c.cores : c.superspines);
    const plane = ib ? 'Quantum-3 InfiniBand' : a.plane === 'dual' ? 'Dual-Plane' : 'Quad-Plane';
    const grouping = a.railGrouping === 'isolated' ? 'Rail-isolated' : 'Grouped';
    const railText = ib
      ? `每 Node 8×800G HCA（CX-8）· 每 HCA 1 只 1.6T twin-port OSFP · 当前 ${nodesPerSU} 节点/SU`
      : `每 Node 8×CX-8，每 GPU 对应一条 Rail · ${plane} / ${grouping} · 当前 ${nodesPerSU} 节点/SU · 每 Node BF3240 双 400G CI`;
    const suReference = ib
      ? 'RD SU 范围：72 节点/SU；实际展示始终采用 arch.nodesPerSU。'
      : 'RD SU 参考：Dual Grouped 32 / Rail-isolated 64；Quad Grouped 64 / Rail-isolated 128 节点。当前值只读 arch.nodesPerSU。';
    return `<div class="pt-fabric-detail pt-ew-detail pt-b300-detail" data-platform="b300" data-network="${ib ? 'ib' : 'roce'}">
      <div class="pt-detail-toolbar">
        <label>SU 展开视图 <select id="ptSuSelector" aria-label="选择展开的 SU">${range(suCount).map((su) => `<option value="${su}" ${su === selectedSu ? 'selected' : ''}>SU-${su}</option>`).join('')}</select></label>
        <span>全局 ${whole(a.servers)} Nodes / ${whole(a.gpus)} GPU · ${whole(c.leaves)} Leaf / ${whole(c.spines)} Spine${coreQty ? ` / ${coreQty} Core` : ''}</span>
      </div>
      <div class="pt-valid"><span>${esc(b300Readonly)}<br>原文：${esc(b300Source(graph))}</span></div>
      ${coreQty ? completeSwitches(ib ? 'Compute Core · 完整 RD 设备池' : 'SuperSpine · 完整 RD 设备池', coreQty, core && core.model, 'super-spine', 'core') : ''}
      ${completeSwitches('Compute Spine · 完整 RD 设备池', c.spines, spine && spine.model, 'compute-spine', 'spine')}
      ${completeSwitches('Compute Leaf · 完整 RD 设备池', c.leaves, leaf && leaf.model, 'compute-leaf', 'leaf')}
      <section class="pt-su-explainer" aria-label="B300 SU 节点范围">
        <div class="pt-su-title"><h4>SU-${selectedSu} · ${nodesPerSU} 个 HGX B300 NVL8 Server</h4><span>全局 ${whole(a.servers)} Nodes / ${whole(a.gpus)} GPU；SU 切换只改变阅读范围，不复制设备。</span></div>
        <div class="pt-server-profiles"><div class="pt-server-profile" data-node-id="gpu-racks" tabindex="0" role="button"><b>${esc(serverModel)} <span>×${nodesPerSU}</span></b><span>Server · 8 GPU / Node · 非整柜设备</span><small>${esc(railText)}</small></div></div>
        <button type="button" class="pt-semantic-link" data-link-id="leaf-spine" data-cable-detail="true">RD Compute Leaf → Spine <span>${esc(b300ComputeLinks(c, ib))}</span><i>查看来源链路说明 →</i></button>
        <p class="pt-detail-explanation">${esc(suReference)} ${ib ? 'IB 不使用 RoCE Plane / Shuffle 语义。' : 'Node–Leaf 与 Leaf–Spine 数值均直接读取 compute；不从其他平台的部署单位换算。'}</p>
        <p class="pt-detail-explanation"><b>RD scope / 原文来源：</b>${esc(b300Source(graph))}。服务器、Leaf、Spine、Core 为源图设备组；不代表逐端口施工分配。</p>
      </section>
    </div>`;
  }

  function renderEastwest(graph, options) {
    graph = graph || {};
    if (isB300(graph)) return renderB300Eastwest(graph, options || {});
    const result = graph.baseResult || {}, a = result.arch || {}, c = result.compute || {};
    options = options || {};
    const leafNode = nodeOf(graph, 'compute-leaf'), spineNode = nodeOf(graph, 'compute-spine');
    const link = (graph.links || []).find((edge) => edge.id === 'leaf-spine');
    if (!leafNode || !spineNode || !link || !C.media(link.mediaId)) {
      return '<div class="pt-fabric-detail pt-ew-detail"><p class="pt-detail-explanation" role="alert">拓扑字段不完整：缺少 Compute Leaf、Spine 或 Leaf–Spine 介质，已停止该分组渲染；其余功能不受影响。</p></div>';
    }
    const suCount = Math.max(1, a.su || 1);
    const selectedSu = Math.min(suCount, Math.max(1, Number(options.su) || 1));
    const perSuLeaf = c.leaves / suCount;
    const perSuRacks = graph.profile === 'ib' ? 16 : (a.racksPerSU || 7);
    const nodeModel = leafNode.model;
    const spineModel = spineNode.model;
    const rails = graph.profile === 'ib' ? 4 : (a.plane === 'dual' ? 2 : 4);
    const rackStart = (selectedSu - 1) * perSuRacks;
    const rackCount = Math.min(perSuRacks, a.racks - rackStart);
    const leafStart = Math.round((selectedSu - 1) * perSuLeaf);

    return `<div class="pt-fabric-detail pt-ew-detail">
      <div class="pt-detail-toolbar">
        <label>SU 展开视图 <select id="ptSuSelector" aria-label="选择展开的 SU">${range(suCount).map((su) => `<option value="${su}" ${su === selectedSu ? 'selected' : ''}>SU-${su}${su === 1 ? '（示例完整展开）' : ''}</option>`).join('')}</select></label>
        <span>全局 ${c.leaves} Leaf / ${c.spines} Spine${c.superspines ? ` / ${c.superspines} Core` : ''}</span>
      </div>
      ${c.superspines ? completeSwitches('Core / SuperSpine · 完整设备', c.superspines, (nodeOf(graph, 'super-spine') || {}).model, 'super-spine', 'core') : ''}
      ${completeSwitches('Spine · 完整设备', c.spines, spineModel, 'compute-spine', 'spine')}
      <div class="pt-su-explainer">
        <div class="pt-su-title"><h4>SU-${selectedSu} · ${perSuLeaf} Leaf / ${rackCount} 个 GB300 NVL72</h4><span>其他 ${Math.max(0, suCount - 1)} 个 SU 保持相同 RA 逻辑和端口规则；可切换选择，不复制设备或 BOM。</span></div>
        <div class="pt-su-leaves">${range(perSuLeaf).map((i) => {
          const id = leafStart + i;
          const rail = (id - 1) % rails + 1;
          return `<div class="pt-su-leaf rail-${rail}" data-node-id="compute-leaf" tabindex="0" role="button"><b>Leaf-${id}</b><small>${esc(nodeModel)} · Rail ${rail}</small><span>${link.count}×${C.media(link.mediaId).speed}G → Spine</span></div>`;
        }).join('')}</div>
        <button type="button" class="pt-semantic-link" data-link-id="leaf-spine" data-cable-detail="true">SU-${selectedSu} Leaf → 完整 Spine 池 <span>每 Leaf ${link.count} 条逻辑链路 · 源/目的端分别计算双端口模块</span><i>查看模块与 MPO 详情 →</i></button>
        <div class="pt-rack-list">${range(rackCount).map((i) => {
          const rack = rackStart + i;
          return `<div class="pt-rack-card"><b>GB300-R${String(rack).padStart(3, '0')}</b><span>NVL72 · 72 GPU · 18 Trays</span><small>按同 rail / 端口逻辑接入 ${perSuLeaf} Leaf</small></div>`;
        }).join('')}</div>
        <p class="pt-detail-explanation">SU-${selectedSu} 的 rack → leaf 连接按当前 RA 的 rail / 400G 等效端口展示；未展开的 SU 不会消失或减少。选择其他 SU 可查看其对应连接。</p>
      </div>
    </div>`;
  }

  function portSpecText(spec) {
    return `${spec.label} · ${spec.speed}G/端口${spec.breakout ? ` · ${spec.breakout} 分支` : ''}`;
  }

  function serverPairAccess(spec) {
    const eachLeaf = Math.ceil(spec.ports / 2);
    return `Leaf A / B 各 ${eachLeaf}×${spec.speed}G`;
  }

  function leafPairCard(role, pair, device, groups) {
    const label = { ci: 'CI', hps: 'HPS', control: 'CTRL' }[role];
    return `<article class="pt-pair-card ${pair === 1 ? 'pair-example' : ''}" data-node-id="${role === 'ci' ? 'ci-leaf' : role === 'hps' ? 'hps-leaf' : 'control-leaf'}" tabindex="0" aria-label="${label} Leaf Pair ${pair}">
      <header><b>${label} Pair ${pair}</b><span>1 对 · 双上联冗余</span></header>
      <div class="pt-pair-leaves"><div><b>Leaf A</b><span>${esc(device.id)}</span><small>${groups.map((group) => serverPairAccess(group.spec)).join('<br>')}</small></div><i>↔</i><div><b>Leaf B</b><span>${esc(device.id)}</span><small>${groups.map((group) => serverPairAccess(group.spec)).join('<br>')}</small></div></div>
      ${pair === 1 ? `<footer>两个 Leaf 分别承接服务器/上联；按端口形态映射，不把两条链路误当成一台设备。</footer>` : ''}
    </article>`;
  }

  function endpointGroups(graph, role, cv) {
    const b300 = isB300(graph);
    if (role === 'ci') {
      if (b300) {
        const arch = graph.baseResult && graph.baseResult.arch || {};
        return [{ id: 'gpu-ci', label: 'HGX B300 BF3240 · 双 400G CI', qty: whole(arch.servers), spec: { id: '400Gx2', ports: 2, speed: 400, breakout: '', label: '每 Node BF3240 2×400G' } }];
      }
      return [{ id: 'gpu-ci', label: 'GB300 BF3 接入（按 Compute Block）', qty: cv.blocks || 0, spec: { id: '400Gx4', ports: 4, speed: 400, breakout: '', label: '每 Tray 4×400G（BF3 双上联）' } }];
    }
    if (role === 'hps') return [{ id: 'hps', label: 'HPS 存储服务器', qty: cv.hpsQty, spec: cv.hpsSpec }];
    const reserved = cv.controlNodes ? [{ id: 'control', label: 'RA 控制节点预留', qty: cv.controlNodes, spec: { id: b300 ? '400Gx2' : '200Gx2', ports: 2, speed: b300 ? 400 : 200, breakout: b300 ? '' : '1:2', label: b300 ? '每控制节点 2×400G（项目模板）' : '200G×2' } }] : [];
    return reserved.concat((cv.appGroups || []).map((group, i) => ({ id: `app-${i + 1}`, label: `普通服务器 · 分组 ${i + 1}`, qty: group.qty, spec: group.spec })));
  }

  function serverProfileList(groups) {
    return `<div class="pt-server-profiles">${groups.filter((group) => group && group.spec).map((group) => `<div class="pt-server-profile"><b>${esc(group.label)} <span>×${whole(group.qty)}</span></b><span>${esc(portSpecText(group.spec))}</span><small>${esc(serverPairAccess(group.spec))}；Leaf 侧 400G 等效与分支按现有引擎规则。</small></div>`).join('')}</div>`;
  }

  function renderConverged(graph) {
    graph = graph || {};
    const result = graph.baseResult || {};
    const cv = result.converged || {};
    const model = (nodeOf(graph, 'ci-spine') || nodeOf(graph, 'ci-leaf') || {}).model || '型号未提供';
    const device = C.device(model) || { id: model, data: { text: '型号规格未提供' }, management: { count: 0 } };
    const roles = [
      { id: 'ci', label: 'CI Leaf · GPU / BF3 接入', quantity: cv.ciLeaf },
      { id: 'hps', label: 'HPS Leaf · 存储网络', quantity: cv.hpsLeaf },
      { id: 'control', label: 'Control Leaf · 控制与普通服务器', quantity: cv.cpLeaf }
    ];
    const b300 = isB300(graph);
    return `<div class="pt-fabric-detail pt-converged-detail${b300 ? ' pt-b300-detail' : ''}"${b300 ? ' data-platform="b300"' : ''}>
      ${b300 ? `<div class="pt-valid"><span>${esc(b300Readonly)}<br>RD scope / 原文来源：${esc(b300Source(graph))}</span></div>` : ''}
      ${completeSwitches('Converged Spine · 完整设备', cv.ciSpine, model, 'ci-spine', 'spine')}
      ${cv.ciCore ? completeSwitches('Common Core · CI / HPS / Control 共享', cv.ciCore, model, 'ci-core', 'core') : ''}
      ${roles.map((role) => {
        const groups = endpointGroups(graph, role.id, cv).filter((group) => group && group.spec);
        const quantity = whole(role.quantity);
        const pairs = Math.ceil(quantity / 2);
        return `<section class="pt-pair-family" data-fabric-role="${role.id}">
          <header class="pt-detail-subhead"><h4>${esc(role.label)}</h4><span>${quantity} 台 · ${Math.floor(quantity / 2)} 完整 Leaf Pair${quantity % 2 ? ' + 1台待冗余' : ''} · 独立管理口</span></header>
          <div class="pt-pair-grid">${range(pairs).map((pair) => leafPairCard(role.id, pair, device, groups)).join('')}</div>
          ${serverProfileList(groups)}
        </section>`;
      }).join('')}
      <p class="pt-detail-explanation">每种端口形态单独列出，不把 2×200G、4×100G、2×400G 等服务器混成一行。Leaf Pair 展示冗余接入，真实数量仍由项目 BOM 统一计算。</p>
    </div>`;
  }

  global.DetailTopology = { renderEastwest, renderConverged, completeSwitches, portSpecText };
})(typeof window !== 'undefined' ? window : globalThis);
