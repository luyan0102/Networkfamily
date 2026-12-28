/* A single result is rendered by the architecture session and exported by BOM Studio.
 * Hand off only that result; never invent an independent topology in this module.
 */
(function (global) {
  'use strict';

  const SCHEMA = 'aolani.network-architecture/handoff';
  const VERSION = 1;
  const PRESENTATION_SESSION = 'session-1e52753f-9126-4d33-ab5a-2c2461a23e3b';

  function meta(result, kind, groups, view) {
    const r = result;
    const ib = r.networkType === 'ib';
    const custom = r.networkType === 'custom';
    const profile = global.ReferenceProfiles && !custom ? global.ReferenceProfiles.ofResult(r) : null;
    return {
      schema: SCHEMA,
      schemaVersion: VERSION,
      kind,
      revision: r.revision || 1,
      revisionKey: `${profile ? global.ReferenceProfiles.resultKey(r) : r.networkType}:${r.revision || 1}`,
      networkType: r.networkType,
      view,
      project: {
        name: r.input && r.input.projectName,
        platform: profile ? profile.platform : 'GB300 NVL72',
        technology: custom ? 'User-defined physical topology' : ib ? 'Quantum-3 InfiniBand' : 'Spectrum-X',
        source: custom ? 'user-defined-physical-topology-v1' : profile && profile.source ? profile.source.id : ib ? 'RD-12505-001-V5.1' : 'NVIS139-NCPRA-GB300-v3'
      },
      generatedAt: new Date().toISOString(),
      producer: {
        sessionRole: 'bom',
        sessionId: 'current',
        responsibility: 'material taxonomy, BOM documents, validation and exports'
      },
      presentationTarget: {
        sessionId: PRESENTATION_SESSION,
        responsibility: 'topology presentation and architecture editing'
      },
      control: {
        source: 'single-result',
        sourceIsAuthoritative: true,
        topologySource: kind === 'network-architecture-input' ? 'reuse-existing-renderer' : 'reuse-existing-bom-table',
        modifyProtocol: 'engine -> revision regeneration -> handoff; never edit independent BOM cells',
        compatibility: 'Reject when schema, revisionKey or networkType mismatches.' 
      }
    };
  }

  function typedGroups(result, groups) {
    const maps = global.Materials && global.Materials.groupByMaterial;
    const source = Array.isArray(groups) ? groups : result.bom.groups;
    return maps ? maps(source) : source;
  }

  function build(result, groups, view) {
    const r = result;
    const a = r.arch;
    return {
      ...meta(r, 'network-architecture-input', groups, view),
      input: r.input,
      architecture: a,
      computeNetwork: r.compute,
      convergedNetwork: r.converged,
      oobNetwork: r.oob,
      architectureAuto: r.architectureAuto || {},
      overrides: r.architectureOverrides || {},
      capacityChecks: r.capacityChecks || [],
      warnings: r.warnings || [],
      validation: { valid: r.valid, errors: r.errors || [] },
      display: {
        model: 'three-fabric logical topology plus editable node budgets',
        fabrics: ['compute', 'converged', 'oob', 'borderLeaf'].filter((key) => key !== 'borderLeaf' || r.converged && r.converged.border),
        presentationOwner: PRESENTATION_SESSION,
        consumesFullComputedResult: true,
        renderOnly: true
      }
    };
  }

  function buildBomPackage(result, groups, view) {
    const typed = typedGroups(result, groups).map((group) => ({
      ...group,
      count: group.items.length,
      items: group.items.map((item) => ({
        ...item,
        materialType: global.Materials ? global.Materials.classify(item) : { id: 'M9', cn: '其他', en: 'Other' }
      }))
    }));
    return {
      ...meta(result, 'network-bom-package', groups, view),
      input: result.input,
      architecture: result.arch,
      validation: { valid: result.valid, errors: result.errors || [] },
      revisionSummary: {
        valid: result.valid,
        networkLines: result.stats && result.stats.networkLines,
        serverLines: result.stats && result.stats.serverLines,
        overrideCount: Object.keys(result.architectureOverrides || {}).length,
        manualBomLines: result.manualBomLines || 0
      },
      stats: result.stats,
      warnings: result.warnings || [],
      notes: result.notes || [],
      groups: typed,
      itemCount: typed.reduce((n, g) => n + g.count, 0),
      capacityChecks: result.capacityChecks || []
    };
  }

  function architectureInputFile(result, groups, view) {
    return JSON.stringify(build(result, groups, view), null, 2);
  }
  function bomPackageFile(result, groups, view) {
    return JSON.stringify(buildBomPackage(result, groups, view), null, 2);
  }

  global.ArchitectureSync = {
    SCHEMA,
    VERSION,
    PRESENTATION_SESSION,
    build,
    buildBomPackage,
    architectureInputFile,
    bomPackageFile
  };
})(typeof window !== 'undefined' ? window : globalThis);
