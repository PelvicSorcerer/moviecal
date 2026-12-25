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
        release dates. If several movies fit the title, it asks which one.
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

    static var parameterSummary: some ParameterSummary {
        Summary("Add \(\.$movieTitle) to my watchlist") {
            \.$year
        }
    }

    @Dependency private var watchlist: SiriWatchlistService

    @MainActor
    func perform() async throws -> some ReturnsValue<MovieEntity> & ProvidesDialog {
        let matches = try await watchlist.movies(titled: movieTitle, year: year).map(MovieEntity.init)
        let movie = matches.count == 1 ? matches[0] : try await choose(from: matches)
        let title = try await watchlist.addToWatchlist(tmdbId: movie.id)
        return .result(value: movie, dialog: "\(title) is on your MovieCal watchlist.")
    }

    @MainActor
    private func choose(from movies: [MovieEntity]) async throws -> MovieEntity {
        let options = movies.map { IntentChoiceOption(title: "\($0.titleAndYear)") }
        let choice = try await requestChoice(between: options + [.cancel], dialog: "Which movie?")
        guard let index = options.firstIndex(of: choice) else { throw SiriError.noMatch }
        return movies[index]
    }
}
