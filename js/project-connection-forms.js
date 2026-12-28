(function (root) {
  'use strict';
  const Shared = root.ProjectEditorShared;
  const Model = root.ProjectConnectionModel;
  const esc = Shared.esc;
  const option = (value, label, selected) => `<option value="${esc(value)}"${String(value) === String(selected ?? '') ? ' selected' : ''}>${esc(label)}</option>`;
  const inputId = (name) => `pcField${name.replace(/[^a-zA-Z0-9]/g, '')}`;

  function field(name, label, value, options) {
    const settings = options || {};
    const id = inputId(name);
    const required = settings.required ? ' required' : '';
    const hint = settings.hint ? `<small id="${id}Hint">${esc(settings.hint)}</small>` : '';
    const described = settings.hint ? ` aria-describedby="${id}Hint"` : '';
    let control;
    if (settings.choices) {
      control = `<select id="${id}" name="${esc(name)}"${required}${described}${settings.cascade ? ` data-pc-cascade="${esc(settings.cascade)}"` : ''}>${settings.choices.map((entry) => option(entry[0], entry[1], value)).join('')}</select>`;
    } else if (settings.type === 'textarea') {
      control = `<textarea id="${id}" name="${esc(name)}" rows="3"${required}${described}>${esc(value)}</textarea>`;
    } else {
      control = `<input id="${id}" name="${esc(name)}" type="${settings.type || 'text'}" value="${esc(value)}"${required}${described}${settings.min ? ` min="${settings.min}"` : ''}${settings.accept ? ` accept="${esc(settings.accept)}"` : ''} />`;
    }
    return `<label class="pc-field${settings.hidden ? ' pc-custom-field' : ''}" for="${id}"${settings.hidden ? ` data-pc-custom-wrap="${esc(settings.hidden)}" hidden` : ''}><span>${esc(label)}${settings.required ? ' *' : ''}</span>${control}${hint}</label>`;
  }

  const footer = (label, hook) => `<p class="pc-error" data-form-error role="alert" tabindex="-1" hidden></p><footer class="pc-dialog-actions"><span>此处只修改浏览器中的草稿，保存修订后才提交服务端。</span><button class="btn btn-primary" type="submit" data-pc-submit="${hook || ''}">${esc(label)}</button></footer>`;

  function planForm() {
    return `<form data-pc-form="plan" class="pc-form">${field('name', '计划名称', '', { required: true })}${field('description', '说明', '', { type: 'textarea' })}<p class="pc-error" data-form-error role="alert" hidden></p><footer class="pc-dialog-actions"><button class="btn btn-primary" type="submit">创建云端计划</button></footer></form>`;
  }

  function placementField(source, selectedVersionId) {
    const versions = Array.isArray(source?.versions) ? source.versions : [];
    if (!versions.length) return field('reference_placement_id', '参考落位版本 ID（可选）', '', { hint: '尚未加载 Rack 版本，可手动输入已知持久版本 ID，或留空' });
    const selected = versions.some((version) => String(version.id) === String(selectedVersionId)) ? selectedVersionId : '';
    const choices = [['', '不关联 Rack 版本'], ...versions.map((version) => [version.id, root.ProjectConnectionSource?.versionLabel ? root.ProjectConnectionSource.versionLabel(version) : `v${version.version_no ?? '未知'} · ${version.status || '未知状态'} · lock ${version.lock_version ?? '未知'}`]), ['__manual__', '手动输入其他持久 Rack 版本 ID']];
    return `${field('reference_placement_id', '参考落位版本（可选）', selected, { choices, cascade: 'reference-placement', hint: '只提交所选持久版本 ID，不读取客户端布局 JSON' })}${field('reference_placement_manual', '手动 Rack 版本 ID', '', { hidden: 'reference-placement', hint: '仅在无法从已加载版本选择时使用；不会自动关联或预填' })}`;
  }

  function assetField(source, projectId) {
    const files = root.ProjectConnectionSource?.fileRecords({ items: source?.files }, projectId || source?.projectId || source?.files?.find((file) => file?.kind === 'asset-ledger')?.project_id) || [];
    const choices = [
      ['', '不显式指定（克隆时继承；空白新建不关联）'],
      ['__clear__', '显式不关联资产文档'],
      ...files.map((file) => [file.id, `${file.filename} · ${file.id} · ${file.sha256}`])
    ];
    return field('reference_asset_file_id', '关联不可变资产文档（可选）', '', { choices, hint: '只提交当前项目 kind=asset-ledger 的文件 ID；资产注册表不会伪装成文件。留空保留后端省略语义。' });
  }

  function revisionForm(revisions, source, selectedVersionId, projectId) {
    const choices = [['', '从空白规划开始'], ...revisions.map((revision) => [revision.id, `克隆 ${revision.revision_no || revision.version_no || revision.id}（${revision.status || 'draft'}）`])];
    return `<form data-pc-form="revision" class="pc-form">${field('parent_revision_id', '起点', '', { choices })}${field('notes', '修订说明', '', { type: 'textarea' })}<div class="pc-form-grid">${field('reference_bom_id', '参考 BOM ID（可选）', '', { hint: '只是参考身份，不代替计划锁版本' })}${placementField(source, selectedVersionId)}${assetField(source, projectId)}</div><p class="pc-error" data-form-error role="alert" hidden></p><footer class="pc-dialog-actions"><button class="btn btn-primary" type="submit">创建草稿修订</button></footer></form>`;
  }

  function deviceForm(device) {
    const item = device || {};
    const sourceClass = item.site_added === undefined ? (item.source_ref === 'site-added' ? 'site-added' : 'planned') : (item.site_added ? 'site-added' : 'planned');
    return `<form data-pc-form="device" data-pc-record-id="${esc(item.id || '')}" class="pc-form"><div class="pc-form-grid">${field('kind', '设备类型', item.kind || 'switch', { choices: [['switch', '交换机'], ['server', '服务器']], required: true })}${field('name', '设备名称', item.name || '', { required: true })}${field('model', '自定义/计划型号', item.model || '', { hint: '由用户填写，不调用 BOM 引擎生成' })}${field('source_class', '来源类别', sourceClass, { choices: [['planned', '计划设备'], ['site-added', '现场新增']] })}${field('rack_code', '机柜代码（可选）', item.rack_code || '', { hint: '没有 U 位输入；光模块与线缆不录入 U 位' })}${field('source_ref', '来源引用（可选）', item.source_ref || '', { hint: '导入批次或站点记录标识，也可留空使用来源类别' })}</div>${field('notes', '备注', item.notes || '', { type: 'textarea' })}${footer('应用到当前草稿', 'device')}</form>`;
  }

  function portForm(document, port) {
    const item = port || {};
    const devices = document.devices.map((device) => [device.id, `${device.name}（${device.kind}）`]);
    return `<form data-pc-form="port" data-pc-record-id="${esc(item.id || '')}" class="pc-form"><div class="pc-form-grid">${field('device_id', '所属设备', item.device_id || devices[0]?.[0] || '', { choices: devices, required: true })}${field('name', '物理端口名称', item.name || '', { required: true, hint: '按导入或现场记录填写' })}${field('role', '端口角色', item.role || 'switch_port', { choices: [['switch_port', '交换机端口'], ['nic_port', '服务器 NIC 端口']], required: true })}${field('nic_id', 'NIC 标识', item.nic_id || '', { hint: '服务器 NIC 级联使用；整台设备内的稳定名称' })}${field('speed', '速率', item.speed || '', { hint: '例如 400G，可留空' })}${field('breakout_lanes', 'Breakout lanes', item.breakout_lanes || 1, { type: 'number', min: 1, required: true, hint: '整口连接 lane=null；分支可选 1 到该数值' })}</div>${footer('应用到当前草稿', 'port')}</form>`;
  }

  function laneChoices(port, value) {
    const count = Number(port?.breakout_lanes || 1);
    return [['', '整口（lane=null）'], ...Array.from({ length: count }, (_, index) => [index + 1, `Lane ${index + 1}`])].map((entry) => option(entry[0], entry[1], value)).join('');
  }

  function portControl(document, side, deviceId, role, nicId, values) {
    let ports = Model.portsForDevice(document, deviceId, role);
    if (role === 'nic_port') ports = ports.filter((port) => nicId === '__unassigned__' ? !port.nic_id : port.nic_id === nicId);
    const portValue = values[`${side}_port_id`] || '';
    const choices = [['', '请选择已登记端口'], ...ports.map((port) => [port.id, `${port.name}${port.speed ? ` / ${port.speed}` : ''}`]), ['__custom__', '录入未登记物理端口（lane=null）']];
    const custom = portValue === '__custom__' || (!ports.length && !portValue);
    const selectedPort = ports.find((port) => port.id === portValue);
    return `${field(`${side}_port_id`, '物理端口', custom ? '__custom__' : portValue, { choices, required: true, cascade: `${side}-port` })}${field(`${side}_custom_port`, '未登记端口名称（明确规划输入）', values[`${side}_custom_port`] || '', { required: custom, hidden: custom ? '' : `${side}-port` })}<label class="pc-field" for="${inputId(`${side}lane`)}"><span>Lane（可选）</span><select id="${inputId(`${side}lane`)}" name="${side}_lane"${custom ? ' disabled' : ''}>${laneChoices(selectedPort, values[`${side}_lane`])}</select><small>不选择即 lane=null，表示使用整个物理端口。</small></label>`;
  }

  function cascade(document, kind, side, values) {
    const deviceKind = kind === 'server_access' && side === 'a' ? 'server' : 'switch';
    const devices = document.devices.filter((device) => device.kind === deviceKind);
    const deviceId = values[`${side}_device_id`] || devices[0]?.id || '';
    let html = field(`${side}_device_id`, `${side.toUpperCase()} 端${deviceKind === 'server' ? '服务器' : '交换机'}`, deviceId, { choices: devices.map((device) => [device.id, `${device.name}${device.model ? ` / ${device.model}` : ''}`]), required: true, cascade: `${side}-device` });
    let nicId = '';
    if (deviceKind === 'server') {
      const nics = Model.nicIds(document, deviceId);
      nicId = values[`${side}_nic_id`] || nics[0] || '__custom__';
      const choices = [...nics.map((nic) => [nic, nic]), ['__unassigned__', '未分配 NIC'], ['__custom__', '录入新 NIC 标识']];
      html += field(`${side}_nic_id`, 'NIC（先选择）', nicId, { choices, required: true, cascade: `${side}-nic` });
      html += field(`${side}_custom_nic`, '新 NIC 标识', values[`${side}_custom_nic`] || '', { required: nicId === '__custom__', hidden: nicId === '__custom__' ? '' : `${side}-nic` });
    }
    const portNic = nicId === '__custom__' ? values[`${side}_custom_nic`] || '' : nicId;
    html += portControl(document, side, deviceId, deviceKind === 'server' ? 'nic_port' : 'switch_port', portNic, values);
    return html;
  }

  function linkForm(document, kind, link) {
    const item = Model.clone(link || {});
    const values = Model.clone(item);
    ['a', 'b'].forEach((side) => Object.assign(values, Object.fromEntries(Object.entries(item[side] || {}).map(([key, value]) => [`${side}_${key}`, value]))));
    const assignedPort = document.ports.find((port) => port.id === values.a_port_id);
    if (kind === 'server_access' && assignedPort) values.a_nic_id = assignedPort.nic_id || '__unassigned__';
    return `<form data-pc-form="link" data-pc-record-id="${esc(item.id || '')}" class="pc-form" data-pc-link-kind="${kind}">${field('name', '连线名称', item.name || '', { required: true })}<div class="pc-endpoint-grid"><fieldset><legend>${kind === 'server_access' ? '服务器 NIC → 端口' : 'A 端交换机端口'}</legend><div data-pc-cascade-slot="a">${cascade(document, kind, 'a', values)}</div></fieldset><fieldset><legend>${kind === 'server_access' ? '交换机端口' : 'B 端交换机端口'}</legend><div data-pc-cascade-slot="b">${cascade(document, kind, 'b', values)}</div></fieldset></div><div class="pc-form-grid">${field('media', '介质（可选）', item.media || '', { hint: '仅介质名称，不录入 U 位' })}${field('source', '连线来源（可选）', item.source || 'manual')}</div>${field('notes', '备注', item.notes || '', { type: 'textarea' })}${footer('应用到当前草稿', 'link')}</form>`;
  }

  function updateCascade(form, document, kind, side) {
    const current = Shared.values(form);
    form.querySelector(`[data-pc-cascade-slot="${side}"]`).innerHTML = cascade(document, kind, side, current);
  }

  function resolveLink(form, sourceDocument) {
    const data = Shared.values(form);
    const kind = form.dataset.pcLinkKind;
    const document = Model.clone(sourceDocument);
    const endpoints = {};
    ['a', 'b'].forEach((side) => {
      const deviceId = data[`${side}_device_id`];
      const noPort = '__custom__';
      let portId = data[`${side}_port_id`] || noPort;
      let nicId = data[`${side}_nic_id`] || '';
      if (nicId === '__custom__') nicId = data[`${side}_custom_nic`];
      if (nicId === '__unassigned__') nicId = '';
      if (!deviceId) throw new Error(`请选择 ${side.toUpperCase()} 端设备`);
      if (data[`${side}_nic_id`] === '__custom__' && !nicId) throw new Error('请输入新 NIC 标识');
      if (portId === noPort) {
        const name = data[`${side}_custom_port`];
        if (!name) throw new Error(`请输入 ${side.toUpperCase()} 端未登记的物理端口名称`);
        const role = kind === 'server_access' && side === 'a' ? 'nic_port' : 'switch_port';
        const port = { id: Model.persistentId('port'), device_id: deviceId, name, role, nic_id: role === 'nic_port' ? nicId || null : null, speed: null, breakout_lanes: 1 };
        document.ports.push(port); portId = port.id;
      }
      const port = document.ports.find((entry) => entry.id === portId);
      if (!port) throw new Error(`请选择 ${side.toUpperCase()} 端端口或明确录入未登记端口`);
      endpoints[side] = { device_id: deviceId, port_id: portId, lane: portId === noPort ? null : Model.laneValue(data[`${side}_lane`], port) };
    });
    const link = { id: form.dataset.pcRecordId || Model.persistentId('link'), name: data.name, kind,
      a: endpoints.a, b: endpoints.b, media: data.media || null, notes: data.notes || null, source: data.source || null };
    if (!link.name) throw new Error('请输入连线名称');
    const index = document.links.findIndex((entry) => entry.id === link.id);
    if (index >= 0) document.links[index] = link; else document.links.push(link);
    return { document, link };
  }

  root.ProjectConnectionForms = { field, planForm, revisionForm, deviceForm, portForm, linkForm, updateCascade, resolveLink };
})(typeof window !== 'undefined' ? window : globalThis);
