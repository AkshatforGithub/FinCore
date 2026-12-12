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

export type IntentStatus = "created" | "succeeded" | "failed" | "settled";
export type Topup = {
  id: string; walletId: string; amount: number; status: IntentStatus; transactionId: string | null;
  settledAmount: number | null; failureReason: string | null; createdAt: string; updatedAt: string;
};
export type SimAction = "succeed" | "fail" | "settle" | "settle_short" | "settlement_failed" | "replay";
export type Delivery =
  | { ok: true; duplicate: boolean; outcome: string; intentStatus?: string }
  | { ok: false; code: string; message: string };
export type SimResult = { event: { id: string; type: string }; deliveries: Delivery[] };
export type ReconRow = {
  intentId: string; walletId: string; ownerName: string; amount: number; intentStatus: IntentStatus;
  providerState: string; providerAmount: number | null; expectedLedger: number; ledgerNet: number;
  status: "matched" | "pending" | "break"; note: string; failureReason: string | null; transactionId: string | null;
  eventCount: number; createdAt: string;
};
export type ReconSummary = {
  intents: number; matched: number; pending: number; breaks: number;
  ledgerTotal: number; ledgerBalanced: boolean; clearingBalance: number;
};

export type Dispute = {
  id: string; transactionId: string; reason: string; status: "open" | "resolved" | "rejected";
  resolutionNote: string | null; reversalId: string | null; createdAt: string; resolvedAt: string | null;
  openedBy: string; openedByName: string; resolvedByName: string | null;
  txnType: string; txnStatus: Txn["status"]; txnNote: string; amount: number;
};
export type OpsTxn = {
  id: string; type: Txn["type"]; status: Txn["status"]; description: string; initiatedBy: string;
  amount: number; reversesId: string | null; reversedById: string | null; createdAt: string;
  legs: { walletId: string; owner: string | null; amount: number }[]; openDisputeId: string | null;
};
export type AuditEntry = {
  id: string; actor: string; action: string; entity: string; entityId: string; data: unknown; createdAt: string;
};
