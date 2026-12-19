/**
 * Tipos compartidos para la integracion entre el cotizador de termopaneles
 * y el optimizador de corte GlassOpt.
 */

/** Una pieza individual de vidrio a cortar */
export interface PiezaCorte {
  id: string;
  label: string;    // Ref del termopanel (ej: "V1")
  w: number;        // Ancho en mm
  h: number;        // Alto en mm
  quantity: number; // Cantidad
}

/**
 * Grupo de piezas del mismo tipo y espesor de cristal. El cristal 1 y el
 * cristal 2 de los termopaneles van juntos si son del mismo vidrio, porque se
 * cortan de la misma plancha.
 */
export interface GrupoCorte {
  key: string;       // Clave unica ej: "Incoloro_4"
  tipo: string;      // Tipo de vidrio ej: "Incoloro"
  espesor: number;   // Espesor en mm ej: 4
  /** Cristales de los termopaneles que aporta el grupo; vacío en monolítico */
  cristales: (1 | 2)[];
  piezas: PiezaCorte[];
  totalPiezas: number;  // Suma total considerando quantities
}

/** Presupuesto de Firebase del que salen las piezas (para asociarle los PDF) */
export interface OrigenCorte {
  coleccion: string;     // ej: "presupuestos_termopaneles"
  cotizacionId: string;  // id del documento en Firestore
  budgetName: string;    // ej: "TP-0046"
}

/** Payload completo que se guarda en localStorage para importar al optimizador */
export interface CorteImport {
  clientName: string;
  obra?: string;
  grupos: GrupoCorte[];
  timestamp: number;
  /** Solo si las piezas vienen de un presupuesto guardado en Firebase */
  origen?: OrigenCorte;
  /** Nombre del presupuesto aunque no esté en Firebase (ej: número de Odoo) */
  budgetName?: string;
}

export const CORTE_IMPORT_KEY = 'corte_items_import';
