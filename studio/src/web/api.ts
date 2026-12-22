export class ApiError extends Error {
  constructor(message: string, public status: number, public detalles: { campo: string; mensaje: string }[] = []) { super(message); }
}
/** Llama a la API; los objetos se envían como JSON. */
export async function api<T>(path: string, init: Omit<RequestInit, "body"> & { body?: unknown } = {}): Promise<T> {
  const raw = init.body instanceof FormData || init.body instanceof Blob || init.body === undefined;
  const res = await fetch(`/api${path}`, {
    ...init,
    body: raw ? (init.body as BodyInit | undefined) : JSON.stringify(init.body),
    headers: raw ? init.headers : { "Content-Type": "application/json", ...init.headers },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `Error ${res.status}`, res.status, data.detalles);
  return data as T;
}
