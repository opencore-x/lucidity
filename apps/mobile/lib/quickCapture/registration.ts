export type CaptureCredential = {
  id: string;
  token: string;
  userId: string;
  sessionId: string;
  apiURL: string;
  expiresAt: number;
};
export type CaptureAccount = {
  userId: string;
  sessionId: string;
  apiURL: string;
  getToken: () => Promise<string | null>;
};
export interface CaptureNative {
  prepareAccount(userId: string, sessionId: string, apiURL: string): CaptureCredential;
  activateCredential(id: string, expiresAt: number): boolean;
  clearAccount(): CaptureCredential | null;
}
type Dependencies = {
  native: CaptureNative;
  register: (
    credential: CaptureCredential,
    account: CaptureAccount,
    signal: AbortSignal
  ) => Promise<{ id: string; expiresAt: number }>;
  revoke: (credential: CaptureCredential) => Promise<void>;
};
const identity = (a: CaptureAccount | null) =>
  a ? JSON.stringify([a.apiURL, a.userId, a.sessionId]) : null;

/** Single owner: registration is background work and cannot delay app rendering. */
export class QuickCaptureRegistration {
  private account: CaptureAccount | null = null;
  private generation = 0;
  private pending: AbortController | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly deps: Dependencies) {}

  setAccount(account: CaptureAccount | null) {
    if (account && identity(account) === identity(this.account)) {
      this.account = account;
      void this.refresh();
      return;
    }
    this.cancel();
    this.account = account;
    // Invalidate the old account synchronously, BEFORE any await or new token.
    if (account) {
      // Native preparation retains a matching credential across cold launches
      // and invalidates a different account before returning to JavaScript.
      this.deps.native.prepareAccount(account.userId, account.sessionId, account.apiURL);
      void this.refresh();
    } else this.clearCredential();
  }

  disable() {
    this.setAccount(null);
  }

  reconnect() {
    this.cancel();
    this.clearCredential();
    void this.refresh();
  }

  private clearCredential() {
    const previous = this.deps.native.clearAccount();
    if (previous) void this.deps.revoke(previous).catch(() => {});
  }

  private cancel() {
    this.generation++;
    clearTimeout(this.retry);
    this.pending?.abort();
    this.pending = null;
  }

  // Component cleanup cancels work; it must not remove a still-signed-in
  // account's credential when React remounts the provider or the app exits.
  suspend() {
    this.cancel();
  }

  async refresh() {
    const account = this.account;
    if (!account || this.pending) return;
    clearTimeout(this.retry);
    const generation = this.generation;
    const controller = new AbortController();
    this.pending = controller;
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const credential = this.deps.native.prepareAccount(
        account.userId,
        account.sessionId,
        account.apiURL
      );
      if (credential.expiresAt > Date.now() + 24 * 60 * 60 * 1000) return;
      const result = await abortable(
        this.deps.register(credential, account, controller.signal),
        controller.signal
      );
      if (generation !== this.generation || controller.signal.aborted) return;
      if (
        result.id !== credential.id ||
        !Number.isFinite(result.expiresAt) ||
        result.expiresAt <= Date.now()
      ) {
        throw new Error('Invalid shortcut registration response');
      }
      this.deps.native.activateCredential(result.id, result.expiresAt);
    } catch {
      // Preserve a valid credential on a transient registration failure. A new
      // installation stays unavailable until registration actually succeeds.
      if (generation === this.generation && this.account) {
        this.retry = setTimeout(() => void this.refresh(), 30_000);
      }
    } finally {
      clearTimeout(timeout);
      if (generation === this.generation) this.pending = null;
    }
  }
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new Error('Shortcut registration cancelled'));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}
