import AppIntents
import SwiftUI

/// The movies a title could mean when removing one. Unlike `MovieChoiceList`, a
/// tap only picks a movie, and its row then asks for a second tap.
struct RemovalChoiceList: View {
    let movies: [MovieEntity]
    let chosen: Int?
    let outcomes: [Int: MovieChoiceOutcome]
    var posters: MoviePosterStore = .caches

    var body: some View {
        VStack(spacing: 0) {
            ForEach(movies) { movie in
                if outcomes[movie.id] == .done {
                    row(movie, symbol: "checkmark.circle.fill", note: "Off your watchlist")
                        .accessibilityElement(children: .combine)
                } else if chosen == movie.id {
                    Button(intent: RemoveChosenMovieIntent(movieID: movie.id)) {
                        row(movie, symbol: "trash.circle.fill", note: "Tap again to remove", isWarning: true)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Removes it from your watchlist")
                } else {
                    Button(intent: ChooseMovieToRemoveIntent(movieID: movie.id)) {
                        row(movie, symbol: "minus.circle")
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Picks it. Another tap removes it.")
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
        _ movie: MovieEntity, symbol: String, note: String? = nil, isWarning: Bool = false
    ) -> some View {
        HStack(spacing: 0) {
            MovieCard(movie, isRow: true, note: note, posters: posters)
            Image(systemName: symbol)
                .font(.title2)
                .foregroundStyle(isWarning ? .red : .primary)
                .padding(.trailing)
                .accessibilityHidden(true)
        }
        .contentShape(.rect)
    }
}
