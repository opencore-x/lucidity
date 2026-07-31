import Foundation

/// The passages read aloud during a measurement run.
///
/// A spike that only reports "it felt fast" is worthless, so every run is read against a KNOWN
/// reference — that's what makes word error rate computable instead of vibes. Two passages,
/// because the interesting question isn't "can it transcribe English" (everything can) but
/// "does it get OUR words", which is where whisper-small currently costs us edits.
enum ReferenceScript: String, CaseIterable, Identifiable {
    case jargon
    case plain

    var id: String { rawValue }

    var title: String {
        switch self {
        case .jargon: return "Jargon"
        case .plain: return "Plain"
        }
    }

    var subtitle: String {
        switch self {
        case .jargon: return "our stack — the words whisper-small mangles"
        case .plain: return "control — ordinary dictation"
        }
    }

    /// Read this aloud verbatim. WER is scored against it after normalisation.
    var text: String {
        switch self {
        case .jargon:
            return """
            Open the Lucidity repo and run pnpm dev api on port three thousand and one. \
            The Hono router validates with Zod schemas from the shared package, \
            then Drizzle writes to Neon Postgres using a uuidv7 primary key. \
            On the mobile side Expo Router renders a NativeWind list and Clerk issues the JWT, \
            while Turborepo caches the build and TanStack Query does the optimistic update.
            """
        case .plain:
            return """
            Remind me to call the dentist tomorrow morning before the standup, \
            and add milk and coffee to the shopping list. \
            I also need to book a table for four on Friday evening somewhere near the station.
            """
        }
    }

    /// Rough guide so the reader knows how long to expect to be talking.
    var wordCount: Int { TextNormalizer.words(text).count }
}
