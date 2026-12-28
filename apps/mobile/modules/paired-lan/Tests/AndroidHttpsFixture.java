package my.lucidity.pairedlan;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.Socket;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.KeyStore;
import java.security.GeneralSecurityException;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Arrays;
import java.util.function.BooleanSupplier;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.X509KeyManager;

public class AndroidHttpsFixture {
  private static void check(boolean valid, String message) {
    if (!valid) throw new AssertionError(message);
  }

  private record FixtureEnrollment(X509KeyManager client, BooleanSupplier current) {}

  private static FixtureEnrollment enrolled(KeyStore.PrivateKeyEntry entry, X509Certificate root,
                                             X509Certificate peer, BooleanSupplier expirySignaled) {
    var leaf = (X509Certificate) entry.getCertificate();
    var scope = new PairedLanEnrollmentLookup.Scope("account", "device", "computer", 1);
    var otherDevice = new PairedLanEnrollmentLookup.Scope("account", "other", "computer", 1);
    var otherAccount = new PairedLanEnrollmentLookup.Scope("other", "device", "computer", 1);
    long[] now = { System.currentTimeMillis() };
    var record = new PairedLanEnrollmentLookup.Enrollment("handle", scope, "fixture.local", "fixture", 1234,
        "keystore-alias", leaf, root, peer, now[0] + 1000);
    KeyStore.PrivateKeyEntry[] stored = { entry };
    int[] lookups = { 0 };
    long[] elapsed = {0};
    var lookup = new PairedLanEnrollmentLookup(alias -> {
      check(alias.equals("keystore-alias"), "JS handle selected a keystore alias");
      lookups[0]++;
      return stored[0];
    }, () -> expirySignaled.getAsBoolean() ? leaf.getNotAfter().getTime() + 1000 : now[0], () -> elapsed[0]);
    check(lookup.selection("handle", "fixture.local") == null && lookups[0] == 0, "default gate opened");
    lookup.replace(1, scope, false, record);
    check(lookup.selection("handle", "fixture.local") == null, "missing permission accepted");
    lookup.replace(2, otherDevice, true, record);
    check(lookup.selection("handle", "fixture.local") == null, "wrong device accepted");
    lookup.replace(3, otherAccount, true, record);
    check(lookup.selection("handle", "fixture.local") == null, "wrong account accepted");
    lookup.replace(4, scope, true, record);
    check(lookup.selection("other", "fixture.local") == null && lookup.selection("handle", "other.local") == null,
        "other peer or handle accepted");
    var first = lookup.selection("handle", "fixture.local");
    check(first == lookup.selection(scope) && first == lookup.selectionForEndpoint("fixture.local"),
        "native scope and endpoint did not select the same record");
    check(lookup.selection(otherDevice) == null && lookup.selection(otherAccount) == null
        && lookup.selectionForEndpoint("other.local") == null, "different pairing selected a native record");
    var client = lookup.load(first);
    check(client != null && client.getPrivateKey("other-alias") == null, "valid enrollment lookup failed");
    stored[0] = null;
    check(lookup.load(first) == null, "missing keystore entry accepted");
    stored[0] = entry;
    var mismatched = new PairedLanEnrollmentLookup.Enrollment("handle", scope, "fixture.local", "fixture", 1234,
        "keystore-alias", peer, root, peer, now[0] + 1000);
    lookup.replace(5, scope, true, mismatched);
    check(!lookup.isCurrent(first) && lookup.load(first) == null, "rotated selection remained valid");
    check(lookup.load(lookup.selection("handle", "fixture.local")) == null, "wrong local leaf accepted");
    lookup.replace(6, scope, false, null);
    check(!lookup.replace(5, scope, true, record) && lookup.selection("handle", "fixture.local") == null,
        "retired policy revision restored credentials");
    lookup.replace(7, scope, true, record);
    check(!lookup.isCurrent(first), "restoring the same record revived an old selection");
    var second = lookup.selection("handle", "fixture.local");
    now[0] += 1000;
    check(!lookup.isCurrent(second) && lookup.load(second) == null, "expired enrollment accepted");

    // The three certificates are generated in turn and can start a second apart.
    long notBefore = Math.max(leaf.getNotBefore().getTime(),
        Math.max(root.getNotBefore().getTime(), peer.getNotBefore().getTime()));
    long notAfter = Math.min(leaf.getNotAfter().getTime(),
        Math.min(root.getNotAfter().getTime(), peer.getNotAfter().getTime()));
    var longer = new PairedLanEnrollmentLookup.Enrollment("handle", scope, "fixture.local", "fixture", 1234,
        "keystore-alias", leaf, root, peer, notAfter + 120000);
    lookup.replace(8, scope, true, longer);
    now[0] = notBefore - 1000;
    check(lookup.selection("handle", "fixture.local") == null, "not-yet-valid local certificate was selectable");
    now[0] = notAfter - 1000;
    var pending = lookup.selection("handle", "fixture.local");
    check(lookup.load(pending) != null, "eligible certificate was rejected");
    now[0] = notAfter + 1000;
    check(lookup.selection("handle", "fixture.local") == null && !lookup.isCurrent(pending) && lookup.load(pending) == null,
        "certificate expiry left a pending operation authorized");
    now[0] = notBefore + 7_200_000;
    var dated = new PairedLanEnrollmentLookup.Enrollment("handle", scope, "fixture.local", "fixture", 1234,
        "keystore-alias", leaf, root, peer, now[0] + 60_000);
    lookup.replace(9, scope, true, dated);
    var held = lookup.selection("handle", "fixture.local");
    check(held != null, "live enrollment was not selectable");
    now[0] -= 3_600_000;
    elapsed[0] += 60_000;
    check(!lookup.isCurrent(held), "setting the clock back extended a lease");
    lookup.replace(10, scope, true, dated);
    check(lookup.selection("handle", "fixture.local") == null, "applying again extended a lease");
    lookup.replace(11, scope, true, longer);
    now[0] = System.currentTimeMillis();
    var live = lookup.selection("handle", "fixture.local");
    return new FixtureEnrollment(lookup.load(live), () -> lookup.isCurrent(live));
  }

  private static X509Certificate load(Path path) throws Exception {
    try (var input = Files.newInputStream(path)) {
      return (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(input);
    }
  }

  @FunctionalInterface private interface Check { void run() throws Exception; }

  private static void denied(String description, Check check) throws Exception {
    try {
      check.run();
      throw new AssertionError(description + " was accepted");
    } catch (GeneralSecurityException expected) {}
  }

  private static void enrollmentChecks(Path fixture) throws Exception {
    var scope = new PairedLanEnrollmentLookup.Scope("account", "device", "computer", 1);
    var wrongAccount = new PairedLanEnrollmentLookup.Scope("other", "device", "computer", 1);
    var wrongComputer = new PairedLanEnrollmentLookup.Scope("account", "device", "other", 1);
    var phone = load(fixture.resolve("phone.pem"));
    byte[] client = phone.getEncoded(), key = phone.getPublicKey().getEncoded();
    byte[] server = load(fixture.resolve("host.pem")).getEncoded();
    byte[] anchor = load(fixture.resolve("ca.pem")).getEncoded();
    byte[] otherAnchor = load(fixture.resolve("other-ca.pem")).getEncoded();
    byte[] otherKey = load(fixture.resolve("other-phone.pem")).getPublicKey().getEncoded();
    long now = System.currentTimeMillis();
    var record = enrollment(scope, scope, "fixture", now - 1, now + 60_000, now, client, anchor, server, key);
    var lookup = new PairedLanEnrollmentLookup(alias -> null, () -> now, () -> 0L);
    check(lookup.replace(1, scope, true, record), "valid enrollment refused");
    var first = lookup.selection(scope);
    check(first != null, "valid enrollment was not selectable");
    check(!lookup.retire("other"), "discarding a different key withdrew the active record");
    check(lookup.retire("handle") && !lookup.isCurrent(first), "discarding the active key left a read authorized");
    check(lookup.replace(3, null, false, null) && !lookup.replace(2, scope, true, record),
        "an older apply revived a withdrawn enrollment");
    denied("wrong account", () -> enrollment(scope, wrongAccount, "fixture", now, now + 1, now, client, anchor, server, key));
    denied("wrong computer", () -> enrollment(scope, wrongComputer, "fixture", now, now + 1, now, client, anchor, server, key));
    denied("wrong held key", () -> enrollment(scope, scope, "fixture", now, now + 1, now, client, anchor, server, otherKey));
    denied("wrong issuer", () -> enrollment(scope, scope, "fixture", now, now + 1, now, client, otherAnchor, server, key));
    denied("wrong server key usage", () -> enrollment(scope, scope, "fixture", now, now + 1, now, client, anchor, client, key));
    denied("wrong client key usage", () -> enrollment(scope, scope, "fixture", now, now + 1, now, server, anchor, server,
        load(fixture.resolve("host.pem")).getPublicKey().getEncoded()));
    denied("wrong hostname", () -> enrollment(scope, scope, "other", now, now + 1, now, client, anchor, server, key));
    denied("expired lease", () -> enrollment(scope, scope, "fixture", now - 1, now, now, client, anchor, server, key));
    // The control plane stamps the lease, so a phone a little behind sees one issued in its future.
    enrollment(scope, scope, "fixture", now + 60_000, now + 120_000, now, client, anchor, server, key);
    denied("future lease", () -> enrollment(scope, scope, "fixture", now + 60_001, now + 120_000, now, client, anchor, server, key));
    enrollment(scope, scope, "fixture", now, now + 86_400_000, now, client, anchor, server, key);
    denied("long lease", () -> enrollment(scope, scope, "fixture", now, now + 86_400_001, now, client, anchor, server, key));
    long expired = phone.getNotAfter().getTime() + 1;
    denied("expired certificates", () -> enrollment(scope, scope, "fixture", expired, expired + 1, expired, client, anchor, server, key));
  }

  private static PairedLanEnrollmentLookup.Enrollment enrollment(
      PairedLanEnrollmentLookup.Scope scope, PairedLanEnrollmentLookup.Scope peer, String service,
      long issued, long expires, long now, byte[] client, byte[] anchor, byte[] server, byte[] key) throws Exception {
    return PairedLanEnrollmentChecks.check("handle", "keystore-alias", scope, peer, service + ".local", service,
        1234, issued, expires, now, client, anchor, server, key);
  }

  public static void main(String[] args) throws Exception {
    Path fixture = Path.of(args[0]);
    if (args.length == 1) {
      enrollmentChecks(fixture);
      return;
    }
    X509Certificate root = load(fixture.resolve("ca.pem"));
    X509Certificate peer = load(fixture.resolve(args[1] + ".pem"));
    String clientName = args[4];
    var privateKey = KeyFactory.getInstance("EC").generatePrivate(
        new PKCS8EncodedKeySpec(Files.readAllBytes(fixture.resolve(clientName + ".der"))));
    KeyStore keys = KeyStore.getInstance("PKCS12");
    keys.load(null, null);
    char[] password = new char[0];
    keys.setKeyEntry("fixture", privateKey, password, new Certificate[] {load(fixture.resolve(clientName + ".pem")), root});
    KeyManagerFactory factory = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
    factory.init(keys, password);
    var client = (X509KeyManager) factory.getKeyManagers()[0];
    var enrolled = enrolled((KeyStore.PrivateKeyEntry) keys.getEntry("fixture", new KeyStore.PasswordProtection(password)),
        root, peer, () -> Files.exists(fixture.resolve("certificate-expired")));
    if (clientName.equals("phone")) client = enrolled.client();

    if (PairedLanHttps.localAddress("8.8.8.8") != null || PairedLanHttps.localAddress("127.000.0.1") != null)
      throw new AssertionError("Unexpected accepted address.");
    for (String bad : Arrays.asList("Content-Length: 16777217", "Content-Length: 0\r\nContent-Length: 0",
        "Content-Length: 0\r\nTransfer-Encoding: chunked", "Content-Length: 1")) {
      try {
        PairedLanHttps.readReply(new BufferedInputStream(
            new ByteArrayInputStream(("HTTP/1.1 200 OK\r\n" + bad + "\r\n\r\n").getBytes())));
        throw new AssertionError("Invalid framing accepted.");
      } catch (IOException expected) {}
    }

    try (Socket socket = new Socket()) {
      try {
        boolean write = args.length > 5 && args[5].equals("write");
        String body = write ? "{\"kind\":\"paired-lan-send\",\"message\":\"" + "x".repeat(20_000) + "\"}"
            : "{\"kind\":\"paired-lan-probe\"}";
        var reply = PairedLanHttps.post(socket, PairedLanHttps.localAddress("127.0.0.1"), args[2],
            Integer.parseInt(args[3]), 250, body.getBytes(),
            client, load(fixture.resolve("phone.pem")), root, peer,
            () -> enrolled.current().getAsBoolean() && !Files.exists(fixture.resolve("withdrawn")), write);
        System.out.println(reply.status + " " + reply.body);
      } catch (PairedLanHttps.Failure failure) {
        System.out.println(failure.code);
      }
    }
  }
}
