/* Physical switch / port / optical-media catalog. No DOM dependencies. */
(function (global) {
  'use strict';

  // Cage is a front-panel optical socket, not a logical breakout lane.
  // One 800G twin-port module may expose two 400G logical links in one cage.
  const DEVICES = {
    SN5610: {
      id: 'SN5610', area: 'spectrum', kind: 'switch', label: 'NVIDIA Spectrum SN5610',
      data: { count: 64, nativeRate: 800, interface: 'OSFP', text: '64×800G OSFP' },
      management: { count: 1, interface: 'SFP28', speed: 1, text: '1×独立 OOB 管理口' },
      powerCords: 4, vendor: 'NVIDIA', source: 'NV NCP RD GB300 v3；参考 BOM MSN5610：64×OSFP + management'
    },
    SN5600: {
      id: 'SN5600', area: 'spectrum', kind: 'switch', label: 'NVIDIA Spectrum SN5600',
      data: { count: 64, nativeRate: 800, interface: 'OSFP', text: '64×800G OSFP' },
      management: { count: 1, interface: 'SFP28', speed: 1, text: '1×独立 OOB 管理口' },
      powerCords: 4, vendor: 'NVIDIA', source: 'NV NCP RD GB300 v3；SN5600/SN5610 leaf'
    },
    SN4700: {
      id: 'SN4700', area: 'spectrum', kind: 'switch', label: 'NVIDIA Spectrum SN4700',
      data: { count: 32, nativeRate: 400, interface: 'QSFP-DD', text: '32×400G QSFP-DD' },
      management: { count: 1, interface: 'SFP28', speed: 1, text: '1×独立 OOB 管理口' },
      powerCords: 4, vendor: 'NVIDIA', source: 'NV NCP RD GB300 v3；OOB / Border SN4700'
    },
    SN2201: {
      id: 'SN2201', area: 'spectrum', kind: 'switch', label: 'NVIDIA Spectrum SN2201',
      data: { count: 4, nativeRate: 100, interface: 'QSFP28', text: '4×100G 上联；48×1G 接入' },
      management: { count: 1, interface: 'RJ45', speed: 1, text: '1×独立 OOB 管理口' },
      powerCords: 2, vendor: 'NVIDIA', source: 'NV NCP RD GB300 v3；OOB management SN2201'
    },
    HGXB300NVL8: {
      id: 'HGXB300NVL8', area: 'compute', kind: 'server', label: 'NVIDIA HGX B300 NVL8 Compute Node',
      data: { count: 8, nativeRate: 800, interface: 'OSFP', text: '8×ConnectX-8 OSFP（每 GPU 一个）' },
      management: { count: 2, interface: 'RJ45', speed: 1, text: '2×1G（Host BMC / BF3 BMC）' },
      powerCords: 0, vendor: 'NVIDIA / OEM', source: 'HGX B300 RD · OEM / Open Compute Project server，未固定服务器 SKU 与每柜节点数'
    },
    'FORTINET-FW': {
      id: 'FORTINET-FW', area: 'security', kind: 'appliance', label: 'Fortinet FortiGate（项目假设）',
      data: { count: 2, nativeRate: 100, interface: 'QSFP28', text: '2×100G 上联到 Internet Border；需AVL选定支持100G的FW型号，不沿用默认10G配置；10G另用于OOB管理' },
      management: { count: 1, interface: 'RJ45', speed: 1, text: '1×独立管理口（HA 心跳）' },
      powerCords: 2, vendor: 'Fortinet', source: '项目假设：RD 只要求 Internet Border 旁挂防火墙，未指定厂商/型号；飞塔为常用选型'
    },
    Q3400: {
      id: 'Q3400', area: 'ib', kind: 'switch', label: 'NVIDIA Quantum-3 Q3400-RA',
      data: { count: 72, nativeRate: 1600, interface: 'OSFP', text: '72×OSFP；144×800G XDR 逻辑端口' },
      management: { count: 1, interface: 'FNM', speed: 400, text: '1×FNM（XDR-Lite 管理端口）' },
      powerCords: 8, vendor: 'NVIDIA', source: 'RD-12505-001-V5.1 §Hardware / §FNM Connectivity'
    },
    'Q3401-RD': {
      id: 'Q3401-RD', area: 'ib', kind: 'switch', label: 'NVIDIA Quantum-3 Q3401-RD（DC 电源）',
      data: { count: 72, nativeRate: 1600, interface: 'OSFP', text: '72×OSFP；144×800G XDR 逻辑端口' },
      management: { count: 1, interface: 'FNM', speed: 400, text: '1×FNM（XDR-Lite 管理端口）' },
      powerCords: 0, vendor: 'NVIDIA', source: 'HGX B300 RD-12520-001-V4.1 · DC 电源输入；电源线按实际项目确认'
    }
  };

  const MEDIA = {
    twin400_mpo: {
      id: 'twin400_mpo', family: 'spectrum', label: '800G OSFP · 2×400G + MPO',
      speed: 400, linksPerModule: 2, cagesPerLink: 0.5, moduleRatio: 0.5,
      module: 'MMS4X00-NM-T · 800G 双端口 OSFP（2×400GbE）',
      moduleEn: 'MMS4X00-NM-T · 800G Twin-port OSFP (2x400GbE)',
      description: '980-9I30G-F4NM00；模块总速率 800G，每笼位 1 个模块、2 条 400G 逻辑链路；源、目的设备分别向上取整。不是单只 400G DR4。',
      supported: ['SN5610', 'SN5600'], cables: ['MPO-12/APC SMF', 'MPO-8/APC SMF']
    },
    single400_dr4: {
      id: 'single400_dr4', family: 'spectrum', label: '400G DR4 OSFP + MPO',
      speed: 400, linksPerModule: 1, cagesPerLink: 1, moduleRatio: 1,
      module: '400G DR4 OSFP', moduleEn: '400G DR4 OSFP',
      description: '每个 400G 链路端点独占一个 OSFP 光学笼位。',
      supported: ['SN5610', 'SN5600'], cables: ['MPO-12/APC SMF', 'MPO-8/APC SMF']
    },
    xdr800_duo: {
      id: 'xdr800_duo', family: 'ib', label: '1.6T OSFP · 2×800G XDR + MPO',
      speed: 800, linksPerModule: 2, cagesPerLink: 0.5, moduleRatio: 0.5,
      module: '1.6T 双端口 OSFP（2×800G XDR）',
      moduleEn: '1.6T Twin-port OSFP (2×800G XDR)',
      description: 'RD v5.1 Table 11：一个双端口模块支持两条 800G XDR 链路。',
      supported: ['Q3400'], cables: ['MPO-12/APC SMF']
    },
    qsfp400: {
      id: 'qsfp400', family: 'spectrum', label: '400G QSFP-DD + MPO',
      speed: 400, linksPerModule: 1, cagesPerLink: 1, moduleRatio: 1,
      module: '400G DR4 QSFP-DD', moduleEn: '400G DR4 QSFP-DD',
      description: 'SN4700 的 400G QSFP-DD 光接口。',
      supported: ['SN4700'], cables: ['MPO-12/APC SMF', 'MPO-8/APC SMF']
    },
    qsfp100: {
      id: 'qsfp100', family: 'spectrum', label: '100G QSFP28 + LC-LC',
      speed: 100, linksPerModule: 1, cagesPerLink: 1, moduleRatio: 1,
      module: '100G QSFP28', moduleEn: '100G QSFP28',
      description: 'OOB / SN2201 的 100G LC-LC光模块与光缆，不使用DAC。',
      supported: ['SN4700', 'SN2201'], cables: ['LC-LC 1310nm SMF OS2']
    },
    dac100: {
      id: 'dac100', family: 'spectrum', label: '100G QSFP28 DAC 铜缆',
      speed: 100, linksPerModule: 1, cagesPerLink: 1, moduleRatio: 0,
      module: '100G QSFP28 DAC 铜缆', moduleEn: '100G QSFP28 DAC Cable',
      description: 'DAC 自带连接端头，不另计两端光模块。占用对应 QSFP28 端口。',
      supported: ['SN4700', 'SN2201'], cables: ['1–3m DAC Copper']
    },
    fnm400: {
      id: 'fnm400', family: 'management', label: 'Q3400 FNM · XDR-Lite 400G',
      speed: 400, linksPerModule: 1, cagesPerLink: 0, moduleRatio: 0, management: true,
      module: 'Q3400 FNM → UFM（XDR-Lite）', moduleEn: 'Q3400 FNM to UFM (XDR-Lite)',
      description: 'Q3400 专用 FNM 管理端口连接 UFM ConnectX-8；不占用业务数据笼位。',
      supported: ['Q3400'], cables: ['MPO-12/APC SMF']
    },
    sfp10_lr: {
      id: 'sfp10_lr', family: 'management', label: '10G SFP+ LR 管理链路',
      speed: 10, linksPerModule: 1, cagesPerLink: 0, moduleRatio: 0, management: true,
      module: '10G SFP+ LR', moduleEn: '10G SFP+ LR',
      description: '项目参考 BOM：OOB for OOB 到 Firewall 的 10G 管理连接。',
      supported: ['SN4700'], cables: ['LC-LC SMF']
    },
    cat6_mgmt: {
      id: 'cat6_mgmt', family: 'management', label: '独立管理口 · Cat6/Cat6A',
      speed: 1, linksPerModule: 1, cagesPerLink: 0, moduleRatio: 0, management: true,
      module: 'Cat6/Cat6A 管理跳线', moduleEn: 'Cat6/Cat6A Management Patch Cable',
      description: '独立于业务端口的 OOB 管理连接，不占用数据光学笼位。',
      supported: Object.keys(DEVICES), cables: ['Cat6/Cat6A RJ45']
    }
  };

  function device(id) { return DEVICES[id] || null; }
  function media(id) { return MEDIA[id] || null; }
  function mediaForModel(model) {
    return Object.values(MEDIA).filter((item) => item.supported.includes(model) && !item.management);
  }

  global.TopologyCatalog = { DEVICES, MEDIA, device, media, mediaForModel, schemaVersion: 'physical-topology-v1' };
})(typeof window !== 'undefined' ? window : globalThis);
