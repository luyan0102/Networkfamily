/* Optional spare-planning projection. Does not alter physical topology or base quantities. */
(function (global) {
  'use strict';

  const EQUIPMENT_RATE = 0.01;
  const MODULE_RATE = 0.03;
  // Requested presentation family. Explicit source OPNs only: do not infer
  // broad part compatibility between QSFP112 and OSFP.
  const NS400_OPNS = new Set(['980-9I068-00NM00', '980-9I31N-00NM00']);

  function classify(item) {
    if (!item || item.tag === 'included' || item.tag === 'spare' || item.category === 'N9' || /^S[1-4]/.test(item.category || '')) return null;
    const model = String(item.model || '');
    const spec = item.lineSpec || {};
    const material = global.Materials && global.Materials.classify ? global.Materials.classify(item) : { id: '' };
    // A bandwidth summary row is not an additional purchasable cable, even
    // when word spacing or the horizontal dash style is different.
    const readableModel = model.replace(/[‐‑‒–—－−-]/g, '-').replace(/\s+/g, ' ');
    if (/^Border Leaf[-\s]+Spine\s+400G\s+(?:链路|links?)/i.test(readableModel)) return null;
    if (/标签|理线套件|label/i.test(model)) return null;
    if (/电源线|power\s*-?\s*cord/i.test(model)) return 'cable';
    if (/^Firewall\b/i.test(model) || spec.kind === 'appliance') return 'equipment';
    if (/shuffle\s+cable/i.test(model)) return 'cable';
    if (material.id !== 'M4' && (spec.kind === 'switch' || /^NVIDIA (?:Spectrum|Quantum)/i.test(model) || /^Border Leaf - /.test(model) || /^Firewall\b/.test(model))) {
      return 'equipment';
    }
    if (spec.kind === 'transceiver' || spec.kind === 'adapter' || ['M2', 'M3', 'M11'].includes(material.id) || /Shuffle\s*(?:组件|总成|assembly)/i.test(model) || /分支模块/.test(model)) {
      return 'module';
    }
    if (spec.kind === 'cable' || material.id === 'M4' || /电源线|power\s*-?\s*cord/i.test(model)) return 'cable';
    return null;
  }

  function modelRoot(item, kind) {
    const spec = item.lineSpec || {};
    const model = String(item.model || '');
    if (kind === 'equipment') {
      const aliases = { MSN5610: 'SN5610', 'MSN4700-WS2RC': 'SN4700', 'MSN2201-CB2RC': 'SN2201' };
      if (aliases[spec.mfgModel]) return aliases[spec.mfgModel];
      const match = model.match(/\b(?:SN\d{4}(?:_M)?|Q3400-RA)\b/i);
      if (match) return match[0];
      if (/^Firewall/i.test(model)) return 'Firewall · attached HA';
      return model.split(/[（(]/)[0].trim();
    }
    const pn = String(spec.opn || '').trim();
    let key = pn && !/^(?:CUSTOMER|OEM|AVL)/i.test(pn) ? pn.replace(/^CS_/i, '') : (spec.mfgModel || model.split(/[（(]/)[0].trim());
    if (NS400_OPNS.has(key)) return 'NS400-family';
    if (/EOLO-8HG-PCT-A/i.test(key)) return 'EOLO-8HG-PCT-A';
    return key.split(/[（(]/)[0].split(/[，,;；]/)[0].replace(/\s+/g, ' ').trim();
  }

  // For the spare catalogue, different usage names of one generic cable type
  // do not become different spare species. Never merge actual OPN, fanout,
  // multimode or distinct connector families merely because they look alike.
  function canonicalModel(item, kind) {
    if (kind === 'cable') {
      const model = String(item.model || '').replace(/\s+/g, ' ');
      const opn = item.lineSpec?.opn || '';
      if (!/^(?:CUSTOMER|OEM|AVL)/i.test(opn)) {
        if (/^MPO-12\b/i.test(model) && /单模主干|单模光纤/.test(model) && !/(?:分支|splitter|→|1\s*:\s*\d)/i.test(model)) {
          return 'MPO-12 单模光纤';
        }
        if (/^Cat6\/6A\s+1G\b/i.test(model)) return 'Cat6/6A 1G铜缆/跳线';
      }
    }
    return modelRoot(item, kind);
  }

  // Resolve prices against the original source part's exact OPN/manufacturer
  // model, not against the generated spare-planning description.
  function spareSpec(item, kind) {
    const spec = Object.assign({}, item.lineSpec || {});
    // Do not inherit an inferred link kind. A purchased switch is not a
    // cable just because an earlier material renderer added a segment label.
    if (kind === 'equipment') spec.kind = /^Firewall\b/i.test(String(item.model || '')) ? 'appliance' : 'switch';
    delete spec.segment;
    delete spec.domain;
    delete spec.endpoint;
    delete spec.deviceCount;
    delete spec.segmentLinks;
    delete spec.linksPerDevice;
    spec.spareForItemUid = item.itemUid || item.model;
    return spec;
  }

  function materialIdentity(item, kind, canonicalName) {
    const spec = item.lineSpec || {};
    const specificOpn = spec.opn && !/^(?:CUSTOMER|OEM|AVL)/i.test(spec.opn);
    const sourceName = kind === 'equipment' || spec.mfgModel || specificOpn
      ? (spec.mfgModel || item.model)
      : canonicalName;
    const model = String(sourceName || canonicalName).split(/[，,;；]/)[0].trim();
    const technical = [];
    if (spec.moduleRateGbps) technical.push(`${spec.moduleRateGbps}G`);
    if (spec.interface) technical.push(spec.interface);
    else {
      const connector = `${model} ${item.model || ''} ${item.description || ''}`.match(/\b(?:OSFP|QSFP-DD|QSFP112|QSFP28)\b/i);
      if (connector) technical.push(connector[0].toUpperCase());
    }
    if (spec.linksPerModule && spec.logicalRateGbps) technical.push(`${spec.linksPerModule}×${spec.logicalRateGbps}G`);
    const title = `${model}${technical.length ? ` · ${technical.join(' · ')}` : ''}`;
    return {
      name: `${title}${spec.opn ? ` | ${spec.opn}` : ''}`,
      specification: String(item.description || '').split('；').filter(Boolean).slice(0, 4).join('；').replace(/[。；]+$/, '') || '规格与OPN按原始物料和厂商AVL确认'
    };
  }

  function ns400Identity(entry, rate) {
    const parts = new Map();
    entry.sourceParts.forEach(part => {
      const previous = parts.get(part.opn);
      if (previous) previous.qty += part.qty;
      else parts.set(part.opn, Object.assign({}, part));
    });
    const members = [...parts.values()];
    const opns = members.map(part => part.opn);
    const spareParts = members.map(part => Object.assign({}, part.source, {
      spare: true, qty: Math.max(1, Math.ceil(part.qty * rate)), sourceQty: part.qty,
      lineSpec: Object.assign({ kind: 'transceiver' }, part.source.lineSpec, { family: 'NS400' })
    }));
    const identity = {
      name: `NS400系列（MMS1X00-NS400 + MMS4X00-NS400）· 400G · QSFP112/OSFP | ${opns.join(' + ')}`,
      enModel: `NS400 family (MMS1X00-NS400 + MMS4X00-NS400) · 400G · QSFP112/OSFP | ${opns.join(' + ')}`,
      specification: `同一NS400备件系列归并显示，保留两个真实OPN：${opns.join('、')}；QSFP112/OSFP接口与来源各自保留，不将接口差异隐含为互相原生可插换。各OPN单独报价后汇总`,
      spareParts
    };
    return identity;
  }

  function makeGroup(result, groups) {
    if (!result || !result.valid) return null;
    const aggregates = new Map();
    (groups || []).filter((group) => group.domain === 'network' || /^N[1-6]$/.test(group.id)).forEach((group) => {
      group.items.forEach((item) => {
        const kind = classify(item);
        if (!kind) return;
        const quantity = Number(item.qty);
        if (!Number.isFinite(quantity) || quantity <= 0) return;
        const model = canonicalModel(item, kind);
        if (!model) return;
        const opn = String(item.lineSpec?.opn || '').trim();
        const realOpn = opn && !/^(?:CUSTOMER|OEM|AVL)/i.test(opn) && !NS400_OPNS.has(opn) ? opn : '';
        const key = `${kind}|${model}${kind !== 'equipment' && realOpn ? `|opn:${realOpn}` : ''}|${item.unit}`;
        if (!aggregates.has(key)) aggregates.set(key, { kind, model, quantity: 0, unit: item.unit, source: item, sourceNames: new Set(), sourceParts: [] });
        aggregates.get(key).quantity += quantity;
        aggregates.get(key).sourceNames.add(item.model);
        // Keep exact original identity and source quantity for separately
        // priced OPNs that are displayed inside a single NS400 family row.
        if (NS400_OPNS.has(item.lineSpec?.opn)) {
          aggregates.get(key).sourceParts.push({ opn: item.lineSpec.opn, qty: quantity, source: Object.assign({}, item, { lineSpec: Object.assign({}, item.lineSpec) }) });
        }
      });
    });
    const rank = { equipment: 0, module: 1, cable: 2 };
    const records = [...aggregates.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || a.model.localeCompare(b.model));
    const items = records.map((entry, i) => {
      const rate = entry.kind === 'equipment' ? EQUIPMENT_RATE : MODULE_RATE;
      const ns400 = entry.model === 'NS400-family' ? ns400Identity(entry, rate) : null;
      const qty = ns400
        ? ns400.spareParts.reduce((sum, part) => sum + (Number(part.qty) || 0), 0)
        : Math.max(1, Math.ceil(entry.quantity * rate));
      const percentage = Math.round(rate * 100);
      const rawSpareQty = Number((entry.quantity * rate).toFixed(2));
      const calculation = ns400
        ? `按 OPN 分项分别 ${percentage}% 向上取整后汇总（至少 1/项）：${ns400.spareParts.map(part => `${part.lineSpec?.opn || 'OPN'} × ${percentage}% = ${part.qty}`).join(' + ')}；备件合计 = ${qty}。`
        : `${entry.quantity} × ${percentage}% = ${rawSpareQty}，向上取整；每种至少1。备件数量 = ${qty}。`;
      const identity = ns400 || materialIdentity(entry.source, entry.kind, entry.model);
      return {
        category: 'N9', typeKey: 'spares', spare: true,
        itemUid: `N9-${String(i + 1).padStart(3, '0')}`,
        model: identity.name,
        canonicalKey: entry.model,
        description: `${identity.specification}。${entry.kind === 'cable' && entry.sourceNames.size > 1 ? '同规格备件归并，不按用途名称单独计数。' : ''} 备件按原采购量${entry.quantity}${entry.unit}的${percentage}%预留，不改变原物理连接。`,
        qty, unit: entry.unit,
        sourceQty: entry.quantity,
        rootKind: entry.kind,
        rate,
        basis: `${calculation} 未改变原BOM数量或物理连接数量。`,
        tag: 'spare',
        spareParts: ns400 ? ns400.spareParts : null,
        lineSpec: spareSpec(entry.source, entry.kind),
        en: {
          model: ns400 ? ns400.enModel : entry.model,
          description: `${entry.source.en?.description || identity.specification}; spare reservation ${percentage}% of ${entry.quantity} base units, rounded up with minimum one. Does not create additional physical connections.`,
          basis: `${entry.quantity} x ${percentage}% -> ceiling; min 1 = ${qty}. Base BOM and topology quantities are unchanged.`,
          unit: entry.unit
        }
      };
    });
    if (!items.length) return null;
    return {
      id: 'N9',
      name: 'N9 · 备件物料（设备1% / 模块和线缆3%）',
      nameEn: 'N9 · Spare units (equipment 1% / modules and cables 3%)',
      domain: 'network', color: 'amber', isSpareGroup: true,
      items,
      metadata: {
        equipmentRate: EQUIPMENT_RATE, moduleRate: MODULE_RATE,
        includedHardwareExcluded: true,
        basis: 'Per device/material model aggregated across physical groups; each model minimum one.'
      }
    };
  }

  // Separate presentation of the three spare families. This function never
  // recomputes quantities and never creates additional purchase rows.
  function groupSections(groups) {
    return (groups || []).flatMap((group) => {
      const kinds = new Set((group.items || []).map(item => item.rootKind).filter(Boolean));
      const candidate = group.isSpareGroup || ((group.items || []).length > 0 && group.items.every(item => item.spare || item.tag === 'spare'));
      if (!candidate || kinds.size === 0) return [group];
      const definitions = [
        { key: 'equipment', labelZh: '设备（1% · 每种至少1台）', labelEn: 'Equipment (1% · at least one per model)', short: 'equipment' },
        { key: 'module', labelZh: '光模块及配套模块（3%）', labelEn: 'Optical modules and related components (3%)', short: 'optical-modules' },
        { key: 'cable', labelZh: '线缆（3%）', labelEn: 'Cables (3%)', short: 'cables' }
      ];
      return definitions.map((section, index) => {
        const items = group.items.filter(item => item.rootKind === section.key);
        if (!items.length) return null;
        const quantity = items.reduce((total, item) => total + item.qty, 0);
        return Object.assign({}, group, {
          id: `N9-${section.short}`,
          name: `N9.${index + 1} · ${section.labelZh}`,
          nameEn: `N9.${index + 1} · ${section.labelEn}`,
          spareSection: section.key,
          items,
          spareSummary: { models: items.length, quantity },
          metadata: Object.assign({}, group.metadata, { groupLabel: section.labelZh, groupLabelEn: section.labelEn, models: items.length, spareQuantity: quantity })
        });
      }).filter(Boolean);
    });
  }

  global.BOMSpares = { EQUIPMENT_RATE, MODULE_RATE, classify, makeGroup, groupSections };
})(typeof window !== 'undefined' ? window : globalThis);
