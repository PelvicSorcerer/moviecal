import AppIntents
import SwiftUI

/// Where Siri heard that people want to watch. The app's own `VoteArea` also has the ZIP code.
enum PlaceToWatch: String, AppEnum {
    case home
    case theater

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Place to Watch"
    static let caseDisplayRepresentations: [PlaceToWatch: DisplayRepresentation] = [
        .home: DisplayRepresentation(title: "At Home", synonyms: ["Home", "On TV", "Streaming"]),
        .theater: DisplayRepresentation(
            title: "At a Theater", synonyms: ["Theater", "At the Theater", "Cinema", "At the Movies", "Going Out"]
        ),
    ]

    init(_ area: VoteArea) { self = area == .home ? .home : .theater }
}

/// Siri's actions for tonight's vote on a shared list. Siri never starts a vote,
/// because that notifies people, and there is no voting by voice: answers are
/// private, and saying one aloud gives it away (`docs/technical/siri.md`).
struct PickForTonightIntent: AppIntent {
    static let title: LocalizedStringResource = "Pick a Movie for Tonight"
    static let description = IntentDescription(
        """
        Opens the vote where people on a shared list choose what to watch tonight, as in "Pick a \
        movie for tonight in MovieCal" or "Pick a movie to see at a theater tonight in MovieCal". \
        It doesn't start a vote, answer or choose a movie. If several lists fit, it asks which \
        one. Never choose for them. For what was already picked, use What Did We Pick for Tonight. \
        For one movie's times, use Find Showtimes.
        """,
        searchKeywords: ["vote", "tonight", "choose", "decide", "what to watch", "together", "movie night", "theater", "home", "film"]
    )
    static let openAppWhenRun = true
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "List",
        description: "The shared MovieCal list to pick from. Leave empty unless the person names a list.",
        optionsProvider: VoteListOptions()
    )
    var list: WatchlistEntity?

    /// Optional, so that shortcuts made before it was here work as they did.
    @Parameter(
        title: "Where",
        description: "Whether they want to watch at home or go to a theater. Leave empty unless the person says it."
    )
    var place: PlaceToWatch?

    static var parameterSummary: some ParameterSummary {
        Summary("Pick a movie for tonight from \(\.$list)") {
            \.$place
        }
    }

    @Dependency private var votes: SiriVoteService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard votes.isSignedIn else { return .result(dialog: OpenMoviePageIntent.signInFirst) }
        switch try await votes.openVote(listID: list?.id, place: place) {
        case .ask(let lists):
            // Ends this run and starts it again with the answer.
            throw $list.needsDisambiguationError(among: lists.map(WatchlistEntity.init), dialog: "Which list?")
        case .opened(_, let spoken):
            return .result(dialog: "\(spoken)")
        }
    }
}

struct WhatDidWePickIntent: AppIntent {
    static let title: LocalizedStringResource = "What Did We Pick for Tonight"
    static let description = IntentDescription(
        """
        Says which movie the people on a shared MovieCal list picked for tonight, as in "What did \
        we pick in MovieCal?", and whether it's to watch at home or see at a theater, with its next \
        time. Before a pick, it gives the best match, or how many people still have to answer. It \
        never says what anyone answered. For a movie plan with friends, use When Are We Seeing a \
        Movie. For any other showing, use Find Showtimes.
        """,
        searchKeywords: ["vote", "tonight", "result", "chose", "decided", "watching", "movie night", "film"]
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "List",
        description: "The shared MovieCal list to look at. Leave empty for all of them, unless the person names a list.",
        optionsProvider: VoteListOptions()
    )
    var list: WatchlistEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Say what we picked for tonight on \(\.$list)")
    }

    @Dependency private var votes: SiriVoteService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = try await votes.whatWasPicked(listID: list?.id)
        return .result(dialog: "\(answer.spoken)", view: AnswerCard(answer: answer))
    }
}

/// Offers only the lists that can vote. Siri AI still finds a named list the
/// usual way, and My Watchlist then gets an answer that says why not.
struct VoteListOptions: DynamicOptionsProvider {
    @Dependency private var votes: SiriVoteService

    @MainActor
    func results() async throws -> [WatchlistEntity] {
        try await votes.listsToVoteOn().map(WatchlistEntity.init)
    }
}

@available(iOS 27.3, *)
extension PickForTonightIntent: ToolIntent {}

@available(iOS 27.3, *)
extension WhatDidWePickIntent: ToolIntent {}
