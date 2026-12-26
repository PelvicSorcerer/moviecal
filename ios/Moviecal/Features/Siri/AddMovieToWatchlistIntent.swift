import AppIntents
import SwiftUI

/// Adds a movie to the personal watchlist, or a shared list, without opening the
/// app. It asks to confirm only for a shared list, which other people see.
struct AddMovieToWatchlistIntent: AppIntent {
    static let title: LocalizedStringResource = "Add Movie to Watchlist"
    static let description = IntentDescription(
        "Adds a movie to your personal MovieCal watchlist, or to a shared list after asking you to confirm."
    )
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

    @Parameter(
        title: "List",
        description: "The MovieCal list to add it to. Leave empty for your own watchlist.",
        query: EditableWatchlistQuery()
    )
    var list: WatchlistEntity?

    static var parameterSummary: some ParameterSummary {
        // Shortcuts never asks for a parameter the summary leaves out: the action
        // ends with no question and no error.
        When(\.$list, .hasAnyValue) {
            When(\.$movie, .hasAnyValue) {
                Summary("Add \(\.$movie) to \(\.$list)")
            } otherwise: {
                Summary("Add \(\.$movie) to \(\.$list)") {
                    \.$movieTitle
                }
            }
        } otherwise: {
            When(\.$movie, .hasAnyValue) {
                Summary("Add \(\.$movie) to my watchlist") {
                    \.$list
                }
            } otherwise: {
                Summary("Add \(\.$movie) to my watchlist") {
                    \.$movieTitle
                    \.$list
                }
            }
        }
    }

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var lists: SiriListService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        try watchlist.requireSignedIn()
        let list = try await lists.target(id: list?.id)
        let movie = if let movie { movie } else { try await askForMovie() }
        let answer: String
        if let list {
            let added = try await watchlist.add(movie, toSharedList: list) {
                try await requestConfirmation(
                    actionName: .add,
                    dialog: "\(SiriWatchlistService.addQuestion(for: movie, to: list))"
                ) {
                    MovieCard(movie).background(Color(.systemBackground))
                }
            }
            answer = SiriWatchlistService.addAnswer(for: movie.title, to: list, added: added)
        } else {
            answer = "\(try await watchlist.addWithPoster(movie)) is on your watchlist."
        }
        return .result(
            dialog: "\(answer)",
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
