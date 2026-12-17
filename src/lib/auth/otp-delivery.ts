import { AsyncLocalStorage } from "node:async_hooks";

interface OtpDeliveryState {
  error: Error | null;
}

const otpDeliveryStorage = new AsyncLocalStorage<OtpDeliveryState>();

/**
 * Runs an async auth handler while tracking any email delivery failure
 * that Better Auth's background-task wrapper might otherwise swallow.
 */
export async function runWithOtpDeliveryTracking<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; deliveryError: Error | null }> {
  const state: OtpDeliveryState = { error: null };
  return otpDeliveryStorage.run(state, async () => {
    const result = await fn();
    return { result, deliveryError: state.error };
  });
}

/**
 * Records an email delivery failure for the active auth request, if tracked.
 */
export function recordOtpDeliveryError(error: unknown): void {
  const store = otpDeliveryStorage.getStore();
  if (store) {
    store.error = error instanceof Error ? error : new Error(String(error));
  }
}
