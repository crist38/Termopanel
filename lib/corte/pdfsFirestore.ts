import {
  Bytes,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { firebaseConfigurado } from '@/lib/cotizacionesFirestore';

/**
 * PDF del optimizador de corte guardados en Firebase.
 *
 * El proyecto no tiene Firebase Storage (requiere el plan Blaze), así que el
 * archivo se guarda en Firestore:
 *   pdfs_corte/{id}                 → datos del PDF (nombre, presupuesto, vidrio...)
 *   pdfs_corte/{id}/partes/{n}      → el archivo en trozos binarios de hasta 900 KB
 * Todo se escribe en un solo lote: o queda el PDF completo, o no queda nada.
 */

export const COLECCION_PDFS = 'pdfs_corte';
const TAMANO_PARTE = 900_000; // bytes; Firestore admite ~1 MiB por documento
export const MAX_PARTES = 10; // 9 MB por PDF (un lote de Firestore admite hasta 10 MiB)

export type TipoPdfCorte = 'pautas' | 'etiquetas';

export interface DatosPdfGuardado {
  nombre: string;          // nombre de archivo, ej: "pautas_TP-0046_Incoloro_4mm.pdf"
  tipo: TipoPdfCorte;
  budgetName?: string;
  coleccion?: string;
  cotizacionId?: string;
  clientName?: string;
  obra?: string;
  vidrio?: string;
  /** Grupo de cristal del presupuesto, ej: "Incoloro_4_1" (cristal 1 de los termopaneles) */
  grupo?: string;
  planchas?: number;
  piezas?: number;
  aprovechamiento?: number; // 0-1
}

export interface PdfGuardado extends DatosPdfGuardado {
  id: string;
  bytes: number;
  partes: number;
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * Id estable para un PDF de un grupo de cristal de un presupuesto: al volver a
 * exportarlo se reemplaza. `grupo` es la clave del grupo (ej: "Incoloro_4_1"), que
 * distingue el cristal 1 del cristal 2 aunque sean del mismo vidrio.
 */
export function idPdfCorte(tipo: TipoPdfCorte, cotizacionId: string, grupo: string): string {
  const g = grupo.normalize('NFD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vidrio';
  return `${cotizacionId}_${g}_${tipo}`;
}

function limpiar<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as T;
}

/**
 * Guarda el PDF en Firestore. Si se pasa `id` y ya existe, se reemplaza
 * (se conserva su fecha de creación).
 */
export async function guardarPdfCorte(
  datos: DatosPdfGuardado,
  contenido: ArrayBuffer | Uint8Array,
  id?: string
): Promise<{ exito: boolean; id?: string; error?: string }> {
  if (!firebaseConfigurado()) {
    return { exito: false, error: 'Firebase no está configurado (faltan las variables NEXT_PUBLIC_FIREBASE_*).' };
  }
  const archivo = contenido instanceof Uint8Array ? contenido : new Uint8Array(contenido);
  const partes = Math.max(1, Math.ceil(archivo.length / TAMANO_PARTE));
  if (partes > MAX_PARTES) {
    return { exito: false, error: `El PDF pesa ${(archivo.length / 1e6).toFixed(1)} MB; el máximo para guardarlo es ${(MAX_PARTES * TAMANO_PARTE) / 1e6} MB.` };
  }

  try {
    const ref = id ? doc(db, COLECCION_PDFS, id) : doc(collection(db, COLECCION_PDFS));
    const previo = id ? await getDoc(ref) : null;

    const batch = writeBatch(db);
    for (let n = 0; n < partes; n++) {
      const trozo = archivo.subarray(n * TAMANO_PARTE, (n + 1) * TAMANO_PARTE);
      batch.set(doc(ref, 'partes', String(n)), { n, data: Bytes.fromUint8Array(trozo) });
    }
    batch.set(ref, {
      ...limpiar(datos),
      bytes: archivo.length,
      partes,
      updatedAt: serverTimestamp(),
      createdAt: previo?.exists() ? previo.data().createdAt ?? serverTimestamp() : serverTimestamp(),
    });
    await batch.commit();
    return { exito: true, id: ref.id };
  } catch (error: any) {
    console.error('Error guardando el PDF en Firestore:', error);
    return { exito: false, error: error?.message || 'No se pudo guardar el PDF en Firebase' };
  }
}

function aPdfGuardado(id: string, data: any): PdfGuardado {
  return {
    ...data,
    id,
    createdAt: data.createdAt?.toDate?.(),
    updatedAt: data.updatedAt?.toDate?.(),
  } as PdfGuardado;
}

/** PDF guardados de un presupuesto (o los últimos guardados si no se indica) */
export async function listarPdfsCorte(cotizacionId?: string, max = 30): Promise<PdfGuardado[]> {
  if (!firebaseConfigurado()) return [];
  const col = collection(db, COLECCION_PDFS);
  // Con where no se usa orderBy para no requerir un índice compuesto: se ordena aquí
  const q = cotizacionId
    ? query(col, where('cotizacionId', '==', cotizacionId))
    : query(col, orderBy('updatedAt', 'desc'), limit(max));
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => aPdfGuardado(d.id, d.data()))
    .sort((a, b) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0));
}

/** Lee el archivo completo de un PDF guardado */
export async function leerPdfCorte(id: string): Promise<{ datos: PdfGuardado; archivo: Uint8Array }> {
  const ref = doc(db, COLECCION_PDFS, id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('El PDF ya no existe en Firebase.');
  const datos = aPdfGuardado(snap.id, snap.data());

  const trozos = await Promise.all(
    Array.from({ length: datos.partes }, async (_, n) => {
      const p = await getDoc(doc(ref, 'partes', String(n)));
      if (!p.exists()) throw new Error(`Falta la parte ${n + 1} de ${datos.partes} del PDF.`);
      return (p.data().data as Bytes).toUint8Array();
    })
  );
  const archivo = new Uint8Array(datos.bytes);
  let pos = 0;
  for (const t of trozos) {
    archivo.set(t, pos);
    pos += t.length;
  }
  if (pos !== datos.bytes) throw new Error('El PDF guardado está incompleto.');
  return { datos, archivo };
}
