'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Link2, X } from 'lucide-react'
import { avisarCotizacionErp, type TipoCotizacionErp } from '@/app/actions/erp'

/**
 * Enlace con el CRM del ERP. El ERP abre el cotizador con
 * ?crm=<oportunidad>&cliente=...&rut=...&obra=... para precargar el cliente.
 * Al guardar, `avisar` manda la cotización al ERP para que aparezca en la oportunidad.
 * Las ediciones posteriores también se avisan: el ERP las reconoce por su referencia.
 */
export function useEnlaceCrm(editId: string | null, precargar: (d: { cliente: string; rut: string; obra: string }) => void) {
  const params = useSearchParams()
  const idParam = Number(params.get('crm'))
  const [oportunidadId, setOportunidadId] = useState<number | null>(
    !editId && Number.isInteger(idParam) && idParam > 0 ? idParam : null,
  )

  useEffect(() => {
    if (!oportunidadId) return
    precargar({ cliente: params.get('cliente') ?? '', rut: params.get('rut') ?? '', obra: params.get('obra') ?? '' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const quitar = () => {
    setOportunidadId(null)
    window.history.replaceState(null, '', window.location.pathname)
  }

  /**
   * Avisa al ERP. Retorna un texto para mostrar a la persona, o '' si no hay nada que decir.
   * `ruta` es la página del cotizador que edita esta cotización.
   */
  const avisar = async (d: {
    tipo: TipoCotizacionErp
    ruta: string
    referencia: string | number | null | undefined
    numero?: string
    total: number
    confirmada: boolean
  }): Promise<string> => {
    if (d.referencia === null || d.referencia === undefined || d.referencia === '') return ''
    const referencia = String(d.referencia)
    const r = await avisarCotizacionErp({
      oportunidadId, tipo: d.tipo, referencia, numero: d.numero, total: d.total, confirmada: d.confirmada,
      url: `${window.location.origin}${d.ruta}?editId=${encodeURIComponent(referencia)}`,
    })
    if (!r.configurado) return oportunidadId ? '⚠️ No se enlazó con el CRM: falta configurar ERP_URL y ERP_INTEGRACION_TOKEN.' : ''
    if (r.error) return oportunidadId ? `⚠️ No se pudo enlazar con el CRM: ${r.error}` : ''
    if (oportunidadId && r.enlazada) {
      quitar()
      return '🔗 Quedó enlazada a la oportunidad en el CRM.'
    }
    return ''
  }

  return { oportunidadId, avisar, quitar }
}

/** Aviso arriba del cotizador mientras la cotización está enlazada a una oportunidad. */
export function BannerCrm({ oportunidadId, onQuitar }: { oportunidadId: number | null; onQuitar: () => void }) {
  if (!oportunidadId) return null
  return (
    <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-800">
      <span className="flex items-center gap-2">
        <Link2 size={16} />
        Esta cotización se enlazará a la oportunidad #{oportunidadId} del CRM al guardarla.
      </span>
      <button type="button" onClick={onQuitar} title="No enlazar" aria-label="No enlazar con el CRM"
        className="p-1 rounded hover:bg-sky-100"><X size={14} /></button>
    </div>
  )
}
