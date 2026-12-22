import { join } from "node:path";
import type { Modulo } from "../contracts.ts";
import { almacenDisco } from "./disco.ts";
import { almacenR2, credencialesR2 } from "./r2.ts";
import { rutasArchivos } from "./rutas.ts";

export default {
  name: "storage",
  order: 0,
  setup(ctx) {
    const { dataDir, env, port } = ctx.config;
    const cred = credencialesR2(env);
    if (!cred && (env.R2_ACCOUNT_ID || env.R2_ACCESS_KEY_ID || env.R2_SECRET_ACCESS_KEY))
      console.warn("Faltan variables R2_*: los archivos se guardan en el disco local.");
    ctx.storage = cred
      ? almacenR2(cred, join(dataDir, "cache"))
      : almacenDisco(join(dataDir, "files"), env.PUBLIC_URL || `http://localhost:${port}`);
    rutasArchivos(ctx.app, ctx.storage);
  },
} satisfies Modulo;
