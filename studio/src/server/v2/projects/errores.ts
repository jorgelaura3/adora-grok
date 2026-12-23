import { HTTPException } from "hono/http-exception";
export const error = (status: 400 | 404 | 409, message: string) => new HTTPException(status, { message });
