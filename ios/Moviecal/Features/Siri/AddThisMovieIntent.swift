import AppIntents

/// "Add this to my watchlist", about a movie on screen. `AddMovieByTitleIntent`
/// takes a title, and Siri gives an app's own item only to an action that asks
/// for one.
@available(iOS 27.3, *)
@AppIntent(.tool)
struct AddThisMovieIntent {
    static let title: LocalizedStringResource = "Add This Movie to MovieCal"
    static let description = IntentDescription(
        """
        Adds the movie the person is looking at in MovieCal to their own MovieCal watchlist, as in \
        "Add this to my watchlist". Use it when they point at a movie on screen without saying its \
        title. When they say a title, use Add Movie to MovieCal instead.
        """,
        searchKeywords: ["film", "this one", "that one", "save this", "track this", "want to watch", "my list"]
    )
    static let supportedModes: IntentModes = .background
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "Movie", description: "The movie on screen in MovieCal that the person means.")
    var movie: MovieEntity

    static var parameterSummary: some ParameterSummary {
        Summary("Add \(\.$movie) from the screen to my watchlist")
    }

    @Dependency private var watchlist: SiriWatchlistService

    @MainActor
    func perform() async throws -> some ProvidesDialog & ShowsSnippetIntent {
        let title = try await watchlist.addWithPoster(movie)
        return .result(
            dialog: "\(title) is on your MovieCal watchlist.",
            snippetIntent: ShowMoviesIntent(movieIDs: [movie.id], areChoices: false)
        )
    }
}
