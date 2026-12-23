package my.lucidity.pairedlan;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.Socket;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Arrays;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.X509KeyManager;

public class AndroidHttpsFixture {
  private static X509Certificate load(Path path) throws Exception {
    try (var input = Files.newInputStream(path)) {
      return (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(input);
    }
  }

  public static void main(String[] args) throws Exception {
    Path fixture = Path.of(args[0]);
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
        var reply = PairedLanHttps.post(socket, PairedLanHttps.localAddress("127.0.0.1"), args[2],
            Integer.parseInt(args[3]), 250, "{\"kind\":\"paired-lan-probe\"}".getBytes(),
            client, load(fixture.resolve("phone.pem")), root, peer, () -> !Files.exists(fixture.resolve("withdrawn")));
        System.out.println(reply.status + " " + reply.body);
      } catch (PairedLanHttps.Failure failure) {
        System.out.println(failure.code);
      }
    }
  }
}
