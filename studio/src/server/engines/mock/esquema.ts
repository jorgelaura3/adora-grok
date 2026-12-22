// Genera un valor en español que cumple un JSON Schema como los de z.toJSONSchema.
type Esquema = Record<string, any>;

const FRASES = [
  "Una forma más simple de resolverlo cada mañana", "Ahorra tiempo sin complicarte", "Lo pruebas hoy y notas la diferencia",
  "Una persona abre la caja y sonríe a cámara", "El producto gira sobre una mesa de madera clara", "¿Cansado de perder horas en lo mismo?",
  "Pide el tuyo antes de que termine la semana", "Funciona en casa, en la oficina o de viaje", "Un acercamiento muestra cada detalle",
  "Tus clientes también lo van a recomendar", "La cocina queda limpia en pocos minutos", "Mira cómo cambia todo con un solo botón",
];
const TITULOS = [
  "Empieza hoy", "Más fácil imposible", "El truco de la mañana", "Sin perder tiempo", "Hecho para ti", "Adiós al desorden",
  "La prueba real", "Tu nuevo favorito", "Listo en minutos", "Pídelo ahora", "Así funciona", "Cambia tu rutina",
];
const FORMATOS: Record<string, (n: number) => string> = {
  "date-time": (n) => new Date(Date.UTC(2026, 0, 1 + (n % 300), 12)).toISOString(),
  date: (n) => new Date(Date.UTC(2026, 0, 1 + (n % 300))).toISOString().slice(0, 10),
  time: (n) => `10:${String(n % 60).padStart(2, "0")}:00`,
  email: (n) => `cliente${n}@ejemplo.com`,
  uri: (n) => `https://ejemplo.com/pagina-${n}`,
  uuid: (n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`,
};
/** Desde aquí se elige lo más corto, para que los esquemas recursivos terminen. */
const PROFUNDIDAD_MAX = 8;

export function ejemploDeEsquema(raiz: Esquema, semilla = 0): unknown {
  let n = semilla % 997;
  const usados = new Set<string>();

  const deref = (s: Esquema): Esquema => {
    if (!s.$ref) return s;
    const partes = String(s.$ref).replace(/^#\/?/, "").split("/").filter(Boolean).map((p) => p.replaceAll("~1", "/").replaceAll("~0", "~"));
    const destino = partes.reduce<any>((o, p) => o?.[p], raiz);
    if (!destino) throw new Error(`Referencia no encontrada en el esquema: ${s.$ref}`);
    const { $ref: _, ...resto } = s;
    return deref({ ...destino, ...resto });
  };

  const texto = (s: Esquema, campo: string): string => {
    const min = s.minLength ?? 0, max = s.maxLength ?? Infinity;
    const cumple = (v: string) => v.length >= min && v.length <= max;
    const formato = FORMATOS[s.format]?.(n++);
    if (formato && cumple(formato)) return formato;
    if (s.pattern) return segunPatron(s.pattern, cumple, n++);
    const banco = max <= 40 || /titul|nombre|marca|gancho|llamado|hablante/i.test(campo) ? TITULOS : FRASES;
    for (let intento = 0; ; intento++) {
      let v = banco[n++ % banco.length]!;
      while (v.length < min) v += `. ${banco[n++ % banco.length]}`;
      const sufijo = intento < banco.length ? "" : ` ${intento}`;
      v = v.slice(0, Math.max(0, max - sufijo.length)).trimEnd() + sufijo;
      v = v.slice(0, max).padEnd(min, ".");
      if (!usados.has(v) || intento > 200) { usados.add(v); return v; }
    }
  };

  const numero = (s: Esquema, indice: number, entero: boolean): number => {
    const paso = s.multipleOf ?? (entero ? 1 : 0);
    const salto = paso || 0.5;
    let min = s.minimum ?? -Infinity, max = s.maximum ?? Infinity;
    if (s.exclusiveMinimum !== undefined) min = Math.max(min, s.exclusiveMinimum + (paso || 1e-3));
    if (s.exclusiveMaximum !== undefined) max = Math.min(max, s.exclusiveMaximum - (paso || 1e-3));
    let base = min <= 1 && max >= 1 ? 1 : Number.isFinite(min) ? min : max;
    if (paso) base = Math.ceil(base / paso) * paso;
    if (base > max) base = Math.floor(max / paso) * paso;
    const v = base + indice * salto;
    return Number((v <= max ? v : base).toFixed(6));
  };

  const generar = (entrada: Esquema | boolean, campo: string, indice: number, prof: number): unknown => {
    if (typeof entrada === "boolean") return texto({}, campo);
    let s = deref(entrada);
    if (s.allOf) s = s.allOf.map(deref).reduce((a: Esquema, b: Esquema) => ({
      ...a, ...b, properties: { ...a.properties, ...b.properties }, required: [...(a.required ?? []), ...(b.required ?? [])],
    }), { ...s, allOf: undefined });
    if ("const" in s) return s.const;
    if (s.enum) return s.enum[(semilla + indice) % s.enum.length];
    const opciones: Esquema[] | undefined = s.anyOf ?? s.oneOf;
    if (opciones) {
      const esNulo = (o: Esquema) => o.type === "null";
      const simples = opciones.filter((o) => esNulo(o) || !(o.$ref || /object|array/.test(String(o.type))));
      const candidatas = prof >= PROFUNDIDAD_MAX && simples.length ? simples : opciones.filter((o) => !esNulo(o));
      const elegida = candidatas[indice % candidatas.length] ?? opciones[0]!;
      const { anyOf: _a, oneOf: _o, ...comun } = s;
      return generar({ ...comun, ...elegida }, campo, indice, prof);
    }
    const tipo = Array.isArray(s.type) ? s.type.find((t: string) => t !== "null") ?? "null" : s.type ?? (s.properties ? "object" : s.items ? "array" : "string");
    switch (tipo) {
      case "object": {
        if (prof > 60) throw new Error("El esquema es recursivo sin fin");
        const o: Record<string, unknown> = {};
        const requeridos = new Set<string>(s.required ?? []);
        for (const [k, v] of Object.entries<Esquema>(s.properties ?? {}))
          if (requeridos.has(k) || prof < PROFUNDIDAD_MAX) o[k] = generar(v, k, indice, prof + 1);
        for (const k of requeridos) if (!(k in o)) o[k] = generar(s.additionalProperties ?? true, k, indice, prof + 1);
        return o;
      }
      case "array": {
        const min = s.minItems ?? 0, max = s.maxItems ?? Infinity;
        const fijos: Esquema[] = s.prefixItems ?? [];
        const cantidad = fijos.length && !s.items ? fijos.length : Math.max(min, fijos.length, prof >= PROFUNDIDAD_MAX ? 0 : Math.min(max, 3));
        return Array.from({ length: cantidad }, (_, i) => generar(fijos[i] ?? s.items ?? true, campo, i, prof + 1));
      }
      case "integer": return numero(s, indice, true);
      case "number": return numero(s, indice, false);
      case "boolean": return (semilla + indice) % 2 === 0;
      case "null": return null;
      default: return texto(s, campo);
    }
  };
  return generar(raiz, "", 0, 0);
}

/** Prueba textos de formas comunes; un patrón más raro necesita una respuesta registrada. */
function segunPatron(patron: string, cumple: (v: string) => boolean, n: number): string {
  let re: RegExp;
  try { re = new RegExp(patron, "u"); } catch { re = new RegExp(patron); }
  const hex = (n * 7919 + 0xa3b1c2).toString(16).slice(-6).padStart(6, "0");
  const letra = String.fromCharCode(97 + (n % 26));
  const candidatas = [
    ...Object.values(FORMATOS).map((f) => f(n)),
    `opcion-${n}`, `opcion_${n}`, `opcion${n}`, `archivo-${n}.png`, `#${hex}`, `#${hex.toUpperCase()}`, `+519${String(n).padStart(8, "0")}`,
    `${n}`, `${n}.50`, `10:${String(n % 60).padStart(2, "0")}`, TITULOS[n % TITULOS.length]!, FRASES[n % FRASES.length]!,
  ];
  for (let l = 1; l <= 40; l++) candidatas.push(String(n % 9 + 1).repeat(l), letra.repeat(l), letra.toUpperCase().repeat(l), letra.toUpperCase() + letra.repeat(l));
  const v = candidatas.find((c) => cumple(c) && re.test(c));
  if (v === undefined) throw new Error(`El motor simulado no sabe crear un texto con el patrón ${patron}; usa registrarRespuestaMock`);
  return v;
}
