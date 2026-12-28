(function (root) {
  'use strict';
  const Shared = root.ProjectEditorShared;
  const Model = root.ProjectConnectionModel;
  const Forms = root.ProjectConnectionForms;
  const Source = root.ProjectConnectionSource;
  const NF = root.NF;

  function attach(controller) {
    const state = controller.state;
    const api = () => Shared.routes();
    const dialogHost = () => controller.root.querySelector('[data-pc-dialog-host]');
    const toast = (message) => NF.toast?.(message);
    let assetVersion = 0;

    function sourceError(message) {
      state.source.error = message;
      controller.render();
      return false;
    }

    function projectFiles() {
      return Source.fileRecords({ items: state.source.files }, controller.projectId());
    }

    function applyDocument(document) {
      if (!controller.editable()) return false;
      state.document = Model.normalizeDocument(document);
      state.dirty = true; state.notice = ''; state.error = ''; state.issues = [];
      controller.emitRevision(); controller.render();
      return true;
    }

    function createPlan(form) {
      const data = Shared.values(form);
      if (!data.name) return Shared.setFormError(form, '请输入计划名称');
      controller.perform('create-plan', async () => {
        const created = await NF.api.post(api().plans(controller.projectId()), { name: data.name, description: data.description || '' });
        if (!created?.id) throw new Error('创建计划接口未返回有效 id');
        state.selectedPlanId = created.id; state.selectedRevisionId = null;
        form.closest('dialog')?.close(); state.notice = `计划「${created.name || data.name}」已创建`;
        await controller.refresh();
      });
    }

    function selectSourceMode(kind) {
      if (!['asset_registry', 'asset_document', 'placement'].includes(kind)) return false;
      assetVersion += 1;
      const source = state.source;
      source.kind = kind; source.preview = null; source.merge = null; source.error = ''; state.notice = '';
      source.status = kind === 'asset_registry' ? 'registry-idle' : kind === 'asset_document' ? 'document-idle' : source.plans.length ? 'plans-ready' : 'plans-empty';
      controller.render();
      return kind === 'asset_document' ? loadAssetFiles() : true;
    }

    async function loadAssetFiles() {
      const projectId = String(controller.projectId() || '');
      if (!projectId) return sourceError('请先选择当前项目，再读取资产文档');
      const ticket = ++assetVersion;
      const source = state.source;
      source.status = 'document-files-loading'; source.error = ''; controller.render();
      try {
        const result = await NF.api.get(api().projectFiles(projectId));
        if (ticket !== assetVersion || String(controller.projectId()) !== projectId || source.kind !== 'asset_document') return false;
        source.files = Source.fileRecords(result, projectId);
        if (!source.files.some((file) => String(file.id) === String(source.selectedAssetFileId))) {
          source.selectedAssetFileId = ''; source.preview = null; source.merge = null;
        }
        source.status = source.files.length ? 'document-files-ready' : 'document-files-empty';
        controller.render();
        return true;
      } catch (error) {
        if (ticket !== assetVersion || String(controller.projectId()) !== projectId) return false;
        source.status = 'document-files-error'; source.error = Shared.errorMessage(error); controller.render();
        return false;
      }
    }

    async function loadRegistryPrefill() {
      const projectId = String(controller.projectId() || '');
      const source = state.source;
      const filterId = source.selectedVersionId || '';
      if (!projectId || source.kind !== 'asset_registry') return sourceError('请先选择当前项目与资产注册表来源');
      const ticket = ++assetVersion;
      source.status = 'registry-preview-loading'; source.preview = null; source.merge = null; source.error = ''; controller.render();
      try {
        const result = await NF.api.get(api().assetRegistryPrefill(projectId, filterId));
        const preview = Source.prefillParts(result, { projectId, sourceKind: 'asset_registry', sourcePlacementVersionId: filterId });
        if (ticket !== assetVersion || String(controller.projectId()) !== projectId || source.kind !== 'asset_registry' || String(source.selectedVersionId || '') !== filterId) return false;
        source.preview = preview; source.status = 'ready';
        state.notice = `已读取当前项目资产注册表：${preview.document.devices.length} 台支持设备；尚未修改或绑定草稿`;
        controller.render();
        return true;
      } catch (error) {
        if (ticket !== assetVersion || String(controller.projectId()) !== projectId) return false;
        source.preview = null; source.status = 'registry-preview-error'; source.error = Shared.errorMessage(error); controller.render();
        return false;
      }
    }

    async function loadDocumentPrefill(fileId) {
      const projectId = String(controller.projectId() || '');
      const source = state.source;
      const selected = fileId || source.selectedAssetFileId || '';
      const file = projectFiles().find((entry) => String(entry.id) === String(selected));
      if (!projectId || source.kind !== 'asset_document' || !file) return sourceError('请选择当前项目内 kind=asset-ledger 的不可变文件；普通附件不能用于资产文档预填');
      const ticket = ++assetVersion;
      source.selectedAssetFileId = file.id; source.status = 'document-preview-loading'; source.preview = null; source.merge = null; source.error = ''; controller.render();
      try {
        const result = await NF.api.get(api().assetDocumentPrefill(projectId, file.id));
        const preview = Source.prefillParts(result, { projectId, sourceKind: 'asset_document', assetFileId: file.id });
        if (ticket !== assetVersion || String(controller.projectId()) !== projectId || source.kind !== 'asset_document' || String(source.selectedAssetFileId) !== String(file.id)) return false;
        source.preview = preview; source.status = 'ready';
        state.notice = preview.document.devices.length
          ? `已读取资产文档「${file.filename}」：${preview.document.devices.length} 台支持设备；尚未自动关联修订`
          : `资产文档「${file.filename}」没有支持设备；请根据警告修正资产编号、角色或型号后重新上传`;
        controller.render();
        return true;
      } catch (error) {
        if (ticket !== assetVersion || String(controller.projectId()) !== projectId) return false;
        source.preview = null; source.status = 'document-preview-error'; source.error = Shared.errorMessage(error); controller.render();
        return false;
      }
    }

    async function uploadAssetLedger() {
      const projectId = String(controller.projectId() || '');
      const source = state.source;
      const file = source.assetUploadFile;
      if (!projectId || source.kind !== 'asset_document') return sourceError('请先选择当前项目与资产文档来源');
      if (!file || typeof file.arrayBuffer !== 'function' || !/\.xlsx$/i.test(file.name || '')) return sourceError('请选择真实的本机 .xlsx 文件；不会接受路径文本');
      const ticket = ++assetVersion;
      source.status = 'document-upload-loading'; source.preview = null; source.merge = null; source.error = ''; controller.render();
      try {
        const result = await Shared.multipartUpload(api().assetDocumentUpload(projectId), file);
        const parts = Source.uploadParts(result, { projectId });
        if (ticket !== assetVersion || String(controller.projectId()) !== projectId || source.kind !== 'asset_document' || source.assetUploadFile !== file) return false;
        source.files = Source.fileRecords({ items: [parts.file, ...source.files] }, projectId);
        source.selectedAssetFileId = parts.file.id; source.preview = parts.preview; source.assetUploadFile = null; source.status = 'ready';
        state.notice = parts.preview.document.devices.length
          ? `资产文档已上传并生成 ${parts.preview.document.devices.length} 台支持设备的预览；文件尚未自动绑定、草稿尚未保存`
          : '资产文档已上传，但没有支持设备；文件尚未绑定，请修正工作簿后重新上传';
        controller.render();
        return true;
      } catch (error) {
        if (ticket !== assetVersion || String(controller.projectId()) !== projectId) return false;
        source.preview = null; source.status = 'document-upload-error'; source.error = Shared.errorMessage(error); controller.render();
        return false;
      }
    }

    async function createRevision(parentId, form) {
      const data = form ? Shared.values(form) : {};
      const parent = parentId || data.parent_revision_id || '';
      const body = { notes: data.notes || '' };
      if (parent) body.parent_revision_id = parent; else body.document_json = Model.emptyDocument();
      if (data.reference_bom_id) body.reference_bom_id = data.reference_bom_id;
      const placementId = data.reference_placement_id === '__manual__' ? data.reference_placement_manual : data.reference_placement_id;
      if (placementId) body.reference_placement_id = placementId;
      const assetChoice = data.reference_asset_file_id;
      if (assetChoice === '__clear__') body.reference_asset_file_id = null;
      else if (assetChoice) {
        if (!projectFiles().some((file) => String(file.id) === String(assetChoice))) throw new Error('reference_asset_file_id 必须来自当前项目的 asset-ledger 文件列表');
        body.reference_asset_file_id = assetChoice;
      }
      if (parent && !form) {
        body.reference_bom_id = state.revision?.reference_bom_id || undefined;
        body.reference_placement_id = state.revision?.reference_placement_id || undefined;
        if (state.revision?.reference_asset_file_id) body.reference_asset_file_id = state.revision.reference_asset_file_id;
      }
      const created = await NF.api.post(api().revisions(state.plan.id), body);
      const revisionId = created?.revision?.id || created?.id;
      if (!revisionId) throw new Error('创建修订接口未返回有效 id');
      form?.closest('dialog')?.close(); state.selectedRevisionId = revisionId; state.notice = parent ? '已创建继承所选修订的下一草稿' : '已创建空白草稿修订';
      await controller.loadPlan(state.plan.id, revisionId); toast('草稿修订已创建');
    }

    function save() {
      if (!controller.editable()) return;
      controller.perform('save', async () => {
        const result = await NF.api.patch(api().revision(state.revision.id), {
          expected_lock_version: state.lockVersion, document: state.document, notes: state.notes
        });
        controller.adoptRevision(result); state.notice = `草稿已保存，计划锁 v${state.lockVersion}`; toast('连接规划草稿已保存');
      });
    }

    function bindAssetFile(requestedId) {
      if (!state.revision || !controller.editable()) return sourceError(state.status === 'published' ? '已发布修订为只读，不能更改资产文档关联' : '请选择可编辑的草稿修订');
      if (state.dirty) return sourceError('草稿存在未保存编辑；请先保存或明确重新加载，再单独更新资产文档关联');
      const selected = requestedId === undefined ? Source.bindingSelection(state) : requestedId || '';
      const current = state.revision.reference_asset_file_id || '';
      if (String(selected) === String(current)) return sourceError(selected ? '该资产文档已关联当前修订，无需重复提交锁版本' : '当前没有资产文档关联；请先在文件列表中选择要绑定的文档');
      if (selected && !projectFiles().some((file) => String(file.id) === String(selected))) return sourceError('只能绑定列表中当前项目的不可变 asset-ledger 文件');
      const revisionId = state.revision.id;
      const lockVersion = state.lockVersion;
      return controller.perform('asset-bind', async () => {
        const body = { expected_lock_version: lockVersion, reference_asset_file_id: selected || null };
        const result = await NF.api.patch(api().revision(revisionId), body);
        if (String(state.revision?.id) !== String(revisionId) || state.lockVersion !== lockVersion) throw new Error('修订或锁版本在关联期间已变化，未采纳过期响应');
        controller.adoptRevision(result);
        state.source.error = ''; state.source.bindingRevisionId = revisionId; state.source.bindingFileId = selected;
        state.notice = selected ? `已显式关联资产文档 ${selected}，计划锁已按服务端响应更新；未提交文档或 notes` : '已显式解除资产文档关联；未提交文档或 notes';
        toast(selected ? '资产文档关联已更新' : '资产文档关联已解除');
        return true;
      });
    }

    function publish() {
      if (!controller.editable() || state.dirty) return;
      controller.perform('publish', async () => {
        const result = await NF.api.post(api().publish(state.revision.id), { expected_lock_version: state.lockVersion });
        const revisionId = result?.revision?.id || result?.id || state.revision.id;
        state.notice = '发布请求已被服务端接受；发布后需单独执行“确认端接表”'; toast('连接规划修订已发布');
        await controller.loadPlan(state.plan.id, revisionId);
      });
    }

    function confirmEndtable() {
      if (!state.revision || state.status !== 'published') return;
      if (state.revision.endtable_confirmed_at) return;
      controller.perform('confirm-endtable', async () => {
        const result = await NF.api.post(api().confirmEndtable(state.revision.id), { expected_lock_version: state.lockVersion });
        controller.adoptRevision(result);
        state.notice = `端接表已独立确认，确认人 ${state.revision.endtable_confirmed_by_id || ''}，时间 ${state.revision.endtable_confirmed_at || ''}`;
        toast('端接表已确认并生成确认快照');
      });
    }

    function recordFromForm(form, kind) {
      const data = Shared.values(form);
      const id = form.dataset.pcRecordId || Model.persistentId(kind);
      if (kind === 'device') {
        if (!data.name) throw new Error('请输入设备名称');
        const previous = state.document.devices.find((entry) => entry.id === id);
        const previousClass = previous?.site_added === undefined
          ? (previous?.source_ref === 'site-added' ? 'site-added' : 'planned')
          : (previous?.site_added ? 'site-added' : 'planned');
        const sourceRef = data.source_class !== previousClass && data.source_ref === previousClass
          ? data.source_class
          : data.source_ref || data.source_class || 'planned';
        return { id, kind: data.kind, name: data.name, model: data.model || null,
          rack_code: data.rack_code || null, source_ref: sourceRef,
          notes: data.notes || null, site_added: data.source_class === 'site-added' };
      }
      if (!data.name || !data.device_id) throw new Error('端口名称和所属设备必填');
      const device = state.document.devices.find((entry) => entry.id === data.device_id);
      if (!device) throw new Error('端口所属设备不存在');
      if ((data.role === 'nic_port') !== (device.kind === 'server')) throw new Error('端口角色必须与 switch/server 设备类型匹配');
      const lanes = Number(data.breakout_lanes);
      if (!Number.isInteger(lanes) || lanes < 1) throw new Error('breakout_lanes 必须是正整数');
      return { id, device_id: data.device_id, name: data.name, role: data.role,
        nic_id: data.role === 'nic_port' ? data.nic_id || null : null, speed: data.speed || null, breakout_lanes: lanes };
    }

    function saveRecord(form, kind) {
      try {
        const record = recordFromForm(form, kind);
        const collection = kind === 'device' ? 'devices' : 'ports';
        const document = Model.clone(state.document);
        const index = document[collection].findIndex((entry) => entry.id === record.id);
        if (index >= 0) document[collection][index] = record; else document[collection].push(record);
        if (applyDocument(document)) form.closest('dialog')?.close();
        else Shared.setFormError(form, '另一项服务端操作正在进行，请完成后重试；当前输入仍保留');
      } catch (error) { Shared.setFormError(form, error.message); }
    }

    function open(action, id) {
      if (action === 'new-plan') Shared.openDialog(dialogHost(), 'pc', { name: 'plan', title: '新建连线计划', body: Forms.planForm() });
      if (action === 'new-revision') Shared.openDialog(dialogHost(), 'pc', { name: 'revision', title: '新建草稿修订', subtitle: '可从空白开始，或用 parent_revision_id 克隆；计划锁由新修订独立管理。', body: Forms.revisionForm(state.revisions, state.source, state.source?.selectedVersionId, state.projectKey || controller.projectId()) });
      if (action === 'new-device' || action === 'edit-device') Shared.openDialog(dialogHost(), 'pc', { name: 'device', title: id ? '编辑设备' : '添加计划或现场设备', body: Forms.deviceForm(state.document.devices.find((item) => item.id === id)) });
      if (action === 'new-port' || action === 'edit-port') Shared.openDialog(dialogHost(), 'pc', { name: 'port', title: id ? '编辑物理端口 / NIC' : '录入物理端口 / NIC', body: Forms.portForm(state.document, state.document.ports.find((item) => item.id === id)), wide: true });
      if (action === 'new-link' || action === 'edit-link') Shared.openDialog(dialogHost(), 'pc', { name: 'link', title: state.view === 'server_access' ? '服务器接入：NIC / 端口 → 交换机端口' : '交换机端口互联', subtitle: '未登记物理端口必须明确输入名称；lane 留空表示整口，不生成任何引擎端口。', body: Forms.linkForm(state.document, state.view, state.document.links.find((item) => item.id === id)), wide: true });
    }

    function currentPrefill() {
      const source = state.source;
      const preview = source?.preview;
      if (!preview) return null;
      const sourceKind = preview.source.source_kind;
      let matches = sourceKind === source.kind && String(preview.source.project_id) === String(controller.projectId());
      if (matches && sourceKind === 'placement') {
        matches = String(preview.source.placement_plan_id) === String(source.selectedPlanId)
          && String(preview.source.placement_version_id) === String(source.selectedVersionId);
      } else if (matches && sourceKind === 'asset_document') {
        matches = Boolean(source.selectedAssetFileId) && String(preview.source.asset_file_id) === String(source.selectedAssetFileId);
      } else if (matches && sourceKind === 'asset_registry') {
        matches = String(preview.source.source_placement_version_id || '') === String(source.selectedVersionId || '');
      } else if (!['placement', 'asset_document', 'asset_registry'].includes(sourceKind)) matches = false;
      if (!matches) {
        source.error = '当前资产来源类型/项目/文件或 Rack 版本选择已变化，不能合并旧预览；请重新加载所选来源';
        controller.render();
        return null;
      }
      return preview;
    }

    function mergePrefill() {
      if (!controller.editable()) return false;
      const preview = currentPrefill();
      if (!preview) return false;
      const result = Model.mergePrefillDevices(state.document, preview.document.devices);
      state.source.error = '';
      state.source.merge = {
        sourceKind: preview.source.source_kind, placementVersionId: preview.source.placement_version_id,
        sourcePlacementVersionId: preview.source.source_placement_version_id, assetFileId: preview.source.asset_file_id,
        added: result.added.length, existing: result.existing.length, conflicts: result.conflicts.length,
        conflictDetails: result.conflicts
      };
      if (result.added.length) {
        state.document = result.document;
        state.dirty = true; state.error = ''; state.notice = `已从 Rack v${preview.source.version_no ?? '未知'} 添加 ${result.added.length} 台缺失设备；请核对并手动保存草稿`;
        state.issues = [];
        controller.emitRevision();
      }
      state.notice = '';
      controller.render();
      return true;
    }

    function downloadPrefill() {
      const preview = currentPrefill();
      if (!preview || preview.source.source_kind !== 'placement') throw new Error('请先加载与当前选择一致的 Rack 设备预填预览；资产注册表/文档使用当前完整修订的 typed Excel');
      const versionId = preview.source.placement_version_id;
      return Shared.download(api().prefillXlsx(controller.projectId(), versionId), `connection-prefill-${versionId}.xlsx`);
    }

    async function importPlan(dryRun) {
      const file = state.importFile;
      const activeKind = state.view;
      if (!file) throw new Error('请先选择 .xlsx 文件');
      if (!/\.xlsx$/i.test(file.name)) throw new Error('规划导入仅支持 .xlsx 文件');
      if (!dryRun && (!state.importPreview || state.importPreview.file !== file || state.importPreview.kind !== activeKind)) {
        throw new Error('当前文件或连线类型已变化，请对同一文件和同一 active_kind 重新 dry-run');
      }
      const revisionId = state.revision.id;
      const result = await Shared.upload(api().revisionImport(revisionId), file, dryRun, {
        expected_lock_version: state.lockVersion, format: 'typed', active_kind: activeKind
      });
      if (state.revision?.id !== revisionId || state.importFile !== file || state.view !== activeKind) {
        state.importPreview = null; state.importIssues = []; state.notice = '文件、修订或类型已变化，已丢弃这次过期预检响应';
        return;
      }
      const issues = Model.issueRows(result);
      state.importIssues = issues;
      if (issues.length) { state.importPreview = null; return; }
      if (dryRun) { state.importPreview = { file, result, kind: activeKind }; state.notice = `${activeKind} dry-run 已通过，尚未写入；仅可应用同一文件和同一类型`; }
      else {
        state.importPreview = null; state.importFile = null; state.notice = '统一 typed 工作簿已原子应用，正在重新读取服务端修订'; await controller.loadPlan(state.plan.id, state.revision.id);
      }
    }

    async function reviewReference() {
      if (!state.referenceFile) throw new Error('请先选择参考 JSON 文件');
      const reference = JSON.parse(await state.referenceFile.text());
      const body = { reference_json: reference };
      if (state.referenceBomId) body.reference_bom_id = state.referenceBomId;
      if (state.referencePlacementId) body.reference_placement_id = state.referencePlacementId;
      const before = JSON.stringify(state.document);
      state.reviewResult = await NF.api.post(api().review(state.revision.id), body);
      if (JSON.stringify(state.document) !== before) throw new Error('本地草稿在只读复核期间发生变化，请重新核对');
      state.notice = '参考复核已完成，未修改规划文档';
    }

    function remove(id, collection, message) {
      if (!controller.editable() || !root.confirm(message)) return;
      const document = Model.clone(state.document);
      document[collection] = document[collection].filter((entry) => entry.id !== id); applyDocument(document);
    }

    function click(action, id) {
      if (['new-plan', 'new-revision', 'new-device', 'edit-device', 'new-port', 'edit-port', 'new-link', 'edit-link'].includes(action)) return open(action, id);
      if (action === 'save') return save();
      if (action === 'publish') return publish();
      if (action === 'confirm-endtable') return confirmEndtable();
      if (action === 'next-draft') return controller.perform('next-draft', () => createRevision(state.revision.id));
      if (action === 'template') return controller.perform('template', () => Shared.download(api().planTemplate(), 'connection-plan-template.xlsx'));
      if (action === 'export') return controller.perform('export', () => Shared.download(api().revisionExport(state.revision.id, state.view), `connection-${state.revision.id}.xlsx`));
      if (action === 'source-refresh') {
        const kind = state.source.kind;
        const request = controller.loadSourcePlans();
        return Promise.resolve(request).then((result) => {
          if (kind === 'placement') { state.source.kind = 'placement'; controller.render(); }
          return result;
        });
      }
      if (action === 'source-load-versions') return controller.loadSourceVersions();
      if (action === 'source-preview') return controller.loadPrefill();
      if (action === 'asset-registry-preview') return loadRegistryPrefill();
      if (action === 'asset-document-preview') return loadDocumentPrefill();
      if (action === 'asset-files-refresh') return loadAssetFiles();
      if (action === 'asset-upload') return uploadAssetLedger();
      if (action === 'asset-bind') return bindAssetFile();
      if (action === 'prefill-merge') return mergePrefill();
      if (action === 'prefill-download') return controller.perform('prefill-download', downloadPrefill);
      if (action === 'import-dry') return controller.perform('import-dry', () => importPlan(true));
      if (action === 'import-apply') return controller.perform('import-apply', () => importPlan(false));
      if (action === 'review') return controller.perform('review', reviewReference);
      if (action === 'delete-link') return remove(id, 'links', '从当前浏览器草稿删除此连线？保存前仍可重新读取修订。');
      if (action === 'delete-port') {
        if (state.document.links.some((link) => link.a.port_id === id || link.b.port_id === id)) { state.error = '端口仍被持久链路引用，请先编辑或删除相关连线'; return controller.render(); }
        return remove(id, 'ports', '从当前草稿删除此端口？');
      }
      if (action === 'delete-device') {
        if (state.document.ports.some((port) => port.device_id === id) || state.document.links.some((link) => link.a.device_id === id || link.b.device_id === id)) { state.error = '设备仍有端口或链路引用，不能删除'; return controller.render(); }
        return remove(id, 'devices', '从当前草稿删除此设备？');
      }
    }

    function submit(form) {
      const kind = form.dataset.pcForm;
      if (kind === 'filters') { const data = Shared.values(form); state.query = data.query || ''; state.pageSize = Number(data.page_size) || 10; state.page = 1; return controller.render(); }
      if (kind === 'plan') return createPlan(form);
      if (kind === 'revision') return controller.perform('create-revision', () => createRevision('', form));
      if (kind === 'device' || kind === 'port') return saveRecord(form, kind);
      if (kind === 'link') {
        try {
          const result = Forms.resolveLink(form, state.document);
          if (applyDocument(result.document)) form.closest('dialog')?.close();
          else Shared.setFormError(form, '另一项服务端操作正在进行，请完成后重试；当前输入仍保留');
        }
        catch (error) { Shared.setFormError(form, error.message); }
      }
    }

    function change(target) {
      if (target.matches('select[data-pc-source-kind]')) return selectSourceMode(target.value);
      if (target.matches('[data-pc-registry-version-select]')) {
        assetVersion += 1; state.source.selectedVersionId = target.value || ''; state.source.preview = null; state.source.merge = null; state.source.error = ''; state.source.status = 'registry-filter-selected'; state.notice = '';
        return controller.render();
      }
      if (target.matches('[data-pc-asset-file-select]')) {
        assetVersion += 1; const selected = target.value || '';
        if (selected && !projectFiles().some((file) => String(file.id) === selected)) return sourceError('只能读取当前项目严格筛选后的 asset-ledger 文件');
        state.source.selectedAssetFileId = selected; state.source.preview = null; state.source.merge = null; state.source.error = ''; state.source.status = 'document-selected'; state.notice = '';
        return controller.render();
      }
      if (target.matches('[data-pc-asset-upload-file]')) {
        state.source.assetUploadFile = target.files?.[0] || null; state.source.error = '';
        return controller.render();
      }
      if (target.matches('[data-pc-binding-file]')) {
        state.source.bindingRevisionId = state.revision?.id || ''; state.source.bindingFileId = target.value || ''; state.source.error = '';
        return controller.render();
      }
      if (target.matches('[data-pc-source-plan-select]')) return controller.selectSourcePlan(target.value || '');
      if (target.matches('[data-pc-source-version-select]')) return controller.selectSourceVersion(target.value || '');
      if (target.matches('[data-pc-cascade="reference-placement"]')) {
        const form = target.closest('form');
        const wrap = form?.querySelector('[data-pc-custom-wrap="reference-placement"]');
        const manual = target.value === '__manual__';
        if (wrap) wrap.hidden = !manual;
        const input = wrap?.querySelector('input');
        if (input) { input.required = manual; if (!manual) input.value = ''; else input.focus(); }
        return;
      }
      if (target.matches('[data-pc-import-file]')) { state.importFile = target.files?.[0] || null; state.importPreview = null; state.importIssues = []; controller.render(); }
      if (target.matches('[data-pc-reference-file]')) { state.referenceFile = target.files?.[0] || null; state.reviewResult = null; controller.render(); }
      if (target.matches('[data-pc-reference-bom]')) state.referenceBomId = target.value.trim();
      if (target.matches('[data-pc-reference-placement]')) state.referencePlacementId = target.value.trim();
      if (target.matches('[data-pc-notes]') && controller.editable()) { state.notes = target.value; state.dirty = true; controller.render(); }
      if (target.matches('[data-pc-cascade]')) {
        const form = target.closest('form'); const side = target.dataset.pcCascade.startsWith('a-') ? 'a' : 'b';
        Forms.updateCascade(form, state.document, form.dataset.pcLinkKind, side);
      }
    }

    return { click, submit, change, createRevision, applyDocument, mergePrefill, selectSourceMode, loadAssetFiles, loadRegistryPrefill, loadDocumentPrefill, uploadAssetLedger, bindAssetFile };
  }

  root.ProjectConnectionActions = { attach };
})(typeof window !== 'undefined' ? window : globalThis);
