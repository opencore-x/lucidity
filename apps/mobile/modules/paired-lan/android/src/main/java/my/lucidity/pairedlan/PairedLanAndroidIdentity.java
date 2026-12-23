package my.lucidity.pairedlan;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.ByteArrayInputStream;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.ECGenParameterSpec;
import java.util.Arrays;
import java.util.UUID;

/** Key custody for the native enrollment owner. Only public key bytes leave the store. */
final class PairedLanAndroidIdentity {
  static final class Prepared {
    final String handle;
    final byte[] publicKey;

    Prepared(String handle, byte[] publicKey) {
      this.handle = handle;
      this.publicKey = publicKey;
    }
  }

  Prepared prepare() throws Exception {
    String handle = UUID.randomUUID().toString();
    KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
    generator.initialize(new KeyGenParameterSpec.Builder(alias(handle), KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
        .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
        .setDigests(KeyProperties.DIGEST_SHA256)
        .build());
    return new Prepared(handle, generator.generateKeyPair().getPublic().getEncoded());
  }

  byte[] sign(String handle, byte[] message) throws Exception {
    if (message.length < 1 || message.length > 4096) throw new IllegalArgumentException("Invalid LAN proof.");
    Signature signer = Signature.getInstance("SHA256withECDSA");
    signer.initSign(entry(store(), alias(handle)).getPrivateKey());
    signer.update(message);
    return signer.sign();
  }

  /** The native owner has verified the active pairing and lease before installation. */
  String install(String handle, byte[] client, byte[] anchor) throws Exception {
    KeyStore store = store();
    String alias = alias(handle);
    KeyStore.PrivateKeyEntry current = entry(store, alias);
    X509Certificate leaf = certificate(client);
    X509Certificate ca = certificate(anchor);
    leaf.checkValidity();
    ca.checkValidity();
    boolean[] usage = leaf.getKeyUsage();
    var purposes = leaf.getExtendedKeyUsage();
    if (ca.getBasicConstraints() < 0 || leaf.getBasicConstraints() >= 0 ||
        !leaf.getIssuerX500Principal().equals(ca.getSubjectX500Principal()) ||
        usage == null || usage.length == 0 || !usage[0] ||
        purposes == null || !purposes.contains("1.3.6.1.5.5.7.3.2") ||
        !Arrays.equals(leaf.getPublicKey().getEncoded(), current.getCertificate().getPublicKey().getEncoded())) {
      throw new IllegalArgumentException("Invalid LAN client certificate.");
    }
    leaf.verify(ca.getPublicKey());
    store.setKeyEntry(alias, current.getPrivateKey(), null, new Certificate[] { leaf, ca });
    if (!Arrays.equals(store.getCertificate(alias).getEncoded(), leaf.getEncoded())) {
      throw new IllegalStateException("LAN client certificate installation failed.");
    }
    return alias;
  }

  void discard(String handle) throws Exception { store().deleteEntry(alias(handle)); }

  private static KeyStore.PrivateKeyEntry entry(KeyStore store, String alias) throws Exception {
    KeyStore.Entry entry = store.getEntry(alias, null);
    if (!(entry instanceof KeyStore.PrivateKeyEntry)) throw new IllegalStateException("LAN key is unavailable.");
    return (KeyStore.PrivateKeyEntry) entry;
  }

  private static String alias(String handle) {
    if (!UUID.fromString(handle).toString().equals(handle)) throw new IllegalArgumentException("Invalid LAN key handle.");
    return "lucidity.paired-lan." + handle;
  }

  private static KeyStore store() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    return store;
  }

  private static X509Certificate certificate(byte[] value) throws Exception {
    if (value.length < 1 || value.length > 6144) throw new IllegalArgumentException("Invalid LAN certificate.");
    return (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(value));
  }
}
