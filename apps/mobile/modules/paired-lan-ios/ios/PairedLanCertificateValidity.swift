import Foundation
import Security

struct PairedLanCertificateValidity {
  let notBefore: Date
  let notAfter: Date

  init?(notBefore: Date, notAfter: Date) {
    guard notBefore < notAfter else { return nil }
    self.notBefore = notBefore
    self.notAfter = notAfter
  }

  init?(certificate: SecCertificate) {
    if #available(iOS 18.0, macOS 15.0, *) {
      guard let start = SecCertificateCopyNotValidBeforeDate(certificate),
            let end = SecCertificateCopyNotValidAfterDate(certificate) else { return nil }
      self.init(notBefore: start as Date, notAfter: end as Date)
    } else {
      // iOS 17 exposes the validated certificate's DER but has no date getters.
      self.init(der: SecCertificateCopyData(certificate) as Data)
    }
  }

  // Read only TBSCertificate.validity (RFC 5280 §4.1). Security.framework
  // still owns certificate loading and TLS trust evaluation.
  init?(der: Data) {
    var input = DERDates(bytes: der)
    guard let certificate = input.take(0x30), input.bytes.isEmpty else { return nil }
    var outer = DERDates(bytes: certificate)
    guard let tbs = outer.take(0x30) else { return nil }
    var fields = DERDates(bytes: tbs)
    if fields.bytes.first == 0xa0, fields.take(0xa0) == nil { return nil }
    guard fields.take(0x02) != nil, fields.take(0x30) != nil, fields.take(0x30) != nil,
          let validity = fields.take(0x30) else { return nil }
    var dates = DERDates(bytes: validity)
    guard let start = dates.date(), let end = dates.date(), dates.bytes.isEmpty else { return nil }
    self.init(notBefore: start, notAfter: end)
  }

  func contains(_ date: Date) -> Bool { date >= notBefore && date < notAfter }
}

private struct DERDates {
  var bytes: Data

  mutating func take(_ tag: UInt8) -> Data? {
    guard bytes.popFirst() == tag, let first = bytes.popFirst() else { return nil }
    var length = Int(first)
    if first >= 0x80 {
      let count = Int(first & 0x7f)
      guard (1...4).contains(count), bytes.count >= count, bytes.first != 0 else { return nil }
      length = 0
      for _ in 0..<count {
        guard let octet = bytes.popFirst() else { return nil }
        length = (length << 8) | Int(octet)
      }
      guard length >= 128 else { return nil }
    }
    guard bytes.count >= length else { return nil }
    let value = bytes.prefix(length)
    bytes = bytes.dropFirst(length)
    return value
  }

  mutating func date() -> Date? {
    guard let tag = bytes.first, tag == 0x17 || tag == 0x18, let value = take(tag),
          value.count == (tag == 0x17 ? 13 : 15), value.last == 0x5a,
          value.dropLast().allSatisfy({ (0x30...0x39).contains($0) }),
          let encoded = String(data: value, encoding: .ascii) else { return nil }
    // UTCTime encodes years 1950–2049. GeneralizedTime has a four-digit year.
    let full = tag == 0x17 ? (encoded.prefix(2) < "50" ? "20" : "19") + encoded : encoded
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    formatter.dateFormat = "yyyyMMddHHmmss'Z'"
    formatter.isLenient = false
    guard let date = formatter.date(from: full), formatter.string(from: date) == full else { return nil }
    return date
  }
}
