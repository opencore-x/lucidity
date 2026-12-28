package my.lucidity.pairedlan;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NoRouteToHostException;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.function.BooleanSupplier;
import java.util.regex.Pattern;
import javax.net.ssl.KeyManager;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509KeyManager;
import javax.net.ssl.X509TrustManager;

/** HTTP framing for the paired LAN listener's two endpoints. */
final class PairedLanHttps {
  static final int REQUEST_LIMIT = 16 * 1024;
  static final int WRITE_LIMIT = 256 * 1024;
  private static final int REPLY_LIMIT = 16 * 1024 * 1024;
  private static final int HEADER_LIMIT = 8192;
  private static final Pattern HOST = Pattern.compile("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.local");
  private static final Pattern OCTET = Pattern.compile("0|[1-9][0-9]{0,2}");

  static final class Failure extends IOException {
    final String code;
    Failure(String code) { super(code); this.code = code; }
  }

  static final class Reply {
    final int status;
    final String body;

    Reply(int status, String body) {
      this.status = status;
      this.body = body;
    }
  }

  static boolean validHost(String name) { return HOST.matcher(name).matches(); }

  static boolean servesHostname(X509Certificate leaf, String hostname) throws CertificateException {
    Collection<List<?>> names = leaf.getSubjectAlternativeNames();
    if (names != null) for (List<?> name : names) {
      if (name.size() == 2 && Integer.valueOf(2).equals(name.get(0)) &&
          name.get(1) instanceof String && hostname.equalsIgnoreCase((String) name.get(1))) return true;
    }
    return false;
  }

  static InetAddress localAddress(String text) {
    String[] parts = text.split("\\.", -1);
    if (parts.length != 4) return null;
    byte[] bytes = new byte[4];
    for (int i = 0; i < 4; i++) {
      if (!OCTET.matcher(parts[i]).matches()) return null;
      int octet = Integer.parseInt(parts[i]);
      if (octet > 255) return null;
      bytes[i] = (byte) octet;
    }
    int a = bytes[0] & 255, b = bytes[1] & 255;
    if (!(a == 10 || a == 127 || a == 192 && b == 168 || a == 172 && b >= 16 && b <= 31 ||
        a == 169 && b == 254)) return null;
    try { return InetAddress.getByAddress(bytes); }
    catch (IOException impossible) { throw new AssertionError(impossible); }
  }

  static Reply post(Socket tcp, InetAddress address, String hostname, int port, int connectMs, byte[] body,
                    X509KeyManager client, X509Certificate enrolledClient, X509Certificate root, X509Certificate peer,
                    BooleanSupplier current, boolean write)
      throws IOException, GeneralSecurityException {
    if (!validHost(hostname) || port < 1 || port > 65535 || connectMs < 1 || connectMs > 800 ||
        address == null || localAddress(address.getHostAddress()) == null || body.length < 1 ||
        body.length > (write ? WRITE_LIMIT : REQUEST_LIMIT) ||
        enrolledClient == null)
      throw new Failure("LAN_DENIED");
    requireCurrent(current, write);
    SSLContext context = SSLContext.getInstance("TLSv1.3");
    context.init(new KeyManager[] {client}, new TrustManager[] {trust(hostname, root, peer)}, null);
    // Only failures from the TCP connect itself are eligible for fallback.
    try { tcp.connect(new InetSocketAddress(address, port), connectMs); }
    catch (SocketTimeoutException | NoRouteToHostException | ConnectException unavailable) {
      requireCurrent(current, write);
      throw new Failure("LAN_UNREACHABLE");
    }
    requireCurrent(current, write);
    boolean authenticated = false;
    try (SSLSocket tls = (SSLSocket) context.getSocketFactory().createSocket(tcp, hostname, port, true)) {
      SSLParameters parameters = tls.getSSLParameters();
      parameters.setProtocols(new String[] {"TLSv1.3"});
      parameters.setServerNames(Collections.singletonList(new SNIHostName(hostname)));
      tls.setSSLParameters(parameters);
      tls.setSoTimeout(5000);
      tls.startHandshake();
      Certificate[] local = tls.getSession().getLocalCertificates();
      if (local == null || local.length == 0 || !(local[0] instanceof X509Certificate) ||
          !MessageDigest.isEqual(local[0].getEncoded(), enrolledClient.getEncoded())) throw new Failure("LAN_DENIED");
      requireCurrent(current, write);
      authenticated = true;
      OutputStream output = tls.getOutputStream();
      String path = write ? "/v1/paired-writes" : "/v1/paired-reads";
      String headers = "POST " + path + " HTTP/1.1\r\nHost: " + hostname + ":" + port +
          "\r\nContent-Type: application/json\r\nContent-Length: " + body.length + "\r\nConnection: close\r\n\r\n";
      output.write(headers.getBytes(StandardCharsets.US_ASCII));
      output.write(body);
      output.flush();
      Reply reply = readReply(new BufferedInputStream(tls.getInputStream()));
      if (!write || (reply.status != 401 && reply.status != 403)) requireCurrent(current, write);
      return reply;
    } catch (SSLException denied) {
      if (write && authenticated) throw denied;
      throw new Failure("LAN_DENIED");
    }
  }

  private static void requireCurrent(BooleanSupplier current, boolean write) throws Failure {
    if (!current.getAsBoolean()) throw new Failure(write ? "LAN_SELECTION_CHANGED" : "LAN_DENIED");
  }

  private static X509TrustManager trust(String host, X509Certificate root, X509Certificate peer)
      throws GeneralSecurityException, IOException {
    KeyStore anchors = KeyStore.getInstance(KeyStore.getDefaultType());
    anchors.load(null, null);
    anchors.setCertificateEntry("paired-lan-ca", root);
    TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
    factory.init(anchors);
    X509TrustManager verifier = (X509TrustManager) factory.getTrustManagers()[0];
    byte[] expected = peer.getEncoded();
    return new X509TrustManager() {
      @Override public X509Certificate[] getAcceptedIssuers() { return verifier.getAcceptedIssuers(); }

      @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
        throw new CertificateException("Client trust is unused.");
      }

      @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
        verifier.checkServerTrusted(chain, authType);
        if (chain.length == 0 || !MessageDigest.isEqual(chain[0].getEncoded(), expected)) throw new CertificateException("Wrong peer.");
        if (!servesHostname(chain[0], host)) throw new CertificateException("Wrong paired hostname.");
      }
    };
  }

  static Reply readReply(BufferedInputStream input) throws IOException {
    int remaining = HEADER_LIMIT;
    String statusLine = line(input, remaining);
    remaining -= statusLine.length() + 2;
    if (!statusLine.matches("HTTP/1\\.1 [2-5][0-9]{2}(?: .*)?")) throw new Failure("LAN_FAILED");
    int status = Integer.parseInt(statusLine.substring(9, 12));
    int length = -1;
    while (true) {
      String header = line(input, remaining);
      remaining -= header.length() + 2;
      if (header.isEmpty()) break;
      int separator = header.indexOf(':');
      if (separator < 1) throw new Failure("LAN_FAILED");
      String name = header.substring(0, separator).toLowerCase(Locale.ROOT);
      if (name.equals("transfer-encoding") || name.equals("content-encoding")) throw new Failure("LAN_FAILED");
      if (!name.equals("content-length")) continue;
      String value = header.substring(separator + 1).trim();
      if (length >= 0 || !value.matches("[0-9]{1,8}")) throw new Failure("LAN_FAILED");
      length = Integer.parseInt(value);
      if (length > REPLY_LIMIT) throw new Failure("LAN_FAILED");
    }
    if (length < 0) throw new Failure("LAN_FAILED");
    if (status != 200) return new Reply(status, "");
    byte[] bytes = new byte[length];
    for (int offset = 0; offset < length;) {
      int count = input.read(bytes, offset, length - offset);
      if (count < 0) throw new EOFException();
      offset += count;
    }
    return new Reply(status, StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString());
  }

  private static String line(BufferedInputStream input, int limit) throws IOException {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    for (int index = 0; index + 1 < limit; index++) {
      int value = input.read();
      if (value == '\r' && input.read() == '\n') return bytes.toString(StandardCharsets.US_ASCII.name());
      if (value < 32 || value > 126) throw new Failure("LAN_FAILED");
      bytes.write(value);
    }
    throw new Failure("LAN_FAILED");
  }
}
