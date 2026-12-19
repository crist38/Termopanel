import type { GrupoCorte } from '@/lib/types/corte';

/**
 * Agrupa las piezas de una cotización por tipo y espesor de cristal, para
 * optimizarlas en el corte. Sirve para los items de los tres cotizadores:
 * - Termopaneles y Formas: dos cristales por item (cristal1 y cristal2).
 *   Si los dos son del mismo vidrio van al mismo grupo (se cortan de la misma
 *   plancha) y la pieza queda en una sola fila con la cantidad sumada.
 *   En Formas se corta el rectángulo que contiene la figura (ancho x alto).
 * - Monolítico: un solo cristal por item (cristal).
 */

interface Cristal {
  tipo?: string;
  espesor?: number | string;
}

export interface ItemCotizacion {
  id?: string;
  label?: string;
  ancho?: number | string;
  alto?: number | string;
  cantidad?: number | string;
  cristal?: Cristal;
  cristal1?: Cristal;
  cristal2?: Cristal;
}

// El optimizador usa "_" para separar el id de la pieza de su número de copia
const idSeguro = (s: string) => s.replace(/[^A-Za-z0-9-]/g, '');

export function gruposDeCorte(items: ItemCotizacion[]): GrupoCorte[] {
  const grupos = new Map<string, GrupoCorte>();

  const agregar = (item: ItemCotizacion, idx: number, cristal: Cristal | undefined, num?: 1 | 2) => {
    const w = Number(item.ancho);
    const h = Number(item.alto);
    const cantidad = Math.max(1, Math.round(Number(item.cantidad) || 1));
    if (!cristal?.tipo || !(w > 0) || !(h > 0)) return;
    const espesor = Number(cristal.espesor) || 0;

    const key = `${cristal.tipo}_${espesor}`;
    let g = grupos.get(key);
    if (!g) {
      g = { key, tipo: cristal.tipo, espesor, cristales: [], piezas: [], totalPiezas: 0 };
      grupos.set(key, g);
    }
    if (num && !g.cristales.includes(num)) g.cristales.push(num);
    g.cristales.sort();

    const id = `${idSeguro(item.id || String(idx + 1))}-${idx}`;
    const previa = g.piezas.find((p) => p.id === id);
    if (previa) previa.quantity += cantidad; // cristal 1 y 2 del mismo vidrio
    else g.piezas.push({ id, label: item.label || `V${idx + 1}`, w, h, quantity: cantidad });
    g.totalPiezas += cantidad;
  };

  items.forEach((item, idx) => {
    if (item.cristal) {
      agregar(item, idx, item.cristal);
    } else {
      agregar(item, idx, item.cristal1, 1);
      agregar(item, idx, item.cristal2, 2);
    }
  });

  return [...grupos.values()];
}

/** "Incoloro 4mm" */
export const nombreGrupo = (g: Pick<GrupoCorte, 'tipo' | 'espesor'>) => `${g.tipo} ${g.espesor}mm`;
