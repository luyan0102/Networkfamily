/* Reference pricing supplied by the customer, not NVIDIA-approved pricing. */
(function (global) {
  'use strict';

  const normalize = (value) => String(value || '').toUpperCase()
    .replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, '').trim();
  const genericOpns = new Set(['CUSTOMER-SUPPLIED', 'OEM-SUPPLIED', 'AVL', 'TBD', '']);

  function prepare(data) {
    if (!data || !Array.isArray(data.entries)) throw new TypeError('缺少已导入的BOM_PRICE_DATA。');
    const byOpn = new Map(), byModel = new Map();
    data.entries.forEach((entry) => {
      const pn = normalize(entry.opn).replace(/^CS_/, '');
      if (pn && !genericOpns.has(pn)) {
        if (byOpn.has(pn)) throw new Error(`OPN不唯一: ${pn}`);
        byOpn.set(pn, entry);
      }
      const model = normalize(entry.model).replace(/^CS_/, '');
      if (model && !byModel.has(model)) byModel.set(model, entry);
    });
    return { data, byOpn, byModel };
  }

  function modelMatch(item, indexes) {
    const spec = item.lineSpec || {};
    const model = normalize(spec.mfgModel);
    if (spec.opn) {
      const opn = normalize(spec.opn).replace(/^CS_/, '');
      if (!genericOpns.has(opn) && indexes.byOpn.has(opn)) return { entry: indexes.byOpn.get(opn), match: 'OPN' };
    }
    if (model && indexes.byModel.has(model)) return { entry: indexes.byModel.get(model), match: 'manufacturer model' };

    const name = String(item.model || '');
    if (/EOLO-8HG-PCT-A/i.test(name)) return { entry: indexes.byModel.get('EOLO-8HG-PCT-A'), match: 'manufacturer model' };

    // Border/optic descriptions can mention SN5610 as a connecting device. A
    // part's mention of a switch NEVER makes it a switch purchase.
    if (spec.kind && spec.kind !== 'switch') return null;
    const isHardware = spec.kind === 'switch' || /^NVIDIA (?:Spectrum|Quantum)/i.test(name) || /^Border Leaf - (?:专线|互联网)/.test(name);
    if (!isHardware) return null;
    if (/\bSN5610\b/i.test(name)) return { entry: indexes.byModel.get('MSN5610'), match: 'manufacturer model' };
    if (/\bSN4700\b/i.test(name)) return { entry: indexes.byModel.get('MSN4700-WS2RC'), match: 'manufacturer model' };
    if (/\bSN2201(?:_M)?\b/i.test(name)) return { entry: indexes.byModel.get('MSN2201-CB2RC'), match: 'manufacturer model' };

    for (const [key, entry] of indexes.byModel) {
      if (!key || key.length < 8 || /^[A-Z0-9]+$/.test(key) === false) continue;
      // Match a complete model token, not a prefix of a distinct transceiver.
      // e.g. MMS4X00-NM is NOT interchangeable with the flat-top -FLT or -T.
      const pattern = new RegExp('(?:^|[^A-Z0-9])' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^A-Z0-9])', 'i');
      if (pattern.test(name)) return { entry, match: 'manufacturer model' };
    }
    return null;
  }

  function quoteItem(item, prepared) {
    const spec = item.lineSpec || {};
    const rawQty = item.qty;
    const qty = rawQty === null || rawQty === undefined || rawQty === '' ? null : Number(rawQty);
    const base = { qty: Number.isFinite(qty) ? qty : null, unitPrice: null, currency: null, subtotal: null, match: null, source: null, quoteNo: null, quoteDate: null, priceType: null };
    if (qty === null || !Number.isFinite(qty)) return Object.assign(base, { status: 'quantity-tbd', note: '数量待定，无法计算金额' });
    if (item.tag === 'included') return Object.assign(base, { status: 'included', unitPrice: 0, subtotal: 0, currency: prepared.data.currency,
      priceType: '随柜附带 / 不另购硬件', note: '硬件随柜附带，本行不新增购买；配套模块与线缆分别核价。', source: 'GB300 included hardware rule' });
    if (Array.isArray(item.spareParts) && item.spareParts.length > 1) {
      const members = item.spareParts.map(part => ({ part, price: quoteItem(part, prepared) }));
      const known = members.filter(member => Number.isFinite(member.price.subtotal));
      const complete = known.length === members.length;
      const subtotal = known.length ? known.reduce((sum, member) => sum + member.price.subtotal, 0) : null;
      const currencies = new Set(known.map(member => member.price.currency).filter(Boolean));
      return Object.assign({}, base, {
        status: complete ? 'family-split' : 'tbd',
        currency: currencies.size === 1 ? [...currencies][0] : null,
        subtotal,
        unitPrice: qty && subtotal !== null ? subtotal / qty : null,
        match: '同一系列按OPN分别核算',
        source: [...new Set(members.map(member => member.price.source).filter(Boolean))].join('；'),
        quoteNo: [...new Set(members.map(member => member.price.quoteNo).filter(Boolean))].join(' '),
        quoteDate: [...new Set(members.map(member => member.price.quoteDate).filter(Boolean))].join(' '),
        priceType: '按OPN分项合计；本行显示加权参考均价，不套用同一模块单价',
        note: `${members.map(member => `${member.part.lineSpec?.opn || member.part.model}=${member.part.qty}×${member.price.unitPrice === null ? '待询价' : member.price.unitPrice}=${member.price.subtotal === null ? '待询价' : member.price.subtotal}`).join('；')}${complete ? '' : '；存在待询价组件，不计为免费'}`,
        members
      });
    }
    const found = modelMatch(item, prepared);
    if (!found || !found.entry) return Object.assign(base, { status: 'tbd', note: '价表中未找到精确OPN或厂家型号，需询价' });
    const entry = found.entry;
    base.currency = entry.currency || prepared.data.currency;
    base.match = found.match;
    base.source = entry.source;
    base.quoteNo = entry.quoteNo;
    base.quoteDate = entry.quoteDate;
    base.priceType = entry.priceType;
    if (entry.unitPrice === null || entry.unitPrice === undefined || !Number.isFinite(Number(entry.unitPrice))) {
      if (entry.priceType === '客户自备') return Object.assign(base, { status: 'customer-supplied', note: '源文件归因客户自备，未拆出逐条价格；不计入已报价合计' });
      return Object.assign(base, { status: 'tbd', note: '源文件未提供单价，需询价；不从其他历史项目报价类推' });
    }
    // Never use a per-GPU license SKU as a per-device price without evidence.
    if (entry.type === 'Software' && !/GPU/i.test(String(item.unit || ''))) {
      return Object.assign(base, { status: 'tbd', note: '该SKU按每GPU计价；本行数量单位不是GPU，须先确认授权口径' });
    }
    return Object.assign(base, {
      status: entry.category || 'quoted', unitPrice: Number(entry.unitPrice),
      subtotal: qty * Number(entry.unitPrice), note: entry.note || '源价表精确OPN/型号匹配'
    });
  }

  function summarize(groups, data) {
    const prepared = prepare(data);
    const quotes = groups.flatMap((group) => group.items).map((item) => ({ item, price: quoteItem(item, prepared) }));
    const byCurrency = {};
    const countStatus = { quoted: 0, estimate: 0, 'third-party': 0, tbd: 0, included: 0, 'customer-supplied': 0, 'quantity-tbd': 0, 'family-split': 0 };
    const excludedStatus = new Set(['tbd', 'quantity-tbd', 'customer-supplied', 'included']);
    quotes.forEach(({ price }) => {
      countStatus[price.status] = (countStatus[price.status] || 0) + 1;
      if (!excludedStatus.has(price.status) && Number.isFinite(price.subtotal) && price.subtotal > 0 && price.currency) {
        const key = price.currency;
        if (!byCurrency[key]) byCurrency[key] = { currency: key, amount: 0, quoted: 0, estimate: 0 };
        byCurrency[key].amount += price.subtotal;
        if (price.status === 'estimate') byCurrency[key].estimate += price.subtotal;
        else byCurrency[key].quoted += price.subtotal;
      }
    });
    const pricedCount = quotes.filter(({ price }) => !excludedStatus.has(price.status) && Number.isFinite(price.subtotal) && price.subtotal > 0).length;
    return { quotes, byCurrency: Object.values(byCurrency), countStatus, pricedCount, prepared };
  }

  function formatMoney(value, currency) {
    const sign = currency === 'CNY' ? '¥' : currency === 'MYR' ? 'RM ' : currency === 'USD' ? 'US$' : `${currency || ''} `;
    return `${sign}${Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 0 })}`;
  }

  function displayStatus(price) {
    const text = {
      quoted: '源价表实价', estimate: '估算单价', 'third-party': '实价（第三方）', 'older-price': '10-28旧批次实价',
      tbd: '待询价', included: '随柜附带 / 不另购', 'customer-supplied': '客户自备 / 未拆单价',
      'quantity-tbd': '数量待定',
      'family-split': '同系列分项实价'
    };
    return text[price.status] || price.status;
  }

  global.BOMPricing = { prepare, quoteItem, summarize, formatMoney, displayStatus };
})(typeof window !== 'undefined' ? window : globalThis);
