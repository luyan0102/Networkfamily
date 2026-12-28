# Dynamic BOM same-sheet input model

`js/dynamic-bom-inputs.js` exports the browser/Node global `DynamicBOM`. It is pure JavaScript: no DOM, network, evaluation of arbitrary strings, prices, FX source, or new worksheet. It accepts a **valid computed GB300 result** from `BOMEngine.calculate` or `BOMEngineIB.calculate` and does not mutate that result.

## Layout and `build(result)`

```js
require('./js/dynamic-bom-inputs.js');
const model = DynamicBOM.build(result);
```

The returned object has:

- `groups`: ordered parameter groups with `row`, bilingual `label`, and `entryKeys`.
- `rows`: deterministic display rows beginning at **row 2**. A row is `type:'group'` or `type:'entry'`.
- `anchors`: entries keyed by stable names such as `racks`, `hpsQty`, `appQty`, `controlNodes`, `computeLeaf`, `computeSpine`, `computeLeafSpineLinks`, `ciLeafSpineLinks`, `hpsLeafPorts`, `hpsUplinks`, `oobManagementLeaf`, `oobManagementDownlinks`, and `oobManagementUplinks`.
- `refs` / `aliases`: canonical and compatibility aliases to actual absolute value-cell references.
- `warnings`: `{code, zh, en}` disclosures, including rejected candidate formulas and mixed ordinary-server groups.
- `layout`: target sheet **`BOM`**, header row 1, and columns `N:Q`: bilingual label, numeric value/formula, unit, and visible explanation. Values are in **column O**, so `refs.racks === '$O$3'` by design.

Every entry includes `value`, optional `formula`, `kind` (`input`, `derived`, or `constant`), `unit`, `label`/`labelZh`/`labelEn`, `noteZh`, `noteEn`, `ref`, and concrete `cells`. Editable inputs have `editable:true`, `styleMarker:'editable-input'`, and `xlsxStyle:'highlight'`; this is a marker, not a hard-coded writer style index. The official source defaults remain available as `DynamicBOM.OFFICIAL_DEFAULTS` (`racks:112`, `hpsQty:64`). Other computed inputs use their actual result values.

> **已撤下/留档**：当前默认导出已按用户要求回归纯数值版本，不包含公式链接或N:Q参数区。本节保留为历史设计资料，不是当前导出行为。

### BomDocument integration（历史方案）

`bom-document.js` 曾将本模型接入到默认GB300导出的 **同一 BOM sheet** 的 `N:Q` 区域，不额外创建Inputs工作表。渲染逻辑保留原有A:M物理物料、PN和链接分组；浅蓝色高亮源输入可以编辑，follow-up 参数保留推导式并带缓存数值。下面是对应的写入示意：

```js
const m = DynamicBOM.build(r);
for (const row of m.rows) {
  const cells = bom.rows[row.row - 1] || (bom.rows[row.row - 1] = []);
  cells[13] = C(row.label[lang], row.type === 'group' ? S.sectionHead : S.label);
  if (row.type === 'entry') {
    const style = row.kind === 'input' ? S.highlight : (row.kind === 'derived' ? S.number : S.value);
    cells[14] = C(row.value, style, row.formula);
    cells[15] = C(row.unit, style);
    cells[16] = C(lang === 'en' ? row.noteEn : row.noteZh, S.wrap);
  }
}
```

Fill missing cells before writing sparse indexes if the surrounding writer requires dense rows. Keep existing A:M merges and filtering behavior under review when wiring; the model itself creates no merges, filters, sheets, or workbook objects. Use each entry's cached `value` together with `formula`, as the current OOXML writer does.

## `quantityFormula(item, anchors)`

Pass an engine BOM/display item and `model.anchors` (the whole model also works):

```js
const formula = DynamicBOM.quantityFormula(item, model.anchors);
const qtyCell = C(item.qty, style, formula);
```

For display export, call it on the same `Materials.organizeLinkRows(...)` items used by `BomDocument`, so split cable segments retain their exact `domain`/`segment` metadata.

Rules:

1. A transceiver uses `device*CEILING(segmentLinks/device/linksPerModule,1)` only when both anchors identify the captured values and the result equals cached `item.qty`.
2. A cable references its segment-link count when that means the same quantity. It never multiplies by two optical endpoints.
3. The captured CI calculation `8 blocks × [6×ceil(72/2) + 2×ceil(36/2)]` uses the real `computeBlocks` ref and must evaluate to 2016 at the default baseline.
4. Traceable hardware/server rows may reference a direct computed quantity. Unknown or unprovable relationships stay `=<cached qty>`. Null/TBD quantities return `null` rather than a formula.
5. Every candidate is evaluated before return. A supplied mismatch therefore falls back to the exact literal; the helper never returns a mathematically incorrect linked formula.

## Safe verification and edit preview

```js
DynamicBOM.evaluateExpression('=$O$3*2', model.anchors); // 224 at baseline
const preview = DynamicBOM.recalculate(model, { hpsQty: 128 });
const values = DynamicBOM.evaluateModel(model, { hpsServers: 128 }); // aliases accepted
```

`recalculate` returns a cloned model with updated cached values and leaves the source model unchanged. Only entries marked as editable inputs may be overridden. Counts must be non-negative safe integers; racks must be positive. `evaluateExpression` is a small parser for numeric literals, literal A1 refs, arithmetic/comparisons, and the generated whitelist (`CEILING`, `ROUNDUP`, `ROUND`, `INT`, `MAX`, `MIN`, `IF`). It does not use `eval`, `Function`, defined names, cross-sheet references, or arbitrary formulas.

These helpers are for creation-time verification and formula-preview testing. They are **not replacements for engine recalculation**.

## Limitations / review boundary

- Formulas link current snapshot-derived ratios and traceable endpoints. They do not reimplement NVIDIA's full RD design-point selector and do not provide design signoff for unsupported scale overrides. Regenerate with the engine and obtain engineering review after edits.
- Two-tier Compute Spine, CI/shared Spine, Core/Control Spine capacity results, and RD HPS table baselines remain direct constants when no honest formula exists. RD table selection is not inferred from rack edits.
- Automatic small Dual behavior is preserved from the supplied architecture. The helper does not rerun or silently regroup it.
- Mixed ordinary-server port groups keep per-group port totals as constants; editable total `appQty` still drives the traceable OOB management endpoints. No uniform mixed-group port ratio is invented.
- HPS server physical lanes and HPS Leaf 400G links are separate anchors, which matters for 4×200G HPS.
- Rack-included `SN2201_M` hardware and `included` semantics are unchanged. This module contains no pricing fields, so included-hardware zero-price and purchased-count display behavior must continue to be enforced by the existing/future export and pricing layers.

## Test

```sh
/Users/luyan/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node tests/dynamic-bom-inputs.test.js
```

The focused suite checks both engines, cached module/cable quantities, actual cell references, 112/64 baseline values, HPS edit propagation, small automatic Dual grouping, explicit block calculations, 4×200G lanes, valid manual/three-tier cases, mismatched-item fallback, included hardware, and parser rejection of cross-sheet/arbitrary expressions. It also passes all distinct formulas through the already-installed `openpyxl.formula.Tokenizer` without installing dependencies.
