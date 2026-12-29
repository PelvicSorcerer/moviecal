import AppIntents
import SwiftUI

/// The movies a title could mean for a change that needs a clear yes. Unlike
/// `MovieChoiceList`, a tap only picks a movie, and its row then asks for a second
/// tap. The taps are two different intents, so a double tap can't do both.
struct TwoTapChoiceList<First: AppIntent, Second: AppIntent>: View {
    struct Wording {
        let symbol: String
        let pickedSymbol: String
        let pickedNote: String
        var pickedColor: Color = .primary
        let doneNote: String
        let firstHint: String
        let secondHint: String
    }

    let movies: [MovieEntity]
    let chosen: Int?
    let outcomes: [Int: MovieChoiceOutcome]
    let posters: MoviePosterStore
    let wording: Wording
    let first: (Int) -> First
    let second: (Int) -> Second

    var body: some View {
        VStack(spacing: 0) {
            ForEach(movies) { movie in
                if outcomes[movie.id] == .done {
                    row(movie, symbol: "checkmark.circle.fill", note: wording.doneNote)
                        .accessibilityElement(children: .combine)
                } else if chosen == movie.id {
                    Button(intent: second(movie.id)) {
                        row(movie, symbol: wording.pickedSymbol, note: wording.pickedNote, color: wording.pickedColor)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(wording.secondHint)
                } else {
                    Button(intent: first(movie.id)) {
                        row(movie, symbol: wording.symbol)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(wording.firstHint)
                }
                if case .failed(let error) = outcomes[movie.id] {
                    Text(error.localizedStringResource)
                        .font(.footnote)
                        .foregroundStyle(.red)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal)
                        .padding(.bottom, 6)
                }
            }
        }
    }

    private func row(
        _ movie: MovieEntity, symbol: String, note: String? = nil, color: Color = .primary
    ) -> some View {
        HStack(spacing: 0) {
            MovieCard(movie, isRow: true, note: note, posters: posters)
            Image(systemName: symbol)
                .font(.title2)
                .foregroundStyle(color)
                .padding(.trailing)
                .accessibilityHidden(true)
        }
        .contentShape(.rect)
    }
}

/// The movies a title could mean when removing one.
struct RemovalChoiceList: View {
    let movies: [MovieEntity]
    let chosen: Int?
    let outcomes: [Int: MovieChoiceOutcome]
    var posters: MoviePosterStore = .caches
    /// The shared list, or `nil` for the person's own.
    var listID: String?
    var listName: String?

    var body: some View {
        TwoTapChoiceList(
            movies: movies, chosen: chosen, outcomes: outcomes, posters: posters,
            wording: .init(
                symbol: "minus.circle", pickedSymbol: "trash.circle.fill",
                pickedNote: "Tap again to remove", pickedColor: .red,
                doneNote: "Off \(listName ?? "your watchlist")",
                firstHint: "Picks it. Another tap removes it.",
                secondHint: "Removes it from \(listName ?? "your watchlist")"
            ),
            first: { ChooseMovieToRemoveIntent(movieID: $0, listID: listID) },
            second: { RemoveChosenMovieIntent(movieID: $0, listID: listID) }
        )
    }
}

/// The movies a title could mean when moving one to the top or bottom of a list.
struct MoveChoiceList: View {
    let movies: [MovieEntity]
    let chosen: Int?
    let outcomes: [Int: MovieChoiceOutcome]
    var posters: MoviePosterStore = .caches
    let target: SiriOrderService.Target
    let isShared: Bool

    var body: some View {
        let arrow = target.end == .top ? "arrow.up" : "arrow.down"
        let isOwn = isShared && target.whose == .mine
        let everyone = isShared && !isOwn ? " for everyone" : ""
        TwoTapChoiceList(
            movies: movies, chosen: chosen, outcomes: outcomes, posters: posters,
            wording: .init(
                symbol: "\(arrow).circle", pickedSymbol: "\(arrow).circle.fill",
                pickedNote: "Tap again to move\(everyone)", pickedColor: .accentColor,
                doneNote: "Moved",
                firstHint: "Picks it. Another tap moves it\(everyone).",
                secondHint: "Moves it to the \(target.end.rawValue) of \(isOwn ? "your order" : "the list\(everyone)")"
            ),
            first: { ChooseMovieToMoveIntent(movieID: $0, target: target) },
            second: { MoveChosenMovieIntent(movieID: $0, target: target) }
        )
    }
}
