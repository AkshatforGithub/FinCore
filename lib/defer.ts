import { after } from "next/server";

/**
 * Run non-critical work after the response is sent (e.g. risk scoring).
 * Outside a Next.js request (unit tests, scripts) `after` isn't available, so the task
 * runs inline and the returned promise lets the caller wait for it.
 */
export async function runAfterResponse(task: () => Promise<void>): Promise<void> {
  try {
    after(task);
  } catch {
    await task();
  }
}
