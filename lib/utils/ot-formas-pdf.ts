import type jsPDF from 'jspdf';
import type { PuntoFigura, TermopanelItem } from '@/lib/calculos/termopanel';

/**
 * Fichas de la Orden de Trabajo de Formas: por cada pieza, una tablita VIDRIO / UDS. / TIPO
 * y debajo el dibujo de la figura con el largo de cada lado (mm) y el ángulo de cada esquina.
 */

type P = { x: number; y: number };

type Segmento =
  | { tipo: 'linea'; a: P; b: P }
  | { tipo: 'arco'; pts: P[]; etiqueta: string };

interface Geometria {
  segmentos: Segmento[];
  circulo?: number; // diámetro en mm
  ancho: number;
  alto: number;
}

type ItemFigura = Pick<TermopanelItem, 'ancho' | 'alto' | 'tipoFigura' | 'medidasFigura'>;

const TRAMOS_ARCO = 32;

function areaConSigno(pts: P[]): number {
  return pts.reduce((acc, p, i) => {
    const q = pts[(i + 1) % pts.length];
    return acc + (p.x * q.y - q.x * p.y);
  }, 0) / 2;
}

function lineasDePoligono(pts: P[]): Segmento[] {
  return pts.map((a, i) => ({ tipo: 'linea' as const, a, b: pts[(i + 1) % pts.length] }));
}

/** Contorno de la figura en mm (origen abajo-izquierda, Y hacia arriba), recorrido antihorario. */
export function geometriaFigura(item: ItemFigura): Geometria {
  const tipo = item.tipoFigura || 'rectangulo';
  const med = item.medidasFigura;
  const A = med?.a || item.ancho || 0;

  if (tipo === 'circulo') return { segmentos: [], circulo: A, ancho: A, alto: A };

  if (tipo === 'personalizada' && med?.puntos && med.puntos.length >= 3) {
    let pts: P[] = med.puntos.map((p: PuntoFigura) => ({ x: p.x, y: p.y }));
    if (areaConSigno(pts) < 0) pts = pts.reverse();
    const xs = pts.map(p => p.x);
    const ys = pts.map(p => p.y);
    return {
      segmentos: lineasDePoligono(pts),
      ancho: Math.max(...xs) - Math.min(...xs),
      alto: Math.max(...ys) - Math.min(...ys),
    };
  }

  if (tipo === 'triangulo') {
    const B = med?.b || item.alto || 0;
    return { segmentos: lineasDePoligono([{ x: 0, y: 0 }, { x: A, y: 0 }, { x: 0, y: B }]), ancho: A, alto: B };
  }

  if (tipo === 'trapecio') {
    const b1 = med?.b1 || 0;
    const b2 = med?.b2 || 0;
    const pts: P[] = [{ x: 0, y: 0 }, { x: A, y: 0 }];
    if (b2 > 0) pts.push({ x: A, y: b2 });
    if (b1 > 0) pts.push({ x: 0, y: b1 });
    return { segmentos: lineasDePoligono(pts), ancho: A, alto: Math.max(b1, b2) };
  }

  if (tipo === 'arco') {
    const b = med?.b || 0;
    const r = med?.r && med.r > 0 ? med.r : A / 2;
    const arco: P[] = [];
    for (let i = 0; i <= TRAMOS_ARCO; i++) {
      const ang = (i * Math.PI) / TRAMOS_ARCO;
      arco.push({ x: A / 2 + (A / 2) * Math.cos(ang), y: b + r * Math.sin(ang) });
    }
    const segmentos: Segmento[] = [{ tipo: 'linea', a: { x: 0, y: 0 }, b: { x: A, y: 0 } }];
    if (b > 0) segmentos.push({ tipo: 'linea', a: { x: A, y: 0 }, b: { x: A, y: b } });
    segmentos.push({ tipo: 'arco', pts: arco, etiqueta: `Flecha ${Math.round(r)} mm` });
    if (b > 0) segmentos.push({ tipo: 'linea', a: { x: 0, y: b }, b: { x: 0, y: 0 } });
    return { segmentos, ancho: A, alto: b + r };
  }

  if (tipo === 'medio_arco') {
    const b1 = med?.b1 || 0; // alto total (lado izquierdo)
    const hBase = Math.min(med?.b || 0, b1); // alto recto (lado derecho)
    const hArco = Math.max(0, b1 - hBase);
    const segmentos: Segmento[] = [{ tipo: 'linea', a: { x: 0, y: 0 }, b: { x: A, y: 0 } }];
    if (hBase > 0) segmentos.push({ tipo: 'linea', a: { x: A, y: 0 }, b: { x: A, y: hBase } });
    if (hArco > 0) {
      const arco: P[] = [];
      for (let i = 0; i <= TRAMOS_ARCO; i++) {
        const ang = (i * Math.PI) / (2 * TRAMOS_ARCO);
        arco.push({ x: A * Math.cos(ang), y: hBase + hArco * Math.sin(ang) });
      }
      segmentos.push({ tipo: 'arco', pts: arco, etiqueta: `Flecha ${Math.round(hArco)} mm` });
    } else {
      segmentos.push({ tipo: 'linea', a: { x: A, y: hBase }, b: { x: 0, y: hBase } });
    }
    if (b1 > 0) segmentos.push({ tipo: 'linea', a: { x: 0, y: b1 }, b: { x: 0, y: 0 } });
    return { segmentos, ancho: A, alto: b1 };
  }

  // Rectángulo (o forma sin datos suficientes)
  const B = med?.b || item.alto || 0;
  return {
    segmentos: lineasDePoligono([{ x: 0, y: 0 }, { x: A, y: 0 }, { x: A, y: B }, { x: 0, y: B }]),
    ancho: A,
    alto: B,
  };
}

// ---------------------------------------------------------------------------------------------
// Dibujo
// ---------------------------------------------------------------------------------------------

const PT_A_MM = 0.3528;
const altoTexto = (pdf: jsPDF) => pdf.getFontSize() * PT_A_MM * 0.7;

/**
 * Escribe un texto centrado en (cx, cy), girado `grados` (antihorario). Coordenadas de PDF.
 */
function textoCentrado(pdf: jsPDF, txt: string, cx: number, cy: number, grados = 0) {
  const w = pdf.getTextWidth(txt);
  const h = altoTexto(pdf);
  const rad = (grados * Math.PI) / 180;
  // Ejes del texto en coordenadas de PDF (Y hacia abajo)
  const ux = Math.cos(rad), uy = -Math.sin(rad);  // a lo largo del texto
  const vx = Math.sin(rad), vy = Math.cos(rad);   // hacia "abajo" del texto
  const x = cx - ux * (w / 2) + vx * (h / 2);
  const y = cy - uy * (w / 2) + vy * (h / 2);
  pdf.text(txt, x, y, grados ? { angle: grados } : undefined);
}

const MARGEN_X_DIBUJO = 12;   // espacio lateral para las cotas
const MARGEN_Y_DIBUJO = 8;    // espacio arriba/abajo para las cotas
const ALTO_MAX_DIBUJO = 58;

function escalaDibujo(g: Geometria, anchoCol: number): number {
  const maxW = anchoCol - 2 * MARGEN_X_DIBUJO;
  return Math.min(maxW / (g.ancho || 1), ALTO_MAX_DIBUJO / (g.alto || 1));
}

/** Dibuja la figura con cotas dentro de una columna de ancho `anchoCol`, partiendo en `y`. Devuelve el alto usado. */
function dibujarFiguraAcotada(pdf: jsPDF, g: Geometria, x: number, y: number, anchoCol: number): number {
  const s = escalaDibujo(g, anchoCol);
  const wDib = g.ancho * s;
  const hDib = g.alto * s;
  const ox = x + (anchoCol - wDib) / 2;
  const oy = y + MARGEN_Y_DIBUJO + hDib; // base de la figura
  const aPdf = (p: P) => ({ x: ox + p.x * s, y: oy - p.y * s });

  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.35);
  pdf.setTextColor(0, 0, 0);
  pdf.setFont('helvetica', 'normal');

  if (g.circulo !== undefined) {
    const r = wDib / 2;
    pdf.ellipse(ox + r, oy - r, r, r, 'S');
    pdf.setFontSize(8);
    textoCentrado(pdf, `Ø ${Math.round(g.circulo)} mm`, ox + r, oy + 4);
    return hDib + 2 * MARGEN_Y_DIBUJO;
  }

  // Contorno
  for (const seg of g.segmentos) {
    if (seg.tipo === 'linea') {
      const a = aPdf(seg.a), b = aPdf(seg.b);
      pdf.line(a.x, a.y, b.x, b.y);
    } else {
      const pts = seg.pts.map(aPdf);
      for (let i = 1; i < pts.length; i++) pdf.line(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
    }
  }

  // Cotas de cada lado: texto paralelo al lado, por fuera de la figura
  pdf.setFontSize(7.5);
  for (const seg of g.segmentos) {
    if (seg.tipo === 'linea') {
      const dx = seg.b.x - seg.a.x, dy = seg.b.y - seg.a.y;
      const largo = Math.hypot(dx, dy);
      if (largo < 0.5) continue;
      // Normal exterior (el contorno va antihorario, el exterior queda a la derecha)
      const nx = dy / largo, ny = -dx / largo;
      let grados = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (grados > 90) grados -= 180;
      if (grados <= -90) grados += 180;
      const sep = 1.4 + altoTexto(pdf) / 2;
      const mx = (seg.a.x + seg.b.x) / 2, my = (seg.a.y + seg.b.y) / 2;
      const c = aPdf({ x: mx, y: my });
      textoCentrado(pdf, `${Math.round(largo)} mm`, c.x + nx * sep, c.y - ny * sep, grados);
    } else {
      const mid = Math.floor(seg.pts.length / 2);
      const p0 = seg.pts[Math.max(0, mid - 1)], p1 = seg.pts[Math.min(seg.pts.length - 1, mid + 1)];
      const dx = p1.x - p0.x, dy = p1.y - p0.y;
      const l = Math.hypot(dx, dy) || 1;
      const nx = dy / l, ny = -dx / l;
      const w = pdf.getTextWidth(seg.etiqueta);
      const sep = 1.6 + Math.abs(nx) * (w / 2) + Math.abs(ny) * (altoTexto(pdf) / 2);
      const c = aPdf(seg.pts[mid]);
      textoCentrado(pdf, seg.etiqueta, c.x + nx * sep, c.y - ny * sep);
    }
  }

  // Ángulos en las esquinas entre dos lados rectos
  pdf.setFontSize(6.5);
  pdf.setTextColor(60, 60, 60);
  const n = g.segmentos.length;
  for (let i = 0; i < n; i++) {
    const s1 = g.segmentos[i];
    const s2 = g.segmentos[(i + 1) % n];
    if (s1.tipo !== 'linea' || s2.tipo !== 'linea') continue;
    const d1x = s1.b.x - s1.a.x, d1y = s1.b.y - s1.a.y;
    const d2x = s2.b.x - s2.a.x, d2y = s2.b.y - s2.a.y;
    const l1 = Math.hypot(d1x, d1y), l2 = Math.hypot(d2x, d2y);
    if (l1 < 0.5 || l2 < 0.5) continue;
    const giro = Math.atan2(d1x * d2y - d1y * d2x, d1x * d2x + d1y * d2y);
    const interior = 180 - (giro * 180) / Math.PI;
    if (Math.abs(interior - 180) < 0.5) continue; // no es esquina
    // Bisectriz exterior: suma de las normales exteriores de ambos lados
    let bx = d1y / l1 + d2y / l2, by = -d1x / l1 - d2x / l2;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-6) { bx = -d1x / l1; by = -d1y / l1; } else { bx /= bl; by /= bl; }
    if (interior > 180) { bx = -bx; by = -by; }
    const v = aPdf(s1.b);
    textoCentrado(pdf, `${Math.round(interior)}°`, v.x + bx * 4, v.y - by * 4);
  }
  pdf.setTextColor(0, 0, 0);

  return hDib + 2 * MARGEN_Y_DIBUJO;
}

export interface FilaFicha {
  descripcion: string;
  uds: number;
}

export interface NotaFicha {
  texto: string;
  color?: [number, number, number];
}

export interface FichaOT {
  encabezado: string;   // "VIDRIO" o "TERMOPANEL"
  tipo: string;         // referencia de la pieza (V1, V2...)
  filas: FilaFicha[];
  notas?: NotaFicha[];
  figura: ItemFigura;
}

const COL_UDS = 13;
const COL_TIPO = 15;
const ALTO_CABECERA = 5.5;
const ALTO_LINEA = 3.5;
const ALTO_NOTA = 4;

function lineasFila(pdf: jsPDF, fila: FilaFicha, anchoDesc: number): string[] {
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  return pdf.splitTextToSize(fila.descripcion.toUpperCase(), anchoDesc - 3);
}

function altoFila(lineas: string[]) {
  return Math.max(1, lineas.length) * ALTO_LINEA + 2.6;
}

/** Alto (mm) que ocupa una ficha en una columna de ancho `w`. */
export function altoFicha(pdf: jsPDF, f: FichaOT, w: number): number {
  const anchoDesc = w - COL_UDS - COL_TIPO;
  const tabla = ALTO_CABECERA + f.filas.reduce((acc, fila) => acc + altoFila(lineasFila(pdf, fila, anchoDesc)), 0);
  const g = geometriaFigura(f.figura);
  const dibujo = g.alto * escalaDibujo(g, w) + 2 * MARGEN_Y_DIBUJO;
  return tabla + 2 + dibujo + (f.notas?.length || 0) * ALTO_NOTA + 4;
}

/**
 * Dibuja la ficha en (x, y) con ancho `w`. Si se pasa `altoRenglon`, la línea punteada se dibuja al
 * final de ese alto (para que quede pareja con la ficha vecina). Devuelve el alto usado.
 */
export function dibujarFicha(pdf: jsPDF, f: FichaOT, x: number, y: number, w: number, altoRenglon?: number): number {
  const anchoDesc = w - COL_UDS - COL_TIPO;
  const xUds = x + anchoDesc;
  const xTipo = xUds + COL_UDS;

  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.3);
  pdf.setTextColor(0, 0, 0);

  // Cabecera
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.rect(x, y, anchoDesc, ALTO_CABECERA);
  pdf.rect(xUds, y, COL_UDS, ALTO_CABECERA);
  pdf.rect(xTipo, y, COL_TIPO, ALTO_CABECERA);
  textoCentrado(pdf, f.encabezado, x + anchoDesc / 2, y + ALTO_CABECERA / 2);
  textoCentrado(pdf, 'UDS.', xUds + COL_UDS / 2, y + ALTO_CABECERA / 2);
  textoCentrado(pdf, 'TIPO', xTipo + COL_TIPO / 2, y + ALTO_CABECERA / 2);

  // Filas
  let yy = y + ALTO_CABECERA;
  const yCuerpo = yy;
  for (const fila of f.filas) {
    const lineas = lineasFila(pdf, fila, anchoDesc);
    const h = altoFila(lineas);
    pdf.rect(x, yy, anchoDesc, h);
    pdf.rect(xUds, yy, COL_UDS, h);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.text(lineas, x + 1.5, yy + 1.3 + altoTexto(pdf));
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    textoCentrado(pdf, String(fila.uds), xUds + COL_UDS / 2, yy + h / 2);
    yy += h;
  }
  // La celda TIPO abarca todas las filas
  pdf.rect(xTipo, yCuerpo, COL_TIPO, yy - yCuerpo);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  const tipo = pdf.splitTextToSize(f.tipo, COL_TIPO - 2)[0] || '';
  textoCentrado(pdf, tipo, xTipo + COL_TIPO / 2, yCuerpo + (yy - yCuerpo) / 2);

  // Dibujo acotado
  yy += 2;
  yy += dibujarFiguraAcotada(pdf, geometriaFigura(f.figura), x, yy, w);

  // Notas (palillaje, pulido...)
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  for (const nota of f.notas || []) {
    const [r, g, b] = nota.color || [0, 0, 0];
    pdf.setTextColor(r, g, b);
    pdf.text(nota.texto, x + 1, yy + 3);
    yy += ALTO_NOTA;
  }
  pdf.setTextColor(0, 0, 0);
  pdf.setFont('helvetica', 'normal');

  // Separador punteado
  yy = altoRenglon !== undefined ? y + altoRenglon - 2 : yy + 2;
  pdf.setDrawColor(90, 90, 90);
  pdf.setLineWidth(0.4);
  pdf.setLineDashPattern([2.5, 1.5], 0);
  pdf.line(x, yy, x + w, yy);
  pdf.setLineDashPattern([], 0);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.2);

  return yy + 2 - y;
}

/**
 * Reparte las fichas en dos columnas (fila por fila, de izquierda a derecha) y agrega páginas
 * cuando no caben. `nuevaPagina` debe agregar la página, dibujar su encabezado y devolver la Y inicial.
 * Devuelve la Y donde terminó la última fila.
 */
export function dibujarFichasEnDosColumnas(
  pdf: jsPDF,
  fichas: FichaOT[],
  yInicio: number,
  nuevaPagina: () => number,
  { xIzq = 14, anchoTotal = 182, separacion = 8, yMax = 282 } = {}
): number {
  const w = (anchoTotal - separacion) / 2;
  let y = yInicio;
  for (let i = 0; i < fichas.length; i += 2) {
    const fila = fichas.slice(i, i + 2);
    const alto = Math.max(...fila.map(f => altoFicha(pdf, f, w)));
    if (y + alto > yMax) y = nuevaPagina();
    fila.forEach((f, j) => dibujarFicha(pdf, f, xIzq + j * (w + separacion), y, w, alto));
    y += alto + 3;
  }
  return y;
}

/** Pie con línea continua y el total, como en la OT de referencia. */
export function dibujarTotalOT(pdf: jsPDF, texto: string, y: number, nuevaPagina: () => number, { xIzq = 14, anchoTotal = 182 } = {}) {
  if (y + 12 > 287) y = nuevaPagina();
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.6);
  pdf.line(xIzq, y, xIzq + anchoTotal, y);
  pdf.setLineWidth(0.2);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.setTextColor(0, 0, 0);
  const lineas: string[] = pdf.splitTextToSize(texto, anchoTotal);
  pdf.text(lineas, xIzq, y + 6);
  pdf.setFont('helvetica', 'normal');
}
