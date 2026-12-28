import Darwin
import Foundation
import Network
import dnssd

final class PairedLanDiscovery {
  private let queue: DispatchQueue
  private var completion: ((Result<[String], PairedLanFailure>) -> Void)?
  private var service: DNSServiceRef?
  private var addresses: [String] = []
  private var collecting = false

  init(queue: DispatchQueue, completion: @escaping (Result<[String], PairedLanFailure>) -> Void) {
    self.queue = queue
    self.completion = completion
  }

  // A trailing dot and ForceMulticast keep the request off unicast DNS.
  func resolve(hostname: String) {
    guard PairedLanCredential.validHostname(hostname) else { finish(.failure(.denied)); return }
    let status = DNSServiceGetAddrInfo(&service, DNSServiceFlags(kDNSServiceFlagsForceMulticast), 0,
      DNSServiceProtocol(kDNSServiceProtocol_IPv4), hostname + ".", { _, flags, _, error, _, address, _, context in
        guard let context else { return }
        let query = Unmanaged<PairedLanDiscovery>.fromOpaque(context).takeUnretainedValue()
        query.answer(flags: flags, error: error, address: address)
      }, Unmanaged.passUnretained(self).toOpaque())
    guard status == kDNSServiceErr_NoError, let service else {
      finish(.failure(status == kDNSServiceErr_PolicyDenied ? .permissionDenied : .failed))
      return
    }
    guard DNSServiceSetDispatchQueue(service, queue) == kDNSServiceErr_NoError else {
      finish(.failure(.failed))
      return
    }
    queue.asyncAfter(deadline: .now() + .milliseconds(1500)) { [weak self] in self?.completeDiscovery() }
  }

  func cancel() { finish(.failure(.failed)) }

  private func answer(flags: DNSServiceFlags, error: DNSServiceErrorType, address: UnsafePointer<sockaddr>?) {
    if error != kDNSServiceErr_NoError {
      // Finish off the DNS-SD callback stack so it can complete before deallocation.
      queue.async { [weak self] in
        if error == kDNSServiceErr_NoSuchName { self?.completeDiscovery() }
        else if error == kDNSServiceErr_PolicyDenied { self?.finish(.failure(.permissionDenied)) }
        else { self?.finish(.failure(.failed)) }
      }
      return
    }
    guard let address, Int32(address.pointee.sa_family) == AF_INET else { return }
    var host = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
    guard getnameinfo(address, socklen_t(address.pointee.sa_len), &host, socklen_t(host.count),
                      nil, 0, NI_NUMERICHOST) == 0 else { return }
    let candidate = String(cString: host)
    guard PairedLanCredential.privateAddress(candidate) != nil else { return }
    if (flags & DNSServiceFlags(kDNSServiceFlagsAdd)) != 0 {
      if addresses.count < 4, !addresses.contains(candidate) { addresses.append(candidate) }
    } else {
      addresses.removeAll { $0 == candidate }
    }
    if !addresses.isEmpty, !collecting {
      collecting = true
      queue.asyncAfter(deadline: .now() + .milliseconds(50)) { [weak self] in
        guard let self else { return }
        self.collecting = false
        if !self.addresses.isEmpty { self.completeDiscovery() }
      }
    }
  }

  private func completeDiscovery() {
    finish(addresses.isEmpty ? .failure(.unreachable) : .success(addresses))
  }

  private func finish(_ result: Result<[String], PairedLanFailure>) {
    guard let completion else { return }
    self.completion = nil
    if let service { DNSServiceRefDeallocate(service); self.service = nil }
    completion(result)
  }
}
