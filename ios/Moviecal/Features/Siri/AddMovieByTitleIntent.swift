import AppIntents
import SwiftUI

/// The Siri AI version of `AddMovieToWatchlistIntent`: one sentence, no set
/// phrase. Siri AI never runs `MovieEntityQuery`'s search for a tool, and TMDb's
/// catalog can't be put in Spotlight, so it passes the title as plain text and
/// the app finds the movie. See docs/technical/siri.md.
@available(iOS 27.3, *)
@AppIntent(.tool)
struct AddMovieByTitleIntent {
    static let title: LocalizedStringResource = "Add Movie to MovieCal"
    static let description = IntentDescription(
        """
        Adds a movie to the person's own MovieCal watchlist. MovieCal tracks movies and their \
        release dates, so when someone asks to add a title to MovieCal, such as "Add Dune to \
        MovieCal", they mean a movie. It may be one that isn't out yet or isn't well known. If no movie clearly fits the title, it adds nothing and shows the movies \
        it could be. Then wait for the person to choose. Never choose for them. If they answer in \
        words, run this again with that movie's exact title and year.
        """,
        searchKeywords: [
            "film", "save", "track", "put", "remember", "watch later", "want to see", "want to watch",
            "upcoming", "coming soon", "release date", "my list",
        ]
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
        Summary("Add \(\.$movieTitle) to my watchlist") {
            \.$year
        }
    }

    @Dependency private var watchlist: SiriWatchlistService

    @MainActor
    func perform() async throws -> some ProvidesDialog & ShowsSnippetIntent {
        // Read during the search, so it adds little or no wait.
        async let alreadyListed = watchlist.listedMovieIDs()
        let found = try await watchlist.movies(titled: movieTitle, year: year)
        let listed = await alreadyListed
        switch found {
        case .clear(let match) where listed.contains(match.tmdbId):
            await watchlist.loadPoster(for: MovieEntity(match))
            return .result(
                dialog: "\(match.title) is already on your MovieCal watchlist.",
                snippetIntent: ShowMoviesIntent(movieIDs: [match.tmdbId], areChoices: false)
            )
        case .clear(let match):
            let title = try await watchlist.addWithPoster(MovieEntity(match))
            return .result(
                dialog: "\(title) is on your MovieCal watchlist.",
                snippetIntent: ShowMoviesIntent(movieIDs: [match.tmdbId], areChoices: false)
            )
        case .unclear(let matches):
            // Siri draws its own list for `needsDisambiguationError`, without
            // posters, so the app shows one instead.
            let choices = await watchlist.choices(from: matches, listed: listed)
            return .result(
                dialog: "\(Self.answer(for: choices, listed: listed))",
                snippetIntent: ShowMoviesIntent(movieIDs: choices.map(\.id), areChoices: true)
            )
        }
    }

    /// Asks only about movies that can still be added.
    static func answer(for choices: [MovieEntity], listed: Set<Int>) -> String {
        let saved = choices.filter { listed.contains($0.id) }
        let new = choices.filter { !listed.contains($0.id) }
        let already = "Already on your MovieCal watchlist: \(saved.map(\.titleAndYear).formatted(.list(type: .and)))."
        if new.isEmpty { return already }
        return saved.isEmpty ? question(for: new) : "\(question(for: new)) \(already)"
    }

    /// Names the movies, for someone who hears the question without seeing the list.
    static func question(for choices: [MovieEntity], toDo action: String = "add it") -> String {
        if choices.count == 1 {
            return "Do you mean \(choices[0].titleAndYear)? Tap it to \(action)."
        }
        return "Which movie: \(choices.map(\.titleAndYear).formatted(.list(type: .or)))? Tap one to \(action)."
    }
}

/// Draws the movies in Siri's answer. The system runs it again after a tap, so it
/// reads what has been added each time.
@available(iOS 27.3, *)
struct ShowMoviesIntent: SnippetIntent {
    static let title: LocalizedStringResource = "Show Movies"
    static let isDiscoverable = false

    @Parameter(title: "Movie IDs") var movieIDs: [Int]
    @Parameter(title: "Are Choices") var areChoices: Bool

    @Dependency private var watchlist: SiriWatchlistService

    init() {}

    init(movieIDs: [Int], areChoices: Bool) {
        self.movieIDs = movieIDs
        self.areChoices = areChoices
    }

    @MainActor
    func perform() async throws -> some ShowsSnippetView {
        .result(view: content(watchlist.movies(ids: movieIDs).map(MovieEntity.init)))
    }

    @MainActor @ViewBuilder
    private func content(_ movies: [MovieEntity]) -> some View {
        if areChoices {
            MovieChoiceList(movies: movies, outcomes: watchlist.choiceOutcomes)
        } else {
            ForEach(movies) { MovieCard($0) }
        }
    }
}

/// The tap on a movie in the list.
@available(iOS 27.3, *)
struct AddChosenMovieIntent: AppIntent {
    static let title: LocalizedStringResource = "Add Chosen Movie"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "Movie ID") var movieID: Int

    @Dependency private var watchlist: SiriWatchlistService

    init() {}

    init(movieID: Int) {
        self.movieID = movieID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        await watchlist.addChoice(tmdbId: movieID)
        return .result()
    }
}
