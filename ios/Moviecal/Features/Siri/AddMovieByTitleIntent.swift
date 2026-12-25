import AppIntents

/// The Siri AI version of `AddMovieToWatchlistIntent`: one sentence, no set
/// phrase. Siri AI never runs `MovieEntityQuery`'s search for a tool, and TMDb's
/// catalog can't be put in Spotlight, so it passes the title as plain text and
/// the app finds the movie. See docs/technical/siri.md.
@available(iOS 27.3, *)
@AppIntent(.tool)
struct AddMovieByTitleIntent {
    static let title: LocalizedStringResource = "Add Movie by Title"
    static let description = IntentDescription(
        """
        Adds a movie to the person's own MovieCal watchlist, which tracks movies and their \
        release dates. If no movie clearly fits the title, it asks which one.
        """,
        searchKeywords: ["film", "save", "track", "watch later", "want to see"]
    )
    static let supportedModes: IntentModes = .background
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "Title",
        description: "The movie's full title without the year, such as Dune: Part Three.",
        requestValueDialog: "Which movie?"
    )
    var movieTitle: String

    @Parameter(
        title: "Release Year",
        description: "The four-digit year the movie came out, such as 1984. Leave empty unless the person says it."
    )
    var year: Int?

    /// Filled only by the answer to "which one?".
    @Parameter(
        title: "Chosen Movie",
        description: "The movie the person picked when MovieCal asked which one. Always leave it empty at first."
    )
    var movie: MovieEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Add \(\.$movieTitle) to my watchlist") {
            \.$year
            \.$movie
        }
    }

    @Dependency private var watchlist: SiriWatchlistService

    @MainActor
    func perform() async throws -> some ReturnsValue<MovieEntity> & ProvidesDialog {
        let movie = try await clearMovie()
        let title = try await watchlist.addWithPoster(movie)
        // Siri AI shows the returned movie's card.
        return .result(value: movie, dialog: "\(title) is on your MovieCal watchlist.")
    }

    @MainActor
    private func clearMovie() async throws -> MovieEntity {
        if let movie { return movie }
        switch try await watchlist.movies(titled: movieTitle, year: year) {
        case .clear(let match):
            return MovieEntity(match)
        case .unclear(let matches):
            // Ends this run and starts it again with the answer. The titles are in
            // the question too, in case Siri reads it without showing the list.
            let choices = await watchlist.choices(from: matches)
            let titles = choices.map(\.titleAndYear).formatted(.list(type: .or))
            throw $movie.needsDisambiguationError(among: choices, dialog: "Which movie: \(titles)?")
        }
    }
}
