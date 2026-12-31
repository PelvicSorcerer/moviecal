import SwiftUI

/// Takes the place of a vote's result while people cross movies out. Leaving it
/// forgets what was crossed out.
struct VoteCrossingOutView: View {
    let tonight: TonightsVote
    let crossing: CrossingOut
    let onChange: (CrossingOut) -> Void
    /// Back to the result, also once the last movie is tonight's pick.
    let onClose: () -> Void

    @AccessibilityFocusState private var isOnHeading: Bool

    var body: some View {
        VotePage(tonight: tonight) {
            VoteHeading(title: crossing.title, detail: crossing.detail)
                .accessibilityElement(children: .combine)
                .accessibilityFocused($isOnHeading)
                .accessibilityIdentifier("vote.cross-out-heading")
            Section {
                ForEach(crossing.entries) { row($0) }
            } footer: {
                if let text = tonight.ranOutText { Text(text) }
            }
        } actions: {
            if let last = crossing.last {
                VoteButton(title: "Watch This One", isMain: true) { Task { await choose(last.id) } }
                    .accessibilityHint(last.offered.movie.title)
                    .accessibilityIdentifier("vote.watch-last")
            }
            if !crossing.crossedOut.isEmpty {
                VoteButton(title: "Undo") { change { $0.undo() } }
                    .accessibilityHint("Brings back the last movie crossed out")
                    .accessibilityIdentifier("vote.undo-cross-out")
            }
            VoteButton(title: "Back to the Result", action: onClose)
                .accessibilityIdentifier("vote.back-to-result")
        }
        .onAppear { isOnHeading = true }
    }

    private func change(_ work: (inout CrossingOut) -> Void) {
        var new = crossing
        work(&new)
        guard new != crossing else { return }
        onChange(new)
        // Otherwise VoiceOver reading the tapped row again would cut it off.
        var text = AttributedString(new.announcement)
        text.accessibilitySpeechAnnouncementPriority = .high
        AccessibilityNotification.Announcement(text).post()
    }

    /// Stays here with the reason if it couldn't be saved.
    private func choose(_ id: Int) async {
        await tonight.choose(id)
        if tonight.pick?.movie.tmdbId == id, tonight.message == nil { onClose() }
    }

    @ViewBuilder private func row(_ entry: CrossingOut.Entry) -> some View {
        let isCrossedOut = crossing.isCrossedOut(entry.id)
        let content = MovieRow(movie: entry.offered.movie, date: Text(verbatim: entry.total.text)) {
        } control: {
            if !isCrossedOut, crossing.last == nil {
                MovieRowSymbol(name: "xmark.circle", style: .plain, color: .accentColor)
            }
        }
        if isCrossedOut || crossing.last != nil {
            content
                .strikethrough(isCrossedOut)
                .opacity(isCrossedOut ? 0.5 : 1)
                .accessibilityElement(children: .combine)
                .accessibilityValue(isCrossedOut ? "Crossed out" : "")
                .accessibilityIdentifier("vote.cross-out-\(entry.id)")
        } else {
            Button { change { $0.crossOut(entry.id) } } label: {
                content
                    .foregroundStyle(Color.primary)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityHint("Crosses it out")
            .accessibilityIdentifier("vote.cross-out-\(entry.id)")
        }
    }
}
