import { NextResponse } from 'next/server';
import { extractText, getDocumentProxy } from 'unpdf';
import { parseOrdenTrabajo } from '@/lib/corte/ordenTrabajo';

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get('file');

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No se recibió ningún archivo' }, { status: 400 });
    }

    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    const { text } = await extractText(pdf, { mergePages: false });
    const orden = parseOrdenTrabajo(text);

    if (orden.piezas.length === 0) {
      return NextResponse.json(
        { error: 'No se encontraron piezas. ¿Es una Orden de Trabajo con tabla "Taller Corte Vidrio"?' },
        { status: 422 }
      );
    }

    return NextResponse.json(orden);
  } catch (error) {
    console.error('Error reading PDF:', error);
    return NextResponse.json({ error: 'No se pudo leer el PDF' }, { status: 500 });
  }
}
