'use server'

// Avisa al ERP (crist38/erp) cada vez que se guarda una cotización, para que quede
// enlazada a su oportunidad del CRM. Si el ERP no está configurado no hace nada.
// Variables: ERP_URL y ERP_INTEGRACION_TOKEN (el mismo valor que INTEGRACION_COTIZADOR_TOKEN en el ERP).

export type TipoCotizacionErp = 'termopaneles' | 'monoliticos' | 'formas'

export interface AvisoCotizacion {
  oportunidadId?: number | null
  tipo: TipoCotizacionErp
  referencia: string
  numero?: string | null
  total: number
  confirmada: boolean
  url?: string | null
}

export interface ResultadoAviso {
  /** false si el ERP no está configurado: no se intentó */
  configurado: boolean
  enlazada?: boolean
  error?: string
}

const TIPOS: TipoCotizacionErp[] = ['termopaneles', 'monoliticos', 'formas']

export async function avisarCotizacionErp(a: AvisoCotizacion): Promise<ResultadoAviso> {
  const base = process.env.ERP_URL?.replace(/\/$/, '')
  const token = process.env.ERP_INTEGRACION_TOKEN
  if (!base || !token) return { configurado: false }

  if (!TIPOS.includes(a.tipo) || !a.referencia || !Number.isFinite(a.total)) {
    return { configurado: true, error: 'Datos de la cotización incompletos.' }
  }

  try {
    const res = await fetch(`${base}/api/integraciones/cotizador`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        oportunidadId: a.oportunidadId ?? null,
        tipo: a.tipo,
        referencia: String(a.referencia).slice(0, 200),
        numero: a.numero ?? null,
        total: a.total,
        confirmada: !!a.confirmada,
        url: a.url ?? null,
      }),
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { configurado: true, error: data.error || `El ERP respondió ${res.status}` }
    return { configurado: true, enlazada: !!data.enlazada }
  } catch (err: any) {
    console.error('Error avisando al ERP:', err)
    return { configurado: true, error: 'No se pudo conectar con el ERP.' }
  }
}
