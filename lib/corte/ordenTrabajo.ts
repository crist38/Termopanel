// Parser de "Orden de Trabajo" (PDF) -> piezas de corte agrupadas por tipo de cristal.
// Lee la tabla del "Taller Corte Vidrio":
//   Ref | Ancho (mm) | Alto (mm) | Cant. | Cristal 1 | Cant. | Cristal 2
// Las demás tablas del PDF (p. ej. "Taller Termopaneles") se ignoran para no duplicar piezas.

export type PiezaOrden = {
    ref: string;
    w: number;
    h: number;
    cantidad: number;
    cristal: string;
};

export type OrdenTrabajo = {
    referencia?: string;
    fecha?: string;
    cliente?: string;
    piezas: PiezaOrden[];
};

const HEADER_CORTE = /^Ref\s+Ancho.*Alto.*Cant/i;
const NUM = /^\d+(?:[.,]\d+)?$/;
const INT = /^\d+$/;

const toNum = (s: string) => Number(s.replace(",", "."));

// Separa "Incoloro 4mm 2 Incoloro 4mm" en [cristal1, cant2, cristal2].
// Los nombres de cristal pueden traer números ("Incoloro 4 mm"), así que se prueban
// todos los cortes posibles y se elige el más razonable.
function splitCristales(tokens: string[]): { c1: string; n2: number; c2: string } | null {
    const candidatos: { c1: string; n2: number; c2: string; score: number }[] = [];
    for (let k = 1; k < tokens.length - 1; k++) {
        if (!INT.test(tokens[k])) continue;
        const c1 = tokens.slice(0, k).join(" ");
        const c2 = tokens.slice(k + 1).join(" ");
        // Un número seguido de "mm" es parte del nombre, no una cantidad
        if (/^mm\b/i.test(c2)) continue;
        let score = 0;
        if (c1.toLowerCase() === c2.toLowerCase()) score += 4;
        if (/mm$/i.test(c1)) score += 2;
        if (/[a-z]/i.test(c2)) score += 1;
        candidatos.push({ c1, n2: Number(tokens[k]), c2, score });
    }
    if (candidatos.length === 0) return null;
    candidatos.sort((a, b) => b.score - a.score);
    const { c1, n2, c2 } = candidatos[0];
    return { c1, n2, c2 };
}

function normalizarCristal(s: string) {
    return s.replace(/\s+/g, " ").replace(/(\d)\s+mm\b/i, "$1mm").trim();
}

export function parseOrdenTrabajo(pages: string[]): OrdenTrabajo {
    const orden: OrdenTrabajo = { piezas: [] };
    // Agrupa por ref + cristal (si cristal 1 y 2 son iguales se suman)
    const acumulado = new Map<string, PiezaOrden>();

    const agregar = (ref: string, w: number, h: number, cantidad: number, cristal: string) => {
        if (!cantidad || !cristal || cristal === "-") return;
        const key = `${ref}|${w}|${h}|${cristal}`;
        const prev = acumulado.get(key);
        if (prev) prev.cantidad += cantidad;
        else acumulado.set(key, { ref, w, h, cantidad, cristal });
    };

    for (const page of pages) {
        const lines = page.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        let enTabla = false;

        for (const line of lines) {
            const meta = line.match(/^(Ref|Fecha|Cliente)\s*:\s*(.+)$/i);
            if (meta) {
                const [, campo, valor] = meta;
                if (/^ref/i.test(campo)) orden.referencia ??= valor;
                else if (/^fecha/i.test(campo)) orden.fecha ??= valor;
                else orden.cliente ??= valor;
                continue;
            }
            if (HEADER_CORTE.test(line)) { enTabla = true; continue; }
            if (!enTabla) continue;
            if (/^Total\b/i.test(line)) { enTabla = false; continue; }

            const tokens = line.split(/\s+/);
            // Ref Ancho Alto Cant1 Cristal1... [Cant2 Cristal2...]
            if (tokens.length < 5 || !NUM.test(tokens[1]) || !NUM.test(tokens[2]) || !INT.test(tokens[3])) continue;
            const [ref, ws, hs, n1s] = tokens;
            const w = toNum(ws);
            const h = toNum(hs);
            const resto = tokens.slice(4);

            const split = splitCristales(resto);
            if (split) {
                agregar(ref, w, h, Number(n1s), normalizarCristal(split.c1));
                agregar(ref, w, h, split.n2, normalizarCristal(split.c2));
            } else {
                agregar(ref, w, h, Number(n1s), normalizarCristal(resto.join(" ")));
            }
        }
    }

    orden.piezas = [...acumulado.values()];
    return orden;
}
