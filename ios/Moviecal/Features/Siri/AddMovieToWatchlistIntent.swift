import AppIntents
import SwiftUI

/// Adds a movie to the personal watchlist without opening the app. It doesn't
/// ask to confirm: adding is harmless and easy to undo.
struct AddMovieToWatchlistIntent: AppIntent {
    static let title: LocalizedStringResource = "Add Movie to Watchlist"
    static let description = IntentDescription("Adds a movie to your personal MovieCal watchlist.")
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    /// Optional so `perform` can say to sign in before asking for a movie.
    @Parameter(title: "Movie", description: "The title of the movie to add.")
    var movie: MovieEntity?

    /// Asked for only when there is no movie. Shortcuts gives a text question
    /// somewhere to type, but a movie question only its suggestions, and the movie
    /// to add could be any at all.
    @Parameter(title: "Title", description: "The title to look for when no movie is chosen.")
    var movieTitle: String?

    static var parameterSummary: some ParameterSummary {
        // Shortcuts never asks for a parameter the summary leaves out: the action
        // ends with no question and no error.
        When(\.$movie, .hasAnyValue) {
            Summary("Add \(\.$movie) to my watchlist")
        } otherwise: {
            Summary("Add \(\.$movie) to my watchlist") {
                \.$movieTitle
            }
        }
    }

    @Dependency private var watchlist: SiriWatchlistService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        try watchlist.requireSignedIn()
        let movie = if let movie { movie } else { try await askForMovie() }
        let title = try await watchlist.addWithPoster(movie)
        return .result(
            dialog: "\(title) is on your watchlist.",
            // Siri can draw this in dark mode and show it on white, so the card
            // brings its own background.
            view: MovieCard(movie).background(Color(.systemBackground))
        )
    }

    @MainActor
    private func askForMovie() async throws -> MovieEntity {
        // A saved shortcut can already have the title filled in.
        let title = if let movieTitle { movieTitle } else {
            try await $movieTitle.requestValue("Which movie?")
        }
        return try await watchlist.movie(titled: title) { matches in
            try await $movie.requestDisambiguation(among: matches, dialog: "Which one do you mean?")
        }
    }
}
