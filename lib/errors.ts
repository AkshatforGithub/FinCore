// One error type for expected failures. Routes turn it into
// { error: { code, message, requestId } } with the given HTTP status.
export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  // Drizzle wraps driver errors; the pg error sits on .cause.
  const e = ((err as { cause?: unknown })?.cause ?? err) as { code?: string; constraint?: string };
  return e?.code === "23505" && (!constraint || e.constraint === constraint);
}
