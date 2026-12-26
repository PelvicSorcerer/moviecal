import SwiftUI

/// One movie on a list: poster, title, release date, overview, IMDb link and
/// watched mark, like the website's row. At accessibility text sizes the poster sits above
/// the text so the text keeps the full width.
struct WatchlistMovieRow: View {
    let movie: Movie
    let websiteURL: URL
    let isWatched: Bool
    let isSaving: Bool
    let onSetWatched: (Bool) -> Void
    /// Nil when the movie can't be in theaters.
    var onShowtimes: (() -> Void)?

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
                actions
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    private var actions: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(spacing: 16))
        return VStack(alignment: .leading, spacing: 4) {
            if isWatched {
                LetterboxdLink(movie: movie)
            }
            if let onShowtimes {
                Button("Showtimes", action: onShowtimes)
                    .frame(minWidth: 44, minHeight: 44, alignment: .leading)
            }
            layout {
                Link("IMDb", destination: movie.imdbURL(websiteURL: websiteURL))
                    .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                Button(isWatched ? "Mark as Unwatched" : "Mark as Watched") {
                    onSetWatched(!isWatched)
                }
                .frame(minHeight: 44)
                .disabled(isSaving)
            }
        }
        .font(.subheadline)
        // Only the control itself responds, not the whole row.
        .buttonStyle(.borderless)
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

/// Takes a movie's place in the list right after it was marked.
struct WatchedConfirmationRow: View {
    let movie: Movie
    let watched: Bool
    let isSaving: Bool
    let onUndo: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(watched ? "Marked **\(movie.title)** as watched." : "Moved **\(movie.title)** back to To watch.")
                .font(.subheadline)
            if watched {
                LetterboxdLink(movie: movie)
                Button(isSaving ? "Saving…" : "Undo", action: onUndo)
                    .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                    .disabled(isSaving)
            }
        }
        .font(.subheadline)
        .buttonStyle(.borderless)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 4)
    }
}

private struct LetterboxdLink: View {
    let movie: Movie

    var body: some View {
        Link("Rate on Letterboxd", destination: movie.letterboxdURL)
            .frame(minWidth: 44, minHeight: 44, alignment: .leading)
    }
}
