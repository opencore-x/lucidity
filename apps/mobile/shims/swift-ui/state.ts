import * as React from 'react';

/**
 * `useNativeState` without the native half.
 *
 * On iOS this returns a `SharedObject` the SwiftUI view observes directly, so writing `.value`
 * updates the field without a React render. Here the same object is backed by a plain listener
 * set, and the shimmed `TextField` subscribes to it. The API has to match exactly — `.value`,
 * `.get()`, `.set()` and an assignable `.onChange` — because the call sites are the iOS files
 * unchanged.
 */
export type ObservableState<T> = {
  value: T;
  get(): T;
  set(value: T): void;
  onChange: ((value: T) => void) | null;
  /** Not in the iOS type. The shimmed views need a way to re-render on a write. */
  subscribe(listener: () => void): () => void;
};

export function useNativeState<T>(initialValue: T): ObservableState<T> {
  // `useState`'s lazy initializer rather than a ref, so the object is built exactly once and
  // is readable during the first render. `initialValue` is captured on the first render only,
  // which matches the iOS behaviour the call sites are written against.
  const [state] = React.useState<ObservableState<T>>(() => {
    let current = initialValue;
    let onChange: ((value: T) => void) | null = null;
    const listeners = new Set<() => void>();
    const observable: ObservableState<T> = {
      get value() {
        return current;
      },
      set value(next: T) {
        observable.set(next);
      },
      get() {
        return current;
      },
      set(next: T) {
        if (Object.is(current, next)) return;
        current = next;
        onChange?.(next);
        listeners.forEach((l) => l());
      },
      get onChange() {
        return onChange;
      },
      set onChange(next: ((value: T) => void) | null) {
        onChange = next;
      },
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    return observable;
  });
  return state;
}

/** Re-renders the caller whenever `state` is written to. */
export function useObserved<T>(state: ObservableState<T> | undefined): T | undefined {
  const subscribe = React.useCallback(
    (listener: () => void) => state?.subscribe(listener) ?? (() => {}),
    [state]
  );
  const snapshot = React.useCallback(() => state?.get(), [state]);
  return React.useSyncExternalStore(subscribe, snapshot, snapshot);
}
