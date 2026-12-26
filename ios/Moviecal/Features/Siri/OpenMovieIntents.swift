import AppIntents
import SwiftUI

/// Opens a movie's page, for set phrases and Shortcuts. It finds the movie in the
/// background and then hands over to `OpenMoviePageIntent`, so a question or an
/// error never brings up the app. Opening changes nothing, so it doesn't ask to
/// confirm.
struct OpenMovieIntent: AppIntent {
    static let title: LocalizedStringResource = "Open Movie"
    static let description = IntentDescription("Opens a movie's page in MovieCal.")
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    /// Optional so `perform` can show the sign-in screen before asking for a movie.
    @Parameter(title: "Movie", description: "The title of the movie to open.", query: OpenableMovieQuery())
    var movie: MovieEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Open \(\.$movie)")
    }

    @Dependency private var opener: SiriOpenService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & OpensIntent {
        guard opener.isSignedIn else {
            return .result(opensIntent: OpenMoviePageIntent(), dialog: OpenMoviePageIntent.signInFirst)
        }
        guard let movie else { throw $movie.needsValueError("Which movie?") }
        return .result(opensIntent: OpenMoviePageIntent(movieID: movie.id), dialog: "Opening \(movie.title).")
    }
}

/// Looks on the person's lists first, then in search. Shortcuts shows the
/// suggestions when it asks for a movie; without any it had nothing to pick or type in.
struct OpenableMovieQuery: EntityStringQuery {
    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var lists: SiriListService
    @Dependency private var opener: SiriOpenService

    @MainActor
    func suggestedEntities() async throws -> [MovieEntity] {
        try await lists.suggestedMovies().map(MovieEntity.init)
    }

    @MainActor
    func entities(matching string: String) async throws -> [MovieEntity] {
        let matches = switch try await opener.movies(titled: string) {
        case .clear(let movie): [movie]
        case .unclear(let movies): movies
        }
        return await opener.choices(from: matches, limit: SiriWatchlistService.matchLimit)
    }

    @MainActor
    func entities(for identifiers: [Int]) async throws -> [MovieEntity] {
        watchlist.movies(ids: identifiers).map(MovieEntity.init)
    }
}

/// Brings up the app on a movie's page. Siri's actions end with it, and so does a
/// tap on a movie in Siri's list. Without a movie it only brings up the app, which
/// shows the sign-in screen to someone signed out.
struct OpenMoviePageIntent: AppIntent {
    static let title: LocalizedStringResource = "Open Movie Page"
    static let isDiscoverable = false
    static let openAppWhenRun = true
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    static let signInFirst: IntentDialog = "Sign in to MovieCal first, then ask again."

    @Parameter(title: "Movie ID") var movieID: Int?

    @Dependency private var opener: SiriOpenService

    init() {}

    init(movieID: Int) {
        self.movieID = movieID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        opener.open(tmdbId: movieID)
        return .result()
    }
}

/// The Siri AI version of `OpenMovieIntent`, which takes the title as text for the
/// same reason as `AddMovieByTitleIntent`.
@available(iOS 27.3, *)
@AppIntent(.tool)
struct OpenMovieByTitleIntent {
    static let title: LocalizedStringResource = "Show a Movie's Page"
    static let description = IntentDescription(
        """
        Brings up the MovieCal app on one movie's page, to look at its release date, cast and \
        trailer, as in "Show Dune in MovieCal". This only displays the page. It saves nothing and \
        doesn't look up showtimes. If no movie clearly fits the title, it lists the movies it could \
        be. Then wait for the person to choose. Never choose for them. If they answer in words, run \
        this again with that movie's exact title and year.
        """,
        searchKeywords: ["film", "open", "view", "see", "details", "pull up", "look up", "go to"]
    )
    static let supportedModes: IntentModes = .background
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "Title",
        description: "The movie's full title without the year, such as Dune: Part Three. Pass on a title you don't recognize.",
        requestValueDialog: "Which movie?"
    )
    var movieTitle: String

    @Parameter(
        title: "Release Year",
        description: "The four-digit year the movie came out, such as 1984. Leave empty unless the person says it."
    )
    var year: Int?

    static var parameterSummary: some ParameterSummary {
        Summary("Show \(\.$movieTitle) in MovieCal") {
            \.$year
        }
    }

    @Dependency private var opener: SiriOpenService

    @MainActor
    func perform() async throws -> some ProvidesDialog & ShowsSnippetIntent & OpensIntent {
        guard opener.isSignedIn else {
            return .result(opensIntent: OpenMoviePageIntent(), dialog: OpenMoviePageIntent.signInFirst)
        }
        switch try await opener.movies(titled: movieTitle, year: year) {
        case .clear(let match):
            return .result(
                opensIntent: OpenMoviePageIntent(movieID: match.tmdbId),
                dialog: "Opening \(match.title)."
            )
        case .unclear(let matches):
            let choices = await opener.choices(from: matches, limit: SiriWatchlistService.choiceLimit)
            return .result(
                dialog: "\(AddMovieByTitleIntent.question(for: choices, toDo: "open it"))",
                snippetIntent: ShowMoviesToOpenIntent(movieIDs: choices.map(\.id))
            )
        }
    }
}

/// Draws the movies to choose from. A tap opens the app on that movie's page.
@available(iOS 27.3, *)
struct ShowMoviesToOpenIntent: SnippetIntent {
    static let title: LocalizedStringResource = "Show Movies to Open"
    static let isDiscoverable = false

    @Parameter(title: "Movie IDs") var movieIDs: [Int]

    @Dependency private var watchlist: SiriWatchlistService

    init() {}

    init(movieIDs: [Int]) {
        self.movieIDs = movieIDs
    }

    @MainActor
    func perform() async throws -> some ShowsSnippetView {
        .result(view: MovieChoiceList(
            movies: watchlist.movies(ids: movieIDs).map(MovieEntity.init),
            outcomes: [:],
            symbol: "chevron.right",
            hint: "Opens its page",
            doneLabel: "Opened",
            tap: OpenMoviePageIntent.init(movieID:)
        ))
    }
}
