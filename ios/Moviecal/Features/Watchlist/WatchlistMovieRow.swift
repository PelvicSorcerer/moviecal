import SwiftUI

/// One movie on a list: poster, title, release date, overview and IMDb link,
/// like the website's row. At accessibility text sizes the poster sits above
/// the text so the text keeps the full width.
struct WatchlistMovieRow: View {
    let movie: Movie
    let websiteURL: URL

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        layout {
            poster
            VStack(alignment: .leading, spacing: 4) {
                Text(movie.title)
                    .font(.headline)
                Text(movie.formattedReleaseDate)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                if let overview = movie.overview, !overview.isEmpty {
                    Text(overview)
                        .font(.footnote)
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 3)
                }
                Link("IMDb", destination: movie.imdbURL(websiteURL: websiteURL))
                    .font(.subheadline)
                    // Only the link itself opens IMDb, not the whole row.
                    .buttonStyle(.borderless)
                    .frame(minWidth: 44, minHeight: 44, alignment: .leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    private var poster: some View {
        AsyncImage(url: movie.posterURL) { phase in
            if let image = phase.image {
                image.resizable().aspectRatio(contentMode: .fill)
            } else {
                Image(systemName: "film")
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color(.secondarySystemFill))
            }
        }
        .frame(width: 60, height: 90)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .accessibilityHidden(true)
    }
}
