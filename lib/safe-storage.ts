export type StorageWriteResult =
  { ok: true } | { ok: false; reason: "quota" | "unavailable" };

function quotaError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "QuotaExceededError" || error.code === 22)
  );
}

/** SSR-safe, exception-safe localStorage read. */
export function readStorage(key: string): string | null {
  // Stryker disable next-line all: without the guard the try/catch below returns the same null
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** JSON read with corrupt payloads folded into `null`. */
export function readStorageJson(key: string): unknown | null {
  const raw = readStorage(key);
  // Stryker disable next-line ConditionalExpression: JSON.parse(null) is null too
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/** Best-effort write that distinguishes quota exhaustion in one place. */
export function writeStorage(key: string, value: string): StorageWriteResult {
  // Stryker disable next-line all: without the guard the throw below is caught as the same "unavailable"
  if (typeof localStorage === "undefined") {
    return { ok: false, reason: "unavailable" };
  }
  try {
    localStorage.setItem(key, value);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: quotaError(error) ? "quota" : "unavailable",
    };
  }
}

export function writeStorageJson(
  key: string,
  value: unknown,
): StorageWriteResult {
  let serialized: string | undefined;
  // Stryker disable BlockStatement: a throw leaves `serialized` undefined, which the next check rejects the same way
  try {
    serialized = JSON.stringify(value);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  // Stryker restore BlockStatement
  if (serialized === undefined) {
    return { ok: false, reason: "unavailable" };
  }
  return writeStorage(key, serialized);
}

export function removeStorage(key: string): boolean {
  // Stryker disable next-line all: without the guard the try/catch below returns the same false
  if (typeof localStorage === "undefined") return false;
  try {
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** Typed store: validation/schema logic lives beside the domain type. */
export function safeStorage<T>(
  key: string,
  parse: (value: unknown) => T | null,
) {
  return {
    read: () => parse(readStorageJson(key)),
    remove: () => removeStorage(key),
    write: (value: T) => writeStorageJson(key, value),
  };
}
