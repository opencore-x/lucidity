package my.lucidity.pairedlan;

import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.net.Socket;
import java.util.Date;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.function.LongSupplier;
import javax.net.ssl.X509KeyManager;

public final class PairedLanEnrollmentLookup {
  interface Store {
    KeyStore.PrivateKeyEntry identity(String alias) throws Exception;
  }

  static final class AndroidKeyStore implements Store {
    @Override public KeyStore.PrivateKeyEntry identity(String alias) throws Exception {
      KeyStore store = KeyStore.getInstance("AndroidKeyStore");
      store.load(null);
      KeyStore.Entry entry = store.getEntry(alias, null);
      return entry instanceof KeyStore.PrivateKeyEntry ? (KeyStore.PrivateKeyEntry) entry : null;
    }
  }

  public static final class Scope {
    final String accountId, deviceId, computerId;
    final int protocol;

    Scope(String accountId, String deviceId, String computerId, int protocol) {
      this.accountId = accountId;
      this.deviceId = deviceId;
      this.computerId = computerId;
      this.protocol = protocol;
    }

    boolean matches(Scope other) {
      return other != null && protocol > 0 && protocol == other.protocol
          && accountId != null && !accountId.isEmpty() && accountId.equals(other.accountId)
          && deviceId != null && !deviceId.isEmpty() && deviceId.equals(other.deviceId)
          && computerId != null && !computerId.isEmpty() && computerId.equals(other.computerId);
    }
  }

  static final class Enrollment {
    final String handle, hostname, serviceName, alias;
    final Scope scope;
    final int port;
    final X509Certificate clientCertificate, root, peer;
    final long expiresAt;

    Enrollment(String handle, Scope scope, String hostname, String serviceName, int port, String alias,
               X509Certificate clientCertificate, X509Certificate root, X509Certificate peer, long expiresAt) {
      this.handle = handle;
      this.scope = scope;
      this.hostname = hostname;
      this.serviceName = serviceName;
      this.port = port;
      this.alias = alias;
      this.clientCertificate = clientCertificate;
      this.root = root;
      this.peer = peer;
      this.expiresAt = expiresAt;
    }
  }

  static final class Selection {
    final Enrollment record;
    private final long deadline;
    private Selection(Enrollment record, long deadline) { this.record = record; this.deadline = deadline; }
  }

  private final Store store;
  private final LongSupplier now;
  private final LongSupplier elapsed;
  // What remains of a lease at its first selection, so setting the date back does not extend it.
  private final Map<String, Long> deadlines = new HashMap<>();
  // Enrollment applies on a worker and JS withdraws synchronously. The TLS worker
  // reads the published selection to check that it is still authorized.
  private volatile Selection selected;
  private long revision = -1;

  /** {@code elapsed} counts milliseconds since boot, including sleep. */
  PairedLanEnrollmentLookup(LongSupplier elapsed) { this(new AndroidKeyStore(), System::currentTimeMillis, elapsed); }

  PairedLanEnrollmentLookup(Store store, LongSupplier now, LongSupplier elapsed) {
    this.store = store;
    this.now = now;
    this.elapsed = elapsed;
  }

  synchronized boolean replace(long revision, Scope active, boolean approved, Enrollment record) {
    if (revision <= this.revision) return false;
    this.revision = revision;
    selected = approved && record != null && record.scope != null && record.scope.matches(active)
      ? new Selection(record, deadlines.computeIfAbsent(record.handle + ":" + record.expiresAt,
          lease -> elapsed.getAsLong() + record.expiresAt - now.getAsLong())) : null;
    return true;
  }

  synchronized boolean retire(String handle) {
    Selection current = selected;
    if (current == null || !current.record.handle.equals(handle)) return false;
    selected = null;
    return true;
  }

  Selection selection(String handle, String hostname) {
    return selection(selected, handle, hostname);
  }

  private Selection selection(Selection current, String handle, String hostname) {
    if (!isCurrent(current)) return null;
    Enrollment record = current.record;
    return handle.matches("[A-Za-z0-9_-]{1,128}") && PairedLanHttps.validHost(hostname)
        && handle.equals(record.handle) && hostname.equals(record.hostname) && record.port > 0 && record.port <= 65535
        && record.alias != null && !record.alias.isEmpty() && record.serviceName != null && !record.serviceName.isEmpty()
        ? current : null;
  }

  Selection selection(Scope scope) {
    Selection current = selected;
    if (current == null || !current.record.scope.matches(scope)) return null;
    return selection(current, current.record.handle, current.record.hostname);
  }

  Selection selectionForEndpoint(String hostname) {
    Selection current = selected;
    return current == null ? null : selection(current, current.record.handle, hostname);
  }

  boolean isCurrent(Selection selection) {
    if (selection == null || selected != selection) return false;
    Enrollment record = selection.record;
    long instant = now.getAsLong();
    return instant < record.expiresAt && elapsed.getAsLong() < selection.deadline
      && validAt(record.clientCertificate, instant)
      && validAt(record.root, instant) && validAt(record.peer, instant);
  }

  private static boolean validAt(X509Certificate certificate, long instant) {
    return certificate != null && instant >= certificate.getNotBefore().getTime()
      && instant < certificate.getNotAfter().getTime();
  }

  X509KeyManager load(Selection selection) {
    try { return loadForRequest(selection); }
    catch (PairedLanHttps.Failure unavailable) { return null; }
  }

  X509KeyManager loadForRequest(Selection selection) throws PairedLanHttps.Failure {
    if (!isCurrent(selection)) return null;
    Enrollment record = selection.record;
    KeyStore.PrivateKeyEntry entry;
    try { entry = store.identity(record.alias); }
    catch (Exception unavailable) { throw new PairedLanHttps.Failure("LAN_KEY_UNAVAILABLE"); }
    if (entry == null) throw new PairedLanHttps.Failure("LAN_KEY_UNAVAILABLE");
    try {
      if (record.clientCertificate == null || record.root == null || record.peer == null) return null;
      if (!(entry.getCertificate() instanceof X509Certificate)) return null;
      X509Certificate leaf = (X509Certificate) entry.getCertificate();
      leaf.checkValidity(new Date(now.getAsLong()));
      if (!MessageDigest.isEqual(leaf.getEncoded(), record.clientCertificate.getEncoded())) return null;
      Certificate[] chain = entry.getCertificateChain();
      X509Certificate[] certificates = new X509Certificate[chain.length];
      for (int i = 0; i < chain.length; i++) {
        if (!(chain[i] instanceof X509Certificate)) return null;
        certificates[i] = (X509Certificate) chain[i];
      }
      return isCurrent(selection) ? new ClientIdentity(record.alias, entry.getPrivateKey(), certificates) : null;
    } catch (Exception denied) {
      return null;
    }
  }

  static void checkSigning(X509KeyManager client, Enrollment record) throws PairedLanHttps.Failure {
    try {
      Signature signature = Signature.getInstance("SHA256withECDSA");
      signature.initSign(client.getPrivateKey(record.alias));
      signature.update(new byte[] {0});
      signature.sign();
    } catch (Exception unavailable) {
      throw new PairedLanHttps.Failure("LAN_KEY_UNAVAILABLE");
    }
  }

  private static final class ClientIdentity implements X509KeyManager {
    private final String alias;
    private final PrivateKey key;
    private final X509Certificate[] chain;

    ClientIdentity(String alias, PrivateKey key, X509Certificate[] chain) {
      this.alias = alias;
      this.key = key;
      this.chain = chain;
    }

    @Override public String[] getClientAliases(String keyType, Principal[] issuers) {
      if (!key.getAlgorithm().equalsIgnoreCase(keyType)) return null;
      if (issuers != null && issuers.length != 0) {
        for (Principal issuer : issuers) {
          for (X509Certificate certificate : chain) {
            if (Objects.equals(issuer, certificate.getIssuerX500Principal())) return new String[] {alias};
          }
        }
        return null;
      }
      return new String[] {alias};
    }

    @Override public String chooseClientAlias(String[] keyTypes, Principal[] issuers, Socket socket) {
      if (keyTypes != null) for (String keyType : keyTypes) {
        if (getClientAliases(keyType, issuers) != null) return alias;
      }
      return null;
    }

    @Override public X509Certificate[] getCertificateChain(String selected) { return alias.equals(selected) ? chain.clone() : null; }
    @Override public PrivateKey getPrivateKey(String selected) { return alias.equals(selected) ? key : null; }
    @Override public String[] getServerAliases(String keyType, Principal[] issuers) { return null; }
    @Override public String chooseServerAlias(String keyType, Principal[] issuers, Socket socket) { return null; }
  }
}
