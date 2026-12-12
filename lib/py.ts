import { log } from "@/lib/api";

// Client for the FastAPI service. Every call has a short timeout, and callers decide
// how to degrade when it's unavailable: core money movement never depends on it.

export function pyBaseUrl(): string {
  if (process.env.PY_SERVICE_URL) return process.env.PY_SERVICE_URL.replace(/\/$/, "");
  const host =
    process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
  return host ? `https://${host}` : "http://127.0.0.1:8787";
}

export class PyUnavailable extends Error {}

export async function callPy<T>(path: string, body: unknown, requestId?: string, timeoutMs = 2500): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${pyBaseUrl()}/api/py${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(requestId ? { "x-request-id": requestId } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (err) {
    log("warn", "python service unreachable", { path, requestId, error: String(err) });
    throw new PyUnavailable("Calculation service unavailable");
  }
  if (!res.ok) {
    log("warn", "python service error", { path, requestId, status: res.status });
    throw new PyUnavailable(`Calculation service returned ${res.status}`);
  }
  return (await res.json()) as T;
}

/** Transfer fee in cents, or null if the service can't be reached (the fee is then waived). */
export async function quoteFee(amount: number, requestId?: string): Promise<number | null> {
  try {
    const { fee } = await callPy<{ fee: number }>("/fees", { amount }, requestId);
    return Number.isSafeInteger(fee) && fee >= 0 ? fee : null;
  } catch (err) {
    if (err instanceof PyUnavailable) return null;
    throw err;
  }
}
