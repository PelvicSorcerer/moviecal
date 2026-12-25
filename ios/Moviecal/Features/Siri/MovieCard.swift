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

/// Siri AI shows this card for a movie an action returns.
@available(iOS 27.3, *)
extension MovieEntity: SnippetRepresentableEntity {
    static var snippet: some EntitySnippetContent<MovieEntity> {
        CardSnippet(supportedFamilies: [.standard]) { movie, _ in
            MovieCard(movie)
        }
    }
}
