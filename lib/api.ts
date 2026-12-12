import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import { AppError } from "@/lib/errors";

export type Ctx = { requestId: string };

export function log(level: "info" | "warn" | "error", msg: string, data: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, at: new Date().toISOString(), ...data }));
}

export function errorBody(code: string, message: string, requestId: string) {
  return { error: { code, message, requestId } };
}

/**
 * Wrap a route handler: adds a request id, structured logs, and turns errors into
 * { error: { code, message, requestId } }. Unexpected errors never leak details.
 */
export function route<A extends unknown[]>(
  fn: (req: Request, ctx: Ctx, ...rest: A) => Promise<Response | unknown>,
) {
  return async (req: Request, ...rest: A): Promise<Response> => {
    const requestId = req.headers.get("x-request-id") ?? randomUUID();
    const started = Date.now();
    const headers = { "x-request-id": requestId };
    const path = new URL(req.url).pathname;
    try {
      const out = await fn(req, { requestId }, ...rest);
      const res = out instanceof Response ? out : Response.json(out, { headers });
      res.headers.set("x-request-id", requestId);
      log("info", "request", { requestId, method: req.method, path, status: res.status, ms: Date.now() - started });
      return res;
    } catch (err) {
      if (err instanceof AppError) {
        log("warn", "request failed", { requestId, method: req.method, path, status: err.status, code: err.code });
        return Response.json(errorBody(err.code, err.message, requestId), { status: err.status, headers });
      }
      if (err instanceof ZodError) {
        const message = err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
        log("warn", "validation failed", { requestId, method: req.method, path, message });
        return Response.json(errorBody("VALIDATION_ERROR", message, requestId), { status: 400, headers });
      }
      log("error", "unhandled error", { requestId, method: req.method, path, error: String(err) });
      return Response.json(errorBody("INTERNAL_ERROR", "Something went wrong", requestId), { status: 500, headers });
    }
  };
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError("INVALID_JSON", "Request body must be valid JSON");
  }
}
