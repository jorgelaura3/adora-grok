// Hace un pedido real de cada tipo a un motor y muestra qué llegó.
//   npm run probar-motor -- --motor grokbot --tipo imagen
import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { serve } from "@hono/node-server";
import { crearApp, leerConfig } from "../src/server/app.ts";
import { motorPorDefecto } from "../src/server/engines/registry.ts";
import type { PedidoMotor } from "../src/shared/engine.ts";

const PEDIDOS: Record<string, PedidoMotor> = {
  texto: {
    kind: "text", prompt: "Escribe en español tres titulares cortos para vender una licuadora portátil.",
    jsonSchema: { type: "object", properties: { titulares: { type: "array", items: { type: "string", minLength: 1 }, minItems: 3, maxItems: 3 } }, required: ["titulares"], additionalProperties: false },
  },
  imagen: { kind: "image", prompt: "Foto de una licuadora portátil roja sobre una mesa de cocina, luz de mañana, sin texto.", aspect: "9:16" },
  video: { kind: "video", prompt: "Una licuadora portátil roja prepara un batido de fresa sobre una mesa de cocina. Cámara lenta que se acerca. Sin texto.", aspect: "9:16", seconds: 6, audio: false },
  voz: { kind: "voice", prompt: "Prepara tu batido donde quieras, en menos de un minuto.", language: "es", voice: "cercano" },
  musica: { kind: "music", prompt: "Pop alegre e instrumental para un anuncio de cocina", seconds: 15 },
};
const USO = `Uso: npm run probar-motor -- [--motor grokbot] [--tipo ${Object.keys(PEDIDOS).join("|")}] [--prompt "…"] [--solo-costo]
Sin --tipo hace un pedido de cada tipo. Sin --motor usa la variable MOTOR.
Con --solo-costo muestra el costo estimado y no pide nada.`;

function leerArgumentos() {
  const { values } = parseArgs({ options: { motor: { type: "string" }, tipo: { type: "string" }, prompt: { type: "string" }, "solo-costo": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  const tipo = values.tipo?.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (tipo !== undefined && !Object.hasOwn(PEDIDOS, tipo)) throw new Error(`Tipo desconocido: ${values.tipo}`);
  return { ...values, tipos: tipo ? [tipo] : Object.keys(PEDIDOS) };
}

async function main() {
  let args: ReturnType<typeof leerArgumentos>;
  try { args = leerArgumentos(); } catch (e) { console.error(`${(e as Error).message}\n${USO}`); return 2; }
  if (args.help) { console.log(USO); return 0; }

  const envFile = join(import.meta.dirname, "../.env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  // Con disco local, un bot de esta máquina entrega aquí; por eso se abre un servidor propio.
  let atender: (r: Request) => Response | Promise<Response> = () => new Response(null, { status: 503 });
  const { servidor, port } = await new Promise<{ servidor: ReturnType<typeof serve>; port: number }>((ok) => {
    const s = serve({ fetch: (r) => atender(r), port: 0, hostname: "127.0.0.1" }, (i: AddressInfo) => ok({ servidor: s, port: i.port }));
  });
  const config = leerConfig();
  const studio = await crearApp({ ...config, env: { ...config.env, PUBLIC_URL: `http://127.0.0.1:${port}` } });
  atender = (r) => studio.app.fetch(r);

  const motor = args.motor ?? motorPorDefecto(config.env);
  let fallos = 0;
  try {
    for (const tipo of args.tipos) {
      const pedido = { ...PEDIDOS[tipo]!, ...(args.prompt && { prompt: args.prompt }) };
      const inicio = Date.now();
      try {
        const usd = studio.engines.resolve(pedido.kind, motor).costo?.(pedido) ?? null;
        console.log(`${tipo}: costo estimado ${usd === null ? "desconocido" : `${usd} USD`}`);
        if (args["solo-costo"]) continue;
        console.log(`${tipo}: pidiendo a ${motor}…`);
        const r = await studio.engines.run(pedido, { motor, onStart: (id) => console.log(`  pedido    ${id}`) });
        console.log(`  listo en  ${Math.round((Date.now() - inicio) / 1000)} s`);
        if (r.key) {
          console.log(`  archivo   ${r.key}`);
          console.log(`  tamaño    ${((await studio.storage.head(r.key))!.size / 1024).toFixed(0)} KB`);
        } else console.log(`  respuesta ${JSON.stringify(r.json)}`);
        if (r.duration) console.log(`  duración  ${r.duration} s`);
        if (r.words) console.log(`  palabras  ${r.words.length} con tiempos`);
        if (r.model) console.log(`  modelo    ${r.model}`);
      } catch (e) {
        fallos++;
        console.error(`  falló     ${(e as Error).message}`);
      }
    }
  } finally {
    servidor.close();
    await studio.close();
  }
  return fallos ? 1 : 0;
}

process.exit(await main());
