/* Live, same-BOM-sheet quantity inputs for computed GB300 results.
 *
 * This is a deliberately bounded formula bridge: it links the current result's
 * snapshot-derived ratios and traceable endpoint counts. It does NOT try to
 * reimplement NVIDIA's complete RD design-point selector and does NOT claim
 * automatic design signoff for unsupported scale overrides. Regenerate with the
 * engine and obtain engineering review after changing a design point.
 *
 * No prices, FX data, procurement flags, hardware rows or source result fields
 * are created or changed here. Rack-included hardware stays exactly as supplied
 * by the engine; any future pricing layer must continue to price it as included.
 */
(function (global) {
  'use strict';

  const VERSION = 1;
  const OFFICIAL_DEFAULTS = Object.freeze({ racks: 112, hpsQty: 64 });
  const COLUMN = Object.freeze({ label: 'N', value: 'O', unit: 'P', note: 'Q' });
  const own = (object, key) => !!object && Object.prototype.hasOwnProperty.call(object, key);
  const finite = (value) => typeof value === 'number' && Number.isFinite(value);
  const close = (a, b) => finite(a) && finite(b) && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

  function numberText(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    // All quantities emitted by this module are integers. Avoid exponent syntax
    // so the expression grammar remains a small, auditable Excel subset.
    if (Number.isSafeInteger(number)) return String(number);
    return null;
  }

  function label(zh, en) { return { zh, en }; }

  /* Resolve $O$3-style references without defined names, sheet references,
   * JavaScript eval, Function constructors or arbitrary user expressions. */
  function Parser(source, references) {
    this.source = source;
    this.references = references;
    this.index = 0;
  }

  Parser.prototype.space = function () {
    while (/\s/.test(this.source[this.index] || '')) this.index += 1;
  };
  Parser.prototype.take = function (token) {
    this.space();
    if (this.source.slice(this.index, this.index + token.length) !== token) return false;
    this.index += token.length;
    return true;
  };
  Parser.prototype.fail = function (message) {
    throw new SyntaxError(`${message} at expression offset ${this.index + 1}`);
  };
  Parser.prototype.reference = function (ref) {
    const key = String(ref).toUpperCase();
    if (!own(this.references, key) || !finite(this.references[key])) {
      this.fail(`Unknown or non-numeric cell ${key}`);
    }
    return this.references[key];
  };
  Parser.prototype.primary = function () {
    this.space();
    const rest = this.source.slice(this.index);
    const numeric = rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
    if (numeric) {
      this.index += numeric[0].length;
      return Number(numeric[0]);
    }
    const ref = rest.match(/^\$?[A-Za-z]{1,3}\$?\d+\b/);
    if (ref) {
      this.index += ref[0].length;
      return this.reference(ref[0]);
    }
    if (this.take('(')) {
      const value = this.comparison();
      if (!this.take(')')) this.fail('Expected )');
      return value;
    }
    const fn = rest.match(/^[A-Za-z][A-Za-z0-9.]*/);
    if (fn) {
      const name = fn[0].toUpperCase();
      this.index += fn[0].length;
      if (!this.take('(')) this.fail(`Expected ( after ${name}`);
      const args = [];
      if (!this.take(')')) {
        do { args.push(this.comparison()); } while (this.take(','));
        if (!this.take(')')) this.fail(`Expected ) after ${name}`);
      }
      return this.call(name, args);
    }
    this.fail('Expected a number, same-sheet cell, parenthesis or supported function');
    return null;
  };
  Parser.prototype.call = function (name, args) {
    const exact = (count) => { if (args.length !== count) this.fail(`${name} expects ${count} arguments`); };
    const integerPower = (digits) => Math.pow(10, digits);
    if (name === 'CEILING') {
      exact(2);
      if (args[1] === 0) this.fail('CEILING significance cannot be zero');
      return Math.ceil(args[0] / args[1]) * args[1];
    }
    if (name === 'ROUNDUP') {
      exact(2);
      const factor = integerPower(args[1]);
      return Math.sign(args[0]) * Math.ceil(Math.abs(args[0]) * factor) / factor;
    }
    if (name === 'ROUND') {
      exact(2);
      const factor = integerPower(args[1]);
      return Math.sign(args[0]) * Math.round(Math.abs(args[0]) * factor) / factor;
    }
    if (name === 'INT') { exact(1); return Math.floor(args[0]); }
    if (name === 'MAX' || name === 'MIN') {
      if (!args.length) this.fail(`${name} expects arguments`);
      return Math[name === 'MAX' ? 'max' : 'min'].apply(null, args);
    }
    if (name === 'IF') { exact(3); return args[0] ? args[1] : args[2]; }
    this.fail(`Unsupported function ${name}`);
    return null;
  };
  Parser.prototype.unary = function () {
    if (this.take('+')) return this.unary();
    if (this.take('-')) return -this.unary();
    return this.primary();
  };
  Parser.prototype.product = function () {
    let value = this.unary();
    for (;;) {
      if (this.take('*')) value *= this.unary();
      else if (this.take('/')) value /= this.unary();
      else return value;
    }
  };
  Parser.prototype.sum = function () {
    let value = this.product();
    for (;;) {
      if (this.take('+')) value += this.product();
      else if (this.take('-')) value -= this.product();
      else return value;
    }
  };
  Parser.prototype.comparison = function () {
    let value = this.sum();
    for (;;) {
      if (this.take('>=')) value = value >= this.sum();
      else if (this.take('<=')) value = value <= this.sum();
      else if (this.take('<>')) value = value !== this.sum();
      else if (this.take('>')) value = value > this.sum();
      else if (this.take('<')) value = value < this.sum();
      else if (this.take('=')) value = value === this.sum();
      else return value;
    }
  };
  Parser.prototype.parse = function () {
    const value = this.comparison();
    this.space();
    if (this.index !== this.source.length) this.fail('Unexpected expression content');
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (!finite(value)) this.fail('Expression did not produce a finite number');
    return value;
  };

  function referenceValues(anchors) {
    const source = anchors && anchors.anchors ? anchors.anchors : (anchors || {});
    const values = Object.create(null);
    Object.keys(source).forEach((key) => {
      const entry = source[key];
      const normalized = key.toUpperCase();
      if (finite(entry)) values[normalized] = entry;
      else if (entry && finite(entry.value) && entry.ref) values[String(entry.ref).toUpperCase()] = entry.value;
    });
    return values;
  }

  /** Evaluate the same small formula subset generated by this module. */
  function evaluateExpression(expression, anchors) {
    if (typeof expression !== 'string' || !expression.trim()) throw new TypeError('A numeric Excel expression is required');
    const source = expression.trim().replace(/^=/, '');
    // Reject cross-sheet links explicitly. The writer should never create one.
    if (/!/.test(source)) throw new SyntaxError('Cross-sheet references are not supported');
    return new Parser(source, referenceValues(anchors)).parse();
  }

  function anchorSource(anchors) {
    return anchors && anchors.anchors ? anchors.anchors : (anchors || {});
  }
  function anchor(anchors, key) {
    const source = anchorSource(anchors);
    const entry = source[key];
    if (entry && typeof entry === 'object' && entry.ref && finite(entry.value)) return entry;
    return null;
  }
  function ref(anchors, key) {
    const entry = anchor(anchors, key);
    return entry ? entry.ref : null;
  }
  function baseline(anchors, key) {
    const entry = anchor(anchors, key);
    return entry ? entry.value : null;
  }

  function segmentKey(item) {
    const spec = item.lineSpec || {};
    const domain = spec.domain || (item.category === 'N1' ? 'compute' : '');
    const segment = spec.segment || '';
    const endpoint = spec.endpoint || '';
    if (domain === 'compute') {
      if (segment === 'node-leaf') return 'computeNodeLeafLinks';
      if (segment === 'leaf-spine') return 'computeLeafSpineLinks';
      if (segment === 'spine-core' || segment === 'spine-superspine') return 'computeSpineCoreLinks';
    }
    if (domain === 'ci') {
      if (segment === 'node-leaf') return 'ciNodeLeafLinks';
      if (segment === 'leaf-spine') return 'ciLeafSpineLinks';
      if (segment === 'spine-core') return 'ciSpineCoreLinks';
    }
    if (domain === 'hps') {
      if (segment === 'server-leaf') return endpoint === 'server' ? 'hpsServerPorts' : 'hpsLeafPorts';
      if (segment === 'leaf-fabric') return 'hpsUplinks';
      if (segment === 'spine-core') return 'hpsSpineCoreLinks';
    }
    if (domain === 'control') {
      if (segment === 'server-leaf') {
        if (endpoint === 'server-100G') return 'app100Ports';
        if (endpoint === 'server-200G') return 'app200Ports';
        if (endpoint === 'control-node') return 'controlNodeLinks';
        return 'requiredCpPorts';
      }
      if (segment === 'leaf-fabric') return 'controlUplinks';
      if (segment === 'spine-core') return 'controlSpineCoreLinks';
    }
    if (domain === 'oob') {
      if (segment === 'oob-server-management') return 'oobManagementDownlinks';
      if (segment === 'oob-mgmt-spine-100g') return 'oobManagementUplinks';
      if (segment === 'leaf-spine-100g' || segment === 'oob-fanout-100to400') return 'oobLeafUplinks100';
      if (segment === 'spine-core-400g') return 'oobSpineCoreLinks';
      if (segment === 'core-border-400g') return 'oobCoreBorderLinks';
    }
    if (domain === 'border') {
      if (segment === 'firewall-border') return 'dualHomeFirewallLinks';
      if (segment === 'leased-wan') return 'leasedWanLinks';
      if (segment === 'border-fabric-lease') return 'borderLeaseFabricLinks';
      if (segment === 'border-fabric-internet') return 'borderInternetFabricLinks';
      if (segment === 'border-fabric') return 'borderFabricLinks';
    }
    return null;
  }

  function deviceKey(item) {
    const spec = item.lineSpec || {};
    const domain = spec.domain || (item.category === 'N1' ? 'compute' : '');
    const endpoint = spec.endpoint || '';
    const direct = {
      'ci-node': 'ciNodeDevices', ciLeaf: 'ciLeaf', ciSpine: 'ciSpine', commonCore: 'ciCore',
      'hps-server': 'hpsQty', hpsLeaf: 'hpsLeaf', hpsSpine: 'hpsSpine',
      'control-node': 'controlNodes', controlLeaf: 'controlLeaf', controlSpine: 'controlSpine',
      'app-server-100': 'app100ServerQty', 'app-server-200': 'app200ServerQty',
      borderLeaseLeaf: 'borderLeaseCount', borderInternetLeaf: 'borderInternetCount', firewall: 'firewallCount'
    };
    if (spec.deviceKey && direct[spec.deviceKey]) return direct[spec.deviceKey];
    if (domain === 'compute') {
      if (endpoint === 'compute-node') return 'designRacks';
      if (endpoint === 'leaf-downlink' || endpoint === 'leaf-uplink') return 'computeLeaf';
      if (endpoint === 'spine-downlink' || endpoint === 'spine-uplink') return 'computeSpine';
      if (endpoint === 'superspine-downlink' || endpoint === 'core-downlink') return 'computeSuperSpines';
    }
    if (domain === 'oob') {
      if (spec.segment === 'leaf-spine-100g' || spec.segment === 'oob-fanout-100to400') {
        return endpoint === 'spine-fanout' ? 'oobSpine' : 'oobLeafTotal';
      }
      if (spec.segment === 'oob-mgmt-spine-100g') return endpoint === 'leaf' ? 'oobManagementLeaf' : null;
      if (spec.segment === 'spine-core-400g') return endpoint === 'core' ? 'oobCoreCount' : 'oobSpine';
      if (spec.segment === 'core-border-400g') return endpoint === 'core' ? 'oobCoreCount' : 'borderInternetCount';
    }
    return null;
  }

  function hardwareKey(item) {
    const spec = item.lineSpec || {};
    const model = String(item.model || '');
    if (spec.kind === 'switch' && spec.segment === 'oob-server-management') return 'oobManagementLeaf';
    if (item.category === 'S1' && /GB300 NVL72/.test(model)) return 'designRacks';
    if (item.category === 'S2' && /HPS/.test(model)) return 'hpsQty';
    if (item.category === 'S3' && /普通服务器|Ordinary Server/.test(model)) return 'appQty';
    if (item.category === 'S4') {
      if (/HPS/.test(model)) return 'hpsServerPorts';
      if (/100G/.test(model)) return 'app100Ports';
      if (/200G/.test(model)) return 'app200Ports';
    }
    if (item.category === 'N1') {
      if (/计算 Leaf|Q3400-RA Leaf/.test(model)) return 'computeLeaf';
      if (/计算 Spine|Q3400-RA Spine/.test(model)) return 'computeSpine';
      if (/SuperSpine|Q3400-RA Core/.test(model)) return 'computeSuperSpines';
    }
    if (item.category === 'N2') {
      if (/TAN Leaf/.test(model)) return 'ciLeaf';
      if (/TAN\/HPS\/OBJ&CP .*Spine|TAN Spine|Compute Spine/.test(model)) return 'ciSpine';
      if (/融合网 Core|Converged Core/.test(model)) return 'ciCore';
      if (/Border Leaf - 专线|Border Leaf - Leased/.test(model)) return 'borderLeaseCount';
      if (/Border Leaf - 互联网|Border Leaf - Internet/.test(model)) return 'borderInternetCount';
      if (/^Firewall/.test(model)) return 'firewallCount';
    }
    if (item.category === 'N3') {
      if (/HPS Leaf/.test(model)) return 'hpsLeaf';
      if (/HPS Spine/.test(model)) return 'hpsSpine';
    }
    if (item.category === 'N4' && /OBJ&CP Leaf/.test(model)) return 'controlLeaf';
    if (item.category === 'N5') {
      if (/SN2201_M/.test(model)) return 'oobInRackTor';
      if (/Core Pod 管理|Core Pod Management/.test(model)) return 'oobCorePodLeaf';
      if (/行末|End-of-Row/.test(model)) return 'oobMgmtLeaf';
      if (/OOB Spine（每|OOB Spine \(per/.test(model)) return 'oobPerGroupSpine';
      if (/OOB Spine（Core Pod|OOB Spine \(Core Pod/.test(model)) return 'oobOtherSpine';
      if (/OOB Core/.test(model)) return 'oobCoreCount';
    }
    return null;
  }

  /**
   * Return a validated, same-sheet quantity formula. Unknown or inconsistent
   * metadata always falls back to the exact cached quantity, never a best guess.
   */
  function quantityFormula(item, anchors) {
    if (!item || item.qty === null || item.qty === undefined || !Number.isFinite(Number(item.qty))) return null;
    const qty = Number(item.qty);
    const literal = numberText(qty);
    const fallback = literal === null ? null : `=${literal}`;
    const spec = item.lineSpec || {};
    let formula = null;

    // Preserve the explicit per-block CI allocation before trying a global ceil.
    const block = String(spec.calculation || '').match(/^(\d+) blocks\s*[×x]\s*\[(\d+)×ceil\((\d+)\s*\/\s*2\)\s*\+\s*(\d+)×ceil\((\d+)\s*\/\s*2\)\]\s*=\s*([\d,]+)$/i);
    if (block && ref(anchors, 'computeBlocks') && baseline(anchors, 'computeBlocks') === Number(block[1])) {
      formula = `=${ref(anchors, 'computeBlocks')}*(${Number(block[2])}*CEILING(${Number(block[3])}/2,1)+${Number(block[4])}*CEILING(${Number(block[5])}/2,1))`;
    }

    if (!formula && spec.kind === 'transceiver') {
      const devices = Number(spec.deviceCount), links = Number(spec.segmentLinks), perModule = Number(spec.linksPerModule);
      const dKey = deviceKey(item), lKey = segmentKey(item);
      const dRef = ref(anchors, dKey), lRef = ref(anchors, lKey);
      // Both source values must identify the exact captured endpoints; mere
      // arithmetic coincidence with unrelated anchors is insufficient.
      if (dRef && lRef && devices > 0 && links >= 0 && perModule > 0
          && baseline(anchors, dKey) === devices && baseline(anchors, lKey) === links) {
        formula = `=${dRef}*CEILING(${lRef}/${dRef}/${numberText(perModule)},1)`;
      } else if (lRef && perModule === 1 && links === qty && baseline(anchors, lKey) === qty) {
        // One single-lane optic per link end (e.g. management Spine side), where
        // the engine intentionally has no device-count denominator.
        formula = `=${lRef}`;
      }
    }

    if (!formula && spec.kind === 'cable') {
      const key = segmentKey(item), linkRef = ref(anchors, key);
      const suppliedLinks = spec.segmentLinks === undefined ? qty : Number(spec.segmentLinks);
      if (linkRef && suppliedLinks === qty && baseline(anchors, key) === qty) {
        // A cable is a segment, not its two optical endpoints: never multiply 2.
        formula = `=${linkRef}`;
      }
    }

    if (!formula && spec.kind !== 'transceiver' && spec.kind !== 'cable') {
      const key = hardwareKey(item), sourceRef = ref(anchors, key);
      if (sourceRef && baseline(anchors, key) === qty) formula = `=${sourceRef}`;
    }

    if (formula) {
      try { if (close(evaluateExpression(formula, anchors), qty)) return formula; }
      catch (_) { /* fall through to the exact literal */ }
    }
    return fallback;
  }

  const ALIASES = Object.freeze({
    rackCount: 'racks', rawRacks: 'racks', effectiveRacks: 'designRacks',
    hpsServers: 'hpsQty', hpsServerQty: 'hpsQty', appServers: 'appQty', ordinaryServers: 'appQty',
    computeLeaves: 'computeLeaf', computeSpines: 'computeSpine', leafSpineLinks: 'computeLeafSpineLinks',
    ciLeafSpine: 'ciLeafSpineLinks', hpsPorts: 'hpsLeafPorts', hpsLeafUplinks: 'hpsUplinks',
    cpLeaf: 'controlLeaf', cpUplinks: 'controlUplinks', cpSpineCoreLinks: 'controlSpineCoreLinks',
    serverManagementLeaf: 'oobManagementLeaf', managementLeaf: 'oobManagementLeaf',
    managementDownlinks: 'oobManagementDownlinks', managementUplinks: 'oobManagementUplinks',
    firewallLinks: 'dualHomeFirewallLinks', firewallCables: 'dualHomeFirewallLinks'
  });

  /** Build deterministic live inputs for columns N:Q of the existing BOM sheet. */
  function build(result) {
    if (!result || result.valid === false || !result.arch || !result.compute || !result.converged || !result.oob) {
      throw new TypeError('DynamicBOM.build requires a valid GB300 BOMEngine/BOMEngineIB result');
    }
    // The RoCE engine historically omits networkType on an otherwise valid
    // result; the IB engine sets it explicitly. Treat only that exact legacy
    // shape as RoCE and reject B300/custom/other profiles.
    const platform = result.input && result.input.platform;
    if (platform && platform !== 'gb300') throw new TypeError('DynamicBOM.build supports the GB300 platform only');
    const networkType = result.networkType || (result.input ? 'roce' : null);
    if (networkType !== 'roce' && networkType !== 'ib') {
      throw new TypeError('DynamicBOM.build supports computed GB300 RoCE and IB results only');
    }
    const a = result.arch, c = result.compute, cv = result.converged, o = result.oob;
    const ib = networkType === 'ib', threeCompute = a.computeTier === 'three';
    const threeConverged = a.convergedTier === 'three';
    const management = o.managementPlan || {};
    const appGroups = Array.isArray(cv.appGroups) ? cv.appGroups : [];
    const overrides = result.architectureOverrides || {};
    const warnings = [];
    const rows = [], groups = [], anchors = {}, refs = {};
    let currentGroup = null;

    function warning(code, zh, en) { warnings.push({ code, zh, en }); }
    function group(key, zh, en) {
      const row = rows.length + 2;
      const entry = { type: 'group', key, row, label: label(zh, en), labelZh: zh, labelEn: en,
        styleMarker: 'group', cells: { label: `${COLUMN.label}${row}` } };
      rows.push(entry);
      currentGroup = { key, row, label: entry.label, entryKeys: [] };
      groups.push(currentGroup);
    }
    function add(key, value, kind, unit, zh, en, noteZh, noteEn, expression) {
      if (!finite(value)) throw new TypeError(`Anchor ${key} has no finite numeric source value`);
      if (anchor(anchors, key)) throw new Error(`Duplicate dynamic anchor ${key}`);
      const row = rows.length + 2;
      const entry = {
        type: 'entry', key, row, value, kind, unit,
        label: label(zh, en), labelZh: zh, labelEn: en,
        noteZh, noteEn, description: label(noteZh, noteEn),
        editable: kind === 'input', styleMarker: kind === 'input' ? 'editable-input' : kind,
        xlsxStyle: kind === 'input' ? 'highlight' : (kind === 'derived' ? 'number' : 'value'),
        ref: `$${COLUMN.value}$${row}`,
        cells: { label: `${COLUMN.label}${row}`, value: `${COLUMN.value}${row}`,
          unit: `${COLUMN.unit}${row}`, note: `${COLUMN.note}${row}` }
      };
      if (kind === 'input' && value === OFFICIAL_DEFAULTS[key]) entry.officialDefault = OFFICIAL_DEFAULTS[key];
      anchors[key] = entry;
      refs[key] = entry.ref;
      if (expression) {
        const candidate = typeof expression === 'function' ? expression((name) => ref(anchors, name)) : expression;
        try {
          if (candidate && close(evaluateExpression(candidate, anchors), value)) entry.formula = candidate;
          else throw new Error('candidate does not reproduce cached value');
        } catch (_) {
          entry.kind = 'constant'; entry.editable = false; entry.styleMarker = 'constant'; entry.xlsxStyle = 'value';
          warning(`formula-rejected:${key}`, `${zh}：无法证明公式对应当前缓存值，保留直接源数量。`, `${en}: retained as a direct source quantity because no formula proved equal to the cached value.`);
        }
      }
      rows.push(entry);
      if (currentGroup) currentGroup.entryKeys.push(key);
      return entry;
    }
    const input = (key, value, unit, zh, en, noteZh, noteEn) => add(key, Number(value) || 0, 'input', unit, zh, en, noteZh, noteEn);
    const constant = (key, value, unit, zh, en, noteZh, noteEn) => add(key, Number(value) || 0, 'constant', unit, zh, en, noteZh, noteEn);
    const derived = (key, value, unit, zh, en, noteZh, noteEn, expression) => add(key, Number(value) || 0, 'derived', unit, zh, en, noteZh, noteEn, expression);
    const manual = (key) => own(overrides, key);

    warning('snapshot-only',
      '公式仅连接当前结果的快照比例与可追踪端点；不重实现 NVIDIA RD 设计点选择器，不支持规模覆盖的自动签核。修改后须由引擎重算并工程复核。',
      'Formulas link snapshot-derived ratios and traceable endpoints only. They do not reimplement NVIDIA RD design-point selection or automatically sign off unsupported scale overrides; regenerate and review after edits.');
    if (a.designPointAdjusted || manual('computeLeaf')) {
      warning('design-point-or-override',
        '当前存在设计点补齐或人工架构覆盖；不可验证的阶梯值保留为常量，避免把原始输入误认为完整 RD 选择器。',
        'A design-point adjustment or architecture override is present. Table/selector values without a provable relation remain constants.');
    }
    if (appGroups.length > 1) {
      warning('mixed-app-groups',
        '普通服务器包含多个端口分组：appQty 可驱动 OOB 管理数量，但分组端口/分支保持直接源数量，不按总服务器数伪造统一比例。',
        'Multiple ordinary-server port forms are present. appQty drives OOB management, while group port/breakout quantities remain direct source values rather than a fabricated aggregate ratio.');
    }

    group('scale', '规模与分组 / 可编辑源在浅蓝色高亮值单元格', 'Scale and grouping / editable sources use highlighted value cells');
    input('racks', result.input && result.input.racks !== undefined ? result.input.racks : a.requestedRacks, 'racks',
      '原始 NVL72 机柜输入', 'Raw NVL72 rack input', '官方默认 112；仅修改本列浅蓝色高亮值单元格。', 'Official default: 112. Edit only highlighted source values in this column.');
    constant('racksPerSU', a.racksPerSU, 'racks/SU', '每 SU 机柜数', 'Racks per SU', '由当前平面/IB 架构确定，不由工作簿重新选择。', 'Fixed by the current plane/IB architecture; the workbook does not reselect it.');
    derived('su', a.su, 'groups', 'SU / SU Group', 'SU / SU Group', '当前架构分组；吸附设计点时退化为直接源数量。', 'Current architecture grouping; becomes a direct source quantity when the simple grouping cannot reproduce a snapped design point.',
      (R) => `=CEILING(${R('racks')}/${R('racksPerSU')},1)`);
    derived('designRacks', a.racks, 'racks', '设计机柜数量', 'Design rack quantity', 'SU × 每 SU 机柜数；不得静默改变 <64 柜自动 Dual 的分组。', 'SU × racks per SU; automatic Dual grouping below 64 racks must not be silently altered.',
      (R) => `=${R('su')}*${R('racksPerSU')}`);
    constant('blockRacks', a.blockRacks || (ib ? 16 : (a.plane === 'dual' ? 16 : 14)), 'racks/block', '每 Compute Block 机柜数',
      'Racks per compute block', '来自当前架构。', 'From the current architecture.');
    derived('computeBlocks', a.blocks, 'blocks', 'Compute Block 数量', 'Compute block count', 'RoCE 按 block 机柜数分组；IB 每 SU Group 对应 blocks。',
      'RoCE groups by racks per block; IB blocks correspond to SU groups.',
      (R) => ib ? `=${R('su')}` : `=CEILING(${R('designRacks')}/${R('blockRacks')},1)`);

    group('compute', '计算网', 'Compute fabric');
    constant('computeLeafPerSU', ib || a.plane === 'quad' ? 16 : 8, 'switches/SU', '每 SU 计算 Leaf', 'Compute Leaf per SU', '当前当前 RD 平面比值。', 'Ratio for the current RD plane.');
    if (manual('computeLeaf')) {
      constant('computeLeaf', c.leaves, 'switches', '计算 Leaf 数量', 'Compute Leaf count', '人工覆盖的直接数量，不伪称由 racks 驱动。', 'Manual override quantity; not falsely driven by racks.');
    } else {
      derived('computeLeaf', c.leaves, 'switches', '计算 Leaf 数量', 'Compute Leaf count', '每 SU Leaf × SU；官方 RoCE 112 柜基线为 256。',
        'Leaf per SU × SU; official RoCE 112-rack baseline is 256.', (R) => `=${R('computeLeafPerSU')}*${R('su')}`);
    }
    if (!threeCompute && !manual('computeSpine')) {
      constant('computeSpine', c.spines, 'switches', '计算 Spine 数量', 'Compute Spine count', 'RD 分档/容量结果的直接数量；不用线性公式冒充完整选择器。', 'Direct RD table/capacity result; no linear formula impersonates the full selector.');
    } else if (manual('computeSpine')) {
      constant('computeSpine', c.spines, 'switches', '计算 Spine 数量', 'Compute Spine count', '人工覆盖的直接数量。', 'Manual override quantity.');
    } else {
      derived('computeSpine', c.spines, 'switches', '计算 Spine 数量', 'Compute Spine count', '三层 16 × SU。', 'Three-tier: 16 × SU.', (R) => `=16*${R('su')}`);
    }
    derived('computeSuperSpines', c.superspines || c.cores || 0, 'switches', 'SuperSpine / Core 数量', 'SuperSpine / Core count',
      '两层为 0；可证明的三层规则为 8 × SU。', 'Zero in two-tier; the traceable three-tier rule is 8 × SU.',
      threeCompute ? (R) => `=8*${R('su')}` : '=0');
    constant('computeTrayLinksPerRack', c.trayLeafLinks / a.racks, 'links/rack', '每柜节点-Leaf 链路', 'Node-Leaf links per rack', '当前 IB/RoCE 架构比值。', 'Ratio for the current IB/RoCE architecture.');
    derived('computeNodeLeafLinks', c.trayLeafLinks, 'links', '节点-Leaf 链路', 'Node-Leaf links', '设计机柜 × 当前每柜链路。', 'Design racks × current links per rack.',
      (R) => `=${R('designRacks')}*${R('computeTrayLinksPerRack')}`);
    constant('computeLeafUplinkFactor', c.leafUplinkFactor, 'links/Leaf', '每计算 Leaf 上联', 'Compute Leaf uplinks per Leaf', '当前 RD/设计点比值。', 'Current RD/design-point ratio.');
    derived('computeLeafSpineLinks', c.leafSpineLinks, 'links', '计算 Leaf-Spine 链路', 'Compute Leaf-Spine links', '计算 Leaf × 每 Leaf 上联。', 'Compute Leaf × uplinks per Leaf.',
      (R) => `=${R('computeLeaf')}*${R('computeLeafUplinkFactor')}`);
    derived('computeSpineCoreLinks', c.spineSuperLinks || 0, 'links', '计算 Spine-Core 链路', 'Compute Spine-Core links', '三层 1024 × SU；两层为 0。', 'Three-tier: 1024 × SU; zero in two-tier.',
      threeCompute ? (R) => `=1024*${R('su')}` : '=0');

    group('ci', 'TAN / CI 融合计算带内网', 'TAN / CI converged compute fabric');
    if (manual('ciLeaf')) constant('ciLeaf', cv.ciLeaf, 'switches', 'TAN / CI Leaf 数量', 'TAN / CI Leaf count', '人工覆盖的直接数量。', 'Manual override quantity.');
    else derived('ciLeaf', cv.ciLeaf, 'switches', 'TAN / CI Leaf 数量', 'TAN / CI Leaf count', '每 block 8 台。', 'Eight per block.', (R) => `=8*${R('computeBlocks')}`);
    constant('ciSpine', cv.ciSpine, 'switches', 'CI / 共用 Spine 数量', 'CI / shared Spine count', 'RD 分档及容量校验后的直接数量。', 'Direct quantity after RD stepping and capacity checks.');
    constant('ciCore', cv.ciCore || 0, 'switches', '共享 Common Core 数量', 'Shared Common Core count', '共享 Core 只列一次；保留容量扩展结果。', 'The shared Core is counted once; preserve the capacity-expanded result.');
    derived('ciNodeDevices', a.racks * 18, 'endpoints', 'CI 节点端点数量', 'CI node endpoint count', '18 Tray / NVL72 柜。', '18 trays per NVL72 rack.', (R) => `=${R('designRacks')}*18`);
    derived('ciNodeLeafLinks', cv.ciTrayLeaf, 'links', 'CI 节点-Leaf 链路', 'CI node-Leaf links', '36 条 / 设计机柜。', '36 links per design rack.', (R) => `=${R('designRacks')}*36`);
    derived('ciLeafSpineLinks', cv.ciLeafSpine, 'links', 'CI Leaf-Spine 链路', 'CI Leaf-Spine links',
      threeConverged ? '三层按当前每 Leaf 上联系数。' : '两层为 CI Leaf × 共享 Spine 的全互连。',
      threeConverged ? 'Three-tier uses the current per-Leaf uplink factor.' : 'Two-tier is CI Leaf × shared Spine full mesh.',
      threeConverged ? (R) => `=${R('ciLeaf')}*${ib ? 32 : (a.plane === 'dual' ? 32 : 28)}` : (R) => `=${R('ciLeaf')}*${R('ciSpine')}`);
    derived('ciSpineCoreLinks', cv.ciSpineCore || 0, 'links', 'CI Spine-Core 链路', 'CI Spine-Core links', '三层共享 Spine × 当前上联系数；两层为 0。',
      'Three-tier shared Spine × current uplink factor; zero in two-tier.', threeConverged ? (R) => `=${R('ciSpine')}*${ib ? 12 : 24}` : '=0');

    group('servers', '服务器与控制接入', 'Servers and control access');
    input('appQty', cv.appQty, 'servers', '普通服务器数量 (appQty)', 'Ordinary server quantity (appQty)',
      appGroups.length > 1 ? '多分组总量；只联动可证实的管理端口关系。' : '当前单一端口分组的可编辑数量。',
      appGroups.length > 1 ? 'Aggregate of mixed groups; only provable management-port relations are linked.' : 'Editable quantity for the current single port-form group.');
    input('hpsQty', cv.hpsQty, 'servers', 'HPS 服务器数量', 'HPS server quantity', '官方默认 64；RD 模式下为引擎当前有效规划数量。', 'Official default: 64; in RD sizing mode this is the engine’s current effective planned quantity.');
    input('controlNodes', cv.controlNodes || 0, 'nodes', '控制节点数量', 'Control-node quantity', 'RoCE 当前直接源数量为 0；IB 为管理规划预留，不擅自改写。', 'Direct source quantity (zero for the current RoCE baseline; IB management planning reservation); not rewritten here.');
    const singleApp = appGroups.length === 1 ? appGroups[0] : null;
    const portsPerApp400 = singleApp ? (singleApp.spec.speed === 100 ? 4 : 2) : null;
    if (singleApp) {
      derived('appLeaf400Ports', cv.appLeaf400, 'ports', '普通服务器 OBJ&CP 400G 端口', 'Ordinary-server OBJ&CP 400G ports',
        `单组 ${singleApp.spec.label}：ceil(数量 × ${singleApp.spec.ports} / ${portsPerApp400})。`,
        `Single ${singleApp.spec.label} group: ceil(quantity × ${singleApp.spec.ports} / ${portsPerApp400}).`,
        (R) => `=CEILING(${R('appQty')}*${singleApp.spec.ports}/${portsPerApp400},1)`);
    } else {
      constant('appLeaf400Ports', cv.appLeaf400, 'ports', '普通服务器 OBJ&CP 400G 端口', 'Ordinary-server OBJ&CP 400G ports', '多分组逐组 ceil 后求和的直接源数量。', 'Direct source sum of per-group ceilings for mixed groups.');
    }
    const appQtyAtSpeed = (speed) => appGroups.filter((g) => g.spec.speed === speed).reduce((sum, g) => sum + g.qty, 0);
    const appPortsAtSpeed = (speed) => appGroups.filter((g) => g.spec.speed === speed).reduce((sum, g) => sum + g.ports, 0);
    [100, 200].forEach((speed) => {
      const qty = appQtyAtSpeed(speed), ports = appPortsAtSpeed(speed);
      const expression = singleApp ? (singleApp.spec.speed === speed ? (R) => `=${R('appQty')}` : '=0') : null;
      if (expression) derived(`app${speed}ServerQty`, qty, 'servers', `${speed}G 普通服务器数量`, `${speed}G ordinary server quantity`, '供服务器侧光模块端点引用。', 'Source for server-side optical endpoints.', expression);
      else constant(`app${speed}ServerQty`, qty, 'servers', `${speed}G 普通服务器数量`, `${speed}G ordinary server quantity`, '多分组速度合计的直接源数量。', 'Direct speed-specific total for mixed groups.');
      if (singleApp) {
        derived(`app${speed}Ports`, ports, 'ports', `${speed}G 普通服务器端口`, `${speed}G ordinary server ports`, '服务器数量 × 当前端口数。', 'Servers × ports in the current port form.',
          singleApp.spec.speed === speed ? (R) => `=${R('appQty')}*${singleApp.spec.ports}` : '=0');
      } else constant(`app${speed}Ports`, ports, 'ports', `${speed}G 普通服务器端口`, `${speed}G ordinary server ports`, '多分组直接端口合计。', 'Direct total across mixed groups.');
    });
    derived('controlNodeLinks', (cv.controlNodes || 0) * 2, 'links', '控制节点 200G 链路', 'Control-node 200G links', '每控制节点 2×200G 的规划模板；RoCE 当前为 0。', 'Two 200G links per control node in the planning template; zero in the current RoCE baseline.',
      (R) => `=${R('controlNodes')}*2`);
    derived('requiredCpPorts', cv.requiredCpPorts || 0, 'ports', 'OBJ&CP 下联端口需求', 'OBJ&CP downlink ports required',
      ib ? '普通服务器 400G 端口 + IB 控制节点预留。' : 'RoCE 普通服务器 400G 端口合计。',
      ib ? 'Ordinary-server 400G ports + IB control-node reservations.' : 'RoCE ordinary-server 400G port total.',
      ib ? (R) => `=${R('appLeaf400Ports')}+${R('controlNodes')}` : (R) => `=${R('appLeaf400Ports')}`);
    if (manual('controlLeaf')) constant('controlLeaf', cv.cpLeaf, 'switches', 'OBJ&CP Leaf 数量', 'OBJ&CP Leaf count', '人工覆盖的直接数量。', 'Manual override quantity.');
    else derived('controlLeaf', cv.cpLeaf, 'switches', 'OBJ&CP Leaf 数量', 'OBJ&CP Leaf count', '有端口需求时至少双归属 2 台，并按 120 下联/台取整。', 'When demand exists: at least a dual-homed pair, rounded by 120 downlinks per Leaf.',
      (R) => `=IF(${R('requiredCpPorts')}>0,MAX(2,CEILING(${R('requiredCpPorts')}/120,1)),0)`);
    constant('controlUplinkFactor', cv.cpLeaf ? cv.cpUplinks / cv.cpLeaf : (a.projectTwoTier ? 16 : 4), 'links/Leaf', '每 OBJ&CP Leaf 上联', 'OBJ&CP uplinks per Leaf', '当前两层/项目策略的直接比值。', 'Current two-tier/project-policy ratio.');
    derived('controlUplinks', cv.cpUplinks || 0, 'links', 'OBJ&CP Leaf 上联', 'OBJ&CP Leaf uplinks', 'OBJ&CP Leaf × 当前每 Leaf 上联。', 'OBJ&CP Leaf × current uplinks per Leaf.',
      (R) => `=${R('controlLeaf')}*${R('controlUplinkFactor')}`);
    constant('controlSpine', cv.cpSpine || 0, 'switches', 'Control Spine 数量', 'Control Spine count', '三层及容量扩展结果的直接数量。', 'Direct three-tier/capacity-expanded quantity.');
    derived('controlSpineCoreLinks', cv.cpSpineCore || 0, 'links', 'Control Spine-Core 链路', 'Control Spine-Core links', '仅在当前架构规则明确时连接；否则保留直接源数量。',
      'Linked only when the current architecture rule is explicit; otherwise retained as a direct source quantity.',
      !threeConverged ? '=0' : (ib ? (R) => `=${R('controlSpine')}*${R('ciCore')}` : (R) => `=${R('controlSpine')}*2`));

    constant('hpsPortFactor', cv.hpsSpec.ports, 'ports/server', '每 HPS 服务器端口', 'HPS ports per server', '当前 HPS 端口形态。', 'Current HPS port form.');
    constant('hpsLeafPortFactor', cv.hpsSpec.leafPorts, '400G ports/server', '每 HPS Leaf 侧 400G 端口', 'HPS Leaf-side 400G ports per server', '200G 分支形态与服务器物理端口数分开。', '200G breakout form is distinct from physical server lanes.');
    derived('hpsServerPorts', cv.hpsServerPorts, 'ports', 'HPS 服务器侧物理端口', 'HPS server-side physical ports', 'HPS 数量 × 每服务器物理端口。', 'HPS servers × physical ports per server.',
      (R) => `=${R('hpsQty')}*${R('hpsPortFactor')}`);
    derived('hpsLeafPorts', cv.hpsLeafPorts, 'ports', 'HPS Leaf 400G 下联端口', 'HPS Leaf 400G downlinks', 'HPS 数量 × Leaf 侧 400G 端口系数。', 'HPS servers × Leaf-side 400G port factor.',
      (R) => `=${R('hpsQty')}*${R('hpsLeafPortFactor')}`);
    if (cv.rdSizingMode === 'rd') constant('hpsRdLeafBaseline', cv.rdHpsLeafBaseline || cv.autoHpsLeaf || 0, 'switches', 'RD HPS Leaf 基线', 'RD HPS Leaf baseline', 'RD 表格基线的直接数量。', 'Direct RD-table baseline quantity.');
    if (manual('hpsLeaf')) {
      constant('hpsLeaf', cv.hpsLeaf, 'switches', 'HPS Leaf 数量', 'HPS Leaf count', '人工覆盖的直接数量。', 'Manual override quantity.');
    } else {
      derived('hpsLeaf', cv.hpsLeaf, 'switches', 'HPS Leaf 数量', 'HPS Leaf count',
        cv.rdSizingMode === 'rd' ? 'RD 基线与服务器端口需求取最大；基线本身保持表格常量。' : '用户模式：非零需求至少 2 台，并按 64×400G 下联/台取整。',
        cv.rdSizingMode === 'rd' ? 'Maximum of the RD baseline and server-port demand; the table baseline remains constant.' : 'User mode: at least a pair for nonzero demand, rounded by 64×400G downlinks per Leaf.',
        cv.rdSizingMode === 'rd'
          ? (R) => `=MAX(${R('hpsRdLeafBaseline')},CEILING(${R('hpsLeafPorts')}/64,1))`
          : (R) => `=IF(${R('hpsQty')}>0,MAX(2,CEILING(${R('hpsLeafPorts')}/64,1)),0)`);
    }
    constant('hpsUplinkFactor', cv.hpsUplinkFactor, 'links/Leaf', '每 HPS Leaf 上联', 'HPS uplinks per Leaf', '当前融合层级的 RD 比值。', 'Current converged-tier RD ratio.');
    derived('hpsUplinks', cv.hpsUplinks, 'links', 'HPS Leaf 上联链路', 'HPS Leaf uplinks', 'HPS Leaf × 每 Leaf 上联。', 'HPS Leaf × uplinks per Leaf.',
      (R) => `=${R('hpsLeaf')}*${R('hpsUplinkFactor')}`);
    let hpsSpineExpression = '=0';
    if (threeConverged) hpsSpineExpression = ib ? (R) => `=ROUND(${R('computeBlocks')}*2/3,0)` : (R) => `=IF(${R('hpsQty')}>0,CEILING(3*${R('computeBlocks')}/4,1),0)`;
    derived('hpsSpine', cv.hpsSpine || 0, 'switches', 'HPS Spine 数量', 'HPS Spine count', '两层为 0；三层仅使用当前引擎可验证规则。', 'Zero in two-tier; three-tier uses only the currently verifiable engine rule.', hpsSpineExpression);
    derived('hpsSpineCoreLinks', cv.hpsSpineCore || 0, 'links', 'HPS Spine-Core 链路', 'HPS Spine-Core links', 'HPS Spine × 48；两层为 0。', 'HPS Spine × 48; zero in two-tier.',
      threeConverged ? (R) => `=${R('hpsSpine')}*48` : '=0');
    derived('hpsBreakouts', cv.hpsBreakouts || 0, 'sets', 'HPS 1:2 分支数量', 'HPS 1:2 breakout count', 'HPS 数量 × 当前分支系数（无分支为 0）。', 'HPS servers × current breakout factor (zero when unused).',
      (R) => `=${R('hpsQty')}*${cv.hpsSpec.breakout || 0}`);

    group('oob', 'OOB 与服务器管理', 'OOB and server management');
    constant('oobRacksPerGroup', a.oobRacksPerSU || (a.plane === 'dual' || ib ? 16 : 14), 'racks/group', '每 OOB 分组机柜数', 'OOB racks per group', '14-rack HAC / 16-rack row 或 Dual 分组。', '14-rack HAC / 16-rack row or Dual grouping.');
    derived('oobGroups', o.oobSU, 'groups', 'OOB 分组 / 行数量', 'OOB group / row count', '设计机柜按当前 OOB 分组取整。', 'Design racks rounded into the current OOB group size.',
      (R) => `=CEILING(${R('designRacks')}/${R('oobRacksPerGroup')},1)`);
    if (manual('oobInRackTor')) constant('oobInRackTor', o.inRackTor, 'switches', '随柜 SN2201_M TOR', 'Rack-included SN2201_M TOR', '人工覆盖；included 标志与采购规则不由本模块改变。', 'Manual override; the included flag and procurement rule are not changed by this module.');
    else derived('oobInRackTor', o.inRackTor, 'switches', '随柜 SN2201_M TOR', 'Rack-included SN2201_M TOR', '2 台/柜；硬件随柜附带，不是新增采购或价格输入。', 'Two per rack; included hardware, not a new purchase or price input.',
      (R) => `=${R('designRacks')}*2`);
    if (manual('oobMgmtLeaf')) constant('oobMgmtLeaf', o.suMgmtLeaf, 'switches', '行末 OOB 管理 Leaf', 'End-of-row OOB Leaf count', '人工覆盖的直接数量。', 'Manual override quantity.');
    else derived('oobMgmtLeaf', o.suMgmtLeaf, 'switches', '行末 OOB 管理 Leaf', 'End-of-row OOB Leaf count', '每组 / 行 7 台。', 'Seven per OOB group/row.', (R) => `=7*${R('oobGroups')}`);
    if (ib) derived('oobCorePodLeaf', o.coreLeaf || o.corePodLeaf || 0, 'switches', 'Core Pod 管理 Leaf', 'Core Pod management Leaf', 'IB：4 + 2×floor(行数/8)。', 'IB: 4 + 2×floor(rows/8).', (R) => `=4+2*INT(${R('oobGroups')}/8)`);
    else constant('oobCorePodLeaf', o.coreLeaf || 0, 'switches', 'Core Pod 管理 Leaf', 'Core Pod management Leaf', 'RoCE 当前层级为 0。', 'Zero in the current RoCE hierarchy.');
    derived('oobLeafTotal', o.leafTotal, 'switches', 'OOB Leaf/TOR 总设备', 'OOB Leaf/TOR device total', '随柜 TOR + 行末 Leaf + IB Core Pod Leaf；不含独立服务器管理 Leaf。', 'Rack TOR + end-of-row Leaf + IB Core Pod Leaf; separately sized server-management Leafs excluded.',
      (R) => `=${R('oobInRackTor')}+${R('oobMgmtLeaf')}+${R('oobCorePodLeaf')}`);
    derived('oobLeafUplinks100', o.links100, 'links', 'OOB Leaf 100G 上联', 'OOB Leaf 100G uplinks', '每 OOB Leaf/TOR 2×100G。', 'Two 100G uplinks per OOB Leaf/TOR.', (R) => `=${R('oobLeafTotal')}*2`);
    if (manual('oobSpine')) constant('oobPerGroupSpine', o.perSuSpine, 'switches', '每组 OOB Spine', 'Per-group OOB Spine', '人工覆盖的直接数量。', 'Manual override quantity.');
    else derived('oobPerGroupSpine', o.perSuSpine, 'switches', '每组 OOB Spine', 'Per-group OOB Spine', '每组 / 行 2 台。', 'Two per OOB group/row.', (R) => `=2*${R('oobGroups')}`);
    constant('oobOtherSpine', o.otherSpine, 'switches', 'Core Pod OOB Spine', 'Core Pod OOB Spine', 'Core Pod 冗余对的直接数量。', 'Direct Core Pod redundant-pair quantity.');
    derived('oobSpine', o.oobSpine, 'switches', 'OOB Spine 合计', 'OOB Spine total', '每组 Spine + Core Pod Spine。', 'Per-group Spine + Core Pod Spine.', (R) => `=${R('oobPerGroupSpine')}+${R('oobOtherSpine')}`);
    constant('oobCoreCount', o.oobCore, 'switches', 'OOB Core 数量', 'OOB Core count', 'OOB 核心对的直接数量。', 'Direct OOB core-pair quantity.');
    constant('oobCoreBorderLinks', o.coreBorderLinks || 4, 'links', 'OOB Core-Border 链路', 'OOB Core-Border links', '已批准的 4 条跨域链路；不并入内部 400G 段。', 'Approved four cross-domain links; not merged into the internal 400G segment.');
    derived('oobSpineCoreLinks', o.links400, 'links', 'OOB 内部 Spine-Core 链路', 'OOB internal Spine-Core links', '2×OOB Spine + 4 − Core-Border 4；下限 0。', '2×OOB Spine + 4 − four Core-Border links; clamped at zero.',
      (R) => `=MAX(0,2*${R('oobSpine')}+4-${R('oobCoreBorderLinks')})`);
    derived('oobManagementHpsPorts', management.hpsPorts || cv.hpsQty * 2, 'ports', 'HPS 1G 管理端口', 'HPS 1G management ports', '每 HPS 服务器 2 个管理端口；不同于 HPS 数据端口。', 'Two management ports per HPS server; separate from HPS data ports.', (R) => `=${R('hpsQty')}*2`);
    derived('oobManagementObjectPorts', management.objectAndControlPorts || cv.appQty + (cv.controlNodes || 0), 'ports', 'OBJ&CP / 控制管理端口', 'OBJ&CP / control management ports', 'appQty + controlNodes。', 'appQty + controlNodes.', (R) => `=${R('appQty')}+${R('controlNodes')}`);
    derived('oobManagementDownlinks', management.downlinkPorts || 0, 'ports', '服务器管理下联端口', 'Server-management downlink ports', 'HPS 管理端口 + OBJ&CP/控制端口；RoCE 112/64 基线为 192。', 'HPS management ports + OBJ&CP/control ports; the RoCE 112/64 baseline is 192.',
      (R) => `=${R('oobManagementHpsPorts')}+${R('oobManagementObjectPorts')}`);
    derived('oobManagementLeaf', management.serverLeafQty || 0, 'switches', '服务器管理 SN2201 Leaf', 'Server-management SN2201 Leaf count', '非零需求至少 2 台，每台最多 36 个服务器管理口；基线为 6。', 'At least two for nonzero demand, capped at 36 server-management ports per Leaf; baseline is six.',
      (R) => `=IF(${R('oobManagementDownlinks')}>0,MAX(2,CEILING(${R('oobManagementDownlinks')}/36,1)),0)`);
    derived('oobManagementUplinks', management.uplinkLinks || 0, 'links', '服务器管理 Leaf 上联', 'Server-management Leaf uplinks', '每台 2×100G；双上联不是双端模块合并。', 'Two 100G uplinks per Leaf; dual uplinks are not a two-ended optic merge.',
      (R) => `=${R('oobManagementLeaf')}*2`);

    group('border', '出口与双归属防火墙', 'Border and dual-homed firewall');
    constant('borderLeaseCount', cv.border.lease, 'switches', '专线 Border Leaf', 'Leased-line Border Leaf', '项目出口组直接数量。', 'Direct project border-group quantity.');
    constant('borderInternetCount', cv.border.internet, 'switches', '互联网 Border Leaf', 'Internet Border Leaf', '项目出口组直接数量。', 'Direct project border-group quantity.');
    constant('firewallCount', cv.border.firewall, 'units', '防火墙数量', 'Firewall count', '两台 HA 旁挂的设备数量。', 'Two-unit HA side-attached device quantity.');
    derived('dualHomeFirewallLinks', cv.border.firewall * cv.border.internet, 'links', '双归属 FW-Border 链路 / 线缆', 'Dual-home FW-Border links / cables', '每台 FW 分别至两台 Internet Border；链路与线缆均为 4，不翻倍成 8。', 'Each FW connects to both Internet Border Leafs: four links and four cables, not eight.',
      (R) => `=${R('firewallCount')}*${R('borderInternetCount')}`);
    derived('leasedWanLinks', cv.border.lease * 2, 'links', '外部专线 100G 链路', 'External leased-line 100G links', '每专线 Border 2 条。', 'Two per leased-line Border.', (R) => `=${R('borderLeaseCount')}*2`);
    derived('borderLeaseFabricLinks', cv.border.uplinksPerGroup, 'links', '专线 Border-Spine 链路', 'Leased-line Border-Spine links', '该出口组 16×400G。', 'Sixteen 400G links for this border group.', `=${cv.border.uplinksPerGroup}`);
    derived('borderInternetFabricLinks', cv.border.uplinksPerGroup, 'links', '互联网 Border-Spine 链路', 'Internet Border-Spine links', '该出口组 16×400G。', 'Sixteen 400G links for this border group.', `=${cv.border.uplinksPerGroup}`);
    derived('borderFabricLinks', cv.border.groups * cv.border.uplinksPerGroup, 'links', 'Border-Spine 合计链路', 'Total Border-Spine links', '2 组 × 16×400G = 32。', 'Two groups × 16×400G = 32.', `=${cv.border.groups}*${cv.border.uplinksPerGroup}`);

    Object.keys(ALIASES).forEach((alias) => { if (refs[ALIASES[alias]]) refs[alias] = refs[ALIASES[alias]]; });
    return {
      version: VERSION, networkType,
      layout: { sheet: 'BOM', columns: Object.assign({}, COLUMN), headerRow: 1, firstRow: 2, lastRow: rows.length + 1,
        headers: { label: label('动态参数', 'Live input / derived parameter'), value: label('值 / 公式', 'Value / formula'), unit: label('单位', 'Unit'), note: label('说明', 'Description / limitation') } },
      groups, rows, anchors, refs, aliases: Object.assign({}, ALIASES), warnings
    };
  }

  /** Recalculate a cloned model after editing explicit source keys. */
  function recalculate(model, changes) {
    if (!model || !Array.isArray(model.rows) || !model.anchors) throw new TypeError('A DynamicBOM model is required');
    const edits = changes || {};
    const copy = Object.assign({}, model);
    copy.rows = model.rows.map((row) => Object.assign({}, row));
    copy.groups = model.groups.map((entry) => Object.assign({}, entry, { entryKeys: (entry.entryKeys || []).slice() }));
    copy.anchors = {};
    copy.refs = Object.assign({}, model.refs);
    copy.warnings = (model.warnings || []).slice();
    copy.rows.filter((row) => row.type === 'entry').forEach((row) => { copy.anchors[row.key] = row; });
    Object.keys(edits).forEach((requestedKey) => {
      const key = copy.anchors[requestedKey] ? requestedKey : copy.aliases && copy.aliases[requestedKey];
      const entry = copy.anchors[key];
      if (!entry || entry.kind !== 'input' || !entry.editable) throw new RangeError(`${requestedKey} is not an editable DynamicBOM source`);
      const value = Number(edits[requestedKey]);
      if (!Number.isSafeInteger(value) || value < 0 || (key === 'racks' && value < 1)) {
        throw new RangeError(`${requestedKey} must be a non-negative safe integer${key === 'racks' ? ' greater than zero' : ''}`);
      }
      entry.value = value;
    });
    // Multiple passes also tolerate a caller reordering formula rows. The parser
    // still evaluates only numeric literals/cell refs and the whitelist above.
    const maxPasses = copy.rows.filter((row) => row.formula).length + 1;
    for (let pass = 0; pass < maxPasses; pass += 1) {
      let changed = false;
      copy.rows.forEach((row) => {
        if (!row.formula) return;
        const value = evaluateExpression(row.formula, copy.anchors);
        if (!close(value, row.value)) { row.value = value; changed = true; }
      });
      if (!changed) return copy;
    }
    throw new Error('DynamicBOM formulas did not settle; check for a reference cycle');
  }

  function evaluateModel(model, changes) {
    const evaluated = recalculate(model, changes);
    return Object.keys(evaluated.anchors).reduce((values, key) => {
      values[key] = evaluated.anchors[key].value;
      return values;
    }, {});
  }

  global.DynamicBOM = {
    VERSION, OFFICIAL_DEFAULTS,
    build, quantityFormula, evaluateExpression, evaluateModel, recalculate
  };
})(typeof window !== 'undefined' ? window : globalThis);
