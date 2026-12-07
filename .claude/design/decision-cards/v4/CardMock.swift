// A static SwiftUI study of the simplified decision cards. Nothing here ships.
// Render with render.sh, which passes the screen number as a launch argument.
import SwiftUI

enum Type {
    static func regular(_ size: CGFloat) -> Font { .custom("DMSans-Regular", size: size) }
    static func medium(_ size: CGFloat) -> Font { .custom("DMSans-Medium", size: size) }
    static func semibold(_ size: CGFloat) -> Font { .custom("DMSans-SemiBold", size: size) }
    static func bold(_ size: CGFloat) -> Font { .custom("DMSans-Bold", size: size) }
}

@main
struct CardMockApp: App {
    var body: some Scene {
        WindowGroup {
            Screen(number: UserDefaults.standard.integer(forKey: "screen"))
                .preferredColorScheme(.dark)
        }
    }
}

struct Screen: View {
    let number: Int
    @State private var draft = "What happens to the tasks they made?"
    @FocusState private var typing: Bool

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.black.ignoresSafeArea()
            if number == 6 { answered } else { transcript }
            VStack(spacing: 8) {
                switch number {
                case 2: questionCard
                case 3: quote
                case 4: answersCard
                case 5: taskCard
                case 6: back
                default: EmptyView()
                }
                composer
                if number != 3 { tabBar }
            }
            .padding(.horizontal, 8)
            .padding(.bottom, 6)
        }
        .safeAreaInset(edge: .top) { header }
        .onAppear { if number == 3 { typing = true } }
    }

    var header: some View {
        HStack {
            Circle().fill(.green).frame(width: 8, height: 8).frame(width: 44, height: 44).glassEffect(.regular, in: .circle)
            Spacer()
            VStack(spacing: 0) {
                Text("lucidity").font(Type.bold(18))
                Text("Worktree 60").font(Type.regular(13)).foregroundStyle(.secondary)
            }
            Spacer()
            Image(systemName: "map").frame(width: 44, height: 44).glassEffect(.regular, in: .circle)
        }
        .padding(.horizontal, 16)
    }

    var transcript: some View {
        VStack(alignment: .leading, spacing: 14) {
            Spacer()
            Text("The merges are in. A few things need your call before I go further.")
                .font(Type.regular(17))
            VStack(alignment: .leading, spacing: 12) {
                Text("14 questions for you").font(Type.semibold(17))
                Text("Nothing changes until you send your answers.")
                    .font(Type.regular(14)).foregroundStyle(.secondary)
                primary("Answer")
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .glassEffect(.regular, in: .rect(cornerRadius: 22))
            Spacer().frame(height: number == 1 ? 190 : 150)
        }
        .padding(.horizontal, 16)
        .opacity(number == 1 ? 1 : 0.35)
    }

    func icon(_ name: String) -> some View {
        Button {} label: { Image(systemName: name).font(.system(size: 15, weight: .semibold)).frame(width: 22, height: 22) }
            .buttonStyle(.glass).buttonBorderShape(.circle)
    }

    func primary(_ label: String) -> some View {
        Button {} label: { Text(label).font(Type.semibold(16)).frame(maxWidth: .infinity, minHeight: 28) }
            .buttonStyle(.glassProminent).tint(.blue)
    }

    func choice(_ label: String, suggested: Bool = false) -> some View {
        Group {
            let text = Text(label).font(Type.semibold(16)).frame(maxWidth: .infinity, minHeight: 28)
            if suggested {
                Button {} label: { text }.buttonStyle(.glassProminent).tint(.blue)
            } else {
                Button {} label: { text }.buttonStyle(.glass)
            }
        }
    }

    var questionCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                icon("chevron.left")
                Button {} label: {
                    HStack(spacing: 5) {
                        Text("2 of 14").font(Type.medium(14))
                        Image(systemName: "chevron.down").font(.system(size: 10, weight: .bold))
                    }.frame(height: 22)
                }.buttonStyle(.glass)
                Spacer()
                icon("xmark")
            }
            Text("Should leaving an organization also remove project access?")
                .font(Type.bold(20)).fixedSize(horizontal: false, vertical: true)
            Text("Today, someone who was added to one project can still open it after they leave. Yes removes that too, and they would need a new invite.")
                .font(Type.regular(15)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                choice("No")
                choice("Skip")
                choice("Yes", suggested: true)
            }
            .padding(.top, 4)
        }
        .padding(14)
        .glassEffect(.regular, in: .rect(cornerRadius: 28))
    }

    var taskCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                icon("chevron.left")
                Button {} label: {
                    HStack(spacing: 5) {
                        Text("11 of 14").font(Type.medium(14))
                        Image(systemName: "chevron.down").font(.system(size: 10, weight: .bold))
                    }.frame(height: 22)
                }.buttonStyle(.glass)
                Spacer()
                icon("info")
                icon("xmark")
            }
            Text("#272 Push notifications from Mac to phone")
                .font(Type.bold(20)).fixedSize(horizontal: false, vertical: true)
            Text("Coding alerts already reach your phone. The \u{201C}briefing ready\u{201D} alert this task also asks for is still missing, so I would keep it open.")
                .font(Type.regular(15)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                choice("Keep open", suggested: true)
                choice("Skip")
                choice("Close task")
            }
            .padding(.top, 4)
        }
        .padding(14)
        .glassEffect(.regular, in: .rect(cornerRadius: 28))
    }

    var answered: some View {
        VStack(alignment: .leading, spacing: 16) {
            Spacer()
            Text("About \u{201C}Should leaving an organization also remove project access?\u{201D}\nWhat happens to the tasks they made?")
                .font(Type.regular(17)).padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.white.opacity(0.08), in: .rect(cornerRadius: 22))
            Text("Their tasks stay in the project. Only that person\u{2019}s access changes.")
                .font(Type.regular(17))
            Spacer().frame(height: 250)
        }
        .padding(.horizontal, 16)
    }

    var back: some View {
        HStack(spacing: 8) {
            Button {} label: {
                HStack(spacing: 8) {
                    Text("Back to question 2 of 14").font(Type.semibold(15))
                    Image(systemName: "chevron.up").font(.system(size: 11, weight: .bold))
                }.frame(minHeight: 26)
            }.buttonStyle(.glass)
            icon("xmark")
        }
    }

    var quote: some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 2).fill(.blue).frame(width: 3, height: 34)
            VStack(alignment: .leading, spacing: 1) {
                Text("Asking about").font(Type.medium(12)).foregroundStyle(.blue)
                Text("Should leaving an organization also remove project access?")
                    .font(Type.regular(14)).lineLimit(2)
            }
            Spacer(minLength: 4)
            icon("xmark")
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .glassEffect(.regular, in: .rect(cornerRadius: 22))
    }

    func row(_ question: String, _ answer: String, closes: Bool = false) -> some View {
        Button {} label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(question).font(Type.regular(15)).foregroundStyle(.primary).lineLimit(1)
                Spacer(minLength: 8)
                Text(answer).font(Type.semibold(15)).foregroundStyle(closes ? Color.blue : Color.secondary)
                Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(.tertiary)
            }
            .frame(minHeight: 40).contentShape(.rect)
        }
        .buttonStyle(.plain)
    }

    var answersCard: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("Your answers").font(Type.bold(20))
                Spacer()
                icon("xmark")
            }
            .padding(.bottom, 4)
            ScrollView {
                VStack(spacing: 0) {
                    row("Remove project access on leave", "Yes")
                    Divider()
                    row("Build a public project page", "No")
                    Divider()
                    row("#402 Find a moved task", "Close task", closes: true)
                    Divider()
                    row("#282 Phone UI for coding", "Close task", closes: true)
                    Divider()
                    row("#272 Mac to phone push", "Keep open")
                    Divider()
                    row("Allow symlinks in notes", "Skipped")
                    Divider()
                    row("Public release comes next", "Yes")
                }
            }
            .frame(height: 264)
            .padding(.bottom, 8)
            primary("Send and close 2 tasks")
        }
        .padding(14)
        .glassEffect(.regular, in: .rect(cornerRadius: 28))
    }

    var composer: some View {
        VStack(alignment: .leading, spacing: 16) {
            if number == 3 {
                TextField("", text: $draft, axis: .vertical).font(Type.regular(17)).focused($typing)
            } else {
                Text(number == 2 ? "Ask about this question" : "You are working in a worktree")
                    .font(Type.regular(17)).foregroundStyle(.secondary)
            }
            HStack(spacing: 10) {
                Image(systemName: "plus").font(.system(size: 15, weight: .bold)).frame(width: 28, height: 28).background(.blue, in: .circle)
                Text("Claude Sonnet 5.5").font(Type.regular(13))
                    .padding(.horizontal, 12).frame(height: 30).background(.white.opacity(0.08), in: .capsule)
                Spacer()
                if number == 3 {
                    Image(systemName: "arrow.up").font(.system(size: 15, weight: .bold)).frame(width: 28, height: 28).background(.blue, in: .circle)
                } else {
                    Image(systemName: "waveform").foregroundStyle(.blue)
                }
            }
        }
        .padding(16)
        .glassEffect(.regular, in: .rect(cornerRadius: 26))
    }

    var tabBar: some View {
        HStack(spacing: 10) {
            HStack(spacing: 0) {
                ForEach(["square.grid.2x2", "chevron.right", "checklist", "bubble.left.and.bubble.right", "person.2", "chevron.up"], id: \.self) {
                    Image(systemName: $0).frame(maxWidth: .infinity)
                }
            }
            .frame(height: 50).glassEffect(.regular, in: .capsule)
            Image(systemName: "bolt").frame(width: 50, height: 50).glassEffect(.regular, in: .circle)
        }
        .padding(.horizontal, 8)
    }
}
