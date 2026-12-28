// A qué altura van los subtítulos de una escena para no tapar lo que importa.

/** Parte de la imagen que ocupa algo, como fracción del alto. */
export interface Zona { que: "marca" | "producto" | "cara"; desde: number; hasta: number }
export interface Franja { desde: number; hasta: number }

/** Lo que las redes no cubren con sus botones y textos. */
const SEGURA: Franja = { desde: 0.14, hasta: 0.79 };
/** Cuánto molesta tapar entero cada cosa. */
const PESO: Record<Zona["que"], number> = { cara: 4, marca: 3, producto: 1 };
/** Mover el texto tiene que valer la pena. */
const MEJORA = 0.25;
/** El texto va centrado en su franja y casi nunca la llena. */
const AIRE = 0.15;
/** Las zonas son de la imagen inicial, y en el clip la cámara se mueve un poco. */
const VAIVEN = 0.02;

/** La franja habitual, salvo que otra tape bastante menos. Vale para toda la escena, así que el texto no salta. */
export function elegirFranja(habitual: Franja, zonas: Zona[] = []): Franja {
  const alto = habitual.hasta - habitual.desde;
  const molestia = ({ desde, hasta }: Franja) => zonas.reduce((s, z) => {
    const tapado = Math.min(hasta - alto * AIRE, z.hasta + VAIVEN) - Math.max(desde + alto * AIRE, z.desde - VAIVEN);
    return s + (PESO[z.que] * Math.max(0, tapado)) / (z.hasta - z.desde + 2 * VAIVEN);
  }, 0);
  const otras = [SEGURA.hasta - alto, habitual.desde - alto, SEGURA.desde].filter((d) => d >= SEGURA.desde)
    .map((desde) => ({ desde, hasta: desde + alto }));
  const mejor = otras.reduce((a, b) => (molestia(b) < molestia(a) ? b : a), habitual);
  return molestia(habitual) - molestia(mejor) >= MEJORA ? mejor : habitual;
}
