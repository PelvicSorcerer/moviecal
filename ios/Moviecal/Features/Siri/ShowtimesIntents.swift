import AppIntents
import SwiftUI

/// Says when a movie plays near the home ZIP code, or another one, for set phrases
/// and Shortcuts. It needs an unlocked device because the theaters give away
/// roughly where the person lives.
struct FindShowtimesIntent: AppIntent {
    static let title: LocalizedStringResource = "Find Showtimes"
    static let description = IntentDescription(
        "Finds when a movie plays in theaters near your home ZIP code in MovieCal, or another ZIP code."
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    /// Optional so `perform` can say what's missing before asking for a movie.
    @Parameter(
        title: "Movie",
        description: "The title of a movie that's in theaters.",
        query: TheaterMovieQuery()
    )
    var movie: MovieEntity?

    /// Asked for only when there is no movie, as in `AddMovieToWatchlistIntent`.
    @Parameter(title: "Title", description: "The title to look for when no movie is chosen.")
    var movieTitle: String?

    @Parameter(title: "Day", description: "The day to look up. Leave empty for the first day it plays.", kind: .date)
    var day: Date?

    @Parameter(title: "ZIP Code", description: "Where to look. Leave empty for your home ZIP code.")
    var zip: String?

    static var parameterSummary: some ParameterSummary {
        When(\.$movie, .hasAnyValue) {
            Summary("Find showtimes for \(\.$movie)") {
                \.$day
                \.$zip
            }
        } otherwise: {
            Summary("Find showtimes for \(\.$movie)") {
                \.$movieTitle
                \.$day
                \.$zip
            }
        }
    }

    @Dependency private var showtimes: SiriShowtimesService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        try await showtimes.requireReady(near: zip)
        let movie = if let movie { movie } else { try await askForMovie() }
        let answer = try await showtimes.showtimes(for: movie, on: day, near: zip)
        return .result(
            dialog: "\(answer.spoken)",
            view: ShowtimesCard(showtimes: answer).background(Color(.systemBackground))
        )
    }

    @MainActor
    private func askForMovie() async throws -> MovieEntity {
        // A saved shortcut can already have the title filled in.
        let title = if let movieTitle { movieTitle } else {
            try await $movieTitle.requestValue("Which movie?")
        }
        return try await showtimes.movie(titled: title) { matches in
            try await $movie.requestDisambiguation(among: matches, dialog: "Which one do you mean?")
        }
    }
}

/// Offers only movies that may be in theaters.
struct TheaterMovieQuery: EntityStringQuery {
    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var showtimes: SiriShowtimesService

    @MainActor
    func entities(matching string: String) async throws -> [MovieEntity] {
        let matches = try await showtimes.movies(matching: string)
        return await watchlist.withPosters(Array(matches.prefix(SiriWatchlistService.matchLimit)))
    }

    @MainActor
    func entities(for identifiers: [Int]) async throws -> [MovieEntity] {
        watchlist.movies(ids: identifiers).map(MovieEntity.init)
    }
}

/// The Siri AI version of `FindShowtimesIntent`, which takes the title as text
/// for the same reason as `AddMovieByTitleIntent`.
@available(iOS 27.3, *)
@AppIntent(.tool)
struct FindShowtimesByTitleIntent {
    static let title: LocalizedStringResource = "Find Showtimes by Title"
    static let description = IntentDescription(
        """
        Finds when a movie plays in theaters near the person's home ZIP code \
        saved in MovieCal, or near another ZIP code they say. It covers movies in theaters now or soon, not ones that are only streaming. \
        If no movie clearly fits the title, it looks nothing up and shows the movies it could be. \
        Then wait for the person to choose. Never choose for them. If they answer in words, run \
        this again with that movie's exact title and year.
        """,
        searchKeywords: ["film", "theater", "cinema", "playing", "tickets"]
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
        title: "Day",
        description: "The day to look up, today or later. Leave empty unless the person says a day.",
        kind: .date
    )
    var day: Date?

    @Parameter(
        title: "ZIP Code",
        description: """
        The five-digit US ZIP code to look near, such as 38103. Leave empty unless the person says a ZIP code. \
        Never guess one from a city.
        """
    )
    var zip: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Find showtimes for \(\.$movieTitle)") {
            \.$year
            \.$day
            \.$zip
        }
    }

    @Dependency private var showtimes: SiriShowtimesService

    @MainActor
    func perform() async throws -> some ProvidesDialog & ShowsSnippetIntent {
        try await showtimes.requireReady(near: zip)
        switch try await showtimes.movies(titled: movieTitle, year: year) {
        case .clear(let match):
            let answer = try await showtimes.showtimes(for: MovieEntity(match), on: day, near: zip)
            return .result(
                dialog: "\(answer.spoken)",
                snippetIntent: ShowShowtimesIntent(movieIDs: [match.tmdbId], areChoices: false, day: day, zip: zip)
            )
        case .unclear(let matches):
            let choices = await showtimes.choices(from: matches)
            return .result(
                dialog: "\(AddMovieByTitleIntent.question(for: choices, toDo: "see its showtimes"))",
                snippetIntent: ShowShowtimesIntent(movieIDs: choices.map(\.id), areChoices: true, day: day, zip: zip)
            )
        }
    }
}

/// Draws the showtimes, or the movies to choose from until one is tapped. The
/// system runs it again after a tap, so it only reads what was looked up.
@available(iOS 27.3, *)
struct ShowShowtimesIntent: SnippetIntent {
    static let title: LocalizedStringResource = "Show Showtimes"
    static let isDiscoverable = false

    @Parameter(title: "Movie IDs") var movieIDs: [Int]
    @Parameter(title: "Are Choices") var areChoices: Bool
    @Parameter(title: "Day", kind: .date) var day: Date?
    @Parameter(title: "ZIP Code") var zip: String?

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var showtimes: SiriShowtimesService

    init() {}

    init(movieIDs: [Int], areChoices: Bool, day: Date?, zip: String?) {
        self.movieIDs = movieIDs
        self.areChoices = areChoices
        self.day = day
        self.zip = zip
    }

    @MainActor
    func perform() async throws -> some ShowsSnippetView {
        .result(view: content(watchlist.movies(ids: movieIDs).map(MovieEntity.init)))
    }

    @MainActor @ViewBuilder
    private func content(_ movies: [MovieEntity]) -> some View {
        if let answer = areChoices
            ? showtimes.chosenAnswer(among: movieIDs)
            : movieIDs.first.flatMap({ showtimes.answers[$0] }) {
            ShowtimesCard(showtimes: answer)
        } else if areChoices {
            MovieChoiceList(
                movies: movies,
                outcomes: showtimes.choiceOutcomes,
                symbol: "chevron.right",
                hint: "Shows its showtimes",
                doneLabel: "Shown",
                tap: { FindChosenShowtimesIntent(movieID: $0, day: day, zip: zip) }
            )
        } else {
            ForEach(movies) { MovieCard($0) }
        }
    }
}

/// The tap on a movie in the list.
@available(iOS 27.3, *)
struct FindChosenShowtimesIntent: AppIntent {
    static let title: LocalizedStringResource = "Find Chosen Movie's Showtimes"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "Movie ID") var movieID: Int
    @Parameter(title: "Day", kind: .date) var day: Date?
    @Parameter(title: "ZIP Code") var zip: String?

    @Dependency private var showtimes: SiriShowtimesService

    init() {}

    init(movieID: Int, day: Date?, zip: String?) {
        self.movieID = movieID
        self.day = day
        self.zip = zip
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        await showtimes.choose(tmdbId: movieID, on: day, near: zip)
        return .result()
    }
}
