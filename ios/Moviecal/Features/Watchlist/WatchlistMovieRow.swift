import SwiftUI

/// One movie on a list: poster, title, release date, a circle that marks it
/// watched, and its showtimes while it may be in theaters. The rest is on the
/// movie's page.
struct WatchlistMovieRow: View {
    let movie: Movie
    let isWatched: Bool
    let onSetWatched: (Bool) -> Void
    /// Nil when the movie can't be in theaters.
    var onShowtimes: (() -> Void)?

    var body: some View {
        MovieRow(movie: movie) {
            if let onShowtimes {
                Button(action: onShowtimes) { showtimesLabel }
                    .accessibilityLabel("Showtimes for \(movie.title)")
            }
        } control: {
            // Never disabled: a tap on a disabled button would open the page.
            Button {
                onSetWatched(!isWatched)
            } label: {
                MovieRowSymbol(
                    name: isWatched ? "checkmark.circle.fill" : "circle",
                    style: .plain,
                    color: isWatched ? .green : .secondary
                )
            }
            .accessibilityLabel(Self.watchedLabel(movie, isWatched: isWatched))
        }
        // Only the control itself responds, not the whole row.
        .buttonStyle(.borderless)
    }

    static func watchedLabel(_ movie: Movie, isWatched: Bool) -> String {
        "Mark \(movie.title) as \(isWatched ? "unwatched" : "watched")"
    }

    private var showtimesLabel: some View {
        // Not a `Label`: a list row would space its icon widely.
        HStack(spacing: 5) {
            Image(systemName: "ticket")
            Text("Showtimes")
        }
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(Color.accentColor)
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(Color.accentColor.opacity(0.15), in: .capsule)
        .frame(minHeight: 44)
        .contentShape(.rect)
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
