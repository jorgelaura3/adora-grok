import { randomUUID } from "node:crypto";
import { constants, mkdirSync } from "node:fs";
import { copyFile, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Almacen } from "../contracts.ts";
import { ArchivoNoEncontrado, exigirClave, nuevaClave, tipoPorClave } from "./claves.ts";

const noExiste = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";

/** Escribe en un temporal vecino y renombra: nadie ve un archivo a medias. */
export async function escribirAtomico(dir: string, key: string, escribir: (tmp: string) => Promise<unknown>) {
  const tmp = join(dir, `.${randomUUID()}.tmp`);
  try {
    await escribir(tmp);
    await rename(tmp, join(dir, key));
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

/** El tipo se deduce de la extensión de la clave; `baseUrl` es la dirección de este servidor. */
export function almacenDisco(dir: string, baseUrl: string): Almacen {
  mkdirSync(dir, { recursive: true });
  const ruta = (key: string) => { exigirClave(key); return join(dir, key); };
  const url = async (key: string) => { exigirClave(key); return `${baseUrl.replace(/\/+$/, "")}/api/files/${key}`; };

  async function head(key: string) {
    try {
      return { key, size: (await stat(ruta(key))).size, contentType: tipoPorClave(key) };
    } catch (e) {
      if (noExiste(e)) return null;
      throw e;
    }
  }
  return {
    remoto: false,
    async put(key, data) {
      exigirClave(key);
      await escribirAtomico(dir, key, (tmp) =>
        data instanceof Uint8Array ? writeFile(tmp, data) : copyFile(data.path, tmp, constants.COPYFILE_FICLONE));
      return (await head(key))!;
    },
    head,
    async get(key) {
      try { return await readFile(ruta(key)); }
      catch (e) { throw noExiste(e) ? new ArchivoNoEncontrado(key) : e; }
    },
    async local(key) {
      if (!(await head(key))) throw new ArchivoNoEncontrado(key);
      return ruta(key);
    },
    delete: (key) => rm(ruta(key), { force: true }),
    presignPut: url,
    presignGet: url,
    nuevaClave,
  };
}
