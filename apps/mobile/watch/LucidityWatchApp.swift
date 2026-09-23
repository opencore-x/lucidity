import SwiftUI
import WatchKit

final class CaptureAppDelegate: NSObject, WKApplicationDelegate {
  func handle(_ backgroundTasks: Set<WKRefreshBackgroundTask>) {
    for task in backgroundTasks {
      if let transfer = task as? WKURLSessionRefreshBackgroundTask {
        CaptureTransfers.shared.resume(transfer)
      } else if let connectivity = task as? WKWatchConnectivityRefreshBackgroundTask {
        Task { @MainActor in WatchSetupConnection.shared.resume(connectivity) }
      } else { task.setTaskCompletedWithSnapshot(false) }
    }
  }
}

@main struct LucidityWatchApp: App {
  @WKApplicationDelegateAdaptor(CaptureAppDelegate.self) var delegate
  @StateObject private var model = CaptureModel.shared
  @State private var recorderLaunch = UUID()
  @Environment(\.scenePhase) private var phase
  var body: some Scene {
    WindowGroup {
      NavigationStack {
        List {
          Section {
            VStack(spacing: 10) {
              Button {
                if model.recording { model.stopAndSend() }
                else { Task { await model.startRecording() } }
              } label: {
                VStack(spacing: 8) {
                  Image(systemName: model.recording ? "stop.fill" : "mic.fill").font(.system(size: 32, weight: .semibold))
                  Text(model.recording ? "Stop & Send" : "Record").font(.headline)
                }.frame(maxWidth: .infinity).padding(.vertical, 12)
              }
              .buttonStyle(.borderedProminent)
              .tint(model.recording ? .red : .blue)
              .disabled(!model.recording && !model.canRecord)
              if model.recording {
                Text(String(format: "%d:%02d", model.seconds / 60, model.seconds % 60)).monospacedDigit()
                Button("Cancel", role: .cancel) { model.cancelRecording() }
              } else if model.credential?.isValid != true {
                Text("Open Lucidity on your iPhone to connect your Watch. A connected computer is needed.").font(.footnote).foregroundStyle(.secondary)
                Button("Check connection") { WatchSetupConnection.shared.requestSetup() }
              } else {
                Text("Say a task or ask Lucid. Up to 2 minutes.").font(.footnote).foregroundStyle(.secondary)
              }
            }.listRowBackground(Color.clear)
          }
          if let message = model.message { Text(message).font(.footnote).foregroundStyle(.orange) }
          if !model.visibleCaptures.isEmpty {
            Section("Recent captures") {
              ForEach(model.visibleCaptures) { capture in
                NavigationLink {
                  CaptureDetail(model: model, captureId: capture.id)
                } label: {
                  VStack(alignment: .leading, spacing: 4) {
                    Label(capture.title, systemImage: capture.receipt?.state == "done" ? "checkmark.circle.fill" : "waveform")
                    Text(capture.receipt?.result ?? capture.receipt?.transcript ?? capture.createdAt.formatted(date: .omitted, time: .shortened)).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                  }
                }
              }
            }
          }
        }.navigationTitle("Lucidity")
      }
      .id(recorderLaunch)
      .onOpenURL { url in
        guard url.scheme == "lucidity-watch", url.host == "record" else { return }
        // Return from any capture detail to the recorder, without starting audio.
        recorderLaunch = UUID()
      }
      .onChange(of: phase) { _, phase in model.foreground(phase == .active) }
      .onAppear { model.foreground(true) }
    }
  }
}

private struct CaptureDetail: View {
  @ObservedObject var model: CaptureModel
  let captureId: String
  @Environment(\.dismiss) var dismiss
  @State private var confirmRemove = false
  var body: some View {
    if let capture = model.visibleCaptures.first(where: { $0.id == captureId }) {
      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          Text(capture.title).font(.headline)
          if let transcript = capture.receipt?.transcript { Text(transcript).foregroundStyle(.secondary) }
          if let result = capture.receipt?.result { Text(result) }
          if let message = capture.receipt?.message ?? capture.message { Text(message).font(.footnote) }
          if capture.credentialId != model.credential?.id {
            Text("Saved under a previous connection. It won’t be sent using your current account.").font(.footnote)
          } else if capture.receipt?.terminal != true {
            Button("Retry connection") { model.retry(capture) }
          }
          if !capture.accepted || capture.receipt?.terminal == true || capture.credentialId != model.credential?.id {
            Button("Remove", role: .destructive) { confirmRemove = true }
              .confirmationDialog("Remove from Watch? Work already delivered to your computer may still finish.", isPresented: $confirmRemove) {
                Button("Remove", role: .destructive) { model.remove(capture); dismiss() }
              }
          }
        }.frame(maxWidth: .infinity, alignment: .leading)
      }.navigationTitle("Capture")
    }
  }
}
