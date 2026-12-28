/** Las cinco partes de un anuncio, en su orden y con sus colores: la marca de Adora AI. */
export const Marca = () => <span className="marca" aria-hidden="true"><i data-momento="gancho" /><i data-momento="problema" /><i data-momento="producto" /><i data-momento="resultado" /><i data-momento="oferta" /></span>;

/** Trazo de 24 × 24. Siempre acompaña a un texto. */
export const Icono = ({ d }: { d: string }) => <svg className="icono" viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
