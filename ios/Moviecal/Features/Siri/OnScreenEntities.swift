import AppIntents
import SwiftUI

extension View {
    /// Tells Siri that this row or page is about the movie, for "add this".
    func showsToSiri(_ movie: Movie) -> some View {
        modifier(ShowsMovieToSiri(movie: movie))
    }

    @ViewBuilder
    func showsToSiri(_ list: WatchlistSummary) -> some View {
        if #available(iOS 18.4, *) {
            appEntityIdentifier(EntityIdentifier(for: WatchlistEntity.self, identifier: list.id))
        } else {
            self
        }
    }
}

private struct ShowsMovieToSiri: ViewModifier {
    let movie: Movie
    @Environment(SiriLibrary.self) private var library: SiriLibrary?

    func body(content: Content) -> some View {
        if #available(iOS 18.4, *) {
            content
                .appEntityIdentifier(EntityIdentifier(for: MovieEntity.self, identifier: movie.tmdbId))
                // Siri gets only the ID and asks the app for the rest.
                .onChange(of: movie, initial: true) { library?.show(movie) }
        } else {
            content
        }
    }
}
