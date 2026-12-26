import AppIntents
import SwiftUI

/// The movie as Siri shows it. Everything it draws is ready in advance, because
/// Siri keeps a still copy of the card.
struct MovieCard: View {
    let title: String
    let year: String?
    let poster: UIImage?
    let isRow: Bool
    let note: String?

    /// `isRow` makes it short enough for `MovieChoiceList`.
    init(_ movie: MovieEntity, isRow: Bool = false, note: String? = nil, posters: MoviePosterStore = .caches) {
        self.isRow = isRow
        self.note = note
        title = movie.title
        year = movie.year
        poster = posters.data(for: movie.posterURL).flatMap(UIImage.init(data:))
    }

    var body: some View {
        HStack(spacing: 12) {
            if let poster {
                Image(uiImage: poster)
                    .resizable()
                    .scaledToFill()
                    .frame(width: isRow ? 44 : 60, height: isRow ? 66 : 90)
                    .clipShape(.rect(cornerRadius: 6))
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: isRow ? 0 : 4) {
                Text(title)
                    .font(.headline)
                    .lineLimit(isRow ? 2 : 3)
                    .fixedSize(horizontal: false, vertical: true)
                let details = [year, note].compactMap(\.self)
                if !details.isEmpty {
                    Text(details.joined(separator: " · "))
                        .font(.subheadline)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .fixedSize(horizontal: false, vertical: true)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal)
        .padding(.vertical, isRow ? 6 : 16)
        .accessibilityElement(children: .combine)
    }
}

/// The movies a title could mean, each a button that runs `tap`. Apple's limit for a
/// view in Siri is 400 points tall, so it holds `SiriWatchlistService.choiceLimit`
/// movies in short rows.
@available(iOS 27.3, *)
struct MovieChoiceList<Tap: AppIntent>: View {
    let movies: [MovieEntity]
    let outcomes: [Int: MovieChoiceOutcome]
    var posters: MoviePosterStore = .caches
    let symbol: String
    let hint: String
    let doneLabel: String
    let tap: (Int) -> Tap

    var body: some View {
        VStack(spacing: 0) {
            ForEach(movies) { movie in
                switch outcomes[movie.id] {
                case .done:
                    row(movie, symbol: "checkmark.circle.fill", note: doneLabel)
                        .accessibilityElement(children: .combine)
                case .failed(let error):
                    button(movie)
                    Text(error.localizedStringResource)
                        .font(.footnote)
                        .foregroundStyle(.red)
                        .padding(.horizontal)
                        .padding(.bottom, 6)
                case nil:
                    button(movie)
                }
            }
        }
    }

    private func button(_ movie: MovieEntity) -> some View {
        Button(intent: tap(movie.id)) {
            row(movie, symbol: symbol)
        }
        .buttonStyle(.plain)
        .accessibilityHint(hint)
    }

    private func row(_ movie: MovieEntity, symbol: String, note: String? = nil) -> some View {
        HStack(spacing: 0) {
            MovieCard(movie, isRow: true, note: note, posters: posters)
            Image(systemName: symbol)
                .font(.title2)
                .padding(.trailing)
                .accessibilityHidden(true)
        }
        .contentShape(.rect)
    }
}

@available(iOS 27.3, *)
extension MovieChoiceList where Tap == AddChosenMovieIntent {
    /// Without a list, a tap adds to the person's own watchlist.
    init(
        movies: [MovieEntity], outcomes: [Int: MovieChoiceOutcome], posters: MoviePosterStore = .caches,
        listID: String? = nil, listName: String? = nil
    ) {
        self.init(
            movies: movies, outcomes: outcomes, posters: posters,
            symbol: "plus.circle", hint: "Adds it to \(listName ?? "your watchlist")",
            doneLabel: "On \(listName ?? "your watchlist")",
            tap: { AddChosenMovieIntent(movieID: $0, listID: listID) }
        )
    }
}
