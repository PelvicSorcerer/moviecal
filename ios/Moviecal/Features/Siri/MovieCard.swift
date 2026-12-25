import AppIntents
import SwiftUI

/// The movie as Siri shows it. Everything it draws is ready in advance, because
/// Siri keeps a still copy of the card.
struct MovieCard: View {
    let title: String
    let year: String?
    let poster: UIImage?

    init(_ movie: MovieEntity, posters: MoviePosterStore = .caches) {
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
                    .frame(width: 60, height: 90)
                    .clipShape(.rect(cornerRadius: 6))
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.headline)
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
                if let year {
                    Text(year)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 0)
        }
        .padding()
        .accessibilityElement(children: .combine)
    }
}

/// The movies a title could mean, each a button that adds it.
@available(iOS 27.3, *)
struct MovieChoiceList: View {
    let movies: [MovieEntity]
    let outcomes: [Int: MovieChoiceOutcome]
    var posters: MoviePosterStore = .caches

    var body: some View {
        VStack(spacing: 0) {
            ForEach(movies) { movie in
                switch outcomes[movie.id] {
                case .added:
                    row(movie, symbol: "checkmark.circle.fill")
                        .accessibilityElement(children: .combine)
                        .accessibilityValue("Added")
                case .failed(let error):
                    button(movie)
                    Text(error.localizedStringResource)
                        .font(.footnote)
                        .foregroundStyle(.red)
                        .padding([.horizontal, .bottom])
                case nil:
                    button(movie)
                }
            }
        }
    }

    private func button(_ movie: MovieEntity) -> some View {
        Button(intent: AddChosenMovieIntent(movieID: movie.id)) {
            row(movie, symbol: "plus.circle")
        }
        .buttonStyle(.plain)
        .accessibilityHint("Adds it to your watchlist")
    }

    private func row(_ movie: MovieEntity, symbol: String) -> some View {
        HStack(spacing: 0) {
            MovieCard(movie, posters: posters)
            Image(systemName: symbol)
                .font(.title2)
                .padding(.trailing)
                .accessibilityHidden(true)
        }
        .contentShape(.rect)
    }
}
