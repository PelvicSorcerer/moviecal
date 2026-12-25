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

    static var parameterSummary: some ParameterSummary {
        Summary("Add \(\.$movie) to my watchlist")
    }

    @Dependency private var watchlist: SiriWatchlistService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        try watchlist.requireSignedIn()
        guard let movie else { throw $movie.needsValueError("Which movie?") }
        let title = try await watchlist.addWithPoster(movie)
        return .result(
            dialog: "\(title) is on your watchlist.",
            // Siri can draw this in dark mode and show it on white, so the card
            // brings its own background.
            view: MovieCard(movie).background(Color(.systemBackground))
        )
    }
}
