
export type Rect = {
    x: number;
    y: number;
    w: number;
    h: number;
};

export type Item = {
    id: string;
    w: number;
    h: number;
    label?: string;
    color?: string;
    quantity?: number; // Agregado para manejo de UI, aunque el packer expande items
};

export type PlacedItem = Rect & {
    id: string;
    label?: string;
    color?: string;
    rotated?: boolean; // true si la pieza se colocó girada 90°
};

// Un corte de borde a borde (guillotina). Coordenadas en mm sobre la plancha real.
export type Cut = {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    dir: "H" | "V";
    length: number;
    trim?: boolean; // true si es un corte de despunte de borde
};

export type SheetResult = {
    padding: number; // Despunte aplicado en cada borde (mm)
    width: number;
    height: number;
    placedItems: PlacedItem[];
    stockId?: string;
    stockLabel?: string;
    isOffcut?: boolean; // la plancha usada era un retazo del stock
    cuts: Cut[]; // en orden de ejecución válido
    offcuts: Rect[]; // sobrantes que quedan tras cortar (tamaño real)
    stats: {
        usage: number; // 0-1
        waste: number;
        placedCount: number;
        placedArea: number; // mm²
        cutCount: number;
        cutLength: number; // mm
    }
};

// Plancha disponible para cortar: la plancha estándar (cantidad ilimitada) o retazos en stock
export type StockSheet = {
    id: string;
    w: number;
    h: number;
    quantity: number | null; // null = ilimitado
    label?: string;
    isOffcut?: boolean;
};

export type PackOptions = {
    // Permitir girar piezas 90°. Para vidrio float es válido; para vidrios con dibujo/veta quizás no.
    allowRotation?: boolean;
    // Tiempo máximo (ms) para la búsqueda aleatoria extra.
    timeBudgetMs?: number;
    // Espesor de corte / holgura entre piezas (mm)
    kerf?: number;
    // Despunte: margen que se descarta en cada borde de la plancha (mm)
    trim?: number;
};

export type PackResult = {
    sheets: SheetResult[];
    unplaced: Item[]; // piezas que no caben o no alcanzó el stock
};

// Cómo elegir el rectángulo libre donde va la pieza
export type FreeRectChoice = "bestArea" | "bestShortSide" | "bestLongSide" | "worstArea";

// Cómo cortar (guillotina) el sobrante después de colocar la pieza
export type SplitRule =
    | "shorterLeftoverAxis"
    | "longerLeftoverAxis"
    | "minimizeArea"
    | "maximizeArea"
    | "shorterAxis"
    | "longerAxis";

type SortRule = (a: Item, b: Item) => number;

const SORT_RULES: SortRule[] = [
    (a, b) => b.w * b.h - a.w * a.h, // Área desc
    (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h, // Lado mayor desc
    (a, b) => b.w + b.h - (a.w + a.h), // Perímetro desc
    (a, b) => Math.min(b.w, b.h) - Math.min(a.w, a.h) || Math.max(b.w, b.h) - Math.max(a.w, a.h), // Lado menor desc
    (a, b) => b.w - a.w || b.h - a.h, // Ancho desc
    (a, b) => b.h - a.h || b.w - a.w, // Alto desc
];

const CHOICES: FreeRectChoice[] = ["bestArea", "bestShortSide", "bestLongSide", "worstArea"];
const SPLITS: SplitRule[] = [
    "shorterLeftoverAxis",
    "longerLeftoverAxis",
    "minimizeArea",
    "maximizeArea",
    "shorterAxis",
    "longerAxis",
];

export class GuillotinePacker {
    binWidth: number;
    binHeight: number;
    freeRects: Rect[] = [];
    placedItems: PlacedItem[] = [];
    // Cortes en coordenadas del espacio empaquetado (con kerf incluido en las piezas)
    rawCuts: { x1: number; y1: number; x2: number; y2: number; dir: "H" | "V" }[] = [];
    choice: FreeRectChoice;
    split: SplitRule;
    allowRotation: boolean;

    constructor(
        width: number,
        height: number,
        choice: FreeRectChoice = "bestArea",
        split: SplitRule = "shorterLeftoverAxis",
        allowRotation = true
    ) {
        this.binWidth = width;
        this.binHeight = height;
        this.choice = choice;
        this.split = split;
        this.allowRotation = allowRotation;
        this.freeRects.push({ x: 0, y: 0, w: width, h: height });
    }

    // Puntaje de colocar (w,h) en freeRect: menor es mejor
    private score(freeRect: Rect, w: number, h: number): [number, number] {
        const dw = freeRect.w - w;
        const dh = freeRect.h - h;
        const areaFit = freeRect.w * freeRect.h - w * h;
        const shortFit = Math.min(dw, dh);
        const longFit = Math.max(dw, dh);
        // Un ajuste exacto en un lado siempre es muy bueno (deja un corte menos)
        const exactBonus = dw === 0 || dh === 0 ? -1 : 0;

        switch (this.choice) {
            case "bestShortSide":
                return [shortFit, longFit + exactBonus];
            case "bestLongSide":
                return [longFit, shortFit + exactBonus];
            case "worstArea":
                return [-areaFit, shortFit];
            case "bestArea":
            default:
                return [areaFit + exactBonus, shortFit];
        }
    }

    // Busca el mejor rectángulo libre, probando ambas orientaciones si se permite rotar
    private findNode(w: number, h: number): { index: number; w: number; h: number; rotated: boolean } | null {
        let best: { index: number; w: number; h: number; rotated: boolean } | null = null;
        let bestA = Infinity;
        let bestB = Infinity;

        const tryFit = (i: number, fw: number, fh: number, rotated: boolean) => {
            const r = this.freeRects[i];
            if (r.w < fw || r.h < fh) return;
            const [a, b] = this.score(r, fw, fh);
            if (a < bestA || (a === bestA && b < bestB)) {
                bestA = a;
                bestB = b;
                best = { index: i, w: fw, h: fh, rotated };
            }
        };

        for (let i = 0; i < this.freeRects.length; i++) {
            tryFit(i, w, h, false);
            if (this.allowRotation && w !== h) tryFit(i, h, w, true);
        }
        return best;
    }

    /*
     * Divide el rectángulo libre en dos nuevos rectángulos libres después de colocar un ítem.
     * Reglas de Guillotina: el corte va de un extremo al otro del rectángulo libre actual.
     *  - Corte horizontal: abajo queda una franja de ancho completo, a la derecha queda (rightW x h).
     *  - Corte vertical: a la derecha queda una franja de alto completo, abajo queda (w x bottomH).
     */
    private splitFreeNode(freeRect: Rect, w: number, h: number): void {
        const rightW = freeRect.w - w;
        const bottomH = freeRect.h - h;

        let splitHorizontal: boolean;
        switch (this.split) {
            case "shorterLeftoverAxis":
                splitHorizontal = rightW <= bottomH;
                break;
            case "longerLeftoverAxis":
                splitHorizontal = rightW > bottomH;
                break;
            case "minimizeArea":
                splitHorizontal = w * bottomH > rightW * h;
                break;
            case "maximizeArea":
                splitHorizontal = w * bottomH <= rightW * h;
                break;
            case "shorterAxis":
                splitHorizontal = freeRect.w <= freeRect.h;
                break;
            case "longerAxis":
            default:
                splitHorizontal = freeRect.w > freeRect.h;
                break;
        }

        let bottom: Rect, right: Rect;
        const hCut = (x: number, len: number) =>
            this.rawCuts.push({ x1: x, y1: freeRect.y + h, x2: x + len, y2: freeRect.y + h, dir: "H" });
        const vCut = (len: number) =>
            this.rawCuts.push({ x1: freeRect.x + w, y1: freeRect.y, x2: freeRect.x + w, y2: freeRect.y + len, dir: "V" });
        if (splitHorizontal) {
            bottom = { x: freeRect.x, y: freeRect.y + h, w: freeRect.w, h: bottomH };
            right = { x: freeRect.x + w, y: freeRect.y, w: rightW, h: h };
            // Primero el corte horizontal de lado a lado, luego el vertical sobre la franja
            if (bottomH > 0) hCut(freeRect.x, freeRect.w);
            if (rightW > 0) vCut(h);
        } else {
            right = { x: freeRect.x + w, y: freeRect.y, w: rightW, h: freeRect.h };
            bottom = { x: freeRect.x, y: freeRect.y + h, w: w, h: bottomH };
            if (rightW > 0) vCut(freeRect.h);
            if (bottomH > 0) hCut(freeRect.x, w);
        }

        if (bottom.w > 0 && bottom.h > 0) this.freeRects.push(bottom);
        if (right.w > 0 && right.h > 0) this.freeRects.push(right);
    }

    /**
     * Intenta empaquetar una lista de ítems en esta plancha, en el orden dado.
     * Devuelve los ítems que NO pudieron ser colocados.
     */
    public pack(items: Item[]): Item[] {
        const remainingItems: Item[] = [];

        for (const item of items) {
            const node = this.findNode(item.w, item.h);
            if (!node) {
                remainingItems.push(item);
                continue;
            }
            const freeRect = this.freeRects[node.index];
            this.placedItems.push({
                x: freeRect.x,
                y: freeRect.y,
                w: node.w,
                h: node.h,
                id: item.id,
                label: item.label,
                color: item.color,
                rotated: node.rotated,
            });

            // Eliminar el rectángulo libre usado (swap-pop, el orden no importa)
            this.freeRects[node.index] = this.freeRects[this.freeRects.length - 1];
            this.freeRects.pop();

            this.splitFreeNode(freeRect, node.w, node.h);
        }
        return remainingItems;
    }

    public placedArea(): number {
        return this.placedItems.reduce((acc, item) => acc + item.w * item.h, 0);
    }

    // Área del mayor retazo libre: sirve como desempate (retazos grandes son reutilizables)
    public largestFreeArea(): number {
        return this.freeRects.reduce((m, r) => Math.max(m, r.w * r.h), 0);
    }

    public getStats() {
        const placedArea = this.placedArea();
        const totalArea = this.binWidth * this.binHeight;
        return {
            usage: placedArea / totalArea,
            placedCount: this.placedItems.length,
            waste: 1 - (placedArea / totalArea)
        };
    }
}

type SheetAttempt = { packer: GuillotinePacker; remaining: Item[]; area: number; freeArea: number };

function isBetter(a: SheetAttempt, b: SheetAttempt | null): boolean {
    if (!b) return true;
    if (a.area !== b.area) return a.area > b.area;
    return a.freeArea > b.freeArea;
}

function attempt(
    binWidth: number,
    binHeight: number,
    ordered: Item[],
    choice: FreeRectChoice,
    split: SplitRule,
    allowRotation: boolean
): SheetAttempt {
    const packer = new GuillotinePacker(binWidth, binHeight, choice, split, allowRotation);
    const remaining = packer.pack(ordered);
    return { packer, remaining, area: packer.placedArea(), freeArea: packer.largestFreeArea() };
}

// Generador pseudoaleatorio con semilla: mismo input => mismo resultado
function mulberry32(seed: number) {
    return () => {
        seed |= 0;
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * Llena UNA plancha lo mejor posible con los ítems dados:
 * prueba todas las combinaciones de orden × elección de hueco × regla de corte,
 * y luego refina con órdenes perturbados al azar mientras quede tiempo.
 */
function fillBestSheet(
    binWidth: number,
    binHeight: number,
    items: Item[],
    allowRotation: boolean,
    deadline: number,
    rand: () => number
): SheetAttempt {
    let best: SheetAttempt | null = null;
    let bestOrder: Item[] = items;
    const totalArea = items.reduce((acc, i) => acc + i.w * i.h, 0);
    const sheetArea = binWidth * binHeight;
    // Cota superior: no se puede colocar más que min(área plancha, área de las piezas)
    const upperBound = Math.min(totalArea, sheetArea);

    for (const sort of SORT_RULES) {
        const ordered = [...items].sort(sort);
        for (const choice of CHOICES) {
            for (const split of SPLITS) {
                const res = attempt(binWidth, binHeight, ordered, choice, split, allowRotation);
                if (isBetter(res, best)) {
                    best = res;
                    bestOrder = ordered;
                }
                if (best!.area === upperBound && best!.remaining.length === 0) return best!;
            }
        }
    }

    // Búsqueda local: perturbar el mejor orden (intercambios y movimientos) y aceptar si mejora
    let iter = 0;
    while (best!.area < upperBound && performance.now() < deadline && iter < 4000) {
        iter++;
        const order = [...bestOrder];
        const moves = 1 + Math.floor(rand() * 3);
        for (let m = 0; m < moves; m++) {
            const i = Math.floor(rand() * order.length);
            const j = Math.floor(rand() * order.length);
            if (rand() < 0.5) {
                [order[i], order[j]] = [order[j], order[i]];
            } else {
                const [it] = order.splice(i, 1);
                order.splice(j, 0, it);
            }
        }
        const choice = CHOICES[Math.floor(rand() * CHOICES.length)];
        const split = SPLITS[Math.floor(rand() * SPLITS.length)];
        const res = attempt(binWidth, binHeight, order, choice, split, allowRotation);
        if (isBetter(res, best)) {
            best = res;
            bestOrder = order;
        }
    }

    return best!;
}

type Geometry = { W: number; H: number; kerf: number; trim: number; uw: number; uh: number };

// Espacio de empaquetado: cada pieza ocupa (w+kerf, h+kerf) y el área útil se agranda en kerf
// para que la última pieza de cada fila no necesite holgura contra el borde.
function geometry(W: number, H: number, kerf: number, trim: number): Geometry {
    return { W, H, kerf, trim, uw: W - 2 * trim + kerf, uh: H - 2 * trim + kerf };
}

function toSheetResult(g: Geometry, packer: GuillotinePacker, stock?: StockSheet): SheetResult {
    const { W, H, kerf, trim } = g;
    const realW = W - 2 * trim;
    const realH = H - 2 * trim;
    const placedItems: PlacedItem[] = packer.placedItems.map(p => ({
        ...p,
        x: p.x + trim,
        y: p.y + trim,
        w: p.w - kerf,
        h: p.h - kerf,
    }));

    const cuts: Cut[] = [];
    if (trim > 0) {
        // Despunte: 4 cortes de borde antes de empezar
        cuts.push({ x1: 0, y1: trim, x2: W, y2: trim, dir: "H", length: W, trim: true });
        cuts.push({ x1: 0, y1: H - trim, x2: W, y2: H - trim, dir: "H", length: W, trim: true });
        cuts.push({ x1: trim, y1: trim, x2: trim, y2: H - trim, dir: "V", length: realH, trim: true });
        cuts.push({ x1: W - trim, y1: trim, x2: W - trim, y2: H - trim, dir: "V", length: realH, trim: true });
    }
    for (const c of packer.rawCuts) {
        // La línea de corte va al centro de la holgura, y no se sale del área útil
        if (c.dir === "H") {
            const y = c.y1 - kerf / 2 + trim;
            const x1 = c.x1 + trim;
            const x2 = Math.min(c.x2 - kerf, realW) + trim;
            if (x2 - x1 > 0) cuts.push({ x1, y1: y, x2, y2: y, dir: "H", length: x2 - x1 });
        } else {
            const x = c.x1 - kerf / 2 + trim;
            const y1 = c.y1 + trim;
            const y2 = Math.min(c.y2 - kerf, realH) + trim;
            if (y2 - y1 > 0) cuts.push({ x1: x, y1, x2: x, y2, dir: "V", length: y2 - y1 });
        }
    }

    const offcuts: Rect[] = packer.freeRects
        .map(r => ({ x: r.x + trim, y: r.y + trim, w: r.w - kerf, h: r.h - kerf }))
        .filter(r => r.w > 0 && r.h > 0)
        .sort((a, b) => b.w * b.h - a.w * a.h);

    const placedArea = placedItems.reduce((acc, p) => acc + p.w * p.h, 0);
    const totalArea = W * H;
    return {
        width: W,
        height: H,
        placedItems,
        padding: trim,
        stockId: stock?.id,
        stockLabel: stock?.label,
        isOffcut: stock?.isOffcut,
        cuts,
        offcuts,
        stats: {
            usage: placedArea / totalArea,
            waste: 1 - placedArea / totalArea,
            placedCount: placedItems.length,
            placedArea,
            cutCount: cuts.length,
            cutLength: cuts.reduce((acc, c) => acc + c.length, 0),
        },
    };
}

/**
 * Empaqueta las piezas usando una lista de planchas disponibles (plancha estándar + retazos).
 * En cada paso prueba cada tipo de plancha con stock y elige la que queda mejor aprovechada;
 * los retazos tienen preferencia porque ya están pagados.
 */
export function packStock(stocks: StockSheet[], items: Item[], options: PackOptions = {}): PackResult {
    const allowRotation = options.allowRotation ?? true;
    const timeBudgetMs = options.timeBudgetMs ?? 400;
    const kerf = Math.max(0, options.kerf ?? 0);
    const trim = Math.max(0, options.trim ?? 0);

    const sheets: SheetResult[] = [];
    const available = stocks
        .filter(s => s.w > 2 * trim && s.h > 2 * trim && (s.quantity === null || s.quantity > 0))
        .map(s => ({ stock: s, left: s.quantity, g: geometry(s.w, s.h, kerf, trim) }));

    // Piezas infladas con la holgura de corte
    const inflate = (i: Item): Item => ({ ...i, w: i.w + kerf, h: i.h + kerf });
    const fitsIn = (i: Item, g: Geometry) =>
        i.w > 0 && i.h > 0 &&
        ((i.w + kerf <= g.uw && i.h + kerf <= g.uh) || (allowRotation && i.h + kerf <= g.uw && i.w + kerf <= g.uh));

    const unplaced: Item[] = items.filter(i => !available.some(a => fitsIn(i, a.g)));
    let current = items.filter(i => available.some(a => fitsIn(i, a.g))).map(inflate);
    const original = new Map(items.map(i => [i.id, i]));
    if (current.length === 0) return { sheets, unplaced };

    const totalArea = current.reduce((acc, i) => acc + i.w * i.h, 0);
    const refArea = Math.max(...available.map(a => a.g.uw * a.g.uh));
    const estimatedSheets = Math.max(1, Math.ceil(totalArea / refArea));
    const perSheetMs = timeBudgetMs / estimatedSheets;
    const rand = mulberry32(current.length * 7919 + Math.round(totalArea) % 104729);

    let safety = 0;
    while (current.length > 0 && safety < 200) {
        safety++;
        const candidates = available.filter(a => (a.left === null || a.left > 0) &&
            current.some(i => fitsIn(original.get(i.id) ?? i, a.g)));
        if (candidates.length === 0) break;

        let best: { a: typeof candidates[number]; res: SheetAttempt; score: number } | null = null;
        for (const a of candidates) {
            const fitting = current.filter(i => fitsIn(original.get(i.id) ?? i, a.g));
            const deadline = performance.now() + perSheetMs / candidates.length;
            const res = fillBestSheet(a.g.uw, a.g.uh, fitting, allowRotation, deadline, rand);
            if (res.packer.placedItems.length === 0) continue;
            const ratio = res.area / (a.g.uw * a.g.uh);
            const score = ratio + (a.stock.isOffcut ? 0.15 : 0);
            if (!best || score > best.score || (score === best.score && res.area > best.res.area)) {
                best = { a, res, score };
            }
        }
        if (!best) break;

        sheets.push(toSheetResult(best.a.g, best.res.packer, best.a.stock));
        if (best.a.left !== null) best.a.left--;
        const placedIds = new Set(best.res.packer.placedItems.map(p => p.id));
        current = current.filter(i => !placedIds.has(i.id));
    }

    for (const i of current) unplaced.push(original.get(i.id) ?? i);
    return { sheets, unplaced };
}

/** Compatibilidad: una sola medida de plancha, cantidad ilimitada. */
export function packMultipleSheets(
    binWidth: number,
    binHeight: number,
    items: Item[],
    options: PackOptions = {}
): SheetResult[] {
    return packStock([{ id: "main", w: binWidth, h: binHeight, quantity: null }], items, options).sheets;
}
