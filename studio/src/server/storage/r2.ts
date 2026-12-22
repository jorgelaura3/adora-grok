import { existsSync, mkdirSync, openAsBlob } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as FlujoNode } from "node:stream/web";
import { setTimeout as esperar } from "node:timers/promises";
import { AwsClient } from "aws4fetch";
import type { Almacen } from "../contracts.ts";
import { ArchivoNoEncontrado, exigirClave, nuevaClave, tipoPorClave } from "./claves.ts";
import { escribirAtomico } from "./disco.ts";

const INTENTOS = 4;
const VENCE_SEG = 3600;

export interface CredencialesR2 { cuenta: string; clave: string; secreto: string; bucket: string }

/** null si falta alguna variable R2_*. */
export function credencialesR2(env: Record<string, string | undefined>): CredencialesR2 | null {
  const { R2_ACCOUNT_ID: cuenta, R2_ACCESS_KEY_ID: clave, R2_SECRET_ACCESS_KEY: secreto, R2_BUCKET_NAME: bucket } = env;
  return cuenta && clave && secreto && bucket ? { cuenta, clave, secreto, bucket } : null;
}

export function almacenR2(cred: CredencialesR2, cacheDir: string): Almacen {
  mkdirSync(cacheDir, { recursive: true });
  const cliente = new AwsClient({ accessKeyId: cred.clave, secretAccessKey: cred.secreto, service: "s3", region: "auto" });
  const descargas = new Map<string, Promise<string>>();

  function url(key: string) {
    exigirClave(key);
    return new URL(`https://${cred.cuenta}.r2.cloudflarestorage.com/${cred.bucket}/${key}`);
  }

  async function pedir(method: string, key: string, body?: Blob, contentType?: string) {
    const destino = url(key).toString();
    for (let intento = 1; ; intento++) {
      const req = await cliente.sign(destino, { method, body, headers: contentType ? { "Content-Type": contentType } : undefined });
      // Fuera de la firma, porque Cloudflare puede reescribirla. Sin compresión, Content-Length es el tamaño real.
      req.headers.set("Accept-Encoding", "identity");
      let error: Error;
      try {
        const res = await fetch(req);
        if (res.ok || res.status === 404) return res;
        await res.body?.cancel();
        error = new Error(`R2 respondió ${res.status} a ${method} ${key}`);
        if (res.status < 500 && res.status !== 429) intento = INTENTOS;
      } catch (e) {
        error = new Error(`No se pudo conectar con R2 (${method} ${key})`, { cause: e });
      }
      if (intento >= INTENTOS) throw error;
      await esperar(200 * 2 ** intento);
    }
  }

  async function leer(key: string) {
    const res = await pedir("GET", key);
    if (res.status === 404) throw new ArchivoNoEncontrado(key);
    return res;
  }

  async function firmar(method: "GET" | "PUT", key: string, expiresSec: number, contentType?: string) {
    const u = url(key);
    u.searchParams.set("X-Amz-Expires", String(expiresSec));
    const req = new Request(u, { method, headers: contentType ? { "Content-Type": contentType } : undefined });
    // allHeaders: sin esto aws4fetch deja Content-Type fuera de la firma.
    return (await cliente.sign(req, { aws: { signQuery: true, allHeaders: method === "PUT" } })).url;
  }

  return {
    remoto: true,
    async put(key, data, contentType) {
      const blob = data instanceof Uint8Array ? new Blob([data as Uint8Array<ArrayBuffer>]) : await openAsBlob(data.path);
      const res = await pedir("PUT", key, blob as Blob, contentType);
      if (!res.ok) throw new Error(`R2 no encontró el bucket al guardar ${key}`);
      await rm(join(cacheDir, key), { force: true });
      return { key, size: blob.size, contentType };
    },
    async head(key) {
      const res = await pedir("HEAD", key);
      if (res.status === 404) return null;
      return { key, size: Number(res.headers.get("content-length")), contentType: res.headers.get("content-type") ?? tipoPorClave(key) };
    },
    async get(key) {
      return new Uint8Array(await (await leer(key)).arrayBuffer());
    },
    async local(key) {
      exigirClave(key);
      const destino = join(cacheDir, key);
      if (existsSync(destino)) return destino;
      let descarga = descargas.get(key);
      if (!descarga) {
        descarga = (async () => {
          const res = await leer(key);
          await escribirAtomico(cacheDir, key, (tmp) => writeFile(tmp, res.body ? Readable.fromWeb(res.body as FlujoNode) : ""));
          return destino;
        })().finally(() => descargas.delete(key));
        descargas.set(key, descarga);
      }
      return descarga;
    },
    async delete(key) {
      await pedir("DELETE", key);
      await rm(join(cacheDir, key), { force: true });
    },
    presignPut: (key, contentType, expiresSec = VENCE_SEG) => firmar("PUT", key, expiresSec, contentType),
    presignGet: (key, expiresSec = VENCE_SEG) => firmar("GET", key, expiresSec),
    nuevaClave,
  };
}
