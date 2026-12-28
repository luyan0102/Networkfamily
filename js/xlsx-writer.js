/* Minimal offline OOXML writer used by NetworkFamily.
 * No network, no external dependency. Stored ZIP entries keep the file small
 * and deterministic enough for Excel / LibreOffice / openpyxl validation.
 */
(function (global) {
  'use strict';

  const utf8 = new TextEncoder();
  const bytes = (s) => utf8.encode(s);
  const esc = (v) => String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const col = (index) => {
    let result = '';
    let n = index + 1;
    while (n > 0) {
      const mod = (n - 1) % 26;
      result = String.fromCharCode(65 + mod) + result;
      n = Math.floor((n - mod - 1) / 26);
    }
    return result;
  };

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(data) {
    let crc = 0xffffffff;
    for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function write16(out, n) {
    out.push(n & 255, (n >>> 8) & 255);
  }
  function write32(out, n) {
    out.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255);
  }

  function zip(files) {
    /* fflate is bundled locally as js/fflate.js so this works fully offline. */
    const entries = {};
    files.forEach((file) => {
      entries[file.name] = file.data instanceof Uint8Array ? file.data : bytes(file.data);
    });
    return global.fflate.zipSync(entries, { level: 0 });
  }

  function cell(ref, value, style, formula) {
    const s = style === undefined || style === null ? '' : ` s="${style}"`;
    if (formula) {
      return `<c r="${ref}"${s}><f>${esc(formula.replace(/^=/, ''))}</f><v>${esc(value)}</v></c>`;
    }
    if (value === null || value === undefined || value === '') return `<c r="${ref}"${s}/>`;
    if (typeof value === 'number' && Number.isFinite(value)) {
      return `<c r="${ref}"${s}><v>${value}</v></c>`;
    }
    return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
  }

  function worksheet(sheet) {
    const rows = sheet.rows || [];
    const lastRow = Math.max(1, rows.length);
    const lastCol = Math.max(1, ...rows.map((r) => r.length));
    const maxRef = `${col(lastCol - 1)}${lastRow}`;
    const xmlRows = rows.map((row, i) => {
      const opts = {};
      if (sheet.rowHeight && sheet.rowHeight(i + 1, row)) opts.height = sheet.rowHeight(i + 1, row);
      const height = opts.height ? ` ht="${opts.height}" customHeight="1"` : '';
      const body = row.map((c, j) => cell(`${col(j)}${i + 1}`, c.value, c.style, c.formula)).join('');
      return `<row r="${i + 1}"${height}>${body}</row>`;
    }).join('');
    const widths = (sheet.widths || sheet.width || []).map((w, i) =>
      `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`
    ).join('');
    const merges = (sheet.merges || []).length
      ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
      : '';
    const freeze = sheet.freeze || (sheet.frozen ? { ySplit: 6, topLeftCell: 'A7', activePane: 'bottomLeft' } : null);
    let view;
    if (freeze && (Number(freeze.xSplit) > 0 || Number(freeze.ySplit) > 0)) {
      const xs = Math.max(0, Math.round(Number(freeze.xSplit) || 0));
      const ys = Math.max(0, Math.round(Number(freeze.ySplit) || 0));
      const topLeft = freeze.topLeftCell || `${col(xs)}${ys + 1}`;
      const activePane = freeze.activePane || (xs > 0 && ys > 0 ? 'bottomRight' : (ys > 0 ? 'bottomLeft' : 'topRight'));
      view = `<sheetView showGridLines="false" workbookViewId="0"><pane${xs ? ` xSplit="${xs}"` : ''}${ys ? ` ySplit="${ys}"` : ''} topLeftCell="${topLeft}" activePane="${activePane}" state="frozen"/><selection pane="${activePane}" activeCell="${topLeft}" sqref="${topLeft}"/></sheetView>`;
    } else {
      view = '<sheetView showGridLines="false" workbookViewId="0"/>';
    }
    const orientation = sheet.orientation === 'portrait' ? 'portrait' : 'landscape';
    const tabColor = sheet.tabColor ? `<tabColor rgb="${sheet.tabColor}"/>` : '';
    const defaultColWidth = sheet.defaultColWidth ? ` defaultColWidth="${sheet.defaultColWidth}"` : '';
    const defaultRowHeight = sheet.defaultRowHeight ? ` defaultRowHeight="${sheet.defaultRowHeight}"` : ' defaultRowHeight="18"';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr>${tabColor}<pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="A1:${maxRef}"/><sheetViews>${view}</sheetViews>
<sheetFormatPr${defaultColWidth}${defaultRowHeight}/>
<cols>${widths}</cols><sheetData>${xmlRows}</sheetData>
${sheet.autofilter ? `<autoFilter ref="A6:${maxRef}"/>` : ''}${merges}
<pageMargins left="0.25" right="0.25" top="0.45" bottom="0.45" header="0.2" footer="0.2"/>
<pageSetup paperSize="8" fitToWidth="1" fitToHeight="0" orientation="${orientation}"/>
</worksheet>`;
  }

  const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="26">
 <font><sz val="10"/><name val="Arial"/><family val="2"/></font>
 <font><b/><sz val="8"/><color rgb="FF94A3B8"/><name val="Arial"/></font>
 <font><b/><sz val="20"/><color rgb="FF0F172A"/><name val="Arial"/></font>
 <font><sz val="10"/><color rgb="FF64748B"/><name val="Arial"/></font>
 <font><b/><sz val="10"/><color rgb="FF334155"/><name val="Arial"/></font>
 <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
 <font><b/><sz val="10"/><color rgb="FF0F766E"/><name val="Arial"/></font>
 <font><sz val="10"/><color rgb="FF334155"/><name val="Arial"/></font>
 <font><sz val="10"/><name val="Consolas"/><color rgb="FF334155"/></font>
 <font><b/><sz val="10"/><color rgb="FF0F766E"/><name val="Arial"/></font>
 <font><sz val="9"/><color rgb="FF64748B"/><name val="Arial"/></font>
 <font><b/><sz val="11"/><color rgb="FF0F766E"/><name val="Arial"/></font>
 <font><b/><sz val="10"/><color rgb="FF92400E"/><name val="Arial"/></font>
 <font><sz val="9"/><color rgb="FF64748B"/><name val="Arial"/></font>
 <font><b/><sz val="18"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/><family val="2"/></font>
 <font><sz val="10"/><color rgb="FF667085"/><name val="Microsoft YaHei"/></font>
 <font><sz val="9"/><color rgb="FF667085"/><name val="Microsoft YaHei"/></font>
 <font><b/><sz val="9"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font>
 <font><b/><sz val="8"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font>
 <font><b/><sz val="8"/><color rgb="FF243746"/><name val="Microsoft YaHei"/></font>
 <font><b/><sz val="8"/><color rgb="FF667085"/><name val="Microsoft YaHei"/></font>
 <font><b/><sz val="11"/><color rgb="FF6B7785"/><name val="Microsoft YaHei"/></font>
 <font><sz val="8"/><color rgb="FF667085"/><name val="Microsoft YaHei"/></font>
 <font><sz val="12"/><color rgb="FF2F75B5"/><name val="宋体"/></font>
 <font><b/><sz val="10"/><color rgb="FF38761D"/><name val="Microsoft YaHei"/></font>
 <font><sz val="11"/><name val="宋体"/></font>
</fonts>
<fills count="36">
 <fill><patternFill patternType="none"/></fill>
 <fill><patternFill patternType="gray125"/></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFD1FAE5"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFFFFBEB"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFEDE9FE"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFECFEFF"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFF3F6F8"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFEAF2F8"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFE5E9ED"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF17324D"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF008C95"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF98A2AD"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFFAFBFC"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF2F75B5"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF70AD47"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFA9D18E"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF8064A2"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFB4A7D6"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFFFC000"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFFFE699"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFED7D31"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFF4B183"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFC00000"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFF4CCCC"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFA5A5A5"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF00B0F0"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF5B9BD5"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFBDD7EE"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFD9D9D9"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF000000"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="4">
 <border><left/><right/><top/><bottom/><diagonal/></border>
 <border><left style="hair"/><right style="hair"/><top style="hair"/><bottom style="hair"/><diagonal/></border>
 <border><left/><right/><top style="thin" color="FFD1FAE5"/><bottom/><diagonal/></border>
 <border><left style="thin" color="FFC8D2DC"/><right style="thin" color="FFC8D2DC"/><top style="thin" color="FFC8D2DC"/><bottom style="thin" color="FFC8D2DC"/><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="50">
 <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
 <xf numFmtId="1" fontId="2" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
 <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
 <xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
 <xf numFmtId="0" fontId="7" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
 <xf numFmtId="0" fontId="5" fillId="2" borderId="1" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="6" fillId="3" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
 <xf numFmtId="0" fontId="7" fillId="5" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="7" fillId="6" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="7" fillId="7" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="8" fillId="5" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="7" fillId="5" borderId="1" xfId="0" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
 <xf numFmtId="0" fontId="9" fillId="4" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="10" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="11" fillId="4" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
 <xf numFmtId="0" fontId="12" fillId="6" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="14" fillId="13" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
 <xf numFmtId="0" fontId="15" fillId="11" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="16" fillId="10" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="17" fillId="14" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="18" fillId="15" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="20" fillId="11" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="22" fillId="10" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
 <xf numFmtId="0" fontId="0" fillId="16" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
 <xf numFmtId="0" fontId="0" fillId="17" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
 <xf numFmtId="0" fontId="21" fillId="12" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="18" fillId="14" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="18" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="18" fillId="19" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="20" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="21" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="22" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="23" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="24" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="25" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="26" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="27" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="18" fillId="28" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="29" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="30" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="31" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="32" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="19" fillId="33" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
 <xf numFmtId="0" fontId="17" fillId="13" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
 <xf numFmtId="0" fontId="23" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
 <xf numFmtId="0" fontId="24" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
 <xf numFmtId="0" fontId="15" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
 <xf numFmtId="0" fontId="15" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
 <xf numFmtId="0" fontId="25" fillId="34" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
 <xf numFmtId="0" fontId="0" fillId="35" borderId="3" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  function dataCell(value, style, formula) { return { value, style, formula }; }
  const NS = {
    title: 1, subtitle: 2, label: 3, value: 4, header: 5, section: 6,
    wrap: 7, accent: 8, alternate: 9, formula: 10, number: 11, highlight: 12,
    note: 13, sectionHead: 14, warning: 15,
    rackTitle: 16, rackSubtitle: 17, rackInfo: 18, rackHeader: 19, rackHeaderEmpty: 20,
    rackU: 21, rackUAlt: 22, rackGrid: 23, rackGridAlt: 24, rackEmpty: 25,
    rackTileTeal: 26, rackTileBlue: 27, rackTileDarkBlue: 28, rackTileGreen: 29, rackTileLightGreen: 30,
    rackTilePurple: 31, rackTileLightPurple: 32, rackTileYellow: 33, rackTileLightYellow: 34,
    rackTileOrange: 35, rackTileLightOrange: 36, rackTileRed: 37, rackTilePink: 38,
    rackTileGray: 39, rackTileCyan: 40, rackTileSky: 41, rackTileLightBlue: 42,
    rackCorner: 43, rackInfoLink: 44, rackInfoGreen: 45, rackInfoGrayLeft: 46, rackInfoGrayRight: 47,
    rackGpuUnused: 48, blockedCell: 49
  };

  function makeWorkbook(sheets, meta) {
    const sheetData = sheets.map(worksheet);
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;
    const workbookRels = sheets.map((_, i) =>
      `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    ).join('');
    const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView xWindow="160" yWindow="120" windowWidth="25600" windowHeight="14000"/></bookViews>
<sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 2}"/>`).join('')}</sheets>
<calcPr calcId="191029" fullCalcOnLoad="1" forceFullCalc="1"/>
</workbook>`;
    const now = meta && meta.generatedAt ? new Date(meta.generatedAt).toISOString() : new Date().toISOString();
    return zip([
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>` },
      { name: 'xl/workbook.xml', data: workbook },
      { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${workbookRels}</Relationships>` },
      { name: 'xl/styles.xml', data: STYLES_XML },
      ...sheetData.map((data, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data })),
      { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(meta.title || 'BOM')}</dc:title><dc:creator>NetworkFamily</dc:creator><cp:lastModifiedBy>NetworkFamily</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${esc(now)}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${esc(now)}</dcterms:modified><dc:description>${esc(meta.description || '')}</dc:description></cp:coreProperties>` },
      { name: 'docProps/app.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>NetworkFamily</Application><DocSecurity>0</DocSecurity><ScaleCrop>true</ScaleCrop><Company>NetworkFamily</Company><AppVersion>1.0</AppVersion></Properties>` }
    ]);
  }

  global.XLSXWriter = { makeWorkbook, dataCell, NS };
})(typeof window !== 'undefined' ? window : globalThis);
