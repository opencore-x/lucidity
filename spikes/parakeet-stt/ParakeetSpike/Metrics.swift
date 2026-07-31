import Foundation
import MachO

/// Word-level normalisation + edit distance, so "WER" here means the same thing the ASR
/// leaderboards mean and the numbers are comparable to the published ones.
enum TextNormalizer {
    /// Lowercase, strip punctuation, collapse whitespace, and spell out the handful of numerals
    /// our script contains — otherwise "3001" vs "three thousand and one" scores as an error when
    /// the model actually heard it correctly. This is the same class of normalisation the Whisper
    /// English normalizer does, kept deliberately small and readable.
    static func words(_ text: String) -> [String] {
        let lowered = text.lowercased()
        let stripped = lowered.unicodeScalars.map { scalar -> Character in
            if CharacterSet.alphanumerics.contains(scalar) || scalar == " " {
                return Character(scalar)
            }
            return " "
        }
        return String(stripped)
            .split(separator: " ", omittingEmptySubsequences: true)
            .flatMap { token -> [String] in
                // A model that writes "3001" where the script says "three thousand and one" heard
                // it perfectly — scoring that as an error would swing WER by over a percent on a
                // 64-word passage, which is the same order as the differences between engines.
                // Expanding digits (and dropping the connective "and") on BOTH sides makes the
                // two spellings compare equal.
                if token.allSatisfy(\.isNumber), let value = Int(token) {
                    return numberToWords(value)
                }
                return token == "and" ? [] : [String(token)]
            }
    }

    /// English words for a non-negative integer, enough for the numbers dictation actually
    /// produces (ports, quantities, years). Deliberately not a general-purpose library.
    static func numberToWords(_ value: Int) -> [String] {
        guard value >= 0 else { return ["minus"] + numberToWords(-value) }
        let ones = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
                    "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
                    "seventeen", "eighteen", "nineteen"]
        let tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]

        if value < 20 { return [ones[value]] }
        if value < 100 {
            let rest = value % 10
            return rest == 0 ? [tens[value / 10]] : [tens[value / 10], ones[rest]]
        }
        for (limit, name) in [(1_000_000_000, "billion"), (1_000_000, "million"), (1_000, "thousand"), (100, "hundred")] {
            if value >= limit {
                let head = numberToWords(value / limit) + [name]
                let rest = value % limit
                return rest == 0 ? head : head + numberToWords(rest)
            }
        }
        return [String(value)]
    }

    /// Levenshtein over word tokens, extended so that splitting or merging a compound costs
    /// NOTHING.
    ///
    /// Plain Levenshtein scores `standup` → `stand up` as two errors (a substitution plus an
    /// insertion) and `tomorrow` → `to morrow` as two more. On a 34-word passage those four
    /// phantom errors alone read as 12% WER, which is how a run that misheard exactly one word
    /// reported 14.7%. The model heard the audio correctly; it just tokenised the compound
    /// differently, and penalising that measures orthography rather than recognition.
    ///
    /// So we allow two extra zero-cost moves: one reference word matching two hypothesis words
    /// joined, and two reference words joined matching one hypothesis word. Everything else
    /// scores as usual.
    static func editDistance(_ a: [String], _ b: [String]) -> Int {
        if a.isEmpty { return b.count }
        if b.isEmpty { return a.count }

        // Full matrix rather than two rolling rows — the merge moves need to reach back two
        // positions in both dimensions.
        var d = [[Int]](repeating: [Int](repeating: 0, count: b.count + 1), count: a.count + 1)
        for i in 0...a.count { d[i][0] = i }
        for j in 0...b.count { d[0][j] = j }

        for i in 1...a.count {
            for j in 1...b.count {
                let cost = a[i - 1] == b[j - 1] ? 0 : 1
                var best = min(
                    d[i - 1][j] + 1,        // deletion
                    d[i][j - 1] + 1,        // insertion
                    d[i - 1][j - 1] + cost  // substitution
                )
                // One reference word == two hypothesis words joined ("standup" ≡ "stand up").
                if j >= 2, a[i - 1] == b[j - 2] + b[j - 1] {
                    best = min(best, d[i - 1][j - 2])
                }
                // Two reference words joined == one hypothesis word ("stand up" ≡ "standup").
                if i >= 2, a[i - 2] + a[i - 1] == b[j - 1] {
                    best = min(best, d[i - 2][j - 1])
                }
                d[i][j] = best
            }
        }
        return d[a.count][b.count]
    }

    /// WER as a fraction (0.08 = 8%). Returns nil when there's no reference to score against.
    static func wer(reference: String, hypothesis: String) -> Double? {
        let ref = words(reference)
        guard !ref.isEmpty else { return nil }
        let hyp = words(hypothesis)
        return Double(editDistance(ref, hyp)) / Double(ref.count)
    }
}

/// Physical memory footprint of this process, which is what iOS actually kills you for —
/// `phys_footprint` is the number Jetsam watches, not resident size. A 0.6B CoreML model that
/// loads fine on an M-series Mac can still blow the budget on an A16, and this is the only
/// honest way to find out before shipping it.
enum MemoryProbe {
    static func footprintBytes() -> UInt64? {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        guard result == KERN_SUCCESS else { return nil }
        return info.phys_footprint
    }

    static func footprintMB() -> Double? {
        guard let bytes = footprintBytes() else { return nil }
        return Double(bytes) / 1_048_576.0
    }
}

/// One partial hypothesis as it arrived, with the offset from when audio started.
struct PartialSample {
    let elapsed: TimeInterval
    let text: String
}

/// Everything one run produced. Deliberately a value type that can be rendered as plain text and
/// pasted into the task — a measurement nobody can read is a measurement nobody acts on.
struct RunMetrics {
    var engine: String = ""
    var script: String = ""
    var reference: String = ""

    /// Time spent fetching the model from Hugging Face. Only non-nil on the run that actually
    /// downloaded it — kept separate from `modelLoadSeconds` because a first run reported "176 s
    /// model load" that was almost entirely a 427 MB download, which says nothing about cold-start
    /// cost on a device that already has the model.
    var modelDownloadSeconds: TimeInterval?
    /// Compiling and loading the model into CoreML, excluding any download.
    var modelLoadSeconds: TimeInterval?
    var audioStart: Date?
    /// How long the reader waited after tapping Start before speaking. Reported so it's visible
    /// that it has been EXCLUDED from `firstPartialLatency` rather than hidden inside it.
    var leadInSilence: TimeInterval?
    var firstPartialLatency: TimeInterval?
    var partials: [PartialSample] = []

    /// EOU only: when the model decided the utterance ended, measured from audio start.
    var eouFiredAt: TimeInterval?
    /// EOU only: gap between the last partial that changed the text and the EOU firing —
    /// i.e. how long the user waits, in silence, before the turn commits itself.
    var eouTrailingSilence: TimeInterval?

    var finalText: String = ""
    var totalAudioSeconds: TimeInterval?
    var baselineMemoryMB: Double?
    var peakMemoryMB: Double?

    var wer: Double? { TextNormalizer.wer(reference: reference, hypothesis: finalText) }

    /// How much the model took words BACK. A streaming model that constantly rewrites what it
    /// already showed you is visually noisy even when the final text is perfect, and that churn
    /// is exactly what a sliding-window-over-batch model does badly — so it's the number that
    /// separates "true streaming" from "chunked batch pretending".
    var retractionCount: Int {
        var retractions = 0
        var previous = ""
        for sample in partials {
            if !previous.isEmpty && !sample.text.hasPrefix(previous) {
                retractions += 1
            }
            previous = sample.text
        }
        return retractions
    }

    var medianInterPartialGap: TimeInterval? {
        guard partials.count > 1 else { return nil }
        var gaps: [TimeInterval] = []
        for i in 1..<partials.count {
            gaps.append(partials[i].elapsed - partials[i - 1].elapsed)
        }
        gaps.sort()
        return gaps[gaps.count / 2]
    }

    /// A plain-text report — the actual deliverable of this spike.
    func report() -> String {
        func ms(_ t: TimeInterval?) -> String {
            guard let t else { return "—" }
            return String(format: "%.0f ms", t * 1000)
        }
        func secs(_ t: TimeInterval?) -> String {
            guard let t else { return "—" }
            return String(format: "%.2f s", t)
        }
        func mb(_ v: Double?) -> String {
            guard let v else { return "—" }
            return String(format: "%.0f MB", v)
        }
        func pct(_ v: Double?) -> String {
            guard let v else { return "—" }
            return String(format: "%.1f%%", v * 100)
        }

        var lines: [String] = []
        lines.append("ENGINE           \(engine)")
        lines.append("SCRIPT           \(script)")
        lines.append("")
        lines.append("— latency —")
        if let download = modelDownloadSeconds {
            lines.append("model download   \(secs(download)) (first run only)")
        }
        lines.append("model load       \(secs(modelLoadSeconds))")
        lines.append("first partial    \(ms(firstPartialLatency)) (from speech, not from tap)")
        lines.append("lead-in silence  \(ms(leadInSilence)) (excluded above)")
        lines.append("partial cadence  \(ms(medianInterPartialGap)) (median gap)")
        lines.append("partials         \(partials.count)")
        lines.append("retractions      \(retractionCount)")
        if eouFiredAt != nil {
            lines.append("")
            lines.append("— end of utterance —")
            lines.append("EOU fired at     \(secs(eouFiredAt)) from audio start")
            lines.append("trailing silence \(ms(eouTrailingSilence)) after last new text")
        }
        lines.append("")
        lines.append("— accuracy —")
        lines.append("WER              \(pct(wer))")
        lines.append("audio length     \(secs(totalAudioSeconds))")
        lines.append("")
        lines.append("— memory —")
        lines.append("baseline         \(mb(baselineMemoryMB))")
        lines.append("peak             \(mb(peakMemoryMB))")
        if let peak = peakMemoryMB, let base = baselineMemoryMB {
            lines.append("delta            \(mb(peak - base))")
        }
        lines.append("")
        lines.append("— transcript —")
        lines.append(finalText.isEmpty ? "(nothing)" : finalText)
        return lines.joined(separator: "\n")
    }
}
