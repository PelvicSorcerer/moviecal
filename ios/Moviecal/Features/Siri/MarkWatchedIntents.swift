import AppIntents
import SwiftUI

/// Marks a movie on the person's lists as watched, for set phrases and
/// Shortcuts. It doesn't ask to confirm: only this person sees the mark, and
/// the app can undo it.
struct MarkMovieWatchedIntent: AppIntent {
    static let title: LocalizedStringResource = "Mark Movie as Watched"
    static let description = IntentDescription("Marks a movie on your MovieCal lists as watched.")
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    /// Optional so `perform` can say to sign in before asking for a movie.
    @Parameter(
        title: "Movie",
        description: "The title of a movie on one of your lists.",
        query: ListedMovieQuery()
    )
    var movie: MovieEntity?

    /// Asked for only when there is no movie, as in `AddMovieToWatchlistIntent`.
    @Parameter(title: "Title", description: "The title to look for when no movie is chosen.")
    var movieTitle: String?

    static var parameterSummary: some ParameterSummary {
        When(\.$movie, .hasAnyValue) {
            Summary("Mark \(\.$movie) as watched")
        } otherwise: {
            Summary("Mark \(\.$movie) as watched") {
                \.$movieTitle
            }
        }
    }

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var lists: SiriListService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        try watchlist.requireSignedIn()
        let movie = if let movie { movie } else { try await askForMovie() }
        try await lists.markWatchedWithPoster(movie)
        return .result(
            dialog: "\(movie.title) is marked as watched in MovieCal.",
            view: MovieCard(movie).background(Color(.systemBackground))
        )
    }

    @MainActor
    private func askForMovie() async throws -> MovieEntity {
        // A saved shortcut can already have the title filled in.
        let title = if let movieTitle { movieTitle } else {
            try await $movieTitle.requestValue("Which movie?")
        }
        return try await lists.movie(titled: title) { matches in
            try await $movie.requestDisambiguation(among: matches, dialog: "Which one do you mean?")
        }
    }
}

/// Offers only movies on the person's lists.
struct ListedMovieQuery: EntityStringQuery {
    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var lists: SiriListService

    @MainActor
    func entities(matching string: String) async throws -> [MovieEntity] {
        let matches = try await lists.listedMovies(matching: string)
        return await watchlist.withPosters(Array(matches.prefix(SiriWatchlistService.matchLimit)))
    }

    @MainActor
    func entities(for identifiers: [Int]) async throws -> [MovieEntity] {
        watchlist.movies(ids: identifiers).map(MovieEntity.init)
    }
}

/// The Siri AI version of `MarkMovieWatchedIntent`, which takes the title as
/// text for the same reason as `AddMovieByTitleIntent`.
@available(iOS 27.3, *)
@AppIntent(.tool)
struct MarkMovieWatchedByTitleIntent {
    static let title: LocalizedStringResource = "Mark Movie as Watched by Title"
    static let description = IntentDescription(
        """
        Marks a movie that is already on one of the person's MovieCal lists as watched, meaning \
        they have seen it. If no movie clearly fits the title, it marks nothing and shows the \
        movies it could be. Then wait for the person to choose. Never choose for them. If they \
        answer in words, run this again with that movie's exact title and year.
        """,
        searchKeywords: ["film", "seen", "saw", "finished", "watched"]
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

    @Parameter(
        title: "List Name",
        description: "The name of the MovieCal list the movie is on. Leave empty unless the person names a list."
    )
    var listName: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Mark \(\.$movieTitle) as watched") {
            \.$year
            \.$listName
        }
    }

    @Dependency private var lists: SiriListService

    @MainActor
    func perform() async throws -> some ProvidesDialog & ShowsSnippetIntent {
        switch try await lists.listedMovies(titled: movieTitle, year: year, onListNamed: listName) {
        case .clear(let match):
            try await lists.markWatchedWithPoster(MovieEntity(match))
            return .result(
                dialog: "\(match.title) is marked as watched in MovieCal.",
                snippetIntent: ShowMoviesIntent(movieIDs: [match.tmdbId], areChoices: false)
            )
        case .unclear(let matches):
            let choices = await lists.choices(from: matches)
            return .result(
                dialog: "\(AddMovieByTitleIntent.question(for: choices, toDo: "mark it watched"))",
                snippetIntent: ShowWatchedChoicesIntent(movieIDs: choices.map(\.id))
            )
        }
    }
}

/// Draws the movies to choose from, again after each tap.
@available(iOS 27.3, *)
struct ShowWatchedChoicesIntent: SnippetIntent {
    static let title: LocalizedStringResource = "Show Movies to Mark Watched"
    static let isDiscoverable = false

    @Parameter(title: "Movie IDs") var movieIDs: [Int]

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var lists: SiriListService

    init() {}

    init(movieIDs: [Int]) {
        self.movieIDs = movieIDs
    }

    @MainActor
    func perform() async throws -> some ShowsSnippetView {
        .result(view: MovieChoiceList(
            movies: watchlist.movies(ids: movieIDs).map(MovieEntity.init),
            outcomes: lists.choiceOutcomes,
            symbol: "circle",
            hint: "Marks it as watched",
            doneLabel: "Watched",
            tap: MarkChosenMovieWatchedIntent.init(movieID:)
        ))
    }
}

/// The tap on a movie in the list.
@available(iOS 27.3, *)
struct MarkChosenMovieWatchedIntent: AppIntent {
    static let title: LocalizedStringResource = "Mark Chosen Movie as Watched"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "Movie ID") var movieID: Int

    @Dependency private var lists: SiriListService

    init() {}

    init(movieID: Int) {
        self.movieID = movieID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        await lists.markChoice(tmdbId: movieID)
        return .result()
    }
}
