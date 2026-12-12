import { log, route } from "@/lib/api";
import { SIGNATURE_HEADER, handleWebhook } from "@/lib/provider";

// Provider webhook. The signature covers the raw body, so read it as text before parsing.
// Duplicates return 200 so the provider stops retrying, and change nothing.
export const POST = route(async (req, { requestId }) => {
  const raw = await req.text();
  const result = await handleWebhook(raw, req.headers.get(SIGNATURE_HEADER));
  log("info", "webhook processed", { requestId, ...result });
  return { received: true, ...result };
});
