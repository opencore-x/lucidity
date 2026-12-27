package my.lucidity.pairedlan;

import java.io.ByteArrayInputStream;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.cert.CertPathValidator;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.PKIXParameters;
import java.security.cert.TrustAnchor;
import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.Date;

/** Check the direct certificate paths issued by the paired host before installing or selecting them. */
final class PairedLanEnrollmentChecks {
  // Kept equal to PAIRED_LAN_LEASE_MS and PAIRED_LAN_CLOCK_SKEW_MS in @lucidity/shared.
  private static final long MAX_ENROLLMENT_LEASE_MS = 86_400_000;
  private static final long CLOCK_SKEW_MS = 60_000;
  private static final String SERVER_AUTH = "1.3.6.1.5.5.7.3.1";
  private static final String CLIENT_AUTH = "1.3.6.1.5.5.7.3.2";

  static PairedLanEnrollmentLookup.Enrollment check(
      String handle, String alias, PairedLanEnrollmentLookup.Scope scope, PairedLanEnrollmentLookup.Scope peer,
      String hostname, String serviceName, int port, long issuedAt, long expiresAt, long now,
      byte[] client, byte[] anchor, byte[] server, byte[] heldPublicKey) throws GeneralSecurityException {
    if (!scope.matches(peer) || !PairedLanHttps.validHost(hostname) || !hostname.equals(serviceName + ".local") ||
        port < 1 || port > 65535 || issuedAt <= 0 || issuedAt > now + CLOCK_SKEW_MS || expiresAt <= now || expiresAt <= issuedAt ||
        expiresAt - issuedAt > MAX_ENROLLMENT_LEASE_MS) throw invalid();
    X509Certificate clientLeaf = certificate(client), root = certificate(anchor), serverLeaf = certificate(server);
    if (!MessageDigest.isEqual(heldPublicKey, clientLeaf.getPublicKey().getEncoded()) ||
        root.getBasicConstraints() < 0 || !allows(root, 5) || !PairedLanHttps.servesHostname(serverLeaf, hostname))
      throw invalid();
    Date date = new Date(now);
    root.checkValidity(date);
    checkLeaf(clientLeaf, root, CLIENT_AUTH, date);
    checkLeaf(serverLeaf, root, SERVER_AUTH, date);
    return new PairedLanEnrollmentLookup.Enrollment(handle, scope, hostname, serviceName, port, alias,
        clientLeaf, root, serverLeaf, expiresAt);
  }

  private static void checkLeaf(X509Certificate leaf, X509Certificate root, String purpose, Date date)
      throws GeneralSecurityException {
    var purposes = leaf.getExtendedKeyUsage();
    if (leaf.getBasicConstraints() >= 0 || !allows(leaf, 0) || purposes == null || !purposes.contains(purpose))
      throw invalid();
    var params = new PKIXParameters(Collections.singleton(new TrustAnchor(root, null)));
    params.setDate(date);
    // Enrollment uses the dedicated, pinned anchor and the host's scoped lease, with no network fetch.
    params.setRevocationEnabled(false);
    var path = CertificateFactory.getInstance("X.509").generateCertPath(Collections.singletonList(leaf));
    CertPathValidator.getInstance("PKIX").validate(path, params);
  }

  private static boolean allows(X509Certificate certificate, int bit) {
    boolean[] usage = certificate.getKeyUsage();
    return usage != null && usage.length > bit && usage[bit];
  }

  private static X509Certificate certificate(byte[] der) throws GeneralSecurityException {
    if (der.length < 1 || der.length > 6144) throw invalid();
    var input = new ByteArrayInputStream(der);
    var value = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(input);
    if (input.available() != 0 || !MessageDigest.isEqual(der, value.getEncoded())) throw invalid();
    return value;
  }

  private static CertificateException invalid() { return new CertificateException("Invalid paired LAN enrollment."); }
}
