import SwiftUI

struct ContentView: View {
    @StateObject private var model = SpikeViewModel()

    var body: some View {
        NavigationStack {
            Form {
                engineSection
                scriptSection
                controlSection
                if !model.partialText.isEmpty || model.eouFired {
                    liveSection
                }
                if case .done = model.phase {
                    resultSection
                }
                if case .failed(let message) = model.phase {
                    Section {
                        Text(message)
                            .foregroundStyle(.red)
                            .font(.callout)
                    } header: {
                        Text("Failed")
                    }
                }
            }
            .navigationTitle("Parakeet spike")
            .task {
                // `xcrun simctl launch <udid> my.lucidity.parakeetspike --autoload [engine]`
                // downloads and loads the model without anyone tapping — which is how the
                // download path gets verified on a simulator, and how a repeat run skips
                // straight to the mic.
                let args = ProcessInfo.processInfo.arguments
                guard args.contains("--autoload") else { return }
                if let raw = args.last, let choice = EngineChoice(rawValue: raw) {
                    model.engine = choice
                }
                await model.loadModel()
            }
        }
    }

    private var engineSection: some View {
        Section {
            Picker("Engine", selection: $model.engine) {
                ForEach(EngineChoice.allCases) { choice in
                    Text(choice.title).tag(choice)
                }
            }
            .pickerStyle(.menu)
            .disabled(model.isBusy)

            LabeledContent("Mode", value: model.engine.blurb)
                .font(.caption)
                .foregroundStyle(.secondary)
            LabeledContent("Download", value: model.engine.approximateDownload)
                .font(.caption)
                .foregroundStyle(.secondary)
        } header: {
            Text("Engine")
        } footer: {
            Text("Models download from Hugging Face on first use and are cached. Switching engines needs a reload.")
        }
    }

    private var scriptSection: some View {
        Section {
            Picker("Script", selection: $model.script) {
                ForEach(ReferenceScript.allCases) { script in
                    Text(script.title).tag(script)
                }
            }
            .pickerStyle(.segmented)
            .disabled(model.isBusy)

            Text(model.script.text)
                .font(.callout)
                .textSelection(.enabled)
        } header: {
            Text("Read this aloud — \(model.script.wordCount) words")
        } footer: {
            Text(model.script.subtitle + ". Word error rate is scored against this exact text, so read it verbatim.")
        }
    }

    @ViewBuilder
    private var controlSection: some View {
        Section {
            switch model.phase {
            case .loading(let fraction):
                VStack(alignment: .leading, spacing: 8) {
                    ProgressView(value: fraction)
                    Text(fraction > 0 ? "Downloading model — \(Int(fraction * 100))%" : "Preparing…")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            case .recording:
                Button(role: .destructive) {
                    Task { await model.stop() }
                } label: {
                    Label("Stop", systemImage: "stop.circle.fill")
                }
                Text(model.engine.isStreaming
                     ? "Listening — the model should stop itself when you finish speaking."
                     : "Listening — batch model, tap Stop when you've finished reading.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            case .finishing:
                HStack {
                    ProgressView()
                    Text("Transcribing…").foregroundStyle(.secondary)
                }
            default:
                if model.needsLoad {
                    Button {
                        Task { await model.loadModel() }
                    } label: {
                        Label("Load model", systemImage: "arrow.down.circle")
                    }
                } else {
                    Button {
                        Task { await model.start() }
                    } label: {
                        Label("Start", systemImage: "mic.circle.fill")
                    }
                    if case .done = model.phase {
                        Button("Clear result") { model.reset() }
                    }
                }
            }
        }
    }

    private var liveSection: some View {
        Section {
            Text(model.partialText.isEmpty ? "…" : model.partialText)
                .font(.body)
                .textSelection(.enabled)
            if model.eouFired {
                Label("End of utterance detected", systemImage: "checkmark.seal.fill")
                    .foregroundStyle(.green)
                    .font(.caption)
            }
        } header: {
            Text("Live partial")
        }
    }

    private var resultSection: some View {
        Section {
            Text(model.metrics.report())
                .font(.system(.footnote, design: .monospaced))
                .textSelection(.enabled)
            Button {
                UIPasteboard.general.string = model.metrics.report()
            } label: {
                Label("Copy report", systemImage: "doc.on.doc")
            }
        } header: {
            Text("Result")
        } footer: {
            Text("Copy this into Lucidity task #351.")
        }
    }
}

#Preview {
    ContentView()
}
