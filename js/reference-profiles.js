/* Declarative compute-platform metadata. Platform-specific arithmetic lives in
 * the matching engine; this registry keeps form, storage, export and source
 * routing from silently falling back to GB300 / NVL72 semantics. */
(function (global) {
  'use strict';

  const profiles = {
    gb300: {
      id: 'gb300', platform: 'GB300 NVL72', name: 'GB300 NVL72',
      scaleKind: 'racks', unit: '柜', enUnit: 'racks', gpuUnit: 'rack', gpusPerUnit: 72,
      defaults: { roce: 112, ib: 112 },
      ranges: { roce: [1, 1792], ib: [16, 576] },
      presets: {
        roce: [14, 28, 56, 112, 224, 448, 896, 1792],
        ib: [16, 32, 64, 112, 144, 288, 576]
      },
      engines: { roce: 'BOMEngine', ib: 'BOMEngineIB' },
      defaultsByNetwork: {
        roce: { projectName: 'GB300 NVL72 集群', planeMode: 'auto', tierMode: 'auto', shuffleMode: 'direct' },
        ib: { projectName: 'GB300 NVL72 集群', planeMode: 'auto', tierMode: 'auto', shuffleMode: 'direct' }
      }
    },
    b300: {
      id: 'b300', platform: 'HGX B300 NVL8', name: 'HGX B300 NVL8',
      scaleKind: 'servers', unit: '节点', enUnit: 'nodes', gpuUnit: 'server', gpusPerUnit: 8,
      defaults: { roce: 128, ib: 144 },
      ranges: { roce: [1, 16384], ib: [72, 5184] },
      presets: {
        roce: [64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384],
        ib: [72, 144, 288, 576, 648, 1296, 2592, 5184]
      },
      engines: { roce: 'BOMEngineB300', ib: 'BOMEngineB300IB' },
      defaultsByNetwork: {
        roce: { projectName: 'HGX B300 NVL8 集群', planeMode: 'auto', tierMode: 'auto', shuffleMode: 'direct' },
        ib: { projectName: 'HGX B300 NVL8 集群', planeMode: 'auto', tierMode: 'auto', shuffleMode: 'direct' }
      },
      /* Eight nodes/rack is the liquid-cooled layout example, not an RD rack
       * multiplier. Rack Layout remains a GB300-specific planning surface. */
      planningNodesPerRack: 8,
      sources: {
        roce: {
          id: 'NVIS138-NCPRA-B300', version: 'v2', versionLabel: 'SP-X v2',
          title: 'NVIDIA Cloud Partner: HGX B300 Servers with Spectrum-X',
          file: 'Source/NCP RD HGX B300 NVL8 with SpectrumX version2_无水印.pdf',
          short: 'HGX B300 RD · Spectrum-X v2',
          footer: 'Source: NVIDIA Cloud Partner HGX B300 with Spectrum-X · NVIS138-NCPRA-B300 v2'
        },
        ib: {
          id: 'RD-12520-001-V4.1', version: 'v4.1', versionLabel: 'Quantum-3 v4.1',
          title: 'NVIDIA Cloud Partner: HGX B300 Systems with Quantum-3 InfiniBand',
          file: 'Source/NVIDIA Cloud Partner Reference Design - HGX B300 Systems with InfiniBand-v4.1_无水印.pdf',
          short: 'HGX B300 RD · Quantum-3 v4.1',
          footer: 'Source: NVIDIA Cloud Partner HGX B300 with Quantum-3 InfiniBand · RD-12520-001-V4.1'
        }
      }
    }
  };

  function get(platform, networkType) {
    const profile = profiles[platform === 'b300' ? 'b300' : 'gb300'];
    const technology = networkType === 'ib' ? 'ib' : 'roce';
    return {
      ...profile,
      networkType: technology,
      engineName: profile.engines[technology],
      defaultScale: profile.defaults[technology],
      inputRange: profile.ranges[technology],
      inputPresets: profile.presets[technology],
      networkDefaults: profile.defaultsByNetwork[technology],
      source: profile.sources ? profile.sources[technology] : null
    };
  }

  function ofResult(result) {
    return get(result && result.input && result.input.platform, result && result.networkType);
  }

  function resultKey(result) {
    /* Preserve both GB300 and the independent custom graph contracts. */
    if (result && result.networkType === 'custom') return 'custom';
    if (!result || !result.input || result.input.platform !== 'b300') return result && result.networkType === 'ib' ? 'ib' : 'roce';
    return `b300:${result.networkType === 'ib' ? 'ib' : 'roce'}`;
  }

  /* Backward-compatible local drafts: pre-platform files continue to use the
   * original roce / ib keys. B300 uses isolated keys and cannot restore a GB300
   * topology under the HGX platform. */
  function draftKey(result) {
    return resultKey(result);
  }

  global.ReferenceProfiles = { profiles, get, ofResult, resultKey, draftKey };
})(typeof window !== 'undefined' ? window : globalThis);
