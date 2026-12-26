// Lo justo de JSON Schema para comprobar pedidos contra los esquemas de Runware.
type Esquema = Record<string, any> | boolean;
const tipo = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
const esTipo = (v: unknown, t: string) => (t === "integer" ? Number.isInteger(v) : tipo(v) === t);
const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const CONOCIDAS = new Set(["type", "const", "enum", "properties", "required", "additionalProperties", "items", "contains", "minItems", "maxItems", "minLength", "maxLength",
  "minimum", "maximum", "multipleOf", "pattern", "oneOf", "anyOf", "allOf", "not", "if", "then", "else", "dependentRequired", "format", "uniqueItems", "propertyNames"]);

/** Lista de incumplimientos; vacía si cumple. */
export function incumple(s: Esquema, v: any, en = "$"): string[] {
  if (typeof s === "boolean") return s ? [] : [`${en}: no permitido`];
  for (const k of Object.keys(s)) if (!CONOCIDAS.has(k)) throw new Error(`Palabra de JSON Schema sin comprobar: ${k}`);
  const e: string[] = [], ok = (c: unknown, m: string) => { if (!c) e.push(`${en}: ${m}`); };
  const vale = (x: Esquema) => !incumple(x, v, en).length;
  if (s.type) ok([s.type].flat().some((t: string) => esTipo(v, t)), `debe ser ${s.type}`);
  if ("const" in s) ok(igual(v, s.const), `debe ser ${JSON.stringify(s.const)}`);
  if (s.enum) ok(s.enum.some((x: unknown) => igual(x, v)), `«${v}» no está en la lista`);
  if (typeof v === "string") {
    ok(v.length >= (s.minLength ?? 0) && v.length <= (s.maxLength ?? Infinity), "largo no admitido");
    if (s.pattern) ok(new RegExp(s.pattern, "u").test(v), `no cumple ${s.pattern}`);
  }
  if (typeof v === "number") {
    ok(v >= (s.minimum ?? -Infinity) && v <= (s.maximum ?? Infinity), `${v} fuera de rango`);
    if (s.multipleOf) ok(Math.abs(v / s.multipleOf - Math.round(v / s.multipleOf)) < 1e-6, `${v} no es múltiplo de ${s.multipleOf}`);
  }
  if (Array.isArray(v)) {
    ok(v.length >= (s.minItems ?? 0) && v.length <= (s.maxItems ?? Infinity), `${v.length} elementos`);
    if (s.items) v.forEach((x, i) => e.push(...incumple(s.items, x, `${en}[${i}]`)));
    if (s.contains) ok(v.some((x) => !incumple(s.contains, x).length), "falta un elemento obligatorio");
  } else if (v && typeof v === "object") {
    for (const k of s.required ?? []) ok(Object.hasOwn(v, k), `falta ${k}`);
    for (const [k, otros] of Object.entries(s.dependentRequired ?? {}) as [string, string[]][]) if (k in v) for (const o of otros) ok(o in v, `${k} necesita ${o}`);
    for (const [k, x] of Object.entries(v)) {
      if (s.properties?.[k] !== undefined) e.push(...incumple(s.properties[k], x, `${en}.${k}`));
      else if (s.additionalProperties !== undefined) e.push(...incumple(s.additionalProperties, x, `${en}.${k}`));
    }
  }
  for (const x of s.allOf ?? []) e.push(...incumple(x, v, en));
  if (s.anyOf) ok(s.anyOf.some(vale), "no cumple ninguna opción de anyOf");
  if (s.oneOf) ok(s.oneOf.filter(vale).length === 1, `cumple ${s.oneOf.filter(vale).length} opciones de oneOf`);
  if (s.not !== undefined) ok(!vale(s.not), "combinación prohibida");
  if (s.if !== undefined) { const r = vale(s.if) ? s.then : s.else; if (r !== undefined) e.push(...incumple(r, v, en)); }
  return e;
}
