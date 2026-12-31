import SwiftUI

/// Where to go for a list's vote. Navigate to it, or use `AppNavigator.openVote(on:)`.
struct VoteOpening: Hashable {
    let list: WatchlistSummary
}

/// What a shared list says about tonight.
struct TonightBanner: Equatable {
    var pick: Movie?
    let detail: String
    /// Of the vote that is on.
    var area: VoteArea?
    /// Who the time in `detail` is from.
    var credits: [String] = []

    /// Nothing is picked and no vote is open, so one can be started.
    static let offer = TonightBanner(detail: "Vote on what to watch")
    var isOffer: Bool { self == .offer }

    var title: String {
        if let pick { return "Tonight: \(pick.title)" }
        return switch area {
        case nil: "Pick for Tonight"
        case .home: "Pick for Tonight at Home"
        case .theater: "Pick for Tonight at a Theater"
        }
    }
}

extension TonightsVote {
    /// Nil until it's known that someone else is on the list to vote with.
    var banner: TonightBanner? {
        guard people.count > 1, step != .gone else { return nil }
        let next = nextShowingOfPick
        return TonightBanner(
            pick: pick?.movie, detail: bannerDetail + (next.map { "\nNext: \($0.text(on: area.day))" } ?? ""),
            area: pick != nil || (onePhone == nil && vote == nil) ? nil : area, credits: next == nil ? [] : credits.map(\.name)
        )
    }

    private var nextShowingOfPick: VoteShowing? {
        movies.first { $0.id == pick?.movie.tmdbId }?.showings?.first
    }

    private var bannerDetail: String {
        if step == .ranOut { return pickedText ?? "Every movie’s last showing has started" }
        if let onePhone {
            return onePhone.isFinished ? pickedText ?? Self.finishedText : "You’re voting on this phone"
        }
        guard let vote, vote.result == nil || pick == nil else { return pickedText ?? TonightBanner.offer.detail }
        if !vote.youAreInIt { return "\(vote.people.names) are voting" }
        if vote.result != nil { return Self.finishedText }
        let others = vote.unfinished.filter { !$0.isYou }
        if vote.hasFinished { return "Waiting for \(others.names)" }
        guard others.isEmpty else { return "A vote is open" }
        let waiting = vote.people.filter { !$0.isYou }
        return "\(waiting.names) \(waiting.count == 1 ? "is" : "are") waiting for you"
    }

    private static let finishedText = "Everyone has voted. See the result."

    private var pickedText: String? {
        guard let pick else { return nil }
        guard let person = people.first(where: { $0.id == pick.pickedBy }) else { return "Tonight’s pick" }
        return person.isYou ? "You picked it" : "Picked by \([person].names)"
    }
}

/// The row at the top of a shared list that opens the vote, once there is something to say about it.
struct TonightRow: View {
    let banner: TonightBanner
    let list: WatchlistSummary

    var body: some View {
        NavigationLink(value: VoteOpening(list: list)) {
            Label {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: banner.title).font(.headline)
                    Text(verbatim: banner.detail).font(.subheadline).foregroundStyle(.secondary)
                    ForEach(banner.credits, id: \.self) {
                        Text("Some showtimes by \($0)").font(.caption).foregroundStyle(.secondary)
                    }
                }
            } icon: {
                Image(systemName: "popcorn").foregroundStyle(.tint)
            }
            .padding(.vertical, 4)
        }
        // The first row, so there is nothing above to be apart from.
        .listRowSeparator(.hidden, edges: .top)
        .accessibilityIdentifier("pick-for-tonight")
    }
}

/// The same way in while there is no vote yet, as short as the room asks for.
struct TonightButton: View {
    let action: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Button(action: action) {
            Group {
                if dynamicTypeSize.isAccessibilitySize {
                    label("Pick for Tonight").multilineTextAlignment(.leading)
                } else {
                    ViewThatFits(in: .horizontal) {
                        label("Pick for Tonight")
                        label("Tonight")
                        label(nil)
                    }
                }
            }
            .font(.subheadline.weight(.semibold))
            .frame(minWidth: 44, minHeight: 44, alignment: .trailing)
            .contentShape(.rect)
        }
        .accessibilityLabel("Pick for Tonight")
        .accessibilityHint(TonightBanner.offer.detail)
        .accessibilityIdentifier("pick-for-tonight")
    }

    private func label(_ text: String?) -> some View {
        HStack(spacing: 6) {
            Image(systemName: "popcorn")
            if let text { Text(text) }
        }
    }
}
