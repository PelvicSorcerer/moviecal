import AppIntents
import SwiftUI

/// Siri's actions for tonight's vote on a shared list. Siri never starts a vote,
/// because that notifies people, and there is no voting by voice: answers are
/// private, and saying one aloud gives it away (`docs/technical/siri.md`).
struct PickForTonightIntent: AppIntent {
    static let title: LocalizedStringResource = "Pick a Movie for Tonight"
    static let description = IntentDescription(
        """
        Brings up the MovieCal app where the people on a shared list vote on what to watch \
        tonight, as in "Pick a movie for tonight in MovieCal". It only opens the vote: it doesn't \
        start one, answer for the person or choose a movie. If several lists fit, it asks which \
        one. Never choose for them. To say what was already picked, use What Did We Pick for \
        Tonight instead.
        """,
        searchKeywords: ["vote", "tonight", "choose", "decide", "what to watch", "together", "movie night", "film"]
    )
    static let openAppWhenRun = true
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "List",
        description: "The shared MovieCal list to pick from. Leave empty unless the person names a list.",
        optionsProvider: VoteListOptions()
    )
    var list: WatchlistEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Pick a movie for tonight from \(\.$list)")
    }

    @Dependency private var votes: SiriVoteService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard votes.isSignedIn else { return .result(dialog: OpenMoviePageIntent.signInFirst) }
        switch try await votes.openVote(listID: list?.id) {
        case .ask(let lists):
            // Ends this run and starts it again with the answer.
            throw $list.needsDisambiguationError(among: lists.map(WatchlistEntity.init), dialog: "Which list?")
        case .opened(let list):
            return .result(dialog: "Here’s Pick for Tonight for \(list.spokenName).")
        }
    }
}

struct WhatDidWePickIntent: AppIntent {
    static let title: LocalizedStringResource = "What Did We Pick for Tonight"
    static let description = IntentDescription(
        """
        Says which movie the people on a shared MovieCal list picked for tonight, as in "What did \
        we pick in MovieCal?" Before a pick, it gives the best match once everyone has voted, or \
        how many people still have to answer. It never says who, or what anyone answered. For a \
        plan to see a movie at a theater, use When Are We Seeing a Movie instead.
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
