package my.lucidity.pairedlan;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.Signature;
import java.security.cert.Certificate;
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

  byte[] publicKey(String handle) throws Exception {
    return entry(store(), alias(handle)).getCertificate().getPublicKey().getEncoded();
  }

  /** Only called with a native-validated enrollment. */
  boolean install(PairedLanEnrollmentLookup.Enrollment enrollment) throws Exception {
    KeyStore store = store();
    KeyStore.PrivateKeyEntry current = entry(store, enrollment.alias);
    var leaf = enrollment.clientCertificate;
    if (!Arrays.equals(leaf.getPublicKey().getEncoded(), current.getCertificate().getPublicKey().getEncoded()))
      return false;
    store.setKeyEntry(enrollment.alias, current.getPrivateKey(), null, new Certificate[] { leaf, enrollment.root });
    return matches(store, enrollment);
  }

  boolean matches(PairedLanEnrollmentLookup.Enrollment enrollment) throws Exception {
    return matches(store(), enrollment);
  }

  private static boolean matches(KeyStore store, PairedLanEnrollmentLookup.Enrollment enrollment) throws Exception {
    Certificate[] chain = entry(store, enrollment.alias).getCertificateChain();
    return chain.length == 2 &&
      Arrays.equals(chain[0].getEncoded(), enrollment.clientCertificate.getEncoded()) &&
      Arrays.equals(chain[1].getEncoded(), enrollment.root.getEncoded());
  }

  void discard(String handle) throws Exception { store().deleteEntry(alias(handle)); }

  private static KeyStore.PrivateKeyEntry entry(KeyStore store, String alias) throws Exception {
    KeyStore.Entry entry = store.getEntry(alias, null);
    if (!(entry instanceof KeyStore.PrivateKeyEntry)) throw new IllegalStateException("LAN key is unavailable.");
    return (KeyStore.PrivateKeyEntry) entry;
  }

  static String alias(String handle) {
    if (!UUID.fromString(handle).toString().equals(handle)) throw new IllegalArgumentException("Invalid LAN key handle.");
    return "lucidity.paired-lan." + handle;
  }

  private static KeyStore store() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    return store;
  }

}
