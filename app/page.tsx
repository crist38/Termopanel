"use client"

import { useState, useEffect, useRef, Suspense } from "react"
import { TermopanelItem, calcularItem, calcularTotal, calcularPrecioUnitario, PARAMETROS_DEFAULT, estaFueraDeNorma, espesorMinimoNorma } from "@/lib/calculos/termopanel"
import { PRECIOS_VIDRIOS, Vidrio, TIPOS_UNICOS as STATIC_TIPOS_UNICOS } from "@/lib/data/vidrios"
import { collection, getDocs, query, orderBy, limit, doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { getTermopanelConfig, TermopanelConfig, getPrecioSeparadorPorMl, PRECIOS_SEPARADORES_DEFAULT } from '@/lib/configService';
import { useSearchParams, useRouter } from 'next/navigation';
import jsPDF from 'jspdf';
import { Printer, Plus, Trash2, Cloud, ClipboardList, Triangle, ArrowUp, ArrowDown, ArrowUpDown, Scissors, Wallet } from 'lucide-react';
import { CORTE_IMPORT_KEY, GrupoCorte, PiezaCorte, CorteImport } from '@/lib/types/corte';
import { guardarCotizacionEnOdoo, obtenerCotizacionParaEditar, actualizarCotizacionEnOdoo } from '@/app/actions/odoo';
import { guardarCotizacionFirestore, esErrorSinSesion, esIdFirestore, leerAbonosOdoo, guardarAbonosOdoo } from '@/lib/cotizacionesFirestore';
import { useEnlaceCrm, BannerCrm } from '@/components/EnlaceCrm';
import { ClientSelector } from '@/components/ClientSelector';
import { refsFueraDeNorma, confirmarFueraDeNorma } from '@/lib/utils/norma';
import { Abono, MEDIOS_PAGO, nuevoAbono, leerAbonos, totalAbonado, abonosValidos, dibujarAbonosPDF } from '@/lib/abonos';
import { ALTO_LINEA_PALILLAJE, dibujarPalillaje, palillajeDeItem, piePalillaje } from '@/lib/utils/palillaje-ot';


function CotizadorTermopanelContent() {
  const [config, setConfig] = useState<TermopanelConfig | null>(null);
  const [tiposUnicos, setTiposUnicos] = useState<string[]>(STATIC_TIPOS_UNICOS);
  const [isLoadingConfig, setIsLoadingConfig] = useState(true);
  const [items, setItems] = useState<TermopanelItem[]>([
    {
      id: "1",
      label: "V1",
      cantidad: 1,
      ancho: 1000,
      alto: 1000,
      cristal1: { tipo: "Incoloro", espesor: 4 },
      cristal2: { tipo: "Incoloro", espesor: 4 },
      separador: { espesor: 10, color: "Mate" },
      pulido: false,
      micropersiana: false,
      palillaje: false,
      palillajeColor: "Blanco",
      palillajeHorizontales: 0,
      palillajeVerticales: 0,
      conForma: false,
      descuento: 0,
      precioUnitario: 0
    }
  ])

  // Estado para Información del Cliente y Presupuesto
  const [clientName, setClientName] = useState('');
  const [clientRut, setClientRut] = useState('');
  const [obra, setObra] = useState('');
  const [fechaEntrega, setFechaEntrega] = useState('');
  const [clientId, setClientId] = useState<number | undefined>(undefined);
  const [budgetName, setBudgetName] = useState('Borrador');
  const [budgetDate, setBudgetDate] = useState('');
  const [abonos, setAbonos] = useState<Abono[]>([]);

  // Estados para guardado automático (Auto-save)
  const [showDraftBanner, setShowDraftBanner] = useState(false);
  const [draftData, setDraftData] = useState<any>(null);
  const [draftTime, setDraftTime] = useState("");

  const [sortOrder, setSortOrder] = useState<'asc' | 'desc' | null>(null);

  const handleSortByLabel = () => {
    const nextOrder = sortOrder === 'asc' ? 'desc' : 'asc';
    setSortOrder(nextOrder);
    setItems(prev => {
      const sorted = [...prev].sort((a, b) => {
        const labelA = a.label || '';
        const labelB = b.label || '';
        return nextOrder === 'asc'
          ? labelA.localeCompare(labelB, undefined, { numeric: true, sensitivity: 'base' })
          : labelB.localeCompare(labelA, undefined, { numeric: true, sensitivity: 'base' });
      });
      return sorted;
    });
  };

  const searchParams = useSearchParams();
  const editId = searchParams.get('editId');

  const [isSyncingOdoo, setIsSyncingOdoo] = useState(false);
  const [sessionName, setSessionName] = useState<string>('');
  const router = useRouter();

  // Enlace con el CRM del ERP: precarga el cliente cuando se abre desde una oportunidad
  const enlaceCrm = useEnlaceCrm(editId, ({ cliente, rut, obra }) => {
    if (cliente) setClientName(cliente);
    if (rut) setClientRut(rut);
    if (obra) setObra(obra);
  });

  // Cargar configuración de precios
  useEffect(() => {
    const fetchConfig = async () => {
      setIsLoadingConfig(true);
      const conf = await getTermopanelConfig();
      setConfig(conf);
      setTiposUnicos(Array.from(new Set(conf.vidrios.map(v => v.tipo))));
      setIsLoadingConfig(false);
    };
    fetchConfig();
  }, []);

  // Recalcular precios de todos los items cuando la config carga
  // (necesario para items ya cargados o editados antes de que config termine)
  useEffect(() => {
    if (!config) return;
    setItems(prev => prev.map(item => {
      if (item.esPrecioManual) return item;
      if (item.ancho <= 0 || item.alto <= 0) return item;
      const p1 = config.vidrios.find(v => v.tipo === item.cristal1.tipo && v.espesor === item.cristal1.espesor)?.precio ?? 0;
      const p2 = config.vidrios.find(v => v.tipo === item.cristal2.tipo && v.espesor === item.cristal2.espesor)?.precio ?? 0;
      const seps = config.preciosSeparadores?.length ? config.preciosSeparadores : PRECIOS_SEPARADORES_DEFAULT;
      const precioSep = getPrecioSeparadorPorMl(seps, item.separador.color, item.separador.espesor);
      const params = { ...PARAMETROS_DEFAULT, ...(config.parametrosCalculo ?? {}) };
      return { ...item, precioUnitario: calcularPrecioUnitario(item, p1, p2, precioSep, params) };
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config]);

  // Cargar presupuesto para editar
  useEffect(() => {
    if (!editId) return;

    const loadBudget = async () => {
      try {
        const isOdooId = /^\d+$/.test(editId);
        if (isOdooId) {
          const res = await obtenerCotizacionParaEditar(parseInt(editId));
          if (res.exito) {
            setClientName(res.clientName || '');
            setClientRut(res.clientRut || '');
            setClientId(res.clientId);
            setObra(res.obra || '');
            setFechaEntrega(res.fechaEntrega || '');
            setBudgetName(res.budgetName || 'Borrador');
            const loadedItems = (res.items || []).map((it: any) => ({
              ...it,
              descuento: it.descuento || 0,
              esPrecioManual: it.precioUnitario > 0
            }));
            setItems(loadedItems);
            setAbonos(await leerAbonosOdoo(editId));
          } else {
            alert(`Error al cargar cotización de Odoo: ${res.error}`);
          }
        } else {
          // Fallback legacy a Firestore
          const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
          if (apiKey && !apiKey.startsWith('AIzaSyDummyKey')) {
            const docRef = doc(db, 'presupuestos_termopaneles', editId);
            const docSnap = await getDoc(docRef);

            if (docSnap.exists()) {
              const data = docSnap.data();
              setClientName(data.clientName || '');
              setClientRut(data.clientRut || '');
              if (data.clientId) setClientId(data.clientId);
              setObra(data.obra || '');
              setFechaEntrega(data.fechaEntrega || '');
              setBudgetName(data.budgetName || data.budgetNumber?.toString() || 'Borrador');
              setAbonos(leerAbonos(data.abonos));
              const loadedItems = (data.items || []).map((item: any) => ({
                ...item,
                pulido: item.pulido !== undefined ? item.pulido : (item.gas || false),
                palillajeColor: item.palillajeColor || "Blanco",
                palillajeHorizontales: item.palillajeHorizontales || 0,
                palillajeVerticales: item.palillajeVerticales || 0,
                conForma: item.conForma || false,
                esPrecioManual: item.precioUnitario > 0
              }));
              setItems(loadedItems);
            }
          }
        }
      } catch (e) {
        console.error("Error loading budget:", e);
      }
    };
    loadBudget();
  }, [editId]);

  // Inicializar número de presupuesto (si no se está editando)
  useEffect(() => {
    if (editId) return;
    const today = new Date();
    setBudgetDate(today.toLocaleDateString('es-ES'));

    // Leer nombre del usuario desde la cookie de sesión
    const cookieVal = document.cookie
      .split('; ')
      .find((r) => r.startsWith('odoo_user='))
      ?.split('=')
      .slice(1)
      .join('=')
    if (cookieVal) {
      try {
        const parsed = JSON.parse(decodeURIComponent(cookieVal))
        setSessionName(parsed.name || parsed.email || '')
      } catch {}
    }
  }, []);

  // Detectar borrador guardado en localStorage al montar el componente
  useEffect(() => {
    if (editId) return;

    const savedDraft = localStorage.getItem('termopanel_cotizacion_draft');
    if (savedDraft) {
      try {
        const parsed = JSON.parse(savedDraft);
        const hasData = parsed.clientName || parsed.clientRut || parsed.obra || parsed.fechaEntrega || parsed.items?.some((i: any) => i.ancho > 0 || i.alto > 0 || i.cantidad > 1);
        if (hasData) {
          setDraftData(parsed);
          setDraftTime(new Date(parsed.timestamp).toLocaleString('es-CL'));
          setShowDraftBanner(true);
        }
      } catch (e) {
        console.error("Error al cargar borrador guardado:", e);
      }
    }
  }, [editId]);

  // Guardado automático en localStorage con debounce
  useEffect(() => {
    if (editId) return;

    // Si los campos están vacíos/iniciales, no creamos/mantenemos borrador sucio
    const hasAnyContent = clientName.trim() !== '' || clientRut.trim() !== '' || obra.trim() !== '' || fechaEntrega.trim() !== '' || items.some(i => i.ancho > 0 || i.alto > 0 || i.cantidad > 1);
    if (!hasAnyContent) {
      localStorage.removeItem('termopanel_cotizacion_draft');
      return;
    }

    const timer = setTimeout(() => {
      const draft = {
        clientName,
        clientRut,
        obra,
        clientId,
        items,
        fechaEntrega,
        abonos,
        timestamp: Date.now()
      };
      localStorage.setItem('termopanel_cotizacion_draft', JSON.stringify(draft));
    }, 1000);

    return () => clearTimeout(timer);
  }, [clientName, clientRut, obra, clientId, items, editId, fechaEntrega, abonos]);

  const handleRestoreDraft = () => {
    if (!draftData) return;
    setClientName(draftData.clientName || '');
    setClientRut(draftData.clientRut || '');
    setObra(draftData.obra || '');
    setFechaEntrega(draftData.fechaEntrega || '');
    setClientId(draftData.clientId);
    setAbonos(leerAbonos(draftData.abonos));
    if (draftData.items && draftData.items.length > 0) {
      setItems(draftData.items);
    }
    setShowDraftBanner(false);
  };

  const handleDiscardDraft = () => {
    localStorage.removeItem('termopanel_cotizacion_draft');
    setShowDraftBanner(false);
    setDraftData(null);
  };


  function getEspesores(tipo: string) {
    if (!config || !tipo) return [];
    const normalizedTipo = tipo.trim().toLowerCase();
    return Array.from(new Set(
      config.vidrios
        .filter(v => v.tipo.trim().toLowerCase() === normalizedTipo)
        .map(v => v.espesor)
    )).sort((a, b) => a - b);
  }

  function getPrecioVidrio(tipo: string, espesor: number) {
    if (!config || !tipo) return 0;
    const normalizedTipo = tipo.trim().toLowerCase();
    return config.vidrios.find(v => v.tipo.trim().toLowerCase() === normalizedTipo && v.espesor === espesor)?.precio || 0;
  }

  function updateItem(id: string, field: keyof TermopanelItem | string, value: any) {
    setItems(prev => prev.map(item => {
      if (item.id !== id) return item

      let updatedItem = { ...item }

      // Manejo de objetos anidados (cristal1.tipo, etc)
    if (typeof field === 'string' && field.includes('.')) {
      const [parent, child] = field.split('.')
        // @ts-ignore
        updatedItem = {
          ...item,
          // @ts-ignore
          [parent]: { ...item[parent], [child]: value }
        }

        // Si cambia el tipo, resetear espesor al primero disponible si el actual no existe
        if (child === 'tipo') {
          // @ts-ignore
          const nuevoTipo = value
          // @ts-ignore
          const espesores = getEspesores(nuevoTipo)
          // @ts-ignore
          if (!espesores.includes(updatedItem[parent].espesor)) {
            // @ts-ignore
            updatedItem[parent].espesor = espesores[0]
          }
        }

      } else {
        // @ts-ignore
        updatedItem[field] = value
      }

      if (field === 'precioUnitario') {
        updatedItem.esPrecioManual = true
      } else {
        // Al modificar cualquier otra propiedad, se desactiva el precio manual y se recalcula
        updatedItem.esPrecioManual = false

        // Calcular precio sugerido con la fórmula completa del Excel
        const p1 = getPrecioVidrio(updatedItem.cristal1.tipo, updatedItem.cristal1.espesor)
        const p2 = getPrecioVidrio(updatedItem.cristal2.tipo, updatedItem.cristal2.espesor)
        // Usar siempre PRECIOS_SEPARADORES_DEFAULT como fallback garantizado
        const seps = config?.preciosSeparadores?.length
          ? config.preciosSeparadores
          : PRECIOS_SEPARADORES_DEFAULT
        const precioSep = getPrecioSeparadorPorMl(
          seps,
          updatedItem.separador.color,
          updatedItem.separador.espesor
        )

        updatedItem.precioUnitario = calcularPrecioUnitario(
          updatedItem,
          p1,
          p2,
          precioSep,
          config?.parametrosCalculo
        )
      }

      return updatedItem
    }))
  }

  function addItem() {
    const defaultTipo = "Incoloro"
    const defaultEspesor = 4

    let nextNum = 1;
    const numbers = items
      .map(item => {
        const match = (item.label || '').match(/^V(\d+)$/i);
        return match ? parseInt(match[1], 10) : null;
      })
      .filter((n): n is number => n !== null);
    if (numbers.length > 0) {
      nextNum = Math.max(...numbers) + 1;
    } else {
      nextNum = items.length + 1;
    }
    const defaultLabel = `V${nextNum}`;

    const newItem: TermopanelItem = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15),
      label: defaultLabel,
      cantidad: 1,
      ancho: 0,
      alto: 0,
      cristal1: { tipo: defaultTipo, espesor: defaultEspesor },
      cristal2: { tipo: defaultTipo, espesor: defaultEspesor },
      separador: { espesor: 10, color: "Mate" },
      pulido: false,
      micropersiana: false,
      palillaje: false,
      palillajeColor: "Blanco",
      palillajeHorizontales: 0,
      palillajeVerticales: 0,
      conForma: false,
      descuento: 0,
      precioUnitario: 0
    }
    setItems([...items, newItem])
  }

  function removeItem(id: string) {
    if (items.length === 1) return
    setItems(items.filter(i => i.id !== id))
  }

  const totalNeto = calcularTotal(items)
  const totalConIvaUI = totalNeto + Math.round(totalNeto * 0.19)
  const abonado = totalAbonado(abonos)
  const saldoPendiente = totalConIvaUI - abonado

  function updateAbono(id: string, field: keyof Abono, value: string | number) {
    setAbonos(prev => prev.map(a => (a.id === id ? { ...a, [field]: value } : a)))
  }
  const totalM2 = items.reduce((acc, item) => acc + ((item.ancho * item.alto) / 1000000) * item.cantidad, 0);

  const enviarACorte = () => {
    const validItems = items.filter(i => i.ancho > 0 && i.alto > 0);
    if (validItems.length === 0) {
      alert('Agrega al menos un termopanel con dimensiones para enviar a corte.');
      return;
    }

    const gruposMap = new Map<string, GrupoCorte>();

    validItems.forEach(item => {
      const label = item.label || item.id;

      const k1 = `${item.cristal1.tipo}_${item.cristal1.espesor}_1`;
      if (!gruposMap.has(k1)) {
        gruposMap.set(k1, { key: k1, tipo: item.cristal1.tipo, espesor: item.cristal1.espesor, cristalNum: 1, piezas: [], totalPiezas: 0 });
      }
      const g1 = gruposMap.get(k1)!;
      g1.piezas.push({ id: `${item.id}_c1`, label, w: item.ancho, h: item.alto, quantity: item.cantidad });
      g1.totalPiezas += item.cantidad;

      const k2 = `${item.cristal2.tipo}_${item.cristal2.espesor}_2`;
      if (!gruposMap.has(k2)) {
        gruposMap.set(k2, { key: k2, tipo: item.cristal2.tipo, espesor: item.cristal2.espesor, cristalNum: 2, piezas: [], totalPiezas: 0 });
      }
      const g2 = gruposMap.get(k2)!;
      g2.piezas.push({ id: `${item.id}_c2`, label, w: item.ancho, h: item.alto, quantity: item.cantidad });
      g2.totalPiezas += item.cantidad;
    });

    const payload: CorteImport = {
      clientName,
      obra,
      grupos: Array.from(gruposMap.values()),
      timestamp: Date.now(),
    };

    localStorage.setItem(CORTE_IMPORT_KEY, JSON.stringify(payload));
    router.push('/corte');
  };


  const refsFN = () => refsFueraDeNorma(items, (item, i) => item.label || `V${i + 1}`);

  const handleProcessQuote = async (isConfirm: boolean = false) => {
    if (!clientName) {
      alert("Por favor ingrese el nombre del cliente para procesar la cotización");
      return;
    }
    if (!confirmarFueraDeNorma(refsFN())) return;
    setIsSyncingOdoo(true);
    try {
      let odooRes: { exito: boolean; cotizacionId?: number; cotizacionName?: string; error?: string; id?: string };
      const isOdooId = editId && /^\d+$/.test(editId);
      if (isOdooId) {
        odooRes = await actualizarCotizacionEnOdoo({
          orderId: parseInt(editId),
          clientId,
          clientName,
          clientRut,
          obra,
          fechaEntrega,
          items,
          totalNeto,
          isMonolitico: false,
          autoConfirm: isConfirm
        });
      } else if (esIdFirestore(editId)) {
        odooRes = { exito: false };
      } else {
        odooRes = await guardarCotizacionEnOdoo({
          clientId,
          clientName,
          clientRut,
          obra,
          fechaEntrega,
          budgetNumber: 0,
          items,
          totalNeto,
          autoConfirm: isConfirm
        });
      }

      // Odoo suspendido (sin sesión) o cotización que ya vive en Firebase: guardar en Firestore
      let enFirebase = false;
      if (esIdFirestore(editId) || (!odooRes.exito && esErrorSinSesion(odooRes.error))) {
        enFirebase = true;
        odooRes = await guardarCotizacionFirestore('presupuestos_termopaneles', {
          clientId,
          clientName,
          clientRut,
          obra,
          fechaEntrega,
          items,
          totalNeto,
          abonos: abonosValidos(abonos),
        }, { id: esIdFirestore(editId) ? editId : undefined, confirmada: isConfirm });
      }

      // Cotización guardada en Odoo: sus abonos van aparte en Firestore (abonos_odoo/{id})
      let avisoAbonos = '';
      if (odooRes.exito && !enFirebase) {
        const orderId = isOdooId ? parseInt(editId) : odooRes.cotizacionId;
        if (orderId && (abonosValidos(abonos).length > 0 || isOdooId)) {
          const r = await guardarAbonosOdoo(orderId, odooRes.cotizacionName, abonosValidos(abonos));
          if (!r.exito) avisoAbonos = `\n\n⚠️ Los abonos no se pudieron guardar: ${r.error}. Igual aparecerán en el PDF que se descarga ahora.`;
        }
      }

      if (odooRes.exito) {
        // Enlaza la cotización a su oportunidad del CRM (o actualiza la ya enlazada)
        const avisoCrm = await enlaceCrm.avisar({
          tipo: 'termopaneles', ruta: '/',
          referencia: enFirebase ? odooRes.id : (isOdooId ? editId : odooRes.cotizacionId),
          numero: odooRes.cotizacionName, total: totalNeto, confirmada: isConfirm,
        });
        if (avisoCrm) alert(avisoCrm);
        if (avisoAbonos) alert(avisoAbonos.trim());
        if (enFirebase) {
          alert(`✅ Cotización ${odooRes.cotizacionName} guardada en Firebase (Odoo está suspendido). A continuación se descargará${isConfirm ? 'n los PDFs' : ' el Presupuesto PDF'}.`);
        } else if (isOdooId) {
          if (isConfirm) {
            alert(`✅ ¡Listo! Cotización ${odooRes.cotizacionName} confirmada en Odoo con sus órdenes de fabricación. A continuación se descargarán los PDFs.`);
          } else {
            alert(`✅ ¡Listo! Cotización ${odooRes.cotizacionName} actualizada como borrador en Odoo. A continuación se descargará el Presupuesto PDF.`);
          }
        } else {
          if (isConfirm) {
            alert(`✅ ¡Listo! Orden de venta ${odooRes.cotizacionName} confirmada en Odoo con sus órdenes de fabricación. A continuación se descargarán los PDFs.`);
          } else {
            alert(`✅ ¡Listo! Cotización ${odooRes.cotizacionName} guardada como borrador en Odoo. A continuación se descargará el Presupuesto PDF.`);
          }
        }
        
        const finalBudgetName = odooRes.cotizacionName || 'Borrador';
        setBudgetName(finalBudgetName);

        // Generar PDFs
        if (isConfirm) {
          await handleExportPDF(finalBudgetName);
          await handleExportWorkOrders(finalBudgetName);
        } else {
          await handleExportPDF(finalBudgetName);
        }

        // Limpiar formulario para la siguiente cotización
        localStorage.removeItem('termopanel_cotizacion_draft');
        setClientName('');
        setClientRut('');
        setObra('');
        setFechaEntrega('');
        setBudgetName('Borrador');
        setAbonos([]);
        setItems([
          {
            id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15),
            label: "V1",
            cantidad: 1,
            ancho: 0,
            alto: 0,
            cristal1: { tipo: "Incoloro", espesor: 4 },
            cristal2: { tipo: "Incoloro", espesor: 4 },
            separador: { espesor: 10, color: "Mate" },
            pulido: false,
            micropersiana: false,
            palillaje: false,
            palillajeColor: "Blanco",
            palillajeHorizontales: 0,
            palillajeVerticales: 0,
            conForma: false,
            descuento: 0,
            precioUnitario: 0
          }
        ]);

        if (isOdooId || esIdFirestore(editId)) {
          router.push('/cotizaciones');
        }
      } else {
        alert(`Error desde ${enFirebase ? 'Firebase' : 'Odoo'}: ${odooRes.error}`);
      }
    } catch (error) {
      console.error(error);
      alert("Error de conexión con el servidor");
    } finally {
      setIsSyncingOdoo(false);
    }
  };

  const handleExportPDF = async (overrideName?: string) => {
    const finalName = overrideName || budgetName;
    const doc = new jsPDF();

    try {
      const res = await fetch('/logo.png');
      const blob = await res.blob();
      const logoBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      doc.addImage(logoBase64, 'PNG', 14, 10, 22, 22);
    } catch (e) {
      console.error("Error al cargar el logo en el PDF", e);
    }

    // Encabezado
    doc.setFontSize(18);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(0, 0, 0);
    doc.text("Presupuesto Termopaneles", 105, 20, { align: "center" });

    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(100, 100, 100);
    doc.text(`N° ${finalName}`, 196, 13, { align: "right" });
    doc.text(`Fecha: ${new Date().toLocaleDateString()}`, 196, 20, { align: "right" });
    doc.setTextColor(0, 0, 0);

    // Información del Cliente
    doc.setFontSize(10);
    let currentY = 35;
    doc.text(`Cliente: ${clientName}`, 14, currentY);
    if (clientRut.trim()) {
      currentY += 7;
      doc.text(`RUT: ${clientRut.trim()}`, 14, currentY);
    }
    if (obra.trim()) {
      currentY += 7;
      doc.text(`Obra: ${obra.trim()}`, 14, currentY);
    }
    if (fechaEntrega.trim()) {
      currentY += 7;
      let formattedFechaEntrega = fechaEntrega;
      if (/^\d{4}-\d{2}-\d{2}$/.test(fechaEntrega)) {
        const [year, month, day] = fechaEntrega.split('-');
        formattedFechaEntrega = `${day}/${month}/${year}`;
      }
      doc.text(`Fecha de Entrega: ${formattedFechaEntrega}`, 14, currentY);
    }
    currentY += 7;
    const totalM2 = items.reduce((acc, item) => acc + ((item.ancho * item.alto) / 1000000) * item.cantidad, 0);
    const totalUnidades = items.reduce((acc, item) => acc + item.cantidad, 0);
    doc.text(`Total Termopaneles: ${totalUnidades}`, 14, currentY);
    currentY += 7;
    doc.text(`Total Metros Cuadrados: ${totalM2.toFixed(2)} m²`, 14, currentY);

    // Encabezado de Tabla
    let yPos = currentY + 14;
    doc.setFillColor(240, 240, 240);
    doc.rect(14, yPos - 5, 182, 8, 'F');
    doc.setFont("helvetica", "bold");
    doc.text("Ref", 16, yPos);
    doc.text("Cant.", 43, yPos);
    doc.text("Dim. (mm)", 57, yPos);
    doc.text("Configuración", 84, yPos);
    doc.text("Unitario", 152, yPos);
    doc.text("Total", 176, yPos);
    doc.setFont("helvetica", "normal");

    yPos += 10;

    items.forEach((item, index) => {
      const calculo = calcularItem(item);
      const labelVal = item.label || `V${index + 1}`;
      const splitLabel = doc.splitTextToSize(labelVal, 25);
      let configDesc = `C1: ${item.cristal1.tipo} ${item.cristal1.espesor}mm | C2: ${item.cristal2.tipo} ${item.cristal2.espesor}mm | Sep: ${item.separador.espesor}mm ${item.separador.color}`;
      const extrasList: string[] = [];
      if (item.pulido) extrasList.push("Pulido");
      if (item.micropersiana) extrasList.push("Micropersiana");
      if (item.palillaje) {
        extrasList.push(`Palillaje (${item.palillajeColor || 'Blanco'}, ${item.palillajeHorizontales || 0} horizontales y ${item.palillajeVerticales || 0} verticales)`);
      }
      if (item.conForma) extrasList.push("Con Forma");
      if (item.descuento && item.descuento > 0) extrasList.push(`Descuento: ${item.descuento}%`);
      if (extrasList.length > 0) {
        configDesc += ` | Extras: ${extrasList.join(", ")}`;
      }
      const splitConfig = doc.splitTextToSize(configDesc, 66);

      const lineCount = Math.max(splitLabel.length, splitConfig.length);

      // Verificar salto de página
      if (yPos + (lineCount * 5) > 275) {
        doc.addPage();
        yPos = 20;
      }

      doc.text(splitLabel, 16, yPos);
      doc.text(item.cantidad.toString(), 43, yPos);
      doc.text(`${item.ancho} x ${item.alto}`, 57, yPos);
      doc.text(splitConfig, 84, yPos);
      doc.text(`$${item.precioUnitario.toLocaleString('es-CL')}`, 152, yPos);
      doc.text(`$${calculo.totalLinea.toLocaleString('es-CL')}`, 176, yPos);

      yPos += (lineCount * 5) + 5;
    });

    // Total
    doc.line(14, yPos, 196, yPos);
    yPos += 10;

    const iva = Math.round(totalNeto * 0.19);
    const totalConIva = totalNeto + iva;

    doc.setFont("helvetica", "bold");
    doc.text(`Total Neto: $${totalNeto.toLocaleString('es-CL')}`, 140, yPos);
    yPos += 6;
    doc.text(`IVA (19%): $${iva.toLocaleString('es-CL')}`, 140, yPos);
    yPos += 6;
    doc.setFontSize(11);
    doc.text(`Total: $${totalConIva.toLocaleString('es-CL')}`, 140, yPos);

    yPos = dibujarAbonosPDF(doc, abonos, totalConIva, yPos);



    // Verificar si hay espacio suficiente para las notas y firmas en la página actual (necesitamos al menos 70mm libres)
    if (yPos > 200) {
      doc.addPage();
      yPos = 20;
    }

    yPos += 15;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text("NOTAS:", 14, yPos);
    
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(80, 80, 80);

    const notas = [
      "Este presupuesto tiene una validez de 10 días. Cualquier cambio generará otro presupuesto.",
      "Estos valores quedan sujetos a cualquier cambio en el mercado.",
      "Plazo de entrega a contar de 48 horas para Termopaneles, una vez recibida Orden de Compra.",
      "PROWINDOWS LTDA. no responde por los daños de quiebres, rayaduras o picaduras en los cristales aportados por los clientes para recibir servicio de maquila, siendo de responsabilidad del cliente su reposición.",
      "Esperando este Presupuesto sea de su agrado le saluda atentamente:",
      "Una vez emitida la factura, el cliente tiene 24 horas para objetarla, de lo contrario esta se dará por aceptada."
    ];

    notas.forEach((nota) => {
      yPos += 5.5;
      const splitNota = doc.splitTextToSize(nota, 182);
      doc.text(splitNota, 14, yPos);
      yPos += (splitNota.length - 1) * 4.5;
    });

    // Firmas y Modalidad de Pago
    yPos += 20;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(0, 0, 0);

    // Firma de aceptación del Cliente
    doc.text("Firma de aceptación del Cliente: ___________________________", 14, yPos);

    // Modalidad de Pago
    doc.text("Modalidad de Pago: __________________", 120, yPos);

    const sanitizedClientName = clientName ? clientName.trim().replace(/[^a-zA-Z0-9_-]/g, '_') : 'Sin_Cliente';
    doc.save(`Cotizacion_${finalName}_${sanitizedClientName}.pdf`);
  };

  const handleExportWorkOrders = async (overrideName?: string) => {
    const finalName = overrideName || budgetName;
    if (items.length === 0) return;
    const pdf = new jsPDF();
    const totalM2 = items.reduce((acc, item) => acc + ((item.ancho * item.alto) / 1000000) * item.cantidad, 0);
    const totalUnidades = items.reduce((acc, item) => acc + item.cantidad, 0);

    // Cargar logo
    let logoBase64: string | null = null;
    try {
      const res = await fetch('/logo.png');
      const blob = await res.blob();
      logoBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch (e) {
      console.error("Error al cargar el logo en el PDF", e);
    }

    // ======================================================
    // PÁGINA 1: TALLER CORTE VIDRIO
    // ======================================================
    if (logoBase64) pdf.addImage(logoBase64, 'PNG', 14, 10, 18, 18);

    pdf.setFontSize(18);
    pdf.setFont("helvetica", "bold");
    pdf.setTextColor(0, 0, 0);
    pdf.text("ORDEN DE TRABAJO", 105, 20, { align: "center" });
    pdf.setFontSize(13);
    pdf.setTextColor(80, 80, 80);
    pdf.text("Taller Corte Vidrio", 105, 28, { align: "center" });
    pdf.setTextColor(0, 0, 0);

    pdf.setFontSize(9);
    pdf.setFont("helvetica", "normal");
    pdf.setTextColor(100, 100, 100);
    pdf.text(`Ref: ${finalName}`, 196, 13, { align: "right" });
    pdf.text(`Fecha: ${new Date().toLocaleDateString('es-CL')}`, 196, 20, { align: "right" });
    pdf.text(`Cliente: ${clientName}`, 196, 27, { align: "right" });
    let topHeaderOffset = 38;
    let rightY = 27;
    if (clientRut.trim()) {
      pdf.text(`RUT: ${clientRut.trim()}`, 196, 34, { align: "right" });
      rightY = 34;
      topHeaderOffset = 44;
    }
    if (obra.trim()) {
      pdf.text(`Obra: ${obra.trim()}`, 196, rightY + 7, { align: "right" });
      rightY += 7;
      topHeaderOffset = rightY + 10;
    }
    if (fechaEntrega.trim()) {
      let formattedFechaEntrega = fechaEntrega;
      if (/^\d{4}-\d{2}-\d{2}$/.test(fechaEntrega)) {
        const [year, month, day] = fechaEntrega.split('-');
        formattedFechaEntrega = `${day}/${month}/${year}`;
      }
      pdf.text(`F. Entrega: ${formattedFechaEntrega}`, 196, rightY + 7, { align: "right" });
      topHeaderOffset = rightY + 13;
    }
    pdf.setTextColor(0, 0, 0);

    // Línea separadora
    pdf.setDrawColor(200, 200, 200);
    pdf.line(14, topHeaderOffset, 196, topHeaderOffset);

    // Encabezado tabla Corte Vidrio
    let yPos = topHeaderOffset + 10;
    pdf.setFillColor(51, 65, 85); // slate-700
    pdf.rect(14, yPos - 6, 182, 9, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(9);
    pdf.text("Ref", 17, yPos);
    pdf.text("Ancho (mm)", 36, yPos);
    pdf.text("Alto (mm)", 58, yPos);
    pdf.text("Cant.", 77, yPos);
    pdf.text("Cristal 1", 89, yPos);
    pdf.text("Cant.", 138, yPos);
    pdf.text("Cristal 2", 150, yPos);
    pdf.setTextColor(0, 0, 0);
    pdf.setFont("helvetica", "normal");

    yPos += 8;

    items.forEach((item, index) => {
      const labelVal = item.label || `V${index + 1}`;
      const splitLabel = pdf.splitTextToSize(labelVal, 28);
      
      const rowHeight = Math.max(8, (splitLabel.length * 4) + 4);

      if (yPos + rowHeight > 275) {
        pdf.addPage();
        yPos = 20;
        // Repetir encabezado
        pdf.setFillColor(51, 65, 85);
        pdf.rect(14, yPos - 6, 182, 9, 'F');
        pdf.setTextColor(255, 255, 255);
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(9);
        pdf.text("Ref", 17, yPos);
        pdf.text("Ancho (mm)", 36, yPos);
        pdf.text("Alto (mm)", 58, yPos);
        pdf.text("Cant.", 77, yPos);
        pdf.text("Cristal 1", 89, yPos);
        pdf.text("Cant.", 138, yPos);
        pdf.text("Cristal 2", 150, yPos);
        pdf.setTextColor(0, 0, 0);
        pdf.setFont("helvetica", "normal");
        yPos += 8;
      }

      // Fila alternada
      if (index % 2 === 0) {
        pdf.setFillColor(248, 250, 252); // slate-50
        pdf.rect(14, yPos - 5, 182, rowHeight, 'F');
      }

      pdf.setFontSize(9);
      pdf.text(splitLabel, 17, yPos);
      pdf.setFont("helvetica", "bold");
      pdf.text(`${item.ancho}`, 36, yPos);
      pdf.text(`${item.alto}`, 58, yPos);
      pdf.setFont("helvetica", "normal");
      pdf.text(`${item.cantidad}`, 79, yPos);
      pdf.text(`${item.cristal1.tipo} ${item.cristal1.espesor}mm`, 89, yPos);
      pdf.text(`${item.cantidad}`, 140, yPos);
      pdf.text(`${item.cristal2.tipo} ${item.cristal2.espesor}mm`, 150, yPos);

      yPos += rowHeight;
    });

    // Línea de cierre
    pdf.setDrawColor(200, 200, 200);
    pdf.line(14, yPos, 196, yPos);

    yPos += 8;
    pdf.setFontSize(10);
    pdf.setFont("helvetica", "bold");
    pdf.setTextColor(0, 0, 0);
    pdf.text(`Total termopaneles: ${totalUnidades}   |   Total a cortar: ${totalM2.toFixed(2)} m²`, 14, yPos);

    // Nota al pie
    yPos += 8;
    pdf.setFontSize(8);
    pdf.setFont("helvetica", "normal");
    pdf.setTextColor(120, 120, 120);
    pdf.text("* Las medidas de los cristales corresponden al termopanel completo. Ajustar descuentos según separador.", 14, yPos);


    // ======================================================
    // PÁGINA 2: TALLER TERMOPANELES
    // ======================================================
    pdf.addPage();

    if (logoBase64) pdf.addImage(logoBase64, 'PNG', 14, 10, 18, 18);

    pdf.setFontSize(18);
    pdf.setFont("helvetica", "bold");
    pdf.setTextColor(0, 0, 0);
    pdf.text("ORDEN DE TRABAJO", 105, 20, { align: "center" });
    pdf.setFontSize(13);
    pdf.setTextColor(80, 80, 80);
    pdf.text("Taller Termopaneles", 105, 28, { align: "center" });
    pdf.setTextColor(0, 0, 0);

    pdf.setFontSize(9);
    pdf.setFont("helvetica", "normal");
    pdf.setTextColor(100, 100, 100);
    pdf.text(`Ref: ${finalName}`, 196, 13, { align: "right" });
    pdf.text(`Fecha: ${new Date().toLocaleDateString('es-CL')}`, 196, 20, { align: "right" });
    pdf.text(`Cliente: ${clientName}`, 196, 27, { align: "right" });
    let rightYArmado = 27;
    if (clientRut.trim()) {
      pdf.text(`RUT: ${clientRut.trim()}`, 196, 34, { align: "right" });
      rightYArmado = 34;
      topHeaderOffset = 44;
    }
    if (obra.trim()) {
      pdf.text(`Obra: ${obra.trim()}`, 196, rightYArmado + 7, { align: "right" });
      rightYArmado += 7;
      topHeaderOffset = rightYArmado + 10;
    }
    if (fechaEntrega.trim()) {
      let formattedFechaEntrega = fechaEntrega;
      if (/^\d{4}-\d{2}-\d{2}$/.test(fechaEntrega)) {
        const [year, month, day] = fechaEntrega.split('-');
        formattedFechaEntrega = `${day}/${month}/${year}`;
      }
      pdf.text(`F. Entrega: ${formattedFechaEntrega}`, 196, rightYArmado + 7, { align: "right" });
      topHeaderOffset = rightYArmado + 13;
    }
    pdf.setTextColor(0, 0, 0);

    // Línea separadora
    pdf.setDrawColor(200, 200, 200);
    pdf.line(14, topHeaderOffset, 196, topHeaderOffset);

    // Encabezado tabla Termopaneles
    yPos = topHeaderOffset + 10;
    pdf.setFillColor(15, 118, 110); // teal-700
    pdf.rect(14, yPos - 6, 182, 9, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(9);
    pdf.text("Ref", 17, yPos);
    pdf.text("Cant.", 47, yPos);
    pdf.text("Ancho", 58, yPos);
    pdf.text("Alto", 73, yPos);
    pdf.text("Cristal 1", 88, yPos);
    pdf.text("Cristal 2", 121, yPos);
    pdf.text("Sep. (mm)", 154, yPos);
    pdf.text("Color Sep.", 175, yPos);
    pdf.setTextColor(0, 0, 0);
    pdf.setFont("helvetica", "normal");

    yPos += 8;

    items.forEach((item, index) => {
      const labelVal = item.label || `V${index + 1}`;
      const splitLabel = pdf.splitTextToSize(labelVal, 28);
      
      const palillaje = palillajeDeItem(item);
      const rowHeight = Math.max(8, (splitLabel.length * 4) + 4, palillaje ? 8 + ALTO_LINEA_PALILLAJE : 0);

      if (yPos + rowHeight > 275) {
        pdf.addPage();
        yPos = 20;
        // Repetir encabezado
        pdf.setFillColor(15, 118, 110);
        pdf.rect(14, yPos - 6, 182, 9, 'F');
        pdf.setTextColor(255, 255, 255);
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(9);
        pdf.text("Ref", 17, yPos);
        pdf.text("Cant.", 47, yPos);
        pdf.text("Ancho", 58, yPos);
        pdf.text("Alto", 73, yPos);
        pdf.text("Cristal 1", 88, yPos);
        pdf.text("Cristal 2", 121, yPos);
        pdf.text("Sep. (mm)", 154, yPos);
        pdf.text("Color Sep.", 175, yPos);
        pdf.setTextColor(0, 0, 0);
        pdf.setFont("helvetica", "normal");
        yPos += 8;
      }

      // Fila alternada
      if (index % 2 === 0) {
        pdf.setFillColor(240, 253, 250); // teal-50
        pdf.rect(14, yPos - 5, 182, rowHeight, 'F');
      }

      pdf.setFontSize(9);
      pdf.text(splitLabel, 17, yPos);
      pdf.text(`${item.cantidad}`, 47, yPos);
      pdf.setFont("helvetica", "bold");
      pdf.text(`${item.ancho}`, 58, yPos);
      pdf.text(`${item.alto}`, 73, yPos);
      pdf.setFont("helvetica", "normal");
      pdf.text(`${item.cristal1.tipo} ${item.cristal1.espesor}mm`, 88, yPos);
      pdf.text(`${item.cristal2.tipo} ${item.cristal2.espesor}mm`, 121, yPos);
      pdf.setFont("helvetica", "bold");
      pdf.text(`${item.separador.espesor}`, 154, yPos);
      pdf.text(`${item.separador.color}`, 175, yPos);
      pdf.setFont("helvetica", "normal");
      if (palillaje) dibujarPalillaje(pdf, palillaje, 47, yPos + 4.5);

      yPos += rowHeight;
    });

    // Línea de cierre
    pdf.setDrawColor(200, 200, 200);
    pdf.line(14, yPos, 196, yPos);

    yPos += 8;
    pdf.setFontSize(10);
    pdf.setFont("helvetica", "bold");
    pdf.setTextColor(0, 0, 0);
    pdf.text(`Total termopaneles: ${totalUnidades}   |   Total a armar: ${totalM2.toFixed(2)} m²${piePalillaje(items.map(i => ({ cantidad: i.cantidad, palillaje: palillajeDeItem(i) })))}`, 14, yPos);

    const sanitizedClientName = clientName ? clientName.trim().replace(/[^a-zA-Z0-9_-]/g, '_') : 'Sin_Cliente';
    pdf.save(`Ordenes_Trabajo_${finalName}_${sanitizedClientName}.pdf`);
  };

  if (isLoadingConfig) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50">
        <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="p-4 pb-24 bg-slate-50 min-h-screen font-sans">
      <header className="flex flex-col sm:flex-row justify-between items-center mb-6 gap-4 bg-white p-4 rounded-xl shadow-sm border border-slate-200">
        <div className="flex items-center gap-4">
          <img src="/logo.png" alt="ProWindows Logo" className="h-10 sm:h-12 object-contain" />
          <div className="hidden sm:block border-l-2 border-slate-200 pl-4">
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider">Cotizador Estandar</h2>
            <div className="flex items-center gap-1.5 text-slate-500 text-xs mt-1">
              <span>Presupuesto N°</span>
              <div className="px-2 py-0.5 bg-slate-50 border border-slate-200 rounded text-slate-700 font-bold min-w-[4rem] text-center">
                {budgetName}
              </div>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <button
            onClick={() => handleProcessQuote(false)}
            className={`flex items-center gap-2 text-white px-4 py-2 rounded-xl text-sm font-semibold shadow-md hover:shadow-lg transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none transform active:scale-95 ${
              editId && /^\d+$/.test(editId)
                ? 'bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700'
                : 'bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700'
            }`}
            disabled={isSyncingOdoo || items.length === 0}
            title="Guardar la cotización en Odoo y generar PDF del Presupuesto"
          >
            <Cloud size={16} className={isSyncingOdoo ? 'animate-spin' : ''} />
            {isSyncingOdoo && editId ? 'Actualizando...' : (isSyncingOdoo ? 'Guardando...' : (editId ? 'Actualizar Cotización / PDF' : 'Guardar Cotización / Presupuesto PDF'))}
          </button>
        </div>
      </header>

      <BannerCrm oportunidadId={enlaceCrm.oportunidadId} onQuitar={enlaceCrm.quitar} />
      {showDraftBanner && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 shadow-sm animate-fade-in">
          <div className="flex gap-2.5">
            <span className="text-amber-500 font-bold text-lg">⚠️</span>
            <div>
              <h3 className="font-semibold text-amber-800 text-sm">Se encontró una cotización sin guardar</h3>
              <p className="text-xs text-amber-700 mt-0.5">Guardada automáticamente el {draftTime}. ¿Deseas recuperarla?</p>
            </div>
          </div>
          <div className="flex gap-2 shrink-0">
            <button
              onClick={handleRestoreDraft}
              className="bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors shadow-sm"
            >
              Recuperar Borrador
            </button>
            <button
              onClick={handleDiscardDraft}
              className="bg-transparent hover:bg-amber-100 text-amber-800 border border-amber-300 text-xs font-medium px-3 py-1.5 rounded-lg transition-colors"
            >
              Descartar
            </button>
          </div>
        </div>
      )}

      {/* Sección de Información del Cliente */}
      <div className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-600 mb-1">Nombre Cliente</label>
            <ClientSelector
              value={clientName}
              clientId={clientId}
              clientVat={clientRut}
              onChange={(name, id, vat) => {
                setClientName(name);
                setClientId(id);
                if (vat !== undefined) setClientRut(vat);
              }}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-600 mb-1">RUT Cliente</label>
            <input
              type="text"
              value={clientRut}
              onChange={(e) => setClientRut(e.target.value)}
              placeholder="Ej: 12.345.678-9"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-800"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-600 mb-1">Obra (Opcional)</label>
            <input
              type="text"
              value={obra}
              onChange={(e) => setObra(e.target.value)}
              placeholder="Nombre de la obra, dirección, etc."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-800"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-600 mb-1">Fecha de Entrega (Opcional)</label>
            <input
              type="text"
              value={fechaEntrega}
              onChange={(e) => setFechaEntrega(e.target.value)}
              placeholder="Ej: 15 días hábiles, 10/12/2026, etc."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-800"
            />
          </div>
        </div>
      </div>

      <div className="overflow-x-auto bg-white rounded-xl shadow-sm border border-slate-200">
        <table className="min-w-full text-xs sm:text-sm">
          <thead className="bg-slate-100 text-slate-700 uppercase font-bold text-[11px] tracking-wider">
            <tr>
              <th
                className="p-3 text-center border-r border-slate-200 w-32 cursor-pointer hover:bg-slate-200 transition-colors select-none group"
                onClick={handleSortByLabel}
                title="Ordenar por Ref / Posición"
              >
                <div className="flex items-center justify-center gap-1">
                  <span>Ref / Posición</span>
                  {sortOrder === 'asc' && <ArrowUp size={12} className="text-[#7a5973] flex-shrink-0" />}
                  {sortOrder === 'desc' && <ArrowDown size={12} className="text-[#7a5973] flex-shrink-0" />}
                  {!sortOrder && <ArrowUpDown size={12} className="text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" />}
                </div>
              </th>
              <th className="p-3 text-center border-r border-slate-200 w-16">Cant.</th>
              <th className="p-3 text-center border-r border-slate-200 bg-blue-50/50" colSpan={2}>Dimensiones (mm)</th>
              <th className="p-3 text-center border-r border-slate-200 bg-amber-50/50" colSpan={2}>Cristal 1</th>
              <th className="p-3 text-center border-r border-slate-200 bg-amber-50/50" colSpan={2}>Cristal 2</th>
              <th className="p-3 text-center border-r border-slate-200 bg-gray-50/50" colSpan={2}>Separador</th>
              <th className="p-3 text-center border-r border-slate-200 w-24">Extras</th>
              <th className="p-3 text-center border-r border-slate-200 w-20">Desc. (%)</th>
              <th className="p-3 text-center border-r border-slate-200 w-28">P. Unit (V)</th>
              <th className="p-3 text-center border-r border-slate-200 w-28">Total</th>
              <th className="p-3 text-center border-r border-slate-200 w-14" title="Espesor mínimo: (m² × 0,65) + 2,5 mm">Norma</th>
              <th className="p-3 text-center w-10"></th>
            </tr>
            <tr className="text-[10px] text-slate-500 bg-slate-50">
              <th className="border-r border-slate-200"></th>
              <th className="border-r border-slate-200"></th>
              <th className="p-1 border-r border-t border-slate-200 text-center font-semibold">Ancho</th>
              <th className="p-1 border-r border-t border-slate-200 text-center font-semibold">Alto</th>
              <th className="p-1 border-r border-t border-slate-200 text-center font-semibold text-amber-700">Tipo</th>
              <th className="p-1 border-r border-t border-slate-200 text-center font-semibold text-amber-700">mm</th>
              <th className="p-1 border-r border-t border-slate-200 text-center font-semibold text-amber-700">Tipo</th>
              <th className="p-1 border-r border-t border-slate-200 text-center font-semibold text-amber-700">mm</th>
              <th className="p-1 border-r border-t border-slate-200 text-center font-semibold">mm</th>
              <th className="p-1 border-r border-t border-slate-200 text-center font-semibold">Color</th>
              <th className="p-1 border-r border-t border-slate-200 text-center font-semibold">Pu/M/P</th>
              <th className="p-1 border-r border-t border-slate-200 text-center font-semibold">%</th>
              <th className="border-r border-slate-200 text-center font-semibold">($)</th>
              <th className="border-r border-slate-200 text-center font-semibold">($)</th>
              <th className="border-r border-slate-200"></th>
              <th></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((item, index) => {
              const calculo = calcularItem(item)
              const fueraDeNorma = estaFueraDeNorma(item)

              return (
                <tr key={item.id} className={`transition-colors group ${fueraDeNorma ? 'bg-red-50 hover:bg-red-100/70' : 'hover:bg-slate-50'}`}>
                  <td className="p-1 border-r border-slate-100">
                    <input
                      type="text"
                      value={item.label !== undefined ? item.label : `V${index + 1}`}
                      onChange={e => updateItem(item.id, 'label', e.target.value)}
                      className="w-full text-center bg-transparent focus:bg-white focus:ring-1 focus:ring-blue-500 rounded px-1 outline-none font-medium text-slate-700 placeholder-slate-400"
                      placeholder={`V${index + 1}`}
                    />
                  </td>

                  {/* Cantidad */}
                  <td className="p-1 border-r border-slate-100">
                    <input
                      type="number" inputMode="numeric" min="1"
                      value={item.cantidad}
                      onChange={e => updateItem(item.id, 'cantidad', parseInt(e.target.value) || 0)}
                      className="w-full text-center bg-transparent focus:bg-white focus:ring-1 focus:ring-blue-500 rounded px-1 outline-none font-medium text-slate-700"
                    />
                  </td>

                  {/* Ancho */}
                  <td className="p-1 border-r border-slate-100">
                    <input
                      type="text" inputMode="numeric" pattern="[0-9]*" value={item.ancho === 0 ? "" : item.ancho}
                      onChange={e => updateItem(item.id, 'ancho', parseInt(e.target.value) || 0)}
                      className="w-full min-w-[70px] appearance-none text-center bg-transparent focus:bg-white focus:ring-1 focus:ring-blue-500 rounded px-1 py-1 outline-none text-slate-800 font-bold text-sm"
                    />
                  </td>
                  {/* Alto */}
                  <td className="p-1 border-r border-slate-100">
                    <input
                      type="text" inputMode="numeric" pattern="[0-9]*" value={item.alto === 0 ? "" : item.alto}
                      onChange={e => updateItem(item.id, 'alto', parseInt(e.target.value) || 0)}
                      className="w-full min-w-[70px] appearance-none text-center bg-transparent focus:bg-white focus:ring-1 focus:ring-blue-500 rounded px-1 py-1 outline-none text-slate-800 font-bold text-sm"
                    />
                  </td>

                  {/* Cristal 1 */}
                  <td className="p-1 border-r border-slate-100">
                    <select
                      value={item.cristal1.tipo}
                      onChange={e => updateItem(item.id, 'cristal1.tipo', e.target.value)}
                      className="w-full bg-transparent text-[11px] p-1 outline-none min-w-[80px] text-slate-700"
                    >
                      {tiposUnicos.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </td>
                  <td className="p-1 border-r border-slate-100">
                    <select
                      value={item.cristal1.espesor}
                      onChange={e => updateItem(item.id, 'cristal1.espesor', parseInt(e.target.value))}
                      className="w-full min-w-[56px] bg-transparent text-sm font-bold p-1 outline-none text-center text-slate-800"
                    >
                      {getEspesores(item.cristal1.tipo).map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </td>

                  {/* Cristal 2 */}
                  <td className="p-1 border-r border-slate-100">
                    <select
                      value={item.cristal2.tipo}
                      onChange={e => updateItem(item.id, 'cristal2.tipo', e.target.value)}
                      className="w-full bg-transparent text-[11px] p-1 outline-none min-w-[80px] text-slate-700"
                    >
                      {tiposUnicos.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </td>
                  <td className="p-1 border-r border-slate-100">
                    <select
                      value={item.cristal2.espesor}
                      onChange={e => updateItem(item.id, 'cristal2.espesor', parseInt(e.target.value))}
                      className="w-full min-w-[56px] bg-transparent text-sm font-bold p-1 outline-none text-center text-slate-800"
                    >
                      {getEspesores(item.cristal2.tipo).map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </td>

                  {/* Separador */}
                  <td className="p-1 border-r border-slate-100">
                    <select
                      value={item.separador.espesor}
                      onChange={e => updateItem(item.id, 'separador.espesor', parseInt(e.target.value))}
                      className="w-full min-w-[56px] bg-transparent text-sm font-bold p-1 outline-none text-center text-slate-800"
                    >
                      {config?.separadores.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </td>
                  <td className="p-1 border-r border-slate-100">
                    <select
                      value={item.separador.color}
                      onChange={e => updateItem(item.id, 'separador.color', e.target.value)}
                      className="w-full bg-transparent text-[11px] p-1 outline-none min-w-[60px] text-slate-700"
                    >
                      {config?.coloresSeparador.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </td>

                  {/* Extras (Condensados) */}
                  <td className="p-1 border-r border-slate-100 text-center">
                    <div className="flex justify-center gap-1.5 mb-1 flex-wrap">
                      <label title="Pulido" className="cursor-pointer text-xs flex items-center gap-0.5"><input type="checkbox" checked={item.pulido} onChange={e => updateItem(item.id, 'pulido', e.target.checked)} className="accent-teal-600" /> Pu</label>
                      <label title="Micropersiana" className="cursor-pointer text-xs flex items-center gap-0.5"><input type="checkbox" checked={item.micropersiana} onChange={e => updateItem(item.id, 'micropersiana', e.target.checked)} className="accent-teal-600" /> M</label>
                      <label title="Palillaje" className="cursor-pointer text-xs flex items-center gap-0.5"><input type="checkbox" checked={item.palillaje} onChange={e => updateItem(item.id, 'palillaje', e.target.checked)} className="accent-teal-600" /> P</label>
                    </div>
                    {item.palillaje && (
                      <div className="mt-1 flex flex-col gap-1 text-[10px] bg-slate-50 p-1.5 rounded border border-slate-200 text-left max-w-[110px] mx-auto shadow-sm">
                        <div className="flex justify-between items-center">
                          <span className="font-semibold text-slate-500">Color:</span>
                          <select
                            value={item.palillajeColor || 'Blanco'}
                            onChange={e => updateItem(item.id, 'palillajeColor', e.target.value)}
                            className="bg-white border border-slate-200 rounded px-1 py-0.5 text-[9px] text-slate-700 outline-none w-[60px]"
                          >
                            <option value="Blanco">Blanco</option>
                            <option value="Negro">Negro</option>
                            <option value="Marron">Marron</option>
                            <option value="Toffe">Toffe</option>
                          </select>
                        </div>
                        <div className="flex gap-2 justify-between">
                          <div className="flex items-center">
                            <span className="font-semibold text-slate-500 mr-0.5">H:</span>
                            <input
                              type="number" inputMode="numeric"
                              min="0"
                              value={item.palillajeHorizontales ?? 0}
                              onChange={e => updateItem(item.id, 'palillajeHorizontales', parseInt(e.target.value) || 0)}
                              className="bg-white border border-slate-200 rounded w-7 py-0.5 text-center text-[9px] text-slate-700 outline-none"
                            />
                          </div>
                          <div className="flex items-center">
                            <span className="font-semibold text-slate-500 mr-0.5">V:</span>
                            <input
                              type="number" inputMode="numeric"
                              min="0"
                              value={item.palillajeVerticales ?? 0}
                              onChange={e => updateItem(item.id, 'palillajeVerticales', parseInt(e.target.value) || 0)}
                              className="bg-white border border-slate-200 rounded w-7 py-0.5 text-center text-[9px] text-slate-700 outline-none"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </td>

                  {/* Descuento */}
                  <td className="p-1 border-r border-slate-100">
                    <input
                      type="number" inputMode="numeric"
                      value={item.descuento || ""}
                      onChange={e => updateItem(item.id, 'descuento', parseInt(e.target.value) || 0)}
                      className="w-full text-center bg-transparent focus:bg-white focus:ring-1 focus:ring-blue-500 rounded px-1 outline-none text-sm text-slate-700"
                      placeholder="0"
                    />
                  </td>

                  {/* Precio Unitario */}
                  <td className="p-1 border-r border-slate-100">
                    <input
                      type="number" inputMode="numeric"
                      value={item.precioUnitario}
                      onChange={e => updateItem(item.id, 'precioUnitario', parseInt(e.target.value) || 0)}
                      className="w-full text-right bg-transparent focus:bg-white focus:ring-1 focus:ring-blue-500 rounded px-1 outline-none font-mono text-sm text-slate-700"
                    />
                  </td>

                  {/* Total Línea */}
                  <td className="p-1 border-r border-slate-100 text-right bg-slate-50/50 font-mono text-sm text-slate-800 font-medium px-2">
                    ${calculo.totalLinea.toLocaleString()}
                  </td>

                  {/* Norma */}
                  <td className="p-1 border-r border-slate-100 text-center">
                    {fueraDeNorma && (
                      <span
                        className="inline-block bg-red-600 text-white text-[10px] font-bold rounded px-1.5 py-0.5"
                        title={`Fuera de norma: el cristal más grueso debe ser de al menos ${espesorMinimoNorma(item.ancho, item.alto).toFixed(2)} mm`}
                      >
                        FN
                      </span>
                    )}
                  </td>

                  {/* Eliminar */}
                  <td className="p-1 text-center">
                    <button
                      onClick={() => removeItem(item.id)}
                      className="text-red-500 bg-red-50 hover:bg-red-500 hover:text-white rounded transition-colors p-1"
                      title="Eliminar fila"
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>

                </tr>
              )
            })}
          </tbody>
          <tfoot className="bg-slate-50 font-bold border-t border-slate-200">
            <tr>
              <td colSpan={13} className="p-2 text-right text-slate-600 text-sm border-r border-slate-100">Total Neto:</td>
              <td className="p-2 text-right text-slate-900 font-mono text-base px-2">
                ${totalNeto.toLocaleString()}
              </td>
              <td className="border-r border-slate-100"></td>
              <td></td>
            </tr>
            <tr>
              <td colSpan={13} className="p-2 text-right text-slate-600 text-sm border-r border-slate-100">IVA (19%):</td>
              <td className="p-2 text-right text-slate-900 font-mono text-base px-2">
                ${Math.round(totalNeto * 0.19).toLocaleString()}
              </td>
              <td className="border-r border-slate-100"></td>
              <td></td>
            </tr>
            <tr className="bg-slate-100/50">
              <td colSpan={13} className="p-3 text-right text-slate-800 text-sm border-r border-slate-100">Total:</td>
              <td className="p-3 text-right text-teal-700 font-mono text-lg font-bold px-2">
                ${Math.round(totalNeto * 1.19).toLocaleString()}
              </td>
              <td className="border-r border-slate-100"></td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="mt-6 flex flex-col sm:flex-row justify-between items-center bg-white p-4 rounded-xl shadow-sm border border-slate-200 gap-4">
        <button
          onClick={addItem}
          className="bg-teal-600 hover:bg-teal-700 text-white px-5 py-2.5 rounded-lg shadow-sm flex items-center gap-2 transition-all hover:shadow-md text-sm font-medium"
        >
          <Plus size={18} /> Agregar Fila
        </button>
        <div className="flex flex-wrap gap-2 items-center">
          <button
            onClick={enviarACorte}
            className="flex items-center gap-2 bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-700 hover:to-teal-700 text-white px-3 py-2 rounded-lg text-sm font-medium shadow-sm hover:shadow-md transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none"
            disabled={items.length === 0}
            title="Enviar medidas de vidrios al optimizador de corte"
          >
            <Scissors size={16} />
            Planchas a Cortar
          </button>

          <button
            onClick={() => confirmarFueraDeNorma(refsFN()) && handleExportPDF()}
            className="flex items-center gap-2 bg-slate-50 hover:bg-slate-100 text-slate-700 px-3 py-2 rounded-lg text-sm font-medium transition-colors border border-slate-200"
            title="Descargar Presupuesto PDF localmente"
          >
            <Printer size={16} /> Presupuesto PDF
          </button>
          
          <button
            onClick={() => confirmarFueraDeNorma(refsFN()) && handleExportWorkOrders()}
            className="flex items-center gap-2 bg-slate-50 hover:bg-slate-100 text-slate-700 px-3 py-2 rounded-lg text-sm font-medium transition-colors border border-slate-200"
            title="Descargar Taller PDF localmente"
          >
            <Printer size={16} /> Taller PDF
          </button>
        </div>
      </div>

      {/* Abonos del cliente */}
      <div className="mt-6 bg-white p-5 rounded-xl shadow-sm border border-slate-200">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              <Wallet size={16} className="text-emerald-600" /> Abonos del cliente
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Quedan registrados en el Presupuesto PDF. Para actualizarlos, abre la cotización desde Cotizaciones, modifica los abonos y presiona &quot;Actualizar Cotización / PDF&quot;.
            </p>
          </div>
          <button
            onClick={() => setAbonos(prev => [...prev, nuevoAbono()])}
            className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded-lg text-sm font-medium shadow-sm transition-colors shrink-0"
          >
            <Plus size={16} /> Agregar Abono
          </button>
        </div>

        {abonos.length > 0 && (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="text-left font-semibold p-2 w-20">N°</th>
                  <th className="text-left font-semibold p-2">Fecha</th>
                  <th className="text-left font-semibold p-2">Medio de pago</th>
                  <th className="text-right font-semibold p-2">Monto ($)</th>
                  <th className="p-2 w-10"></th>
                </tr>
              </thead>
              <tbody>
                {abonos.map((a, i) => (
                  <tr key={a.id} className="border-t border-slate-100">
                    <td className="p-2 text-slate-600 font-medium">Abono {i + 1}</td>
                    <td className="p-2">
                      <input
                        type="date"
                        value={a.fecha}
                        onChange={(e) => updateAbono(a.id, 'fecha', e.target.value)}
                        className="px-2 py-1.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </td>
                    <td className="p-2">
                      <select
                        value={a.medio}
                        onChange={(e) => updateAbono(a.id, 'medio', e.target.value)}
                        className="px-2 py-1.5 border border-slate-300 rounded-lg text-sm text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      >
                        {(MEDIOS_PAGO.includes(a.medio) ? MEDIOS_PAGO : [...MEDIOS_PAGO, a.medio]).map(m => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2 text-right">
                      <input
                        type="number"
                        min={0}
                        value={a.monto || ''}
                        onChange={(e) => updateAbono(a.id, 'monto', Math.max(0, Math.round(Number(e.target.value) || 0)))}
                        placeholder="0"
                        className="w-36 px-2 py-1.5 border border-slate-300 rounded-lg text-sm text-right font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </td>
                    <td className="p-2 text-center">
                      <button
                        onClick={() => setAbonos(prev => prev.filter(x => x.id !== a.id))}
                        className="text-slate-400 hover:text-red-600 transition-colors"
                        title="Eliminar abono"
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-3 flex flex-wrap justify-end gap-6 border-t border-slate-100 pt-3 text-sm">
          <div className="text-right">
            <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Total (con IVA)</p>
            <p className="font-bold text-slate-800 font-mono">${totalConIvaUI.toLocaleString('es-CL')}</p>
          </div>
          <div className="text-right">
            <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Total abonado</p>
            <p className="font-bold text-emerald-700 font-mono">${abonado.toLocaleString('es-CL')}</p>
          </div>
          <div className="text-right">
            <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Saldo pendiente</p>
            <p className={`font-bold font-mono ${saldoPendiente > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
              ${Math.max(saldoPendiente, 0).toLocaleString('es-CL')}
            </p>
          </div>
        </div>
      </div>

      {/* Footer Fijo con Resumen de Metros Cuadrados */}
      <footer className="fixed bottom-0 left-0 right-0 bg-white/80 backdrop-blur-md border-t border-slate-200 shadow-[0_-8px_30px_rgb(0,0,0,0.04)] p-4 z-40">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row justify-between items-center gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-teal-50 text-teal-600 rounded-lg">
              <ClipboardList size={20} />
            </div>
            <div>
              <p className="text-xs text-slate-400 font-semibold uppercase tracking-wider">Metraje Total</p>
              <p className="text-sm sm:text-base font-bold text-slate-800">
                Total Metros Cuadrados: <span className="text-teal-600 font-mono">{totalM2.toFixed(2)} m²</span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-4 sm:gap-6">
            <div className="text-right hidden sm:block">
              <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Valor Promedio por m²</p>
              <p className="text-sm font-bold text-slate-500 font-mono">${totalM2 > 0 ? Math.round(totalNeto / totalM2).toLocaleString() : '0'}</p>
            </div>
            <div className="text-right">
              <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Total Neto</p>
              <p className="text-sm font-bold text-slate-800 font-mono">${totalNeto.toLocaleString()}</p>
            </div>
            <div className="text-right">
              <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Total (con IVA)</p>
              <p className="text-sm font-bold text-teal-700 font-mono">${Math.round(totalNeto * 1.19).toLocaleString()}</p>
            </div>
          </div>
        </div>
      </footer>
    </div >
  )
}

export default function CotizadorTermopanel() {
  return (
    <Suspense fallback={<div className="flex h-screen items-center justify-center text-slate-500">Cargando...</div>}>
      <CotizadorTermopanelContent />
    </Suspense>
  )
}
