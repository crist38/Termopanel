import jsPDF from 'jspdf';
import type { Cut, Item, SheetResult } from '@/lib/packer';

/**
 * PDF del optimizador de corte (GlassOpt): pautas por plancha con su secuencia
 * de cortes, y etiquetas por pieza. Funciones puras: reciben el resultado del
 * optimizador y devuelven el documento, sin descargarlo.
 */

export type CutOptions = {
  kerf: number; // holgura / espesor de corte entre piezas (mm)
  trim: number; // despunte por borde (mm)
  allowRotation: boolean;
};

export interface DatosPdfCorte {
  sheets: SheetResult[];
  unplaced: Item[];
  sheetSize: { w: number; h: number };
  options: CutOptions;
  /** Vidrio que se corta, ej: "Incoloro 4mm" */
  vidrio?: string;
  /** N° del presupuesto, cliente y obra, para el encabezado */
  budgetName?: string;
  clientName?: string;
  obra?: string;
}

export const MIN_OFFCUT = 150; // mm: sobrante mínimo por lado para considerarlo retazo aprovechable

export const m2 = (mm2: number) => (mm2 / 1e6).toFixed(2);
export const fmtLen = (mm: number) => (mm / 1000).toFixed(1);

export function cutDescription(c: Cut) {
  if (c.trim) return c.dir === 'H' ? 'Despunte horizontal' : 'Despunte vertical';
  return c.dir === 'H' ? `Horizontal en y=${Math.round(c.y1)}` : `Vertical en x=${Math.round(c.x1)}`;
}

/** Piezas que no caben, agrupadas por fila de origen */
export function agruparNoCaben(unplaced: Item[]) {
  const m = new Map<string, { label?: string; w: number; h: number; qty: number }>();
  for (const u of unplaced) {
    const key = u.id.split('_')[0];
    const g = m.get(key);
    if (g) g.qty++;
    else m.set(key, { label: u.label, w: u.w, h: u.h, qty: 1 });
  }
  return [...m.values()];
}

export function totalesCorte(sheets: SheetResult[]) {
  const mainSheets = sheets.filter((s) => !s.isOffcut).length;
  const stockArea = sheets.reduce((s, sh) => s + sh.width * sh.height, 0);
  const placedArea = sheets.reduce((s, sh) => s + sh.stats.placedArea, 0);
  return {
    mainSheets,
    offcutSheets: sheets.length - mainSheets,
    stockArea,
    placedArea,
    totalCuts: sheets.reduce((s, sh) => s + sh.stats.cutCount, 0),
    totalCutLength: sheets.reduce((s, sh) => s + sh.stats.cutLength, 0),
    globalUsage: stockArea ? placedArea / stockArea : 0,
  };
}

// jsPDF usa WinAnsi con las fuentes estándar: se quitan caracteres que no puede dibujar
const txt = (s: string | undefined) => (s ?? '').replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '');

function encabezado(d: DatosPdfCorte): string[] {
  return [
    d.budgetName && `Presupuesto: ${txt(d.budgetName)}`,
    d.clientName && `Cliente: ${txt(d.clientName)}${d.obra ? `   |   Obra: ${txt(d.obra)}` : ''}`,
    d.vidrio && `Vidrio: ${txt(d.vidrio)}`,
  ].filter(Boolean) as string[];
}

/** Pautas: una hoja de resumen y una por plancha, con la pauta y la secuencia de cortes */
export function generarPdfPautas(d: DatosPdfCorte): jsPDF {
  const { sheets, sheetSize, options } = d;
  const t = totalesCorte(sheets);
  const unplacedGroups = agruparNoCaben(d.unplaced);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = 297, pageHeight = 210, margin = 10;
  const glassName = txt(d.vidrio);
  const ref = [d.budgetName, d.clientName].filter(Boolean).map(txt).join(' - ');

  // Resumen
  doc.setFontSize(18);
  doc.text('GlassOpt - Resumen de Optimización', margin, 18);
  doc.setFontSize(10);
  const lines = [
    ...encabezado(d),
    `Plancha estándar: ${sheetSize.w} x ${sheetSize.h} mm`,
    `Planchas nuevas: ${t.mainSheets}${t.offcutSheets ? `   |   Retazos usados: ${t.offcutSheets}` : ''}`,
    `Aprovechamiento global: ${(t.globalUsage * 100).toFixed(1)}%   |   Área piezas: ${m2(t.placedArea)} m²   |   Sobrante: ${m2(t.stockArea - t.placedArea)} m²`,
    `Cortes: ${t.totalCuts}   |   Largo total de corte: ${fmtLen(t.totalCutLength)} m`,
    `Holgura de corte: ${options.kerf} mm   |   Despunte: ${options.trim} mm   |   Girar piezas: ${options.allowRotation ? 'sí' : 'no'}`,
  ];
  lines.forEach((l, i) => doc.text(l, margin, 30 + i * 7));

  let y = 30 + lines.length * 7 + 6;
  if (unplacedGroups.length) {
    doc.setTextColor(200, 0, 0);
    doc.setFontSize(12);
    doc.text('Piezas que no caben:', margin, y);
    doc.setFontSize(10);
    unplacedGroups.forEach((g, i) =>
      doc.text(`${txt(g.label) || '-'}   ${Math.round(g.w)} x ${Math.round(g.h)} mm   x${g.qty}`, margin + 4, y + 7 + i * 6)
    );
    doc.setTextColor(0, 0, 0);
    y += 7 + unplacedGroups.length * 6 + 4;
  }

  doc.setFontSize(11);
  doc.text('Planchas:', margin, y);
  doc.setFontSize(9);
  // Lista en columnas para que no se corte cuando hay muchas planchas
  const rowH = 5, colW = 92;
  const perCol = Math.max(1, Math.floor((pageHeight - margin - (y + 7)) / rowH) + 1);
  sheets.forEach((s, i) => {
    const col = Math.floor(i / perCol);
    if (margin + 4 + col * colW > pageWidth - margin - 40) return;
    doc.text(
      `${i + 1}. ${s.isOffcut ? 'Retazo' : 'Plancha'} ${s.width}x${s.height} - ${s.stats.placedCount} pzs - ${(s.stats.usage * 100).toFixed(1)}% - ${s.stats.cutCount} cortes`,
      margin + 4 + col * colW,
      y + 7 + (i % perCol) * rowH
    );
  });

  // Una página por plancha: pauta a la izquierda, secuencia de cortes a la derecha
  const listW = 82;
  sheets.forEach((sheet, index) => {
    doc.addPage();
    doc.setFontSize(14);
    doc.text(`Pauta ${index + 1}/${sheets.length}${sheet.isOffcut ? ' (retazo)' : ''}`, margin, 14);
    if (ref) {
      doc.setFontSize(9);
      doc.text(ref, pageWidth - margin, 14, { align: 'right' });
    }
    doc.setFontSize(9);
    doc.text(
      `${glassName ? glassName + ' | ' : ''}${sheet.width}x${sheet.height} mm | Aprov.: ${(sheet.stats.usage * 100).toFixed(1)}% | Piezas: ${sheet.stats.placedCount} | Cortes: ${sheet.stats.cutCount} (${fmtLen(sheet.stats.cutLength)} m)`,
      margin,
      20
    );

    const areaW = pageWidth - margin * 3 - listW;
    const areaH = pageHeight - 28 - margin;
    const scale = Math.min(areaW / sheet.width, areaH / sheet.height);
    const ox = margin, oy = 26;

    doc.setDrawColor(0);
    doc.setLineWidth(0.6);
    doc.rect(ox, oy, sheet.width * scale, sheet.height * scale);
    if (sheet.padding > 0) {
      doc.setDrawColor(245, 158, 11);
      doc.setLineWidth(0.2);
      doc.rect(
        ox + sheet.padding * scale,
        oy + sheet.padding * scale,
        (sheet.width - 2 * sheet.padding) * scale,
        (sheet.height - 2 * sheet.padding) * scale
      );
    }

    doc.setDrawColor(0);
    doc.setLineWidth(0.25);
    sheet.placedItems.forEach((item) => {
      const x = ox + item.x * scale, yy = oy + item.y * scale, w = item.w * scale, h = item.h * scale;
      doc.setFillColor(235, 248, 255);
      doc.rect(x, yy, w, h, 'FD');
      const dims = `${Math.round(item.w)}x${Math.round(item.h)}`;
      const label = txt(item.label);
      doc.setFontSize(7);
      if (w > 10 && h > 6 && doc.getTextWidth(dims) < w - 1) {
        if (label && h > 9 && doc.getTextWidth(label) < w - 1) {
          doc.setFont('helvetica', 'bold');
          doc.text(label, x + w / 2, yy + h / 2 - 1, { align: 'center' });
          doc.setFont('helvetica', 'normal');
          doc.text(dims, x + w / 2, yy + h / 2 + 2.5, { align: 'center' });
        } else {
          doc.text(dims, x + w / 2, yy + h / 2 + 1, { align: 'center' });
        }
      }
    });

    // Retazos aprovechables
    doc.setTextColor(120, 120, 120);
    doc.setFontSize(6);
    sheet.offcuts
      .filter((o) => o.w >= MIN_OFFCUT && o.h >= MIN_OFFCUT)
      .forEach((o) => {
        const t2 = `sobra ${Math.round(o.w)}x${Math.round(o.h)}`;
        if (doc.getTextWidth(t2) < o.w * scale - 1)
          doc.text(t2, ox + (o.x + o.w / 2) * scale, oy + (o.y + o.h / 2) * scale, { align: 'center' });
      });
    doc.setTextColor(0, 0, 0);

    // Cortes numerados
    doc.setDrawColor(220, 38, 38);
    doc.setLineWidth(0.3);
    sheet.cuts.forEach((c, i) => {
      doc.line(ox + c.x1 * scale, oy + c.y1 * scale, ox + c.x2 * scale, oy + c.y2 * scale);
      const mx = ox + ((c.x1 + c.x2) / 2) * scale, my = oy + ((c.y1 + c.y2) / 2) * scale;
      doc.setFillColor(255, 255, 255);
      doc.circle(mx, my, 2, 'FD');
      doc.setTextColor(220, 38, 38);
      doc.setFontSize(6);
      doc.text(`${i + 1}`, mx, my + 0.8, { align: 'center' });
      doc.setTextColor(0, 0, 0);
    });
    doc.setDrawColor(0);

    // Lista de cortes
    const lx = pageWidth - margin - listW;
    let ly = 30;
    doc.setFontSize(10);
    doc.text('Secuencia de cortes', lx, 26);
    doc.setFontSize(8);
    sheet.cuts.forEach((c, i) => {
      if (ly > pageHeight - margin) {
        doc.addPage();
        doc.setFontSize(10);
        doc.text(`Pauta ${index + 1} - secuencia (cont.)`, lx, 14);
        doc.setFontSize(8);
        ly = 22;
      }
      doc.rect(lx, ly - 2.6, 3, 3);
      doc.text(`${i + 1}.  ${cutDescription(c)}`, lx + 5, ly);
      doc.text(`${Math.round(c.length)} mm`, pageWidth - margin, ly, { align: 'right' });
      ly += 5;
    });
  });

  return doc;
}

/** Etiquetas por pieza (A4 vertical, 3 x 8) */
export function generarPdfEtiquetas(d: DatosPdfCorte): jsPDF {
  const { sheets } = d;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const cols = 3, rows = 8, mx = 6, my = 10;
  const w = (210 - 2 * mx) / cols, h = (297 - 2 * my) / rows;
  const pie = [d.budgetName, d.clientName].filter(Boolean).map(txt).join(' - ');
  let n = 0;
  sheets.forEach((sheet, si) => {
    sheet.placedItems.forEach((item) => {
      if (n > 0 && n % (cols * rows) === 0) doc.addPage();
      const k = n % (cols * rows);
      const x = mx + (k % cols) * w, y = my + Math.floor(k / cols) * h;
      doc.setDrawColor(180);
      doc.setLineWidth(0.1);
      doc.rect(x + 1, y + 1, w - 2, h - 2);
      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.text(`${Math.round(item.w)} x ${Math.round(item.h)}`, x + 4, y + 9);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      if (item.label) doc.text(`Ref: ${txt(item.label)}`.slice(0, 40), x + 4, y + 15);
      if (d.vidrio) doc.text(txt(d.vidrio).slice(0, 38), x + 4, y + 20);
      doc.setFontSize(8);
      doc.setTextColor(110);
      if (pie) doc.text(pie.slice(0, 44), x + 4, y + h - 8.5);
      doc.text(`Pauta ${si + 1}/${sheets.length}${sheet.isOffcut ? ' (retazo)' : ''}`, x + 4, y + h - 4.5);
      doc.setTextColor(0);
      n++;
    });
  });
  return doc;
}
