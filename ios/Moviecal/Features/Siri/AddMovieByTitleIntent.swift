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
        Adds a movie to the person's own MovieCal watchlist, or to a shared list they name. When \
        someone asks to add a title to MovieCal, such as "Add Dune to MovieCal", they mean a movie. \
        It may be one that isn't out yet or isn't well known. If no movie clearly fits the title, \
        it adds nothing and shows the movies it could be. Then wait for the person to choose. Never \
        choose for them. If they answer in words, run this again with that movie's exact title and \
        year, and the same list.
        """,
        searchKeywords: [
            "film", "save", "track", "put", "remember", "watch later", "want to see", "want to watch",
            "upcoming", "coming soon", "release date", "my list", "shared list",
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

    @Parameter(
        title: "List Name",
        description: "The name of the MovieCal list to add it to, exactly as the person says it, even if you don't know it. Leave empty unless they name a list."
    )
    var listName: String?

    static var parameterSummary: some ParameterSummary {
        When(\.$listName, .hasAnyValue) {
            Summary("Add \(\.$movieTitle) to \(\.$listName)") {
                \.$year
            }
        } otherwise: {
            Summary("Add \(\.$movieTitle) to my watchlist") {
                \.$year
                \.$listName
            }
        }
    }

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var lists: SiriListService

    @MainActor
    func perform() async throws -> some ProvidesDialog & ShowsSnippetIntent {
        let list: WatchlistSummary?
        switch try await lists.target(named: listName) {
        case .personal: list = nil
        case .shared(let shared): list = shared
        case .unclear(let names):
            // Ends this run and starts it again with the answer.
            throw $listName.needsDisambiguationError(
                among: names, dialog: "Which list: \(names.formatted(.list(type: .or)))?"
            )
        }
        // Read during the search, so it adds little or no wait.
        async let alreadyListed = watchlist.listedMovieIDs(listID: list?.id)
        let found = try await watchlist.movies(titled: movieTitle, year: year)
        let listed = await alreadyListed
        switch found {
        case .clear(let match) where listed.contains(match.tmdbId):
            await watchlist.loadPoster(for: MovieEntity(match))
            return .result(
                dialog: "\(SiriWatchlistService.addAnswer(for: match.title, to: list, added: false))",
                snippetIntent: ShowMoviesIntent(movieIDs: [match.tmdbId], areChoices: false)
            )
        case .clear(let match):
            var added = true
            if let list {
                let movie = MovieEntity(match)
                added = try await watchlist.add(movie, toSharedList: list) {
                    try await requestConfirmation(
                        actionName: .add,
                        dialog: "\(SiriWatchlistService.addQuestion(for: movie, to: list))",
                        snippetIntent: ShowMoviesIntent(movieIDs: [movie.id], areChoices: false)
                    )
                }
            } else {
                _ = try await watchlist.addWithPoster(MovieEntity(match))
            }
            return .result(
                dialog: "\(SiriWatchlistService.addAnswer(for: match.title, to: list, added: added))",
                snippetIntent: ShowMoviesIntent(movieIDs: [match.tmdbId], areChoices: false)
            )
        case .unclear(let matches):
            // Siri draws its own list for `needsDisambiguationError`, without
            // posters, so the app shows one instead.
            let choices = await watchlist.choices(from: matches, listed: listed, listID: list?.id)
            return .result(
                dialog: "\(Self.answer(for: choices, listed: listed, on: list))",
                snippetIntent: ShowMoviesIntent(movieIDs: choices.map(\.id), areChoices: true, list: list)
            )
        }
    }

    /// Asks only about movies that can still be added.
    static func answer(
        for choices: [MovieEntity], listed: Set<Int>, on list: WatchlistSummary? = nil
    ) -> String {
        let saved = choices.filter { listed.contains($0.id) }
        let new = choices.filter { !listed.contains($0.id) }
        let question = question(for: new, toDo: list == nil ? "add it" : "add it to \(list.siriName)")
        let already = "Already on \(list.siriName): \(saved.map(\.titleAndYear).formatted(.list(type: .and)))."
        if new.isEmpty { return already }
        return saved.isEmpty ? question : "\(question) \(already)"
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
    @Parameter(title: "List ID") var listID: String?
    @Parameter(title: "List Name") var listName: String?

    @Dependency private var watchlist: SiriWatchlistService

    init() {}

    /// Taps on choices add to `list`, or to the person's own watchlist without one.
    init(movieIDs: [Int], areChoices: Bool, list: WatchlistSummary? = nil) {
        self.movieIDs = movieIDs
        self.areChoices = areChoices
        listID = list?.id
        listName = list?.name
    }

    @MainActor
    func perform() async throws -> some ShowsSnippetView {
        .result(view: content(watchlist.movies(ids: movieIDs).map(MovieEntity.init)))
    }

    @MainActor @ViewBuilder
    private func content(_ movies: [MovieEntity]) -> some View {
        if areChoices {
            MovieChoiceList(
                movies: movies, outcomes: watchlist.outcomes(forListID: listID), listID: listID, listName: listName
            )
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
    @Parameter(title: "List ID") var listID: String?

    @Dependency private var watchlist: SiriWatchlistService

    init() {}

    init(movieID: Int, listID: String?) {
        self.movieID = movieID
        self.listID = listID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        await watchlist.addChoice(tmdbId: movieID, listID: listID)
        return .result()
    }
}
