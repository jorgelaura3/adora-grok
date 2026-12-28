// Respuestas del motor simulado para ángulos y guiones: coherentes, en español y sin red.
import type { PedidoTexto } from "../../shared/engine.ts";
import type { Angulo, Brief, Escena, Guion } from "../../shared/schemas.ts";
import { registrarRespuestaMock } from "../engines/mock/respuestas.ts";
import { TITULO_ENTREVISTA } from "./entrevista.ts";
import { leerBloque } from "./pedir.ts";
import { TAREA } from "./prompts.ts";
import type { Momento } from "./reparto.ts";

type Ficha = Omit<Brief, "destino"> & { llamado: string };
type Objetivo = Escena["objetivo"];

const VOZ: Record<Objetivo, ((marca: string) => string)[]> = {
  gancho: [() => "¿También empiezas el día con este problema?", () => "Mira bien, porque esto te suena.", () => "Hay algo que casi nadie te cuenta."],
  problema: [
    () => "Lo dejas para después y todo se complica.", () => "Pruebas soluciones que nunca terminan de funcionar.", () => "Y al final pierdes tiempo y ganas.",
    () => "Cada día es la misma historia.", () => "Hasta los planes más simples se enredan.", () => "Y vuelves otra vez al principio.",
  ],
  producto: [
    (m) => `Por eso existe ${m}.`, () => "Se usa sin complicarte la rutina.", () => "Cada parte está pensada para ayudarte.",
    () => "Lo tienes a mano cuando lo necesitas.", () => "Fíjate cómo trabaja de cerca.", () => "Así de simple es usarlo.",
  ],
  resultado: [() => "Y tu día vuelve a fluir.", () => "Ahora lo resuelves con calma.", () => "La diferencia se nota en tu rutina."],
  oferta: [(m) => `Pide ${m} y aprovecha la oferta.`, () => "Es un buen momento para probarlo.", () => "Tu próxima mañana puede ser distinta."],
};
const PLANO: Record<Objetivo, ((producto: string) => string)[]> = {
  gancho: [() => "Primer plano de una persona joven que se detiene sorprendida en la cocina de su casa, luz de mañana.", () => "Plano medio de una mesa desordenada junto a una ventana; la cámara se acerca despacio."],
  problema: [() => "Plano medio de una persona joven que busca algo apurada entre los objetos de una mesa, luz fría.", () => "Plano cerrado de unas manos que dejan un objeto viejo sobre la mesa con gesto cansado.", () => "Plano general de una cocina desordenada mientras una persona joven mira la hora."],
  producto: [(p) => `Primer plano de ${p}, sobre una mesa de madera clara; la cámara gira despacio.`, (p) => `Plano cerrado de unas manos que toman ${p}, y empiezan a usarlo.`, (p) => `Plano macro de los detalles de ${p}, con luz lateral suave.`],
  resultado: [(p) => `Plano medio de una persona joven que sonríe con ${p}, en la mano, luz cálida.`, (p) => `Una persona joven sale de casa tranquila y lleva ${p}, luz de la mañana.`],
  oferta: [(p) => `Plano frontal de ${p}, en el centro de una mesa limpia; la cámara se acerca despacio.`, (p) => `Unas manos ofrecen ${p}, hacia la cámara, luz cálida.`],
};

const corto = (t: string, max: number) => (t.length <= max ? t : t.slice(0, max).replace(/\s+\S*$/, ""));

const MAS = ["y te cuento por qué", "sin vueltas ni complicaciones", "como te pasa a ti", "todos los días en casa", "con lo que ya tienes", "aunque tengas muy poco rato", "desde la primera vez", "y se nota enseguida"];
/** Con una duración pedida, la frase se alarga hasta caber justo. */
function alargar(texto: string, { min, max }: { min: number; max: number }, i: number): string {
  const p = texto.replace(/[.\s]+$/, "").split(" "), cierra = /[?!]$/.test(p.at(-1)!);
  const n = i % 2 ? max : min, sobra = p.length < n;
  for (let k = i; p.length < n; k++) p.push(...`${cierra && k === i ? "Pues" : ""} ${MAS[k % MAS.length]!}`.trim().split(" "));
  return `${p.slice(0, sobra ? n : max).join(" ")}${cierra && p.length <= max && /[?!]$/.test(p.at(-1)!) ? "" : "."}`;
}

/** Recorre cada banco en orden para que dos escenas seguidas no sean iguales. */
function turnos<T>(banco: Record<Objetivo, T[]>) {
  const usados: Partial<Record<Objetivo, number>> = {};
  return (o: Objetivo): T => { const i = usados[o] ?? 0; usados[o] = i + 1; return banco[o][i % banco[o].length]!; };
}

function visuales(f: Ficha, momentos: Momento[]) {
  const plano = turnos(PLANO);
  return momentos.map(({ objetivos }, i) => {
    // Con pocas escenas una junta varios momentos; la última debe quedarse con la oferta.
    const objetivo = (i === momentos.length - 1 ? objetivos.at(-1) : objetivos[0])!;
    const hablante = ["Ana", "Luis"][i % 2]!, queSeVe = plano(objetivo)(`${f.marca}, ${corto(f.queVende, 80)}`);
    return { objetivo, hablante, queSeVe, personajes: queSeVe.toLowerCase().includes("persona joven") ? [hablante] : [] };
  });
}

const personajes = [
  { nombre: "Ana", descripcion: "Mujer joven de unos treinta años, piel morena, pelo negro largo, blusa amarilla." },
  { nombre: "Luis", descripcion: "Hombre joven de unos treinta años, piel clara, pelo castaño corto, camisa azul." },
];
const cierre = (f: Ficha) => ({ titular: corto(f.marca, 40), oferta: f.oferta, detalle: f.beneficios[0] ?? "", llamado: f.llamado });
const copy = (f: Ficha) => ({
  titulo: corto(f.oferta || f.marca, 40),
  textoPrincipal: [f.dolor || "¿Buscas algo más simple para tu día?", `${f.marca}: ${f.queVende}`, ...f.beneficios.slice(0, 3).map((b) => `✅ ${b}`), f.oferta, f.llamado].filter(Boolean).join("\n"),
  mensajePrecargado: /whatsapp|mensaje/i.test(f.llamado) ? `Hola, quiero información de ${f.marca}.` : "",
});

const IDEAS: [nombre: string, motivacion: string, gancho: string, situacion: string][] = [
  ["Mañana sin prisa", "Quiere empezar el día con calma", "¿Tu mañana siempre es una carrera?", "En la cocina, justo antes de salir de casa"],
  ["Por dentro", "Le da curiosidad saber cómo funciona", "Esto pasa cuando lo miras por dentro", "Muy cerca del producto, mientras funciona"],
  ["La solución de siempre", "Está cansado de que lo habitual falle", "Lo de siempre ya no te ayuda", "Una mesa llena de intentos anteriores"],
  ["Siempre contigo", "Necesita algo que lo acompañe", "¿Y si lo tuvieras a mano?", "En la calle, camino al trabajo"],
  ["Regalo útil", "Quiere quedar bien con alguien cercano", "Deja de regalar cosas que nadie usa", "Una sobremesa en familia"],
  ["Yo tampoco creía", "Duda antes de comprar", "Yo también pensé que no servía", "Alguien lo mira con desconfianza y lo prueba"],
  ["Menos desorden", "Le molesta tener demasiadas cosas", "Tu mesa no necesita otra cosa inútil", "Un rincón de la casa lleno de objetos"],
  ["Tiempo para ti", "Busca un momento propio", "¿Hace cuánto no descansas un rato?", "Al final de la tarde, en el sofá"],
  ["Primera vez", "Teme que sea difícil de usar", "Mira qué simple es la primera vez", "Alguien abre la caja y empieza"],
  ["Lo que nadie dice", "Quiere entender la causa del problema", "El problema no es lo que crees", "Una conversación entre amigos"],
];

function angulos({ prompt, jsonSchema }: PedidoTexto): { angulos: Angulo[] } {
  const f = leerBloque<Ficha>(prompt, "ficha")!;
  const vistos = (leerBloque<string[]>(prompt, "evitar") ?? []).map((v) => v.toLowerCase());
  const cantidad: number = (jsonSchema as any).properties.angulos.minItems;
  const salida: Angulo[] = [];
  // Agotadas las ideas, se repiten con otra entrada para no quedarse sin respuesta.
  for (let i = 0; salida.length < cantidad; i++) {
    const [nombre, motivacion, gancho, situacion] = IDEAS[i % IDEAS.length]!;
    const otra = "Otra vez: ".repeat(Math.floor(i / IDEAS.length));
    const a = {
      nombre: `${otra}${nombre}`, gancho: `${otra}${gancho}`,
      motivacion: `${motivacion}${f.publico ? ` (${f.publico})` : ""}.`, situacion: `${situacion}, con ${f.marca}.`,
    };
    if (!vistos.some((v) => v === a.nombre.toLowerCase() || v === a.gancho.toLowerCase())) salida.push(a);
  }
  return { angulos: salida };
}

function guion({ prompt }: PedidoTexto) {
  const f = leerBloque<Ficha>(prompt, "ficha")!;
  const angulo = leerBloque<Angulo>(prompt, "angulo");
  const voz = turnos(VOZ);
  // En una entrevista Ana es quien pregunta.
  const entrevista = prompt.includes(TITULO_ENTREVISTA);
  const nombre = (n: string) => (entrevista && n === "Ana" ? "Reportera" : n);
  const decir = (texto: string, i: number) => (entrevista && i % 2 === 0 && i < 3 && !texto.includes("?") ? `¿${texto.replace(/^¿|[.\s]+$/g, "")}?` : texto);
  const [, min, max] = /tiene entre (\d+) y (\d+) palabras/.exec(prompt) ?? [];
  const [, minCierre, maxCierre] = /`cierre\.voz` tiene de (\d+) a (\d+)/.exec(prompt) ?? [], vozCierre = `${f.marca} te espera. ${f.llamado}.`;
  const largo = (texto: string, i: number) => (max ? alargar(texto, { min: +min!, max: +max }, i) : texto);
  return {
    titulo: `${f.marca}: ${angulo?.nombre ?? "un día más simple"}`,
    angulo: angulo?.motivacion || "Resolver un problema diario sin complicarse.",
    personajes: personajes.map((p) => ({ ...p, nombre: nombre(p.nombre) })),
    escenas: visuales(f, leerBloque<Momento[]>(prompt, "escenas")!).map((e, i) => ({
      ...e, hablante: nombre(e.hablante), personajes: e.personajes.map(nombre), voz: decir(largo(i === 0 && angulo ? angulo.gancho : voz(e.objetivo)(f.marca), i), i),
    })),
    cierre: { ...cierre(f), voz: maxCierre ? alargar(vozCierre, { min: +minCierre!, max: +maxCierre }, 1) : vozCierre },
    copy: copy(f),
  };
}

function propio({ prompt }: PedidoTexto) {
  const f = leerBloque<Ficha>(prompt, "ficha")!;
  return { titulo: `${f.marca}: guion propio`, angulo: "", personajes, escenas: visuales(f, leerBloque<Momento[]>(prompt, "escenas")!), cierre: cierre(f), copy: copy(f) };
}

/** Cambia la escena que nombra la nota, o la primera, para que el ajuste se note. */
function ajuste({ prompt }: PedidoTexto) {
  const g = leerBloque<Guion>(prompt, "guion")!;
  const pedida = Number(/escena\s+(\d+)/i.exec(leerBloque<string>(prompt, "nota")!)?.[1] ?? 1);
  (g.escenas[pedida - 1] ?? g.escenas[0]!).voz = "Así queda esta escena con tu cambio.";
  return g;
}

for (const [tarea, responder] of [[TAREA.angulos, angulos], [TAREA.guion, guion], [TAREA.propio, propio], [TAREA.ajuste, ajuste]] as const)
  registrarRespuestaMock((p) => p.prompt.startsWith(tarea), responder);
