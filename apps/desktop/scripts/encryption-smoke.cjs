// Exercise the real OS credential boundary with synthetic data only.
const { app, safeStorage } = require('electron');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const directory = mkdtempSync(join(tmpdir(), 'lucidity-encryption-'));
app.setName(process.platform === 'win32' ? 'Lucidity Build' : 'Lucidity Code'); app.setPath('userData', directory);
const deadline = setTimeout(() => { console.error('OS encryption did not respond'); app.exit(1); }, 30000);
app.whenReady().then(async () => {
  if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('OS encryption is unavailable');
  const original = randomBytes(32).toString('hex');
  const encrypted = await safeStorage.encryptStringAsync(original);
  if (encrypted.includes(Buffer.from(original))) throw new Error('Credential stored in plaintext');
  const decrypted = await safeStorage.decryptStringAsync(encrypted);
  if (decrypted.result !== original) throw new Error('Credential did not decrypt');
  console.log(`PASS: ${process.platform} OS encryption round trip`);
  clearTimeout(deadline); rmSync(directory, { recursive: true, force: true }); app.exit(0);
}).catch((error) => { console.error(error.message); clearTimeout(deadline); app.exit(1); });
