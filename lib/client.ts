// Small fetch wrapper for the browser. Throws ApiError with the server's code and message.
export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number, public requestId?: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...headers },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch {
    throw new ApiError("NETWORK_ERROR", "Couldn't reach the server. Check your connection and try again.", 0);
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const e = body?.error;
    throw new ApiError(e?.code ?? "HTTP_ERROR", e?.message ?? `Request failed (${res.status})`, res.status, e?.requestId);
  }
  return body as T;
}

// Shapes returned by the API, used by the pages.
export type Me = {
  user: { id: string; name: string; role: "customer" | "ops" };
  wallets: { id: string; name: string; currency: string; balance: number }[];
};
export type Txn = {
  id: string;
  type: "transfer" | "topup" | "refund" | "reversal";
  status: "pending" | "posted" | "failed" | "reversed";
  note: string;
  label: string;
  net: number;
  reversesId: string | null;
  reversedById: string | null;
  createdAt: string;
};
export type Beneficiary = { id: string; nickname: string; walletId: string; walletName: string; ownerName: string };
