import SwiftUI
import AVFoundation
import WatchConnectivity
import WatchKit

final class WatchSetupConnection: NSObject, WCSessionDelegate {
  static let shared = WatchSetupConnection()
  private var backgroundTasks: [WKWatchConnectivityRefreshBackgroundTask] = []
  private var observations: [NSKeyValueObservation] = []
  func start() {
    guard WCSession.isSupported() else { return }
    WCSession.default.delegate = self
    if observations.isEmpty {
      observations = [
        WCSession.default.observe(\.activationState, options: [.new]) { [weak self] _, _ in
          Task { @MainActor in self?.finishBackgroundTasks() }
        },
        WCSession.default.observe(\.hasContentPending, options: [.new]) { [weak self] _, _ in
          Task { @MainActor in self?.finishBackgroundTasks() }
        },
      ]
    }
    WCSession.default.activate()
  }
  @MainActor func resume(_ task: WKWatchConnectivityRefreshBackgroundTask) {
    backgroundTasks.append(task)
    start()
    finishBackgroundTasks()
  }
  @MainActor private func finishBackgroundTasks() {
    guard WCSession.default.activationState == .activated, !WCSession.default.hasContentPending else { return }
    // Apply the persisted context before releasing the background execution budget.
    let context = WCSession.default.receivedApplicationContext
    if !context.isEmpty { apply(context) }
    for task in backgroundTasks { task.setTaskCompletedWithSnapshot(false) }
    backgroundTasks.removeAll()
  }
  @MainActor private func apply(_ context: [String: Any]) {
    let credential = (context["watchCapture"] as? [String: Any]).flatMap { try? JSONSerialization.data(withJSONObject: $0) }.flatMap { try? JSONDecoder().decode(WatchCredential.self, from: $0) }
    CaptureModel.shared.configure(credential)
  }
  func requestSetup() {
    guard WCSession.default.isReachable else { return }
    WCSession.default.sendMessage(["watchCaptureSetup": true], replyHandler: { _ in }, errorHandler: { _ in })
  }
  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    if !session.receivedApplicationContext.isEmpty { deliver(session.receivedApplicationContext) }
    requestSetup()
  }
  func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) { deliver(applicationContext) }
  private func deliver(_ context: [String: Any]) {
    Task { @MainActor in apply(context) }
  }
}

@MainActor final class CaptureModel: NSObject, ObservableObject, AVAudioRecorderDelegate {
  static let shared = CaptureModel()
  @Published var credential: WatchCredential?
  @Published var captures: [WatchCapture] = []
  @Published var recording = false
  @Published var seconds = 0
  @Published var message: String?
  private var outbox: CaptureOutbox?
  private var recorder: AVAudioRecorder?
  private var recordingCredentialId: String?
  private var timer: Timer?
  private var syncing = false
  private var starting = false
  private var poller: Task<Void, Never>?
  private var interruption: NSObjectProtocol?
  private let scratch: URL

  override init() {
    let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("VoiceCaptures", isDirectory: true)
    scratch = directory.appendingPathComponent("recording.m4a")
    super.init()
    do {
      outbox = try CaptureOutbox(directory: directory)
      captures = outbox!.captures
      credential = try WatchCredentialStore.read()
    } catch { message = "Saved recordings couldn’t be opened. Restart Lucidity on your Watch." }
    WatchSetupConnection.shared.start()
    CaptureTransfers.shared.start()
    interruption = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] notification in
      guard let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
        type == AVAudioSession.InterruptionType.began.rawValue else { return }
      Task { @MainActor in
        guard let self, self.recording else { return }
        self.cancelRecording()
        self.message = "Recording was interrupted. Please try again."
      }
    }
  }
  var canRecord: Bool { outbox != nil && credential?.isValid == true && !starting }
  var visibleCaptures: [WatchCapture] { captures.filter { $0.userId == credential?.userId } }
  func configure(_ value: WatchCredential?) {
    let valid = value?.isValid == true ? value : nil
    if credential?.id != valid?.id, recording { cancelRecording() }
    // Hide old account data and stop its uploads even if the keychain is locked.
    credential = nil
    Task { await CaptureTransfers.shared.cancelObsolete() }
    do { try WatchCredentialStore.write(valid); credential = valid }
    catch { message = "Unlock your Watch to finish connecting."; return }
    Task { await CaptureTransfers.shared.cancelObsolete(); await sync() }
  }
  func foreground(_ active: Bool) {
    poller?.cancel()
    guard active else { return }
    WatchSetupConnection.shared.requestSetup()
    poller = Task {
      while !Task.isCancelled {
        await sync()
        try? await Task.sleep(for: .seconds(5))
      }
    }
  }
  func startRecording() async {
    guard canRecord, !recording else { return }
    starting = true; defer { starting = false }
    guard await AVAudioApplication.requestRecordPermission() else {
      message = "Allow microphone access in Watch settings to record."; return
    }
    do {
      guard let credential, credential.isValid else { return }
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.record, mode: .default)
      try session.setActive(true)
      let recorder = try AVAudioRecorder(url: scratch, settings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 16000,
        AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 32000,
        AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
      ])
      recorder.delegate = self
      guard recorder.record(forDuration: 120) else { throw CocoaError(.fileWriteUnknown) }
      self.recorder = recorder; recordingCredentialId = credential.id
      seconds = 0; recording = true; message = nil
      WKInterfaceDevice.current().play(.start)
      timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
        Task { @MainActor in self?.seconds = Int(self?.recorder?.currentTime ?? 0) }
      }
    } catch { message = "Couldn’t start recording. Try again."; try? AVAudioSession.sharedInstance().setActive(false) }
  }
  func stopAndSend() {
    guard recording else { return }
    recording = false; timer?.invalidate(); timer = nil
    recorder?.stop(); recorder = nil
    try? AVAudioSession.sharedInstance().setActive(false)
    do {
      guard let credentialId = recordingCredentialId, let credential, credentialId == credential.id, let outbox else { return }
      _ = try outbox.enqueue(recording: scratch, credential: credential)
      captures = outbox.captures
      try? FileManager.default.removeItem(at: scratch)
      WKInterfaceDevice.current().play(.stop)
      Task { await sync() }
    } catch { message = "Couldn’t save this recording. Check your Watch storage and try again." }
  }
  func cancelRecording() {
    recording = false; timer?.invalidate(); timer = nil; recorder?.stop(); recorder = nil
    try? AVAudioSession.sharedInstance().setActive(false)
    try? FileManager.default.removeItem(at: scratch)
  }
  nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
    Task { @MainActor in
      guard self.recording, self.recorder === recorder else { return }
      if flag { self.stopAndSend() }
      else { self.cancelRecording(); self.message = "Recording was interrupted. Please try again." }
    }
  }
  func sync() async {
    guard !syncing, let credential, credential.isValid, let outbox else { return }
    syncing = true; defer { syncing = false }
    for capture in outbox.captures where capture.credentialId == credential.id && capture.receipt?.terminal != true && !capture.blocked {
      guard self.credential?.id == credential.id, !Task.isCancelled else { return }
      do {
        if capture.accepted {
          var request = URLRequest(url: URL(string: credential.apiURL)!.appendingPathComponent("api/watch/captures/\(capture.id)"))
          request.timeoutInterval = 25
          request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
          let (data, response) = try await URLSession.shared.data(for: request)
          received(captureId: capture.id, credentialId: credential.id, status: (response as? HTTPURLResponse)?.statusCode ?? 0, data: data, failed: false)
        } else {
          let file = try outbox.prepareUpload(capture, credential: credential)
          await CaptureTransfers.shared.upload(capture: capture, credential: credential, file: file)
        }
      } catch { /* Offline work stays durable; retry on the next foreground pass. */ }
    }
  }
  func received(captureId: String, credentialId: String, status: Int, data: Data, failed: Bool) {
    guard let outbox, var capture = outbox.captures.first(where: { $0.id == captureId && $0.credentialId == credentialId }) else { return }
    if capture.receipt?.terminal == true { return }
    do {
      if !failed, (200...299).contains(status), data.count <= 32768,
        let receipt = try? JSONDecoder().decode(CaptureReceipt.self, from: data), receipt.captureId == captureId {
        try outbox.accept(receipt, credentialId: credentialId)
        if receipt.state == "done", capture.receipt?.state != "done", credentialId == credential?.id { WKInterfaceDevice.current().play(.success) }
      } else {
        // Accepted work is never resubmitted, even if a later server loses it.
        capture.blocked = [400, 401, 403, 404, 409, 413, 422].contains(status)
        switch status {
        case 401, 403: capture.message = "Open Lucidity on your iPhone to reconnect your Watch."
        case 404: capture.message = "The computer no longer has this receipt. Check Lucidity before recording again."
        case 409: capture.message = "Check the connected computer and device control in Lucidity on your iPhone."
        case 413: capture.message = "This recording is too large. Record up to two minutes."
        case 422: capture.message = "Check speech recognition and your AI connection in computer settings."
        default: capture.message = capture.accepted ? "Waiting for your computer’s result." : "Waiting for a connection. Recording saved on Watch."
        }
        try outbox.update(capture)
      }
      captures = outbox.captures
    } catch { message = "Couldn’t save the capture status. Your recording is kept." }
  }
  func retry(_ capture: WatchCapture) {
    guard capture.credentialId == credential?.id, capture.receipt?.terminal != true, let outbox else { return }
    var next = capture; next.blocked = false; next.message = nil
    do { try outbox.update(next); captures = outbox.captures; Task { await sync() } }
    catch { message = "Couldn’t retry this recording." }
  }
  func remove(_ capture: WatchCapture) {
    guard capture.accepted == false || capture.receipt?.terminal == true || capture.credentialId != credential?.id else { return }
    do {
      try outbox?.remove(capture); captures = outbox?.captures ?? []
      Task { await CaptureTransfers.shared.cancel(captureId: capture.id) }
    }
    catch { message = "Couldn’t remove this recording." }
  }
}
