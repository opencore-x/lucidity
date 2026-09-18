// The unsigned simulator build has no Keychain entitlement. Routing metadata
// uses this isolated in-memory store; production retains the real SecureStore.
const values = new Map<string, string>();
export const getItemAsync = async (key: string) => values.get(key) ?? null;
export const setItemAsync = async (key: string, value: string) => {
  values.set(key, value);
};
export const deleteItemAsync = async (key: string) => {
  values.delete(key);
};
export const WHEN_UNLOCKED = 0;
