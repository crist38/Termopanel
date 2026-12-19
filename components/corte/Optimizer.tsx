"use client";

import { useState, useEffect, useMemo } from "react";
import {
    Plus, Trash2, Box, RefreshCw, Monitor, Layers, ChevronLeft, ChevronRight, Download, FileUp,
    Copy, RotateCw, Settings2, Scissors, AlertTriangle, Save, FolderOpen, Eraser, Tag, Check, Grid3x3,
    PackageOpen, X, Cloud, CloudOff, Search, FileText, ExternalLink,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Item, SheetResult, StockSheet, PackResult, packStock } from "@/lib/packer";
import { OrdenTrabajo } from "@/lib/corte/ordenTrabajo";
import { CorteImport, GrupoCorte, CORTE_IMPORT_KEY } from "@/lib/types/corte";
import { gruposDeCorte, nombreGrupo } from "@/lib/corte/grupos";
import {
    CutOptions, DatosPdfCorte, MIN_OFFCUT, m2, fmtLen, cutDescription, agruparNoCaben, totalesCorte,
    generarPdfPautas, generarPdfEtiquetas,
} from "@/lib/corte/pdfCorte";
import {
    TipoPdfCorte, PdfGuardado, guardarPdfCorte, idPdfCorte, leerPdfCorte, listarPdfsCorte,
} from "@/lib/corte/pdfsFirestore";
import {
    ColeccionCotizacion, CotizacionFirestore, firebaseConfigurado, leerCotizacionFirestore, listarCotizacionesFirestore,
} from "@/lib/cotizacionesFirestore";

// --- Types ---
type SheetSize = { w: number; h: number };

type Offcut = { id: string; w: number; h: number; quantity: number };

/** De dónde vienen las piezas: se imprime en los PDF y se usa para guardarlos en Firebase */
type Referencia = {
    budgetName?: string;
    clientName?: string;
    obra?: string;
    coleccion?: string;
    cotizacionId?: string;
    /** Grupo de cristal importado, ej: "Incoloro_4_1" */
    grupo?: string;
    cristalNum?: 1 | 2;
};

type Project = {
    version: 2;
    sheetSize: SheetSize;
    items: Item[];
    offcuts: Offcut[];
    options: CutOptions;
    vidrio?: string;
    referencia?: Referencia;
};

const STORAGE_KEY = "glassopt:proyecto";
const DEFAULT_OPTIONS: CutOptions = { kerf: 0, trim: 0, allowRotation: true };

const TIPOS_COTIZACION: Record<ColeccionCotizacion, string> = {
    presupuestos_termopaneles: "Termopaneles",
    presupuestos_monoliticos: "Monolítico",
    presupuestos_formas: "Formas",
};

const PALETTE = [
    { fill: "#cffafe", stroke: "#06b6d4" },
    { fill: "#e0e7ff", stroke: "#6366f1" },
    { fill: "#dcfce7", stroke: "#22c55e" },
    { fill: "#fef3c7", stroke: "#f59e0b" },
    { fill: "#fce7f3", stroke: "#ec4899" },
    { fill: "#ede9fe", stroke: "#8b5cf6" },
    { fill: "#ffedd5", stroke: "#f97316" },
    { fill: "#e2e8f0", stroke: "#64748b" },
];

const newId = () => Math.random().toString(36).slice(2, 11);
const slug = (s: string) => s.normalize("NFD").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
const fmtFecha = (d?: Date) => d ? d.toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" }) : "";

const inputCls = "w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-lg border-0 focus:ring-2 focus:ring-cyan-500 transition-all font-mono";
const cellCls = "w-full px-1.5 py-2 text-sm bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-md focus:ring-2 focus:ring-indigo-500 font-mono touch-manipulation";
const cardCls = "bg-white dark:bg-slate-900 p-6 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800";

// --- Components ---

function NumberField({ label, value, onChange, hint, min = 0 }: {
    label: string; value: number; onChange: (v: number) => void; hint?: string; min?: number;
}) {
    return (
        <div className="space-y-1">
            <label className="text-xs font-medium uppercase text-slate-500">{label}</label>
            <input type="number" min={min} value={value}
                onChange={(e) => onChange(Math.max(min, Number(e.target.value)))}
                className={inputCls} />
            {hint && <p className="text-[11px] text-slate-400">{hint}</p>}
        </div>
    );
}

function SheetAndOptionsSection({ sheetSize, setSheetSize, options, setOptions, offcuts, setOffcuts, vidrio, setVidrio }: {
    vidrio: string; setVidrio: (v: string) => void;
    sheetSize: SheetSize; setSheetSize: (s: SheetSize) => void;
    options: CutOptions; setOptions: (o: CutOptions) => void;
    offcuts: Offcut[]; setOffcuts: (o: Offcut[]) => void;
}) {
    const updateOffcut = (id: string, patch: Partial<Offcut>) =>
        setOffcuts(offcuts.map(o => o.id === id ? { ...o, ...patch } : o));

    return (
        <div className={cn(cardCls, "space-y-6")}>
            <div>
                <h2 className="text-lg font-semibold flex items-center gap-2 mb-4">
                    <Monitor className="w-5 h-5 text-cyan-500" />
                    Dimensión de la Plancha
                </h2>
                <div className="space-y-1 mb-4">
                    <label className="text-xs font-medium uppercase text-slate-500">Vidrio</label>
                    <input type="text" value={vidrio} placeholder="Ej: Incoloro 4mm"
                        onChange={(e) => setVidrio(e.target.value)}
                        className={cn(inputCls, "font-sans")} />
                    <p className="text-[11px] text-slate-400">Se imprime en las pautas y etiquetas.</p>
                </div>
                <div className="grid grid-cols-2 gap-4">
                    <NumberField label="Ancho (mm)" value={sheetSize.w} onChange={(w) => setSheetSize({ ...sheetSize, w })} />
                    <NumberField label="Alto (mm)" value={sheetSize.h} onChange={(h) => setSheetSize({ ...sheetSize, h })} />
                </div>
            </div>

            <div className="h-px bg-slate-100 dark:bg-slate-800" />

            <div>
                <h2 className="text-lg font-semibold flex items-center gap-2 mb-4">
                    <Settings2 className="w-5 h-5 text-amber-500" />
                    Opciones de Corte
                </h2>
                <div className="grid grid-cols-2 gap-4">
                    <NumberField label="Holgura de corte (mm)" value={options.kerf}
                        onChange={(kerf) => setOptions({ ...options, kerf })}
                        hint="Espacio entre piezas." />
                    <NumberField label="Despunte por borde (mm)" value={options.trim}
                        onChange={(trim) => setOptions({ ...options, trim })}
                        hint="Se descarta en los 4 bordes." />
                </div>
                <label className="mt-4 flex items-center gap-2 text-sm cursor-pointer select-none">
                    <input type="checkbox" checked={options.allowRotation}
                        onChange={(e) => setOptions({ ...options, allowRotation: e.target.checked })}
                        className="w-4 h-4 accent-cyan-600" />
                    Permitir girar piezas 90°
                </label>
                <p className="text-[11px] text-slate-400 mt-1 ml-6">Desactívalo para vidrios con dibujo o veta (p. ej. martelé, ácido con diseño).</p>
            </div>

            <div className="h-px bg-slate-100 dark:bg-slate-800" />

            <div>
                <div className="flex items-center justify-between mb-3">
                    <h2 className="text-lg font-semibold flex items-center gap-2">
                        <Grid3x3 className="w-5 h-5 text-teal-500" />
                        Retazos en Stock
                    </h2>
                    <button
                        onClick={() => setOffcuts([...offcuts, { id: newId(), w: 1000, h: 800, quantity: 1 }])}
                        className="p-2 bg-teal-50 dark:bg-teal-900/30 text-teal-600 dark:text-teal-300 rounded-lg hover:bg-teal-100 transition-colors"
                        title="Agregar retazo"
                    >
                        <Plus className="w-4 h-4" />
                    </button>
                </div>
                {offcuts.length === 0 ? (
                    <p className="text-xs text-slate-400">Agrega sobrantes que tengas en bodega del mismo vidrio. Se usan primero si conviene.</p>
                ) : (
                    <div className="space-y-2">
                        <div className="grid grid-cols-[1fr_1fr_3.5rem_2rem] gap-2 px-1 text-[10px] font-bold uppercase text-slate-400">
                            <span>Ancho</span><span>Alto</span><span className="text-center">Cant.</span><span />
                        </div>
                        {offcuts.map(o => (
                            <div key={o.id} className="grid grid-cols-[1fr_1fr_3.5rem_2rem] gap-2 items-center">
                                <input type="number" value={o.w} onChange={(e) => updateOffcut(o.id, { w: Number(e.target.value) })} className={cellCls} />
                                <input type="number" value={o.h} onChange={(e) => updateOffcut(o.id, { h: Number(e.target.value) })} className={cellCls} />
                                <input type="number" min={1} value={o.quantity} onChange={(e) => updateOffcut(o.id, { quantity: Math.max(1, Number(e.target.value)) })} className={cn(cellCls, "text-center")} />
                                <button onClick={() => setOffcuts(offcuts.filter(x => x.id !== o.id))} className="p-1.5 text-slate-400 hover:text-red-500 rounded-md" title="Eliminar">
                                    <Trash2 className="w-4 h-4" />
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

function PiecesSection({ items, onAddItem, onRemoveItem, onUpdateItem, onDuplicateItem, onClear }: {
    items: Item[];
    onAddItem: () => void;
    onRemoveItem: (id: string) => void;
    onUpdateItem: (id: string, patch: Partial<Item>) => void;
    onDuplicateItem: (id: string) => void;
    onClear: () => void;
}) {
    const totalQty = items.reduce((s, i) => s + (i.quantity || 1), 0);
    const totalArea = items.reduce((s, i) => s + i.w * i.h * (i.quantity || 1), 0);
    const grid = "grid grid-cols-[4.5rem_1fr_1fr_3rem_4.75rem] gap-1.5";

    return (
        <div className={cn(cardCls, "space-y-4")}>
            <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold flex items-center gap-2">
                    <Box className="w-5 h-5 text-indigo-500" />
                    Piezas de Corte
                </h2>
                <div className="flex gap-1">
                    {items.length > 0 && (
                        <button onClick={onClear} className="p-2 text-slate-400 hover:text-red-500 rounded-lg" title="Vaciar lista">
                            <Eraser className="w-4 h-4" />
                        </button>
                    )}
                    <button
                        onClick={onAddItem}
                        className="p-2 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-300 rounded-lg hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors"
                        title="Agregar Pieza"
                    >
                        <Plus className="w-4 h-4" />
                    </button>
                </div>
            </div>

            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1 custom-scrollbar">
                <div className={cn(grid, "px-1 text-[10px] font-bold uppercase text-slate-400")}>
                    <span>Ref.</span><span>Ancho</span><span>Alto</span><span className="text-center">Cant.</span><span />
                </div>

                {items.map((item, idx) => {
                    const color = PALETTE[idx % PALETTE.length];
                    return (
                        <div key={item.id} className={cn(grid, "items-center")}>
                            <div className="flex items-center gap-1">
                                <span className="w-2 h-6 rounded-sm shrink-0" style={{ background: color.stroke }} />
                                <input type="text" value={item.label || ""} placeholder={`${idx + 1}`}
                                    onChange={(e) => onUpdateItem(item.id, { label: e.target.value })}
                                    className={cn(cellCls, "font-sans")} />
                            </div>
                            <input type="number" value={item.w} onChange={(e) => onUpdateItem(item.id, { w: Number(e.target.value) })} className={cellCls} placeholder="W" />
                            <input type="number" value={item.h} onChange={(e) => onUpdateItem(item.id, { h: Number(e.target.value) })} className={cellCls} placeholder="H" />
                            <input type="number" min={1} value={item.quantity || 1}
                                onChange={(e) => onUpdateItem(item.id, { quantity: Math.max(1, Number(e.target.value)) })}
                                className={cn(cellCls, "text-center")} />
                            <div className="flex">
                                <button onClick={() => onUpdateItem(item.id, { w: item.h, h: item.w })} className="p-1 text-slate-400 hover:text-cyan-600 rounded" title="Intercambiar ancho/alto">
                                    <RotateCw className="w-3.5 h-3.5" />
                                </button>
                                <button onClick={() => onDuplicateItem(item.id)} className="p-1 text-slate-400 hover:text-indigo-600 rounded" title="Duplicar">
                                    <Copy className="w-3.5 h-3.5" />
                                </button>
                                <button onClick={() => onRemoveItem(item.id)} className="p-1 text-slate-400 hover:text-red-500 rounded" title="Eliminar">
                                    <Trash2 className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        </div>
                    );
                })}

                {items.length === 0 && (
                    <div className="text-center py-8 text-slate-400 text-sm border-2 border-dashed border-slate-100 dark:border-slate-800 rounded-xl">
                        Sin piezas agregadas.
                    </div>
                )}
            </div>

            {items.length > 0 && (
                <div className="text-xs text-slate-500 flex justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                    <span>{totalQty} piezas</span>
                    <span className="font-mono">{m2(totalArea)} m²</span>
                </div>
            )}
        </div>
    );
}

type EstadoFirebase = { tipo: "guardando" | "ok" | "error" | "info"; texto: string } | null;

function ProjectSection({ onSave, onLoad, onReset, onExportPDF, onExportLabels, hasResults, guardarEnFirebase, setGuardarEnFirebase, estado, exportando }: {
    onSave: () => void; onLoad: (f: File) => void; onReset: () => void;
    onExportPDF: () => void; onExportLabels: () => void; hasResults: boolean;
    guardarEnFirebase: boolean; setGuardarEnFirebase: (v: boolean) => void;
    estado: EstadoFirebase; exportando: boolean;
}) {
    const btn = "py-2.5 px-3 rounded-xl text-sm font-medium flex items-center justify-center gap-2 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors";
    const conFirebase = firebaseConfigurado();
    return (
        <div className={cn(cardCls, "space-y-3")}>
            <button
                onClick={onExportPDF}
                disabled={!hasResults || exportando}
                className="w-full py-3 px-4 bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-xl font-semibold flex items-center justify-center gap-2 hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
            >
                <Download className="w-5 h-5" />
                Exportar Pautas a PDF
            </button>
            <button onClick={onExportLabels} disabled={!hasResults || exportando} className={cn(btn, "w-full disabled:opacity-50")}>
                <Tag className="w-4 h-4" /> Exportar Etiquetas
            </button>
            {conFirebase ? (
                <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
                    <input type="checkbox" checked={guardarEnFirebase} onChange={(e) => setGuardarEnFirebase(e.target.checked)}
                        className="w-4 h-4 accent-cyan-600" />
                    <Cloud className="w-4 h-4 text-cyan-600" />
                    Guardar también en Firebase
                </label>
            ) : (
                <p className="text-[11px] text-slate-400 flex items-center gap-1.5"><CloudOff className="w-3.5 h-3.5" />Firebase no está configurado: los PDF solo se descargan.</p>
            )}
            {estado && (
                <p className={cn("text-xs flex items-center gap-1.5",
                    estado.tipo === "error" ? "text-red-600" : estado.tipo === "ok" ? "text-emerald-600" : "text-slate-500")}>
                    {estado.tipo === "guardando" && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                    {estado.tipo === "ok" && <Check className="w-3.5 h-3.5" />}
                    {estado.texto}
                </p>
            )}
            <div className="grid grid-cols-3 gap-2">
                <button onClick={onSave} className={btn} title="Guardar proyecto (.json)"><Save className="w-4 h-4" />Guardar</button>
                <label className={cn(btn, "cursor-pointer")} title="Abrir proyecto (.json)">
                    <FolderOpen className="w-4 h-4" />Abrir
                    <input type="file" accept="application/json,.json" className="hidden"
                        onChange={(e) => { const f = e.target.files?.[0]; if (f) onLoad(f); e.target.value = ""; }} />
                </label>
                <button onClick={onReset} className={cn(btn, "hover:text-red-600")} title="Nuevo proyecto"><Eraser className="w-4 h-4" />Nuevo</button>
            </div>
            <p className="text-[11px] text-slate-400 text-center">El proyecto se guarda solo en este navegador.</p>
        </div>
    );
}

// --- Panel para elegir qué grupo de cristal importar (desde el cotizador o un presupuesto de Firebase) ---
function ImportPanel({ corteImport, onImport, onDismiss }: {
    corteImport: CorteImport;
    onImport: (grupo: GrupoCorte) => void;
    onDismiss: () => void;
}) {
    const [selected, setSelected] = useState<string | null>(null);
    const grupo = corteImport.grupos.find(g => g.key === selected);
    const nombre = corteImport.origen?.budgetName || corteImport.budgetName;

    return (
        <div className="mb-8 bg-cyan-950/80 border border-cyan-700 rounded-2xl p-5 shadow-xl animate-in slide-in-from-top-4 duration-400">
            <div className="flex items-start justify-between gap-4 mb-4">
                <div className="flex items-center gap-3">
                    <div className="p-2 bg-cyan-500/20 rounded-lg">
                        <PackageOpen className="w-5 h-5 text-cyan-400" />
                    </div>
                    <div>
                        <h3 className="text-white font-bold text-base">
                            Importar desde {nombre ? `presupuesto ${nombre}` : "Cotización"}
                        </h3>
                        <p className="text-cyan-300 text-xs mt-0.5">
                            {corteImport.clientName}{corteImport.obra ? ` · ${corteImport.obra}` : ""}
                        </p>
                    </div>
                </div>
                <button onClick={onDismiss} className="p-1.5 text-slate-400 hover:text-white hover:bg-white/10 rounded-lg transition-colors" title="Cerrar">
                    <X className="w-4 h-4" />
                </button>
            </div>

            {corteImport.grupos.length === 0 ? (
                <p className="text-slate-300 text-sm">Este presupuesto no tiene piezas con medidas para cortar.</p>
            ) : (
                <>
                    <p className="text-slate-300 text-xs mb-3">Selecciona el grupo de cristales que quieres optimizar:</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 mb-4">
                        {corteImport.grupos.map(g => (
                            <button
                                key={g.key}
                                onClick={() => setSelected(g.key === selected ? null : g.key)}
                                className={cn(
                                    "flex flex-col items-start p-3 rounded-xl border text-left transition-all duration-200",
                                    selected === g.key
                                        ? "bg-cyan-500/25 border-cyan-400 shadow-md shadow-cyan-900/50"
                                        : "bg-white/5 border-white/10 hover:bg-white/10 hover:border-white/20"
                                )}
                            >
                                <div className="flex items-center gap-2 w-full">
                                    {selected === g.key && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                                    <span className="font-semibold text-white text-sm">{nombreGrupo(g)}</span>
                                    <span className="ml-auto text-[10px] text-cyan-400 font-mono bg-cyan-500/10 px-1.5 py-0.5 rounded">
                                        C{g.cristalNum}
                                    </span>
                                </div>
                                <span className="text-slate-400 text-xs mt-1">
                                    {g.piezas.length} ref&nbsp;·&nbsp;{g.totalPiezas} piezas&nbsp;·&nbsp;{m2(g.piezas.reduce((s, p) => s + p.w * p.h * p.quantity, 0))} m²
                                </span>
                            </button>
                        ))}
                    </div>
                    <button
                        onClick={() => grupo && onImport(grupo)}
                        disabled={!selected}
                        className="w-full py-2.5 px-4 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-bold rounded-xl text-sm transition-colors flex items-center justify-center gap-2"
                    >
                        <PackageOpen className="w-4 h-4" />
                        {grupo ? `Importar ${grupo.totalPiezas} piezas — ${nombreGrupo(grupo)}` : "Selecciona un grupo"}
                    </button>
                </>
            )}
        </div>
    );
}

// --- Buscar un presupuesto guardado en Firebase y abrir sus piezas ---
function PresupuestosFirebaseSection({ onOpen }: { onOpen: (ci: CorteImport) => void }) {
    const [lista, setLista] = useState<CotizacionFirestore[] | null>(null);
    const [cargando, setCargando] = useState(false);
    const [abriendo, setAbriendo] = useState<string | null>(null);
    const [error, setError] = useState("");
    const [busqueda, setBusqueda] = useState("");

    const cargar = async () => {
        setCargando(true);
        setError("");
        try {
            setLista((await listarCotizacionesFirestore()).filter(c => !c.eliminada));
        } catch (e: any) {
            setError(e?.message || "No se pudieron leer los presupuestos de Firebase.");
        } finally {
            setCargando(false);
        }
    };

    const abrir = async (c: CotizacionFirestore) => {
        setAbriendo(c.id);
        setError("");
        try {
            const cot = await leerCotizacionFirestore(c.coleccion, c.id);
            if (!cot) throw new Error("El presupuesto ya no existe en Firebase.");
            onOpen({
                clientName: cot.clientName,
                obra: cot.obra,
                grupos: gruposDeCorte(cot.items as any[]),
                timestamp: Date.now(),
                budgetName: cot.budgetName,
                origen: { coleccion: c.coleccion, cotizacionId: c.id, budgetName: cot.budgetName },
            });
        } catch (e: any) {
            setError(e?.message || "No se pudo abrir el presupuesto.");
        } finally {
            setAbriendo(null);
        }
    };

    const q = busqueda.trim().toLowerCase();
    const filtrados = (lista ?? []).filter(c =>
        !q || [c.budgetName, c.clientName, c.obra].some(v => v?.toLowerCase().includes(q)));

    return (
        <div className={cn(cardCls, "space-y-3")}>
            <h2 className="text-lg font-semibold flex items-center gap-2">
                <Cloud className="w-5 h-5 text-cyan-500" />
                Presupuestos en Firebase
            </h2>
            {!firebaseConfigurado() ? (
                <p className="text-xs text-slate-400">Firebase no está configurado.</p>
            ) : lista === null ? (
                <button onClick={cargar} disabled={cargando}
                    className="w-full py-2.5 px-4 border border-cyan-200 dark:border-cyan-800 text-cyan-700 dark:text-cyan-300 rounded-xl text-sm font-medium flex items-center justify-center gap-2 hover:bg-cyan-50 dark:hover:bg-cyan-900/20 disabled:opacity-50">
                    {cargando ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                    {cargando ? "Cargando..." : "Buscar presupuesto"}
                </button>
            ) : (
                <>
                    <div className="flex gap-2">
                        <input type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)}
                            placeholder="N°, cliente u obra" className={cn(inputCls, "font-sans text-sm")} />
                        <button onClick={cargar} disabled={cargando} className="p-2 text-slate-400 hover:text-cyan-600 rounded-lg" title="Actualizar lista">
                            <RefreshCw className={cn("w-4 h-4", cargando && "animate-spin")} />
                        </button>
                    </div>
                    <div className="max-h-[260px] overflow-y-auto custom-scrollbar divide-y divide-slate-100 dark:divide-slate-800">
                        {filtrados.slice(0, 50).map(c => (
                            <button key={`${c.coleccion}/${c.id}`} onClick={() => abrir(c)} disabled={!!abriendo}
                                className="w-full text-left py-2 px-1 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md flex items-center gap-2 disabled:opacity-60">
                                <span className="font-mono text-xs font-bold text-cyan-700 dark:text-cyan-400 w-16 shrink-0">{c.budgetName}</span>
                                <span className="flex-1 min-w-0">
                                    <span className="block text-sm truncate">{c.clientName || "Sin cliente"}</span>
                                    <span className="block text-[11px] text-slate-400 truncate">{TIPOS_COTIZACION[c.coleccion]}{c.obra ? ` · ${c.obra}` : ""}</span>
                                </span>
                                {abriendo === c.id && <RefreshCw className="w-3.5 h-3.5 animate-spin text-slate-400" />}
                            </button>
                        ))}
                        {filtrados.length === 0 && <p className="text-xs text-slate-400 py-3 text-center">Sin resultados.</p>}
                    </div>
                    {filtrados.length > 50 && <p className="text-[11px] text-slate-400">Mostrando 50 de {filtrados.length}. Afina la búsqueda.</p>}
                </>
            )}
            {error && <p className="text-xs text-red-500">{error}</p>}
        </div>
    );
}

// --- PDF de corte guardados en Firebase ---
function PdfsGuardadosSection({ referencia, version }: { referencia: Referencia; version: number }) {
    const [pdfs, setPdfs] = useState<PdfGuardado[] | null>(null);
    const [error, setError] = useState("");
    const [abriendo, setAbriendo] = useState<string | null>(null);
    const cotizacionId = referencia.cotizacionId;

    useEffect(() => {
        if (!firebaseConfigurado()) return;
        let vigente = true;
        listarPdfsCorte(cotizacionId)
            .then(l => { if (vigente) { setPdfs(l); setError(""); } })
            .catch(e => { if (vigente) setError(e?.message || "No se pudieron leer los PDF guardados."); });
        return () => { vigente = false; };
    }, [cotizacionId, version]);

    if (!firebaseConfigurado()) return null;

    const abrir = async (p: PdfGuardado) => {
        setAbriendo(p.id);
        try {
            const { archivo, datos } = await leerPdfCorte(p.id);
            const url = URL.createObjectURL(new Blob([archivo as BlobPart], { type: "application/pdf" }));
            const a = document.createElement("a");
            a.href = url;
            a.download = datos.nombre;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (e: any) {
            alert(e?.message || "No se pudo abrir el PDF.");
        } finally {
            setAbriendo(null);
        }
    };

    return (
        <div className={cn(cardCls, "space-y-3")}>
            <h2 className="text-lg font-semibold flex items-center gap-2">
                <FileText className="w-5 h-5 text-rose-500" />
                PDF guardados
                <span className="text-xs font-normal text-slate-400">{cotizacionId ? referencia.budgetName : "últimos"}</span>
            </h2>
            {error && <p className="text-xs text-red-500">{error}</p>}
            {pdfs === null && !error && <p className="text-xs text-slate-400">Cargando...</p>}
            {pdfs?.length === 0 && (
                <p className="text-xs text-slate-400">{cotizacionId ? "Este presupuesto aún no tiene PDF de corte guardados." : "Aún no hay PDF de corte guardados."}</p>
            )}
            {!!pdfs?.length && (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[260px] overflow-y-auto custom-scrollbar">
                    {pdfs.map(p => (
                        <li key={p.id}>
                            <button onClick={() => abrir(p)} disabled={!!abriendo}
                                className="w-full text-left py-2 px-1 flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md disabled:opacity-60">
                                {p.tipo === "etiquetas" ? <Tag className="w-4 h-4 text-slate-400 shrink-0" /> : <Layers className="w-4 h-4 text-slate-400 shrink-0" />}
                                <span className="flex-1 min-w-0">
                                    <span className="block text-sm truncate">
                                        {p.tipo === "etiquetas" ? "Etiquetas" : "Pautas"}{p.vidrio ? ` · ${p.vidrio}` : ""}
                                        {p.grupo?.match(/_([12])$/) ? ` (C${p.grupo.slice(-1)})` : ""}
                                        {!cotizacionId && p.budgetName ? ` · ${p.budgetName}` : ""}
                                    </span>
                                    <span className="block text-[11px] text-slate-400 truncate">
                                        {fmtFecha(p.updatedAt)}{p.planchas !== undefined ? ` · ${p.planchas} pl.` : ""}{` · ${Math.max(1, Math.round(p.bytes / 1024))} KB`}
                                    </span>
                                </span>
                                {abriendo === p.id ? <RefreshCw className="w-4 h-4 animate-spin text-slate-400" /> : <ExternalLink className="w-4 h-4 text-slate-400" />}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

function ImportPDFSection({ onLoadItems }: {
    onLoadItems: (items: Item[], info: { vidrio: string; referencia: Referencia }) => void;
}) {
    const [orden, setOrden] = useState<OrdenTrabajo | null>(null);
    const [error, setError] = useState<string>("");
    const [isLoading, setIsLoading] = useState(false);
    const [descuento, setDescuento] = useState<number>(0); // mm a restar en ancho y alto
    const [cristalCargado, setCristalCargado] = useState<string>("");

    const grupos = orden
        ? [...new Set(orden.piezas.map(p => p.cristal))].map(cristal => {
            const piezas = orden.piezas.filter(p => p.cristal === cristal);
            return {
                cristal,
                piezas,
                total: piezas.reduce((s, p) => s + p.cantidad, 0),
                area: piezas.reduce((s, p) => s + (p.w * p.h * p.cantidad) / 1e6, 0),
            };
        })
        : [];

    const cargarGrupo = (cristal: string) => {
        const grupo = grupos.find(g => g.cristal === cristal);
        if (!grupo) return;
        onLoadItems(grupo.piezas.map(p => ({
            id: Math.random().toString(36).substr(2, 9),
            w: Math.max(1, p.w - descuento),
            h: Math.max(1, p.h - descuento),
            quantity: p.cantidad,
            label: p.ref,
        })), {
            vidrio: cristal,
            referencia: { budgetName: orden?.referencia, clientName: orden?.cliente },
        });
        setCristalCargado(cristal);
    };

    const handleFile = async (file: File) => {
        setIsLoading(true);
        setError("");
        setOrden(null);
        setCristalCargado("");
        try {
            const body = new FormData();
            body.append("file", file);
            const res = await fetch("/api/importar-pdf", { method: "POST", body });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "No se pudo leer el PDF");
            setOrden(data);
        } catch (err: any) {
            setError(err.message);
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 space-y-4">
            <h2 className="text-lg font-semibold flex items-center gap-2">
                <FileUp className="w-5 h-5 text-emerald-500" />
                Importar Orden de Trabajo
            </h2>

            <label className={cn(
                "flex items-center justify-center gap-2 w-full py-3 px-4 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-500 cursor-pointer hover:border-emerald-400 hover:text-emerald-600 transition-colors",
                isLoading && "opacity-50 pointer-events-none"
            )}>
                {isLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
                {isLoading ? "Leyendo PDF..." : "Seleccionar PDF"}
                <input
                    type="file"
                    accept="application/pdf,.pdf"
                    className="hidden"
                    onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleFile(file);
                        e.target.value = "";
                    }}
                />
            </label>

            {error && <p className="text-xs text-red-500">{error}</p>}

            {orden && (
                <div className="space-y-3">
                    <div className="text-xs text-slate-500 space-y-0.5">
                        {orden.referencia && <div>Ref: <span className="font-mono">{orden.referencia}</span>{orden.fecha && ` | ${orden.fecha}`}</div>}
                        {orden.cliente && <div>Cliente: {orden.cliente}</div>}
                    </div>

                    <div className="space-y-1">
                        <label className="text-xs font-medium uppercase text-slate-500">Descuento por lado (mm)</label>
                        <input
                            type="number"
                            min={0}
                            value={descuento}
                            onChange={(e) => setDescuento(Math.max(0, Number(e.target.value)))}
                            className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-lg border-0 focus:ring-2 focus:ring-emerald-500 font-mono"
                        />
                        <p className="text-[11px] text-slate-400">Se resta al ancho y al alto de cada pieza al cargarla.</p>
                    </div>

                    <div className="space-y-2">
                        <span className="text-xs font-medium uppercase text-slate-500">Cargar piezas de</span>
                        {grupos.map(g => (
                            <button
                                key={g.cristal}
                                onClick={() => cargarGrupo(g.cristal)}
                                className={cn(
                                    "w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm border transition-colors",
                                    cristalCargado === g.cristal
                                        ? "bg-emerald-50 dark:bg-emerald-900/30 border-emerald-400 text-emerald-700 dark:text-emerald-300"
                                        : "border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                                )}
                            >
                                <span className="font-medium">{g.cristal}</span>
                                <span className="text-xs font-mono text-slate-500">{g.total} pzs · {g.area.toFixed(2)} m²</span>
                            </button>
                        ))}
                        {grupos.length > 1 && (
                            <p className="text-[11px] text-slate-400">Cada tipo de cristal se optimiza por separado: elige uno y selecciona su plancha.</p>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

function StatsCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
    return (
        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center text-center">
            <span className="text-slate-500 text-[11px] uppercase font-bold tracking-wider mb-1">{label}</span>
            <span className="text-xl md:text-2xl font-bold text-slate-800 dark:text-slate-100">{value}</span>
            {sub && <span className="text-xs text-slate-400 mt-1">{sub}</span>}
        </div>
    );
}

function Visualizer({ sheetResult, colorOf, showCuts, doneCuts, activeCut, onPickCut }: {
    sheetResult: SheetResult;
    colorOf: (id: string) => { fill: string; stroke: string };
    showCuts: boolean;
    doneCuts: Set<number>;
    activeCut: number | null;
    onPickCut: (i: number) => void;
}) {
    const { width, height, placedItems, padding, offcuts, cuts } = sheetResult;
    const unit = Math.max(width, height) / 100; // escala de trazos y textos
    const usefulOffcuts = offcuts.filter(o => o.w >= MIN_OFFCUT && o.h >= MIN_OFFCUT);

    return (
        <div className="w-full bg-slate-100 dark:bg-slate-950/50 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 flex items-center justify-center overflow-hidden relative min-h-[600px] lg:min-h-[800px]">
            <div className="absolute top-4 right-4 text-xs font-mono text-slate-400 bg-white dark:bg-slate-900 px-2 py-1 rounded shadow-sm z-10">
                {width} x {height} mm{sheetResult.isOffcut ? " · retazo" : ""}
            </div>

            <svg
                viewBox={`${-unit} ${-unit} ${width + 2 * unit} ${height + 2 * unit}`}
                className="max-w-full max-h-[85vh] bg-white dark:bg-[#1a1a1a] shadow-2xl"
                style={{ aspectRatio: `${width + 2 * unit}/${height + 2 * unit}`, width: "100%", height: "auto" }}
            >
                <defs>
                    <pattern id="hatch" width={unit * 1.5} height={unit * 1.5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                        <line x1="0" y1="0" x2="0" y2={unit * 1.5} stroke="#94a3b8" strokeWidth={unit * 0.15} />
                    </pattern>
                </defs>

                <rect x={0} y={0} width={width} height={height} fill="url(#hatch)" opacity={0.35} />
                {padding > 0 && (
                    <rect x={padding} y={padding} width={width - 2 * padding} height={height - 2 * padding}
                        fill="none" stroke="#f59e0b" strokeDasharray={`${unit} ${unit / 2}`} strokeWidth={unit * 0.15} />
                )}

                {usefulOffcuts.map((o, i) => (
                    <text key={`o${i}`} x={o.x + o.w / 2} y={o.y + o.h / 2} textAnchor="middle" dominantBaseline="middle"
                        fill="#64748b" style={{ fontSize: Math.min(unit * 2.2, Math.min(o.w, o.h) * 0.18) }} className="font-mono">
                        {Math.round(o.w)}x{Math.round(o.h)}
                    </text>
                ))}

                {placedItems.map((item, idx) => {
                    const c = colorOf(item.id);
                    const fs = Math.min(unit * 2.6, item.w / 7, item.h / 2.8);
                    return (
                        <g key={item.id + idx}>
                            <rect x={item.x} y={item.y} width={item.w} height={item.h}
                                fill={c.fill} stroke={c.stroke} strokeWidth={unit * 0.25} />
                            {fs > unit * 0.8 && (
                                <text x={item.x + item.w / 2} y={item.y + item.h / 2} textAnchor="middle" dominantBaseline="middle"
                                    fill="#0f172a" className="font-mono pointer-events-none" style={{ fontSize: fs }}>
                                    {item.label && <tspan x={item.x + item.w / 2} dy={-fs * 0.6} fontWeight="bold">{item.label}</tspan>}
                                    <tspan x={item.x + item.w / 2} dy={item.label ? fs * 1.2 : 0}>
                                        {Math.round(item.w)}x{Math.round(item.h)}{item.rotated ? " ↻" : ""}
                                    </tspan>
                                </text>
                            )}
                        </g>
                    );
                })}

                <rect x={0} y={0} width={width} height={height} fill="none" strokeWidth={unit * 0.4} className="stroke-slate-900 dark:stroke-slate-100" />

                {showCuts && cuts.map((c, i) => {
                    const active = activeCut === i;
                    const done = doneCuts.has(i);
                    const mx = (c.x1 + c.x2) / 2, my = (c.y1 + c.y2) / 2;
                    return (
                        <g key={`c${i}`} className="cursor-pointer" onClick={() => onPickCut(i)}>
                            <line x1={c.x1} y1={c.y1} x2={c.x2} y2={c.y2}
                                stroke={active ? "#dc2626" : done ? "#94a3b8" : "#ef4444"}
                                strokeWidth={unit * (active ? 0.7 : 0.25)}
                                strokeDasharray={done && !active ? `${unit} ${unit / 2}` : undefined} />
                            <line x1={c.x1} y1={c.y1} x2={c.x2} y2={c.y2} stroke="transparent" strokeWidth={unit * 2} />
                            <circle cx={mx} cy={my} r={unit * 1.6} fill={active ? "#dc2626" : done ? "#94a3b8" : "#ffffff"} stroke="#dc2626" strokeWidth={unit * 0.2} />
                            <text x={mx} y={my} textAnchor="middle" dominantBaseline="central"
                                fill={active || done ? "#fff" : "#dc2626"} style={{ fontSize: unit * 1.7, fontWeight: 700 }} className="pointer-events-none">
                                {i + 1}
                            </text>
                        </g>
                    );
                })}
            </svg>
        </div>
    );
}

function CutSequence({ sheet, doneCuts, activeCut, onToggle, onPick, onNext, onReset }: {
    sheet: SheetResult; doneCuts: Set<number>; activeCut: number | null;
    onToggle: (i: number) => void; onPick: (i: number) => void; onNext: () => void; onReset: () => void;
}) {
    const progress = sheet.cuts.length ? doneCuts.size / sheet.cuts.length : 0;
    return (
        <div className={cn(cardCls, "space-y-3")}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="font-semibold flex items-center gap-2">
                    <Scissors className="w-4 h-4 text-red-500" />
                    Secuencia de Cortes
                    <span className="text-xs font-normal text-slate-400">{doneCuts.size}/{sheet.cuts.length}</span>
                </h3>
                <div className="flex gap-2">
                    <button onClick={onReset} className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800">Reiniciar</button>
                    <button onClick={onNext} disabled={doneCuts.size === sheet.cuts.length}
                        className="px-3 py-1.5 text-xs rounded-lg bg-red-600 text-white font-medium hover:bg-red-700 disabled:opacity-40">
                        {doneCuts.size === sheet.cuts.length ? "Plancha terminada" : activeCut === null ? "Empezar a cortar" : "Hecho · siguiente"}
                    </button>
                </div>
            </div>
            <div className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <div className="h-full bg-red-500 transition-all" style={{ width: `${progress * 100}%` }} />
            </div>
            <div className="max-h-[320px] overflow-y-auto custom-scrollbar divide-y divide-slate-100 dark:divide-slate-800">
                {sheet.cuts.map((c, i) => (
                    <div key={i} onClick={() => onPick(i)}
                        className={cn("flex items-center gap-3 py-2 px-2 text-sm cursor-pointer rounded-md",
                            activeCut === i && "bg-red-50 dark:bg-red-900/20",
                            doneCuts.has(i) && "text-slate-400 line-through")}>
                        <button onClick={(e) => { e.stopPropagation(); onToggle(i); }}
                            className={cn("w-5 h-5 rounded border flex items-center justify-center shrink-0",
                                doneCuts.has(i) ? "bg-slate-400 border-slate-400 text-white" : "border-slate-300")}>
                            {doneCuts.has(i) && <Check className="w-3.5 h-3.5" />}
                        </button>
                        <span className="w-6 font-bold text-red-600 no-underline">{i + 1}</span>
                        <span className="flex-1">{cutDescription(c)}</span>
                        <span className="font-mono text-xs text-slate-500">{Math.round(c.length)} mm</span>
                    </div>
                ))}
            </div>
            <p className="text-[11px] text-slate-400">Todos los cortes son de borde a borde sobre el trozo en que se hacen. Toca un corte para verlo en la pauta.</p>
        </div>
    );
}

export function Optimizer() {
    const [sheetSize, setSheetSize] = useState<SheetSize>({ w: 3600, h: 2500 });
    const [items, setItems] = useState<Item[]>([]);
    const [offcuts, setOffcuts] = useState<Offcut[]>([]);
    const [options, setOptions] = useState<CutOptions>(DEFAULT_OPTIONS);
    const [vidrio, setVidrio] = useState("");
    const [referencia, setReferencia] = useState<Referencia>({});

    const [result, setResult] = useState<PackResult>({ sheets: [], unplaced: [] });
    const [isCalculating, setIsCalculating] = useState(false);
    const [currentSheetIndex, setCurrentSheetIndex] = useState(0);
    const [showCuts, setShowCuts] = useState(true);
    const [doneCuts, setDoneCuts] = useState<Record<number, number[]>>({});
    const [activeCut, setActiveCut] = useState<number | null>(null);
    const [hydrated, setHydrated] = useState(false);

    // Importación desde el cotizador o desde un presupuesto de Firebase
    const [corteImport, setCorteImport] = useState<CorteImport | null>(null);
    // Guardado de los PDF en Firebase
    const [guardarEnFirebase, setGuardarEnFirebase] = useState(true);
    const [estadoFirebase, setEstadoFirebase] = useState<EstadoFirebase>(null);
    const [exportando, setExportando] = useState(false);
    const [versionPdfs, setVersionPdfs] = useState(0);

    const sheets = result.sheets;

    // --- Persistencia local ---
    const applyProject = (p: Partial<Project>) => {
        if (p.sheetSize) setSheetSize(p.sheetSize);
        if (Array.isArray(p.items)) setItems(p.items);
        if (Array.isArray(p.offcuts)) setOffcuts(p.offcuts);
        if (p.options) setOptions({ ...DEFAULT_OPTIONS, ...p.options });
        setVidrio(typeof p.vidrio === "string" ? p.vidrio : "");
        setReferencia(p.referencia && typeof p.referencia === "object" ? p.referencia : {});
    };

    useEffect(() => {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) applyProject(JSON.parse(raw));
        } catch { /* sin almacenamiento disponible */ }
        try {
            const imp = localStorage.getItem(CORTE_IMPORT_KEY);
            if (imp) {
                const parsed: CorteImport = JSON.parse(imp);
                if (parsed.grupos?.length) setCorteImport(parsed);
            }
        } catch { /* ignorar */ }
        setHydrated(true);
    }, []);

    const project: Project = { version: 2, sheetSize, items, offcuts, options, vidrio, referencia };

    useEffect(() => {
        if (!hydrated) return; // no pisar lo guardado antes de haberlo leído
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(project)); } catch { /* ignorar */ }
    }, [hydrated, sheetSize, items, offcuts, options, vidrio, referencia]);

    // --- Importar un grupo de cristal ---
    const cerrarImport = () => {
        setCorteImport(null);
        try { localStorage.removeItem(CORTE_IMPORT_KEY); } catch { /* ignorar */ }
    };
    const importarGrupo = (grupo: GrupoCorte) => {
        if (!corteImport) return;
        setItems(grupo.piezas.map(p => ({ id: newId(), w: p.w, h: p.h, quantity: p.quantity, label: p.label })));
        setVidrio(nombreGrupo(grupo));
        setReferencia({
            budgetName: corteImport.origen?.budgetName || corteImport.budgetName,
            clientName: corteImport.clientName,
            obra: corteImport.obra,
            coleccion: corteImport.origen?.coleccion,
            cotizacionId: corteImport.origen?.cotizacionId,
            grupo: grupo.key,
            cristalNum: grupo.cristalNum,
        });
        setEstadoFirebase(null);
        cerrarImport();
    };

    // Colores por fila de pieza
    const colorMap = useMemo(() => {
        const m = new Map<string, { fill: string; stroke: string }>();
        items.forEach((it, idx) => m.set(it.id, PALETTE[idx % PALETTE.length]));
        return m;
    }, [items]);
    const colorOf = (expandedId: string) => colorMap.get(expandedId.split("_")[0]) ?? PALETTE[0];

    // --- Optimización ---
    useEffect(() => {
        setIsCalculating(true);
        const timer = setTimeout(() => {
            const expandedItems: Item[] = [];
            items.forEach((item, idx) => {
                const qty = item.quantity || 1;
                for (let i = 0; i < qty; i++) {
                    expandedItems.push({ ...item, label: item.label || `${idx + 1}`, id: `${item.id}_${i}` });
                }
            });

            const stock: StockSheet[] = [
                ...offcuts.filter(o => o.w > 0 && o.h > 0).map(o => ({
                    id: o.id, w: o.w, h: o.h, quantity: o.quantity, isOffcut: true, label: `Retazo ${o.w}x${o.h}`,
                })),
                { id: "main", w: sheetSize.w, h: sheetSize.h, quantity: null, label: "Plancha" },
            ];

            const res = packStock(stock, expandedItems, options);
            setResult(res);
            setDoneCuts({});
            setActiveCut(null);
            setCurrentSheetIndex(i => (i >= res.sheets.length ? 0 : i));
            setIsCalculating(false);
        }, 150);
        return () => clearTimeout(timer);
    }, [items, sheetSize, offcuts, options]);

    // --- Acciones de piezas ---
    const addNewItem = () => setItems(prev => [...prev, { id: newId(), w: 500, h: 500, quantity: 1 }]);
    const removeItem = (id: string) => setItems(prev => prev.filter(i => i.id !== id));
    const updateItem = (id: string, patch: Partial<Item>) =>
        setItems(prev => prev.map(i => i.id === id ? { ...i, ...patch } : i));
    const duplicateItem = (id: string) => setItems(prev => {
        const idx = prev.findIndex(i => i.id === id);
        if (idx < 0) return prev;
        const copy = { ...prev[idx], id: newId() };
        return [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)];
    });

    // --- Proyecto ---
    const saveProject = () => {
        const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        const stamp = new Date().toISOString().slice(0, 10);
        a.download = `glassopt_${stamp}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
    };
    const loadProject = async (file: File) => {
        try {
            applyProject(JSON.parse(await file.text()));
        } catch {
            alert("El archivo no es un proyecto válido de GlassOpt.");
        }
    };
    const resetProject = () => {
        if (!confirm("¿Empezar un proyecto nuevo? Se borran las piezas y retazos actuales.")) return;
        setItems([]);
        setOffcuts([]);
        setOptions(DEFAULT_OPTIONS);
        setVidrio("");
        setReferencia({});
        setEstadoFirebase(null);
    };

    // --- Modo corte ---
    const currentSheet = sheets[currentSheetIndex];
    const doneSet = new Set(doneCuts[currentSheetIndex] ?? []);
    const setDone = (list: number[]) => setDoneCuts(d => ({ ...d, [currentSheetIndex]: list }));
    const toggleCut = (i: number) => setDone(doneSet.has(i) ? [...doneSet].filter(x => x !== i) : [...doneSet, i]);
    const nextCut = () => {
        if (!currentSheet) return;
        // Marca el corte activo como hecho y pasa al siguiente pendiente
        const list = activeCut !== null && !doneSet.has(activeCut) ? [...doneSet, activeCut] : [...doneSet];
        const done = new Set(list);
        const next = currentSheet.cuts.findIndex((_, i) => !done.has(i));
        setDone(list);
        setActiveCut(next >= 0 ? next : null);
    };
    const goToSheet = (i: number) => { setCurrentSheetIndex(i); setActiveCut(null); };

    // --- Totales ---
    const { mainSheets, offcutSheets, stockArea, placedArea, totalCuts, totalCutLength, globalUsage } = totalesCorte(sheets);
    const unplacedGroups = useMemo(() => agruparNoCaben(result.unplaced), [result.unplaced]);

    // --- PDF de pautas y etiquetas: se descargan y, si se pide, se guardan en Firebase ---
    const exportar = async (tipo: TipoPdfCorte) => {
        const datos: DatosPdfCorte = {
            sheets, unplaced: result.unplaced, sheetSize, options,
            vidrio: vidrio.trim() || undefined,
            budgetName: referencia.budgetName, clientName: referencia.clientName, obra: referencia.obra,
        };
        const doc = tipo === "pautas" ? generarPdfPautas(datos) : generarPdfEtiquetas(datos);
        const base = tipo === "pautas" ? "pautas_vidrio" : "etiquetas_vidrio";
        const cristal = referencia.cristalNum ? `C${referencia.cristalNum}` : "";
        const nombre = [base, referencia.budgetName, vidrio.trim(), cristal].filter(Boolean).map(s => slug(String(s))).join("_") + ".pdf";
        doc.save(nombre);

        if (!firebaseConfigurado() || !guardarEnFirebase) return;
        setExportando(true);
        setEstadoFirebase({ tipo: "guardando", texto: "Guardando el PDF en Firebase..." });
        const id = referencia.cotizacionId
            ? idPdfCorte(tipo, referencia.cotizacionId, referencia.grupo || vidrio.trim() || "vidrio")
            : undefined;
        const r = await guardarPdfCorte({
            nombre, tipo,
            budgetName: referencia.budgetName, coleccion: referencia.coleccion, cotizacionId: referencia.cotizacionId,
            clientName: referencia.clientName, obra: referencia.obra, vidrio: vidrio.trim() || undefined,
            grupo: referencia.grupo,
            planchas: sheets.length,
            piezas: sheets.reduce((s, sh) => s + sh.stats.placedCount, 0),
            aprovechamiento: Math.round(globalUsage * 1000) / 1000,
        }, doc.output("arraybuffer"), id);
        setExportando(false);
        if (r.exito) {
            setEstadoFirebase({ tipo: "ok", texto: `PDF guardado en Firebase${referencia.budgetName ? ` (${referencia.budgetName})` : ""}.` });
            setVersionPdfs(v => v + 1);
        } else {
            setEstadoFirebase({ tipo: "error", texto: `Se descargó, pero no se pudo guardar en Firebase: ${r.error}` });
        }
    };

    return (
        <div className="space-y-4">
        {corteImport && (
            <ImportPanel corteImport={corteImport} onImport={importarGrupo} onDismiss={cerrarImport} />
        )}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Sidebar Input */}
            <div className="lg:col-span-4 space-y-6">

                {(referencia.budgetName || referencia.clientName) && (
                    <div className="bg-cyan-50 dark:bg-cyan-900/20 border border-cyan-200 dark:border-cyan-800 rounded-2xl px-4 py-3 text-sm flex items-start justify-between gap-3">
                        <div className="min-w-0">
                            <div className="font-semibold text-cyan-800 dark:text-cyan-200 truncate">
                                {referencia.budgetName ? `${referencia.budgetName} · ` : ""}{referencia.clientName}
                            </div>
                            <div className="text-xs text-cyan-700/80 dark:text-cyan-300/80 truncate">
                                {[referencia.obra, vidrio, referencia.cristalNum && `Cristal ${referencia.cristalNum}`].filter(Boolean).join(" · ")}
                                {referencia.cotizacionId ? " · los PDF quedan asociados a este presupuesto" : ""}
                            </div>
                        </div>
                        <button onClick={() => setReferencia({})} className="p-1 text-cyan-700/60 hover:text-cyan-900 dark:text-cyan-300/60 rounded" title="Quitar referencia">
                            <X className="w-4 h-4" />
                        </button>
                    </div>
                )}

                <PresupuestosFirebaseSection onOpen={(ci) => {
                    setCorteImport(ci);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                }} />

                <ImportPDFSection onLoadItems={(nuevos, info) => {
                    setItems(nuevos);
                    setVidrio(info.vidrio);
                    setReferencia(info.referencia);
                    setEstadoFirebase(null);
                }} />

                <PiecesSection
                    items={items}
                    onAddItem={addNewItem}
                    onRemoveItem={removeItem}
                    onUpdateItem={updateItem}
                    onDuplicateItem={duplicateItem}
                    onClear={() => confirm("¿Vaciar la lista de piezas?") && setItems([])}
                />

                <SheetAndOptionsSection
                    vidrio={vidrio} setVidrio={setVidrio}
                    sheetSize={sheetSize} setSheetSize={setSheetSize}
                    options={options} setOptions={setOptions}
                    offcuts={offcuts} setOffcuts={setOffcuts}
                />

                <ProjectSection
                    onSave={saveProject} onLoad={loadProject} onReset={resetProject}
                    onExportPDF={() => exportar("pautas")} onExportLabels={() => exportar("etiquetas")}
                    hasResults={sheets.length > 0}
                    guardarEnFirebase={guardarEnFirebase} setGuardarEnFirebase={setGuardarEnFirebase}
                    estado={estadoFirebase} exportando={exportando}
                />

                <PdfsGuardadosSection referencia={referencia} version={versionPdfs} />
            </div>

            {/* Main Content */}
            <div className="lg:col-span-8 space-y-6">
                {sheets.length > 0 && (
                    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                        <StatsCard label="Planchas" value={`${mainSheets}`} sub={offcutSheets ? `+ ${offcutSheets} retazo${offcutSheets > 1 ? "s" : ""}` : "nuevas"} />
                        <StatsCard label="Aprovech." value={`${(globalUsage * 100).toFixed(1)}%`} sub="global" />
                        <StatsCard label="Área piezas" value={m2(placedArea)} sub="m²" />
                        <StatsCard label="Sobrante" value={m2(stockArea - placedArea)} sub="m²" />
                        <StatsCard label="Cortes" value={`${totalCuts}`} sub="en total" />
                        <StatsCard label="Largo corte" value={fmtLen(totalCutLength)} sub="metros" />
                    </div>
                )}

                {unplacedGroups.length > 0 && (
                    <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-900 rounded-2xl p-4">
                        <h3 className="font-semibold text-red-700 dark:text-red-300 flex items-center gap-2 mb-2">
                            <AlertTriangle className="w-4 h-4" />
                            {result.unplaced.length} pieza{result.unplaced.length > 1 ? "s" : ""} no cabe{result.unplaced.length > 1 ? "n" : ""}
                        </h3>
                        <table className="w-full text-sm">
                            <thead><tr className="text-left text-xs uppercase text-red-500"><th className="py-1">Ref.</th><th>Medida</th><th>Cant.</th></tr></thead>
                            <tbody>
                                {unplacedGroups.map((g, i) => (
                                    <tr key={i} className="border-t border-red-100 dark:border-red-900/50">
                                        <td className="py-1">{g.label ?? "-"}</td>
                                        <td className="font-mono">{Math.round(g.w)} x {Math.round(g.h)} mm</td>
                                        <td>{g.qty}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <p className="text-xs text-red-500 mt-2">
                            Son más grandes que el área útil de la plancha
                            {options.trim > 0 ? ` (descontando ${options.trim} mm de despunte por borde)` : ""}
                            {!options.allowRotation ? ", y girar piezas está desactivado" : ""}.
                        </p>
                    </div>
                )}

                {currentSheet ? (
                    <>
                        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-2 flex items-center justify-between gap-2">
                            <button onClick={() => goToSheet(Math.max(0, currentSheetIndex - 1))} disabled={currentSheetIndex === 0}
                                className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg disabled:opacity-30 disabled:cursor-not-allowed">
                                <ChevronLeft className="w-5 h-5" />
                            </button>

                            <div className="flex flex-col items-center text-center">
                                <div className="flex items-center gap-2 font-medium">
                                    <Layers className="w-4 h-4 text-cyan-500" />
                                    <span>{currentSheet.isOffcut ? "Retazo" : "Plancha"} {currentSheetIndex + 1} de {sheets.length}</span>
                                    {isCalculating && <RefreshCw className="w-3.5 h-3.5 animate-spin text-slate-400" />}
                                </div>
                                <span className="text-xs text-slate-500">
                                    {currentSheet.stats.placedCount} pzs · {(currentSheet.stats.usage * 100).toFixed(1)}% · {currentSheet.stats.cutCount} cortes · {fmtLen(currentSheet.stats.cutLength)} m
                                </span>
                            </div>

                            <button onClick={() => goToSheet(Math.min(sheets.length - 1, currentSheetIndex + 1))} disabled={currentSheetIndex === sheets.length - 1}
                                className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg disabled:opacity-30 disabled:cursor-not-allowed">
                                <ChevronRight className="w-5 h-5" />
                            </button>
                        </div>

                        <label className="flex items-center gap-2 text-sm cursor-pointer select-none w-fit">
                            <input type="checkbox" checked={showCuts} onChange={(e) => setShowCuts(e.target.checked)} className="w-4 h-4 accent-red-600" />
                            Mostrar cortes numerados
                        </label>

                        <Visualizer
                            sheetResult={currentSheet}
                            colorOf={colorOf}
                            showCuts={showCuts}
                            doneCuts={doneSet}
                            activeCut={activeCut}
                            onPickCut={(i) => { setShowCuts(true); setActiveCut(i); }}
                        />

                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
                            <CutSequence
                                sheet={currentSheet}
                                doneCuts={doneSet}
                                activeCut={activeCut}
                                onToggle={toggleCut}
                                onPick={(i) => { setShowCuts(true); setActiveCut(i); }}
                                onNext={() => { setShowCuts(true); nextCut(); }}
                                onReset={() => { setDone([]); setActiveCut(null); }}
                            />
                            <div className={cn(cardCls, "space-y-3")}>
                                <h3 className="font-semibold flex items-center gap-2">
                                    <Grid3x3 className="w-4 h-4 text-teal-500" />
                                    Sobrantes de esta plancha
                                </h3>
                                {(() => {
                                    const useful = currentSheet.offcuts.filter(o => o.w >= MIN_OFFCUT && o.h >= MIN_OFFCUT);
                                    return useful.length ? (
                                        <ul className="text-sm divide-y divide-slate-100 dark:divide-slate-800">
                                            {useful.map((o, i) => (
                                                <li key={i} className="flex justify-between py-1.5">
                                                    <span className="font-mono">{Math.round(o.w)} x {Math.round(o.h)} mm</span>
                                                    <span className="text-xs text-slate-500">{m2(o.w * o.h)} m²</span>
                                                </li>
                                            ))}
                                        </ul>
                                    ) : <p className="text-sm text-slate-400">No quedan retazos de {MIN_OFFCUT} mm o más por lado.</p>;
                                })()}
                                <p className="text-[11px] text-slate-400">Retazos de al menos {MIN_OFFCUT} x {MIN_OFFCUT} mm, para guardar en bodega.</p>
                            </div>
                        </div>
                    </>
                ) : (
                    <div className="h-[500px] flex items-center justify-center text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                        {isCalculating ? "Calculando..." : items.length === 0 ? "Agrega piezas para ver la pauta de corte." : "Ninguna pieza cabe en la plancha."}
                    </div>
                )}
            </div>
        </div>
        </div>
    );
}
