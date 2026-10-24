// The unsigned simulator fixture has no Keychain entitlement. Only unrelated
// UI preferences use this memory store; vault reads still go through Swift.
const values = new Map<string, string>();
export const getItemAsync = async (key: string) => values.get(key) ?? null;
export const setItemAsync = async (key: string, value: string) => { values.set(key, value); };
export const deleteItemAsync = async (key: string) => { values.delete(key); };
