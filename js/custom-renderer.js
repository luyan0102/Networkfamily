/*
 * FabricCanvas: a vendor-neutral, pure-SVG physical topology schematic.
 * The graph is read-only here: no BOM, graph normalisation or quantity logic.
 */
(function attachFabricCanvas(global) {
  'use strict';

  var XMLNS = 'http://www.w3.org/2000/svg';
  var DEFAULT_WIDTH = 244;
  var MAX_DRAWN_PORTS = 256;
  var FONT_STACK = 'system-ui,-apple-system,"Segoe UI","Songti SC","STSong","SimSun",sans-serif';

  /* Kept inside the SVG so render().markup is usable as a standalone SVG file. */
  var SVG_STYLES = `
.fc-canvas{display:block;width:100%;height:auto;background:#fff;color:#243449;font-family:${FONT_STACK};font-size:12px;shape-rendering:geometricPrecision;text-rendering:optimizeLegibility}
.fc-canvas text{font-family:inherit;fill:#243449}.fc-paper{fill:#fbfcfe}.fc-sheet-grid{fill:url(#fc-sheet-grid-pattern)}.fc-grid-line{fill:none;stroke:#e7ecf2;stroke-width:.7}
.fc-sheet-title{font-size:18px;font-weight:700;letter-spacing:.2px}.fc-sheet-subtitle{font-size:11px;fill:#637287}.fc-sheet-rule{fill:none;stroke:#bac7d5;stroke-width:1}.fc-sheet-mark{font-size:10px;font-weight:650;fill:#52667e;text-anchor:end}
.fc-domain{fill:#f5f8fb;stroke:#cbd5e0;stroke-width:1}.fc-domain.fc-alt{fill:#f8fafc}.fc-domain-title{font-size:11px;font-weight:700;fill:#53657b;letter-spacing:.3px}.fc-pair{fill:#fffaf2;stroke:#c49a65;stroke-width:1;stroke-dasharray:5 4}.fc-pair-title{font-size:10px;font-weight:650;fill:#86653e}
.fc-device{cursor:pointer;outline:none}.fc-chassis{fill:#edf7f5;stroke:#52887f;stroke-width:1.25}.fc-chassis-cap{fill:#dcefeb}.fc-unit-stack{fill:#dfece9;stroke:#8aa9a1;stroke-width:1}.fc-device.fc-spine .fc-chassis{fill:#eaf3fc;stroke:#537fa6}.fc-device.fc-spine .fc-chassis-cap{fill:#d5e7f8}.fc-device.fc-spine .fc-unit-stack{fill:#e1ecf6;stroke:#91abc3}.fc-device.fc-leaf .fc-chassis{fill:#fff3e5;stroke:#b17b43}.fc-device.fc-leaf .fc-chassis-cap{fill:#f7e3ca}.fc-device.fc-leaf .fc-unit-stack{fill:#f6ebdc;stroke:#c3a783}.fc-device.fc-server .fc-chassis{fill:#eef6ee;stroke:#66826b}.fc-device.fc-server .fc-chassis-cap{fill:#deebe0}.fc-device.fc-server .fc-unit-stack{fill:#e5eee5;stroke:#9caf9f}
.fc-device:hover .fc-chassis,.fc-device:focus .fc-chassis,.fc-device.fc-selected .fc-chassis{stroke:#285f86;stroke-width:2.5}.fc-device:focus .fc-focus-ring,.fc-device.fc-selected .fc-focus-ring{fill:none;stroke:#739dbb;stroke-width:1;stroke-dasharray:3 3}.fc-focus-ring{fill:none;stroke:transparent}
.fc-node-title{font-size:13px;font-weight:700}.fc-node-model{font-size:11px;font-weight:550;fill:#3b5068}.fc-node-role{font-size:10px;fill:#5e6e81}.fc-node-qty{font-size:10px;font-weight:700;fill:#2e435a;text-anchor:middle}.fc-qty-bg{fill:#fff;stroke:#a7b7c6;stroke-width:1}.fc-chassis-face{fill:#fff;stroke:#afbfcc;stroke-width:1}.fc-face-heading{font-size:10px;font-weight:650;fill:#3b5065}.fc-face-spec{font-size:10px;fill:#617286}.fc-no-ports{font-size:10px;fill:#718096}.fc-port{fill:#f7fafc;stroke:#6f8498;stroke-width:.8}.fc-port-contact{fill:#a9bac8}.fc-port-number{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:10px;fill:#2d4359;text-anchor:middle;pointer-events:none}.fc-port-overflow{font-size:10px;font-weight:650;fill:#765d3c}
.fc-management-bg{fill:#f5f7f9;stroke:#8998a8;stroke-width:1}.fc-management-badge{fill:#4e6174}.fc-management.fc-management-empty .fc-management-badge{fill:#8b98a5}.fc-management-m{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;font-weight:750;fill:#fff;text-anchor:middle}.fc-management-text{font-size:10px;fill:#4f6175}.fc-management-empty .fc-management-text{fill:#758393}
.fc-link{cursor:pointer;outline:none}.fc-wire{fill:none;stroke:#59748f;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}.fc-link.fc-management-link .fc-wire{stroke:#8a6c3f;stroke-dasharray:7 5}.fc-link-hit{fill:none;stroke:transparent;stroke-width:18;pointer-events:stroke}.fc-link:hover .fc-wire,.fc-link:focus .fc-wire,.fc-link.fc-selected .fc-wire{stroke:#1d628f;stroke-width:3}.fc-link:focus .fc-link-label-bg,.fc-link.fc-selected .fc-link-label-bg{stroke:#2b6c96;stroke-width:1.8}.fc-anchor{fill:#59748f;pointer-events:none}.fc-management-link .fc-anchor{fill:#8a6c3f}.fc-label-leader{fill:none;stroke:#9aabbc;stroke-width:1;stroke-dasharray:2 3;pointer-events:none}.fc-link-label-bg{fill:#fff;stroke:#bdc9d5;stroke-width:1}.fc-bandwidth{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:11px;font-weight:700;fill:#274760;text-anchor:middle;pointer-events:none}.fc-cable-label{font-size:10px;fill:#5e6e80;text-anchor:middle;pointer-events:none}
.fc-legend-rule{fill:none;stroke:#cbd5df;stroke-width:1}.fc-legend-title{font-size:11px;font-weight:700;fill:#43586f}.fc-legend-text{font-size:10px;fill:#607085}.fc-legend-spine{fill:#eaf3fc;stroke:#537fa6}.fc-legend-leaf{fill:#fff3e5;stroke:#b17b43}.fc-legend-switch{fill:#edf7f5;stroke:#52887f}.fc-legend-server{fill:#eef6ee;stroke:#66826b}.fc-legend-m{fill:#4e6174}.fc-legend-m-text{font-size:10px;font-weight:700;fill:#fff;text-anchor:middle}.fc-legend-wire{fill:none;stroke:#59748f;stroke-width:1.8}
.fc-placeholder{fill:#fff;stroke:#bdc9d5;stroke-width:1;stroke-dasharray:6 5}.fc-placeholder-title{font-size:15px;font-weight:700;text-anchor:middle;fill:#3e556e}.fc-placeholder-text{font-size:12px;text-anchor:middle;fill:#66778a}
@media print{.fc-canvas{background:#fff}.fc-device:hover .fc-chassis,.fc-link:hover .fc-wire{stroke-width:1.25}}
`;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function replace(character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
    });
  }

  function finite(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  function number(value) {
    var rounded = Math.round(finite(value, 0) * 100) / 100;
    return String(Object.is(rounded, -0) ? 0 : rounded);
  }

  function valueText(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback || '';
    return String(value);
  }

  function hashId(value) {
    var text = String(value);
    var hash = 2166136261;
    for (var index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function safeId(value) {
    var raw = valueText(value, 'item');
    if (/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(raw)) return raw;
    var cleaned = raw.replace(/[^A-Za-z0-9_.-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 80) || 'item';
    return cleaned + '-' + hashId(raw);
  }

  function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(maximum, value));
  }

  function textUnits(value) {
    return Array.from(valueText(value, '')).reduce(function sumWidth(total, character) {
      if (/^[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]$/.test(character)) return total + 1.8;
      if (/^[iljIt1.,:;|'\s]$/.test(character)) return total + 0.55;
      if (/^[A-Z0-9@#%&*]$/.test(character)) return total + 1.08;
      return total + 1;
    }, 0);
  }

  function fitText(value, maximumWidth, fontSize) {
    var text = valueText(value, '—');
    var unitWidth = fontSize * 0.56;
    if (textUnits(text) * unitWidth <= maximumWidth) return { text: text, full: text, clipped: false };
    var characters = Array.from(text);
    var result = '';
    var units = 0;
    var allowance = maximumWidth / unitWidth - 1.2;
    for (var index = 0; index < characters.length; index += 1) {
      var width = textUnits(characters[index]);
      if (units + width > allowance) break;
      result += characters[index];
      units += width;
    }
    return { text: (result || '') + '…', full: text, clipped: true };
  }

  function fittedSvgText(value, maximumWidth, fontSize) {
    var fitted = fitText(value, maximumWidth, fontSize);
    return { text: esc(fitted.text), title: fitted.clipped ? '<title>' + esc(fitted.full) + '</title>' : '' };
  }

  function nodeKind(node, model) {
    var kind = node.kind || model.kind || 'endpoint';
    return kind === 'switch' || kind === 'server' || kind === 'endpoint' ? kind : 'endpoint';
  }

  function roleClass(node, model, kind) {
    var role = valueText(node.role, '').toLowerCase();
    if (/(^|[^a-z])spine([^a-z]|$)|spine/.test(role)) return 'fc-spine';
    if (/leaf/.test(role)) return 'fc-leaf';
    if (kind === 'server' || kind === 'endpoint') return 'fc-server';
    return 'fc-switch';
  }

  function portColumns(count) {
    if (count <= 0) return 0;
    if (count <= 8) return count;
    if (count < 16) return 8;
    return 16;
  }

  function makeLayoutNode(node, graph, deviceWidth) {
    var model = graph.models && graph.models[node.model] ? graph.models[node.model] : {};
    var data = model.data || {};
    var management = model.management || {};
    var kind = nodeKind(node, model);
    var declaredCount = Math.max(0, Math.floor(finite(data.count, 0)));
    var drawnCount = Math.min(declaredCount, MAX_DRAWN_PORTS);
    var columns = portColumns(drawnCount);
    var rows = columns ? Math.ceil(drawnCount / columns) : 0;
    var faceY = 78;
    var faceHeader = declaredCount ? 40 : 25;
    var gridHeight = rows ? rows * 23 + (rows - 1) * 4 : 0;
    var faceHeight = declaredCount ? faceHeader + gridHeight + 12 + (drawnCount < declaredCount ? 18 : 0) : 53;
    var managementText = valueText(management.text, finite(management.count, 0) > 0 ? management.count + ' × independent management' : '');
    var managementInterface = valueText(management.interface, '');
    if (managementInterface && managementText.indexOf(managementInterface) === -1) managementText += (managementText ? ' · ' : '') + managementInterface;
    var hasManagement = !!managementText || finite(management.count, 0) > 0;
    var height = Math.ceil(faceY + faceHeight + (hasManagement ? 38 : 0) + 12);
    var dataText = valueText(data.text, declaredCount ? declaredCount + ' data ports' : '无数据端口 / No data ports');
    var dataInterface = valueText(data.interface, '');
    var rate = finite(data.nativeRate, finite(data.speed, NaN));
    var interfaceText = declaredCount ? ['接口 ' + (dataInterface || '—'), Number.isFinite(rate) ? number(rate) + 'G / port' : ''].filter(Boolean).join(' · ') : '端口数量 0；管理口不计入数据端口';
    var qty = Math.max(1, Math.floor(finite(node.qty, 1)));
    var role = valueText(node.role, kind);
    var modelText = node.model && model.label && String(model.label) !== String(node.model) ? node.model + ' · ' + model.label : valueText(model.label, valueText(node.model, '未声明型号'));

    var layout = Object.assign({}, node, {
      id: valueText(node.id, 'node'),
      label: valueText(node.label, valueText(node.id, 'Unnamed device')),
      x: finite(node.x, 0),
      y: finite(node.y, 0),
      width: deviceWidth,
      height: height,
      qty: qty,
      role: role,
      kind: kind,
      modelText: modelText,
      dataText: dataText,
      interfaceText: interfaceText,
      managementText: managementText,
      hasManagement: hasManagement,
      managementCount: Math.max(0, Math.floor(finite(management.count, 0))),
      paletteClass: roleClass(node, model, kind),
      faceY: faceY,
      faceHeight: faceHeight,
      faceHeader: faceHeader,
      portGrid: {
        declaredCount: declaredCount,
        drawnCount: drawnCount,
        overflow: declaredCount - drawnCount,
        columns: columns,
        rows: rows,
        slotHeight: 23,
        rowGap: 4,
        x: 14,
        y: faceY + faceHeader,
        width: deviceWidth - 28
      }
    });
    layout.centerX = layout.x + layout.width / 2;
    layout.centerY = layout.y + layout.height / 2;
    return layout;
  }

  function buildTiers(nodes) {
    var tiers = [];
    nodes.slice().sort(function byRow(a, b) {
      return a.centerY - b.centerY || a.x - b.x || String(a.id).localeCompare(String(b.id));
    }).forEach(function assignTier(node) {
      var tier = null;
      for (var index = 0; index < tiers.length; index += 1) {
        if (Math.abs(node.centerY - tiers[index].centerY) <= 80) { tier = tiers[index]; break; }
      }
      if (!tier) {
        tier = { id: 'tier-' + (tiers.length + 1), nodes: [], centerY: node.centerY };
        tiers.push(tier);
      }
      tier.nodes.push(node);
      tier.centerY = tier.nodes.reduce(function average(sum, item) { return sum + item.centerY; }, 0) / tier.nodes.length;
      node.tier = tier.id;
    });
    tiers.sort(function sortTiers(a, b) { return a.centerY - b.centerY; });
    tiers.forEach(function finishTier(tier, index) {
      tier.index = index;
      tier.id = 'tier-' + (index + 1);
      var roles = [];
      tier.nodes.forEach(function getRole(node) {
        var role = valueText(node.role, node.kind);
        if (roles.indexOf(role) === -1) roles.push(role);
      });
      tier.label = roles.join(' / ') + ' · ' + tier.nodes.length + ' 节点';
      tier.nodes.forEach(function setTier(node) { node.tier = tier.id; });
    });
    return tiers;
  }

  function adjacentSet(nodeId, links) {
    var result = new Set();
    links.forEach(function addAdjacent(link) {
      if (link.source === nodeId && link.target !== nodeId) result.add(link.target);
      if (link.target === nodeId && link.source !== nodeId) result.add(link.source);
    });
    return result;
  }

  function buildPairs(nodes, links) {
    var pairs = [];
    var used = new Set();
    var adjacency = new Map(nodes.map(function mapNode(node) { return [node.id, adjacentSet(node.id, links)]; }));
    nodes.slice().sort(function byPosition(a, b) { return a.centerY - b.centerY || a.x - b.x; }).forEach(function pairNode(node) {
      if (used.has(node.id)) return;
      var candidates = nodes.filter(function filterCandidate(other) {
        return other.id !== node.id && !used.has(other.id) && other.tier === node.tier && other.role === node.role && other.x > node.x && other.x - node.x <= devicePairDistance(node, other);
      }).sort(function nearest(a, b) { return a.x - b.x; });
      for (var index = 0; index < candidates.length; index += 1) {
        var other = candidates[index];
        var common = 0;
        adjacency.get(node.id).forEach(function countCommon(id) { if (adjacency.get(other.id).has(id)) common += 1; });
        if (!common) continue;
        var pair = {
          id: 'pair-' + (pairs.length + 1),
          nodes: [node, other],
          label: valueText(node.role, node.kind) + ' · pair / 成对接入',
          commonNeighbors: common
        };
        pairs.push(pair);
        used.add(node.id);
        used.add(other.id);
        node.pairId = pair.id;
        other.pairId = pair.id;
        break;
      }
    });
    return pairs;
  }

  function devicePairDistance(a, b) {
    return Math.max(a.width, b.width) + 190;
  }

  function rectangleAround(nodes, topSpace, horizontalSpace, bottomSpace) {
    var minX = Math.min.apply(null, nodes.map(function left(node) { return node.x; })) - horizontalSpace;
    var minY = Math.min.apply(null, nodes.map(function top(node) { return node.y; })) - topSpace;
    var maxX = Math.max.apply(null, nodes.map(function right(node) { return node.x + node.width; })) + horizontalSpace;
    var maxY = Math.max.apply(null, nodes.map(function bottom(node) { return node.y + node.height; })) + bottomSpace;
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  function groupGeometry(tiers, pairs, showDomains, showPairs) {
    var domains = [];
    var pairBoxes = [];
    if (showPairs) pairs.forEach(function layoutPair(pair) {
      pairBoxes.push(Object.assign({}, pair, rectangleAround(pair.nodes, 25, 10, 10)));
    });
    if (showDomains) tiers.forEach(function layoutTier(tier) {
      var rectangle = rectangleAround(tier.nodes, showPairs ? 49 : 32, 22, 20);
      var matchingPairs = pairBoxes.filter(function inTier(pair) { return pair.nodes[0].tier === tier.id; });
      matchingPairs.forEach(function includePair(pair) {
        var right = pair.x + pair.width;
        var bottom = pair.y + pair.height;
        var oldRight = rectangle.x + rectangle.width;
        var oldBottom = rectangle.y + rectangle.height;
        rectangle.x = Math.min(rectangle.x, pair.x);
        rectangle.y = Math.min(rectangle.y, pair.y);
        rectangle.width = Math.max(oldRight, right) - rectangle.x;
        rectangle.height = Math.max(oldBottom, bottom) - rectangle.y;
      });
      domains.push(Object.assign({}, tier, rectangle));
    });
    return { domains: domains, pairs: pairBoxes };
  }

  function compactPoints(points) {
    return points.filter(function duplicate(point, index, array) {
      return index === 0 || Math.abs(point.x - array[index - 1].x) > 0.01 || Math.abs(point.y - array[index - 1].y) > 0.01;
    });
  }

  function edgeRoute(source, target) {
    var sx = source.centerX;
    var sy = source.centerY;
    var tx = target.centerX;
    var ty = target.centerY;
    var sourceBottom = source.y + source.height;
    var targetBottom = target.y + target.height;
    var points;
    var sourceAnchor;
    var targetAnchor;
    var orientation;

    if (sourceBottom <= target.y || targetBottom <= source.y) {
      var downward = sourceBottom <= target.y;
      var sourceY = downward ? sourceBottom : source.y;
      var targetY = downward ? target.y : targetBottom;
      sourceAnchor = downward ? 'bottom' : 'top';
      targetAnchor = downward ? 'top' : 'bottom';
      if (Math.abs(sx - tx) <= 0.5) {
        /* Same-x ranks always use midpoint top/bottom anchors: never a U/self loop. */
        points = [{ x: sx, y: sourceY }, { x: tx, y: targetY }];
        orientation = 'vertical';
      } else {
        var busY = (sourceY + targetY) / 2;
        points = [{ x: sx, y: sourceY }, { x: sx, y: busY }, { x: tx, y: busY }, { x: tx, y: targetY }];
        orientation = 'orthogonal';
      }
    } else {
      orientation = 'side';
      var sourceRight = source.x + source.width;
      var targetRight = target.x + target.width;
      var busX;
      if (sourceRight <= target.x) {
        sourceAnchor = 'right'; targetAnchor = 'left';
        busX = (sourceRight + target.x) / 2;
        points = [{ x: sourceRight, y: sy }, { x: busX, y: sy }, { x: busX, y: ty }, { x: target.x, y: ty }];
      } else if (targetRight <= source.x) {
        sourceAnchor = 'left'; targetAnchor = 'right';
        busX = (source.x + targetRight) / 2;
        points = [{ x: source.x, y: sy }, { x: busX, y: sy }, { x: busX, y: ty }, { x: targetRight, y: ty }];
      } else {
        /* Overlapping horizontal extents: use the nearer common outside lane. */
        var rightCost = Math.abs(sx - Math.max(sourceRight, targetRight)) + Math.abs(tx - Math.max(sourceRight, targetRight));
        var leftCost = Math.abs(sx - Math.min(source.x, target.x)) + Math.abs(tx - Math.min(source.x, target.x));
        var useRight = rightCost <= leftCost;
        busX = useRight ? Math.max(sourceRight, targetRight) + 30 : Math.min(source.x, target.x) - 30;
        sourceAnchor = useRight ? 'right' : 'left'; targetAnchor = useRight ? 'right' : 'left';
        points = [{ x: useRight ? sourceRight : source.x, y: sy }, { x: busX, y: sy }, { x: busX, y: ty }, { x: useRight ? targetRight : target.x, y: ty }];
      }
    }

    points = compactPoints(points);
    return {
      sourceAnchor: sourceAnchor,
      targetAnchor: targetAnchor,
      sourcePoint: points[0],
      targetPoint: points[points.length - 1],
      points: points,
      orientation: orientation,
      d: points.map(function pathPoint(point, index) { return (index ? 'L' : 'M') + number(point.x) + ' ' + number(point.y); }).join(' ')
    };
  }

  function midpointOfPath(points) {
    var segments = [];
    var total = 0;
    for (var index = 1; index < points.length; index += 1) {
      var from = points[index - 1];
      var to = points[index];
      var length = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
      if (!length) continue;
      segments.push({ from: from, to: to, length: length, start: total, horizontal: Math.abs(to.y - from.y) < 0.01 });
      total += length;
    }
    var middle = total / 2;
    var selected = segments[segments.length - 1] || { from: points[0], to: points[points.length - 1], start: 0, length: 1, horizontal: true };
    for (var item = 0; item < segments.length; item += 1) {
      if (middle <= segments[item].start + segments[item].length) { selected = segments[item]; break; }
    }
    var ratio = selected.length ? (middle - selected.start) / selected.length : 0.5;
    return {
      x: selected.from.x + (selected.to.x - selected.from.x) * ratio,
      y: selected.from.y + (selected.to.y - selected.from.y) * ratio,
      horizontal: selected.horizontal
    };
  }

  function overlaps(a, b, gap) {
    var spacing = gap || 0;
    return a.x < b.x + b.width + spacing && a.x + a.width + spacing > b.x && a.y < b.y + b.height + spacing && a.y + a.height + spacing > b.y;
  }

  function placeLabel(summary, detail, route, index, nodes, placed) {
    var summaryFit = fitText(summary, 286, 11);
    var detailFit = detail ? fitText(detail, 286, 10) : null;
    var width = Math.max(76, Math.ceil(Math.max(textUnits(summaryFit.text) * 6.16, detailFit ? textUnits(detailFit.text) * 5.6 : 0)) + 18);
    width = Math.min(304, width);
    var height = detail ? 39 : 24;
    var point = midpointOfPath(route.points);
    var base = point.horizontal
      ? { x: point.x - width / 2, y: point.y - height - 7 }
      : { x: point.x + 11, y: point.y - height / 2 };
    /* Search a deterministic grid instead of ever placing a label inside a chassis. */
    var offsets = [[0, 0], [0, -8], [0, 8]];
    var stepX = Math.max(54, width * 0.55 + 16);
    var stepY = height + 8;
    for (var ring = 1; ring <= 14; ring += 1) {
      for (var dx = -ring; dx <= ring; dx += 1) {
        for (var dy = -ring; dy <= ring; dy += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          offsets.push([dx * stepX, dy * stepY]);
        }
      }
    }
    if (index % 3 === 1) offsets.unshift([0, -8]);
    if (index % 3 === 2) offsets.unshift([0, 8]);
    var chosen = null;
    for (var offsetIndex = 0; offsetIndex < offsets.length; offsetIndex += 1) {
      var candidate = {
        x: Math.round((base.x + offsets[offsetIndex][0]) * 100) / 100,
        y: Math.round((base.y + offsets[offsetIndex][1]) * 100) / 100,
        width: width,
        height: height
      };
      var blocked = nodes.some(function insideNode(node) {
        return overlaps(candidate, { x: node.x - 3, y: node.y - 3, width: node.width + 6, height: node.height + 6 }, 3);
      });
      if (!blocked) blocked = placed.some(function onLabel(other) { return overlaps(candidate, other, 4); });
      if (!blocked) { chosen = candidate; break; }
    }
    if (!chosen) {
      var rightEdge = Math.max.apply(null, nodes.map(function nodeRight(node) { return node.x + node.width; }));
      chosen = { x: rightEdge + 22, y: base.y + index * stepY, width: width, height: height };
    }
    chosen.detached = Math.abs(chosen.x + width / 2 - point.x) > 28 || Math.abs(chosen.y + height / 2 - point.y) > 28;
    placed.push(chosen);
    return Object.assign(chosen, { summary: summaryFit, detail: detailFit, anchorX: point.x, anchorY: point.y });
  }

  function layoutGraph(inputGraph, options) {
    var graph = inputGraph && typeof inputGraph === 'object' ? inputGraph : {};
    var opts = options && typeof options === 'object' ? options : {};
    var rawNodes = Array.isArray(graph.nodes) ? graph.nodes : [];
    var rawLinks = Array.isArray(graph.links) ? graph.links : [];
    var deviceWidth = clamp(Math.round(finite(opts.deviceWidth, DEFAULT_WIDTH)), 220, 360);
    var nodes = rawNodes.map(function toLayoutNode(node) { return makeLayoutNode(node || {}, graph, deviceWidth); });
    var nodeById = new Map(nodes.map(function indexNode(node) { return [node.id, node]; }));
    var tiers = buildTiers(nodes);
    var pairs = buildPairs(nodes, rawLinks);
    var groups = groupGeometry(tiers, pairs, opts.showDomains !== false, opts.showPairs !== false);
    var placedLabels = [];
    var edges = rawLinks.map(function toLayoutEdge(link, index) {
      var source = nodeById.get(valueText(link.source, ''));
      var target = nodeById.get(valueText(link.target, ''));
      if (!source || !target || source.id === target.id) {
        return Object.assign({}, link, { id: valueText(link.id, 'link-' + (index + 1)), invalid: true, d: '', points: [] });
      }
      var route = edgeRoute(source, target);
      var mediaId = valueText(link.mediaId, valueText(link.media, ''));
      var medium = graph.media && graph.media[mediaId] ? graph.media[mediaId] : {};
      var count = Math.max(0, finite(link.count, 0));
      var speed = finite(medium.speed, finite(medium.nativeRate, NaN));
      var countMode = link.countMode === 'total' ? 'total' : 'per-source';
      var total = countMode === 'total' ? count : count * source.qty;
      var bandwidth = Number.isFinite(speed) ? number(count) + ' × ' + number(speed) + 'G' : number(count) + ' 条链路';
      var summary = bandwidth + (countMode === 'per-source' ? ' / 源台' : ' · 总计');
      if (Number.isFinite(total) && total !== count) summary += ' · 共 ' + number(total);
      var mediaLabel = valueText(medium.label, mediaId);
      /* Keep the visible cable line compact; the full medium stays in the link title. */
      var detail = link.cable ? valueText(link.cable, '') : mediaLabel;
      var label = placeLabel(summary, detail, route, index, nodes, placedLabels);
      return Object.assign({}, link, {
        id: valueText(link.id, 'link-' + (index + 1)),
        source: source.id,
        target: target.id,
        mediaId: mediaId,
        countMode: countMode,
        linkTotal: total,
        summary: summary,
        detail: detail,
        mediaLabel: mediaLabel,
        speed: Number.isFinite(speed) ? speed : null,
        sourceLabel: source.label,
        targetLabel: target.label,
        sourceAnchor: route.sourceAnchor,
        targetAnchor: route.targetAnchor,
        sourcePoint: route.sourcePoint,
        targetPoint: route.targetPoint,
        points: route.points,
        orientation: route.orientation,
        d: route.d,
        label: label,
        invalid: false
      });
    });

    var bounds = [];
    nodes.forEach(function nodeBounds(node) { bounds.push({ x: node.x - 4, y: node.y - 4, width: node.width + 8, height: node.height + 8 }); });
    groups.domains.forEach(function domainBounds(box) { bounds.push(box); });
    groups.pairs.forEach(function pairBounds(box) { bounds.push(box); });
    edges.forEach(function edgeBounds(edge) { if (edge.label) bounds.push(edge.label); });

    if (!nodes.length) {
      return { nodes: [], edges: [], domains: [], pairs: [], width: 960, height: 420, minX: 0, minY: 0, viewBox: '0 0 960 420', empty: true };
    }

    var contentMinX = Math.min.apply(null, bounds.map(function left(box) { return box.x; }));
    var contentMinY = Math.min.apply(null, bounds.map(function top(box) { return box.y; }));
    var contentMaxX = Math.max.apply(null, bounds.map(function right(box) { return box.x + box.width; }));
    var contentMaxY = Math.max.apply(null, bounds.map(function bottom(box) { return box.y + box.height; }));
    var minX = contentMinX - 34;
    var maxX = contentMaxX + 34;
    if (maxX - minX < 900) {
      var center = (minX + maxX) / 2;
      minX = center - 450;
      maxX = center + 450;
    }
    var headerY = contentMinY - 72;
    var minY = headerY - 35;
    var showLegend = opts.showLegend !== false;
    var legend = showLegend ? { x: minX + 24, y: contentMaxY + 31, width: maxX - minX - 48, height: 40 } : null;
    var maxY = contentMaxY + (showLegend ? 88 : 34);
    var width = Math.ceil(maxX - minX);
    var height = Math.ceil(maxY - minY);
    return {
      nodes: nodes,
      edges: edges,
      domains: groups.domains,
      pairs: groups.pairs,
      width: width,
      height: height,
      minX: Math.floor(minX),
      minY: Math.floor(minY),
      viewBox: number(Math.floor(minX)) + ' ' + number(Math.floor(minY)) + ' ' + width + ' ' + height,
      header: { x: minX + 24, y: headerY, ruleY: contentMinY - 18 },
      legend: legend,
      empty: false
    };
  }

  function titleForFitted(fitted) {
    return fitted.clipped ? '<title>' + esc(fitted.full) + '</title>' : '';
  }

  function renderPorts(node) {
    var grid = node.portGrid;
    if (!grid.declaredCount) return '';
    if (!grid.drawnCount) return '';
    var gap = 1;
    var slotWidth = (grid.width - gap * (grid.columns - 1)) / grid.columns;
    var markup = '';
    for (var index = 0; index < grid.drawnCount; index += 1) {
      var column = index % grid.columns;
      var row = Math.floor(index / grid.columns);
      var x = grid.x + column * (slotWidth + gap);
      var y = grid.y + row * (grid.slotHeight + grid.rowGap);
      var label = String(index + 1);
      markup += '<g class="fc-port-slot" data-port-index="' + (index + 1) + '">' +
        '<rect class="fc-port" x="' + number(x) + '" y="' + number(y) + '" width="' + number(slotWidth) + '" height="' + grid.slotHeight + '" rx="1.5"/>' +
        '<text class="fc-port-number" x="' + number(x + slotWidth / 2) + '" y="' + number(y + 12) + '">' + label + '</text>' +
        '<rect class="fc-port-contact" x="' + number(x + 2) + '" y="' + number(y + 17) + '" width="' + number(Math.max(1, slotWidth - 4)) + '" height="3" rx=".5"/>' +
        '</g>';
    }
    if (grid.overflow) {
      var overflowY = grid.y + grid.rows * (grid.slotHeight + grid.rowGap) + 10;
      markup += '<text class="fc-port-overflow" x="14" y="' + number(overflowY) + '">示意前 ' + grid.drawnCount + ' 口；声明总数仍为 ' + grid.declaredCount + '，未更改数量</text>';
    }
    return markup;
  }

  function renderDevice(node, selected) {
    var domId = 'fc-node-' + safeId(node.id);
    var titleId = domId + '-title';
    var modelId = domId + '-model';
    var roleId = domId + '-role';
    var qtyId = domId + '-qty';
    var dataId = domId + '-data';
    var managementId = domId + '-management';
    var labelIds = [titleId, modelId, roleId, qtyId, dataId];
    if (node.hasManagement) labelIds.push(managementId);
    var classes = ['fc-device', 'fc-' + node.kind, node.paletteClass, selected ? 'fc-selected' : ''].filter(Boolean).join(' ');
    var title = fittedSvgText(node.label, node.width - 78, 13);
    var model = fittedSvgText(node.modelText, node.width - 28, 11);
    var role = fittedSvgText(node.role, node.width - 28, 10);
    var data = fittedSvgText('DATA · ' + node.dataText, node.width - 28, 10);
    var faceSpec = fittedSvgText(node.interfaceText, node.width - 28, 10);
    var stackCount = Math.min(2, Math.max(0, node.qty - 1));
    var stack = '';
    for (var index = stackCount; index >= 1; index -= 1) {
      var offset = index * 3;
      stack += '<rect class="fc-unit-stack" x="' + (-offset) + '" y="' + (-offset) + '" width="' + node.width + '" height="' + node.height + '" rx="7"/>';
    }
    var management = '';
    if (node.hasManagement) {
      var managementY = node.faceY + node.faceHeight + 8;
      var managementFit = fittedSvgText(node.managementText, node.width - 55, 10);
      management = '<g class="fc-management' + (node.managementCount === 0 ? ' fc-management-empty' : '') + '">' +
        '<rect class="fc-management-bg" x="10" y="' + managementY + '" width="' + (node.width - 20) + '" height="28" rx="3"/>' +
        '<rect class="fc-management-badge" x="15" y="' + (managementY + 4) + '" width="22" height="20" rx="2"/>' +
        '<text class="fc-management-m" x="26" y="' + (managementY + 19) + '">M</text>' +
        '<text id="' + managementId + '" class="fc-management-text" x="44" y="' + (managementY + 19) + '">' + managementFit.title + managementFit.text + '</text></g>';
    }
    return '<g id="' + esc(domId) + '" data-node-id="' + esc(node.id) + '" class="' + classes + '" transform="translate(' + number(node.x) + ' ' + number(node.y) + ')" tabindex="0" role="button" aria-labelledby="' + labelIds.join(' ') + '">' +
      '<title>' + esc(node.label) + '</title>' + stack +
      '<rect class="fc-focus-ring" x="-5" y="-5" width="' + (node.width + 10) + '" height="' + (node.height + 10) + '" rx="9"/>' +
      '<rect class="fc-chassis" width="' + node.width + '" height="' + node.height + '" rx="7"/>' +
      '<path class="fc-chassis-cap" d="M7 0H' + (node.width - 7) + 'Q' + node.width + ' 0 ' + node.width + ' 7V71H0V7Q0 0 7 0Z"/>' +
      '<text id="' + titleId + '" class="fc-node-title" x="14" y="21">' + title.title + title.text + '</text>' +
      '<text id="' + modelId + '" class="fc-node-model" x="14" y="41">' + model.title + model.text + '</text>' +
      '<text id="' + roleId + '" class="fc-node-role" x="14" y="61">' + role.title + role.text + '</text>' +
      '<rect class="fc-qty-bg" x="' + (node.width - 58) + '" y="10" width="44" height="21" rx="3"/>' +
      '<text id="' + qtyId + '" class="fc-node-qty" x="' + (node.width - 36) + '" y="24">' + esc(node.qty) + ' 台</text>' +
      '<rect class="fc-chassis-face" x="10" y="' + node.faceY + '" width="' + (node.width - 20) + '" height="' + node.faceHeight + '" rx="3"/>' +
      '<text id="' + dataId + '" class="fc-face-heading" x="14" y="94">' + data.title + data.text + '</text>' +
      '<text class="fc-face-spec" x="14" y="110">' + faceSpec.title + faceSpec.text + '</text>' +
      renderPorts(node) + management + '</g>';
  }

  function renderLink(edge, selected) {
    if (edge.invalid) return '';
    var domId = 'fc-link-' + safeId(edge.id);
    var summaryId = domId + '-summary';
    var detailId = domId + '-detail';
    var classes = ['fc-link', edge.kind === 'management' ? 'fc-management-link' : 'fc-data-link', selected ? 'fc-selected' : ''].filter(Boolean).join(' ');
    var label = edge.label;
    var source = edge.sourcePoint;
    var target = edge.targetPoint;
    var title = edge.sourceLabel + ' → ' + edge.targetLabel + ' · ' + edge.summary + (edge.mediaLabel ? ' · ' + edge.mediaLabel : '') + (edge.detail && edge.detail !== edge.mediaLabel ? ' · ' + edge.detail : '');
    var leader = label.detached ? '<path class="fc-label-leader" d="M' + number(label.anchorX) + ' ' + number(label.anchorY) + 'L' + number(label.x + label.width / 2) + ' ' + number(label.y + label.height / 2) + '"/>' : '';
    return '<g id="' + esc(domId) + '" data-link-id="' + esc(edge.id) + '" class="' + classes + '" tabindex="0" role="button" aria-labelledby="' + summaryId + (edge.detail ? ' ' + detailId : '') + '">' +
      '<title>' + esc(title) + '</title>' +
      '<path class="fc-link-hit" d="' + edge.d + '"/>' +
      '<path class="fc-wire" d="' + edge.d + '"/>' +
      '<circle class="fc-anchor" cx="' + number(source.x) + '" cy="' + number(source.y) + '" r="2.5"/>' +
      '<circle class="fc-anchor" cx="' + number(target.x) + '" cy="' + number(target.y) + '" r="2.5"/>' + leader +
      '<rect class="fc-link-label-bg" x="' + number(label.x) + '" y="' + number(label.y) + '" width="' + number(label.width) + '" height="' + number(label.height) + '" rx="4"/>' +
      '<text id="' + summaryId + '" class="fc-bandwidth" x="' + number(label.x + label.width / 2) + '" y="' + number(label.y + 16) + '">' + titleForFitted(label.summary) + esc(label.summary.text) + '</text>' +
      (edge.detail ? '<text id="' + detailId + '" class="fc-cable-label" x="' + number(label.x + label.width / 2) + '" y="' + number(label.y + 31) + '">' + titleForFitted(label.detail) + esc(label.detail.text) + '</text>' : '') +
      '</g>';
  }

  function renderDomains(layout) {
    var destinations = layout.domains.map(function renderDomain(domain) {
      return '<rect class="fc-domain' + (domain.index % 2 ? ' fc-alt' : '') + '" x="' + number(domain.x) + '" y="' + number(domain.y) + '" width="' + number(domain.width) + '" height="' + number(domain.height) + '" rx="8"/>' +
        '<text class="fc-domain-title" x="' + number(domain.x + 12) + '" y="' + number(domain.y + 18) + '">' + esc(domain.label) + '</text>';
    }).join('');
    var pairs = layout.pairs.map(function renderPair(pair) {
      return '<rect class="fc-pair" x="' + number(pair.x) + '" y="' + number(pair.y) + '" width="' + number(pair.width) + '" height="' + number(pair.height) + '" rx="7"/>' +
        '<text class="fc-pair-title" x="' + number(pair.x + 10) + '" y="' + number(pair.y + 16) + '">' + esc(pair.label) + '</text>';
    }).join('');
    return '<g class="fc-domains" aria-hidden="true">' + destinations + pairs + '</g>';
  }

  function renderLegend(legend) {
    if (!legend) return '';
    var x = legend.x;
    var y = legend.y;
    return '<g class="fc-legend" aria-label="图例 / Legend">' +
      '<path class="fc-legend-rule" d="M' + number(x) + ' ' + number(y - 12) + 'H' + number(x + legend.width) + '"/>' +
      '<text class="fc-legend-title" x="' + number(x) + '" y="' + number(y + 9) + '">图例 / Legend</text>' +
      '<rect class="fc-legend-spine" x="' + number(x + 100) + '" y="' + number(y - 3) + '" width="18" height="14" rx="2"/>' +
      '<text class="fc-legend-text" x="' + number(x + 124) + '" y="' + number(y + 8) + '">Spine</text>' +
      '<rect class="fc-legend-leaf" x="' + number(x + 181) + '" y="' + number(y - 3) + '" width="18" height="14" rx="2"/>' +
      '<text class="fc-legend-text" x="' + number(x + 205) + '" y="' + number(y + 8) + '">Leaf</text>' +
      '<rect class="fc-legend-switch" x="' + number(x + 255) + '" y="' + number(y - 3) + '" width="18" height="14" rx="2"/>' +
      '<text class="fc-legend-text" x="' + number(x + 279) + '" y="' + number(y + 8) + '">Switch</text>' +
      '<rect class="fc-legend-server" x="' + number(x + 347) + '" y="' + number(y - 3) + '" width="18" height="14" rx="2"/>' +
      '<text class="fc-legend-text" x="' + number(x + 371) + '" y="' + number(y + 8) + '">Server / Endpoint</text>' +
      '<rect class="fc-legend-m" x="' + number(x + 493) + '" y="' + number(y - 3) + '" width="18" height="14" rx="2"/>' +
      '<text class="fc-legend-m-text" x="' + number(x + 502) + '" y="' + number(y + 8) + '">M</text>' +
      '<text class="fc-legend-text" x="' + number(x + 517) + '" y="' + number(y + 8) + '">独立管理口 / Management</text>' +
      '<path class="fc-legend-wire" d="M' + number(x + 653) + ' ' + number(y + 4) + 'h24"/>' +
      '<text class="fc-legend-text" x="' + number(x + 684) + '" y="' + number(y + 8) + '">实际声明连接</text>' +
      '</g>';
  }

  function render(inputGraph, options) {
    var graph = inputGraph && typeof inputGraph === 'object' ? inputGraph : {};
    var opts = options && typeof options === 'object' ? options : {};
    var layout = layoutGraph(graph, opts);
    /* Keep camera/scale stable during a drag, unlike repeated auto-fitting. */
    if (opts.viewport) layout = Object.assign({}, layout, opts.viewport);
    var title = valueText(opts.title, valueText(graph.projectName, '自定义物理拓扑 / Custom physical topology'));
    var selectedNodeId = opts.selectedNodeId;
    var selectedLinkId = opts.selectedLinkId;
    if (opts.selected && opts.selected.id) {
      if (/link/i.test(valueText(opts.selected.kind, ''))) selectedLinkId = opts.selected.id;
      else selectedNodeId = opts.selected.id;
    }

    var contents;
    if (layout.empty) {
      contents = '<text class="fc-sheet-title" x="36" y="48">' + esc(title) + '</text>' +
        '<text class="fc-sheet-subtitle" x="36" y="72">0 节点 / 0 连接 · 纯 SVG 用户自定义图纸</text>' +
        '<path class="fc-sheet-rule" d="M36 91H924"/>' +
        '<g class="fc-empty" role="group" aria-label="从空拓扑开始 / Start an empty topology">' +
        '<rect class="fc-placeholder" x="120" y="142" width="720" height="176" rx="10"/>' +
        '<text class="fc-placeholder-title" x="480" y="195">从实际设备与连接开始 / Start with declared hardware</text>' +
        '<text class="fc-placeholder-text" x="480" y="230">① 添加设备并填写数据端口、接口和独立管理口</text>' +
        '<text class="fc-placeholder-text" x="480" y="256">② 连接源与目标，只选择已声明的介质、速率和线缆</text>' +
        '<text class="fc-placeholder-text" x="480" y="282">拖动仅修改坐标；此画布不生成 BOM、不改变数量</text></g>';
    } else {
      var nodeMarkup = layout.nodes.map(function drawNode(node) {
        return renderDevice(node, String(node.id) === String(selectedNodeId));
      }).join('');
      var linkMarkup = layout.edges.map(function drawLink(edge) {
        return renderLink(edge, String(edge.id) === String(selectedLinkId));
      }).join('');
      var summary = layout.nodes.length + ' 节点 / ' + layout.edges.length + ' 连接 · 仅显示输入声明的端口、介质与线缆';
      var fittedTitle = fittedSvgText(title, Math.max(320, layout.width - 280), 18);
      contents = '<text class="fc-sheet-title" x="' + number(layout.header.x) + '" y="' + number(layout.header.y) + '">' + fittedTitle.title + fittedTitle.text + '</text>' +
        '<text class="fc-sheet-subtitle" x="' + number(layout.header.x) + '" y="' + number(layout.header.y + 24) + '">' + esc(summary) + '</text>' +
        '<text class="fc-sheet-mark" x="' + number(layout.minX + layout.width - 24) + '" y="' + number(layout.header.y) + '">USER-DEFINED · VENDOR-NEUTRAL</text>' +
        '<path class="fc-sheet-rule" d="M' + number(layout.header.x) + ' ' + number(layout.header.ruleY) + 'H' + number(layout.minX + layout.width - 24) + '"/>' +
        renderDomains(layout) +
        '<g class="fc-links" role="group" aria-label="物理连接 / Physical links">' + linkMarkup + '</g>' +
        '<g class="fc-nodes" role="group" aria-label="设备 / Devices">' + nodeMarkup + '</g>' +
        renderLegend(layout.legend);
    }

    var markup = '<svg id="fcCanvas" class="fc-canvas" xmlns="' + XMLNS + '" width="' + layout.width + '" height="' + layout.height + '" viewBox="' + layout.viewBox + '" role="' + (opts.interactive ? 'group' : 'img') + '" aria-labelledby="fc-title fc-description">' +
      '<title id="fc-title">' + esc(title) + '</title>' +
      '<desc id="fc-description">用户输入的物理拓扑图；保留设备数量与画布坐标，不生成或更改 BOM。</desc>' +
      '<defs><pattern id="fc-sheet-grid-pattern" width="24" height="24" patternUnits="userSpaceOnUse"><path class="fc-grid-line" d="M24 0H0V24"/></pattern></defs>' +
      '<style>' + SVG_STYLES + '</style>' +
      '<rect class="fc-paper" x="' + layout.minX + '" y="' + layout.minY + '" width="' + layout.width + '" height="' + layout.height + '"/>' +
      '<rect class="fc-sheet-grid" x="' + layout.minX + '" y="' + layout.minY + '" width="' + layout.width + '" height="' + layout.height + '"/>' +
      contents + '</svg>';
    return { markup: markup, width: layout.width, height: layout.height };
  }

  function exportSvg(inputGraph, options) {
    if (inputGraph && typeof inputGraph === 'object') return render(inputGraph, options).markup;
    if (!global.document || typeof global.document.getElementById !== 'function') {
      throw new Error('exportSvg() needs an input graph when no #fcCanvas document element exists.');
    }
    var svg = global.document.getElementById('fcCanvas');
    if (!svg) throw new Error('render(graph) or exportSvg(graph) must be called before exporting.');
    var copy = svg.cloneNode(true);
    copy.setAttribute('xmlns', XMLNS);
    if (typeof global.XMLSerializer === 'function') return new global.XMLSerializer().serializeToString(copy);
    return copy.outerHTML;
  }

  global.FabricCanvas = {
    layoutGraph: layoutGraph,
    computeLayout: layoutGraph,
    render: render,
    exportSvg: exportSvg,
    escape: esc,
    version: '1.0.0'
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
