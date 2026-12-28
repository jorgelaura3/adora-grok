// Paso «datos»: lo que la persona cuenta de su negocio y el video que quiere.
import { conCalidad } from "../../../shared/schemas.ts";
import { fueraDeRango, rangoDe } from "../../script/duracion.ts";
import { ErrorDefinitivo, type Ctx } from "../../contracts.ts";
import { revisarArchivos } from "../graphics/archivos.ts";
import { faltaReferencia, fijarReferencia, segundosDeReferencia, sigue } from "../trend/referencia.ts";
import { error } from "./errores.ts";
import { DatosProyecto, EntradaDatos, ORDEN, type DefinicionPaso } from "./tipos.ts";

export function prepararDatos(ctx: Ctx, entrada: unknown, antes?: DatosProyecto | null): DatosProyecto {
  const d = EntradaDatos.parse(entrada);
  // Las pantallas devuelven todos los datos: una duración automática que vuelve igual sigue sin elegirse.
  const automatica = d.duracion === undefined || ((d.duracionAutomatica ?? antes?.duracionAutomatica ?? false) && (!antes || d.duracion === antes.duracion));
  const { catalogo } = ctx.services;
  try {
    const f = catalogo.formato(d.formato);
    const [min, max] = f.duracion;
    const duracion = automatica ? segundosDeReferencia(ctx, d, f) ?? Math.round((min + max) / 2) : d.duracion!;
    if (fueraDeRango(duracion)) throw new Error(`La duración debe ser un número entero de ${rangoDe().min} a ${rangoDe().max} segundos.`);
    for (const [grupo, id] of Object.entries(d.opciones)) {
      if (!f.opciones.includes(grupo as any)) throw new Error(`«${f.nombre}» no usa la opción «${grupo}».`);
      catalogo.opcion(grupo as any, id);
    }
    // Siempre con el mismo orden de campos, para reconocer un cambio que no cambia nada.
    // Lo que se dibuja con código no tiene calidad que elegir.
    const calidad = f.usaMotorVideo ? conCalidad(d.calidad).calidad : undefined;
    return DatosProyecto.parse({ ...d, duracion, duracionAutomatica: (automatica && sigue(d)) || undefined, calidad });
  } catch (e) { throw error(400, (e as Error).message); }
}

export const pasoDatos = (ctx: Ctx): DefinicionPaso<"datos"> => ({
  id: "datos", nombre: "Datos", orden: ORDEN.datos,
  editar(p, antes, cambio) {
    const nuevos = prepararDatos(ctx, cambio, antes), fijos = fijarReferencia(ctx, nuevos);
    if (nuevos.calidad && (nuevos.calidad !== antes?.calidad || nuevos.formato !== antes.formato))
      try { ctx.services.produccion?.comprobarPrecio({ ...p, datos: nuevos }); } catch (e) { throw e instanceof ErrorDefinitivo ? error(400, e.message) : e; }
    // Mandar otra vez el mismo video no es un cambio.
    return fijos.video === antes?.video ? fijos : nuevos;
  },
  alAprobar: (_p, datos) => fijarReferencia(ctx, datos),
  async revisar(_p, datos) {
    const { formato, brief, video } = datos;
    const { archivo } = ctx.services.catalogo.formato(formato);
    const keys = archivo?.tipo === "video" ? (video ? [video] : []) : brief.fotosProducto;
    const faltan: string[] = [];
    if (archivo && keys.length < archivo.min) faltan.push(`Falta: ${archivo.etiqueta.toLowerCase()}.`);
    if (archivo && keys.length > archivo.max) faltan.push(`Sobran archivos: este formato admite hasta ${archivo.max}.`);
    for (const k of new Set([...brief.fotosProducto, ...(video ? [video] : [])]))
      if (!(await ctx.storage.head(k))) faltan.push("No se encontró uno de los archivos. Súbelo otra vez.");
    // El video que se sigue ya se abrió al analizarlo.
    if (!faltan.length) await revisarArchivos(ctx, { fotos: brief.fotosProducto, video: sigue(datos) ? undefined : video }, new AbortController().signal)
      .catch((e) => { if (!(e instanceof ErrorDefinitivo)) throw e; faltan.push(e.message); });
    const problema = await ctx.services.cierres.problema(brief);
    if (problema) faltan.push(problema);
    if (!faltan.length) faltan.push(...faltaReferencia(ctx, datos));
    return { faltan: [...new Set(faltan)] };
  },
});
