import AppIntents
import SwiftUI

/// The three questions Siri answers without opening the app. Each is one intent
/// for set phrases, Shortcuts and Siri AI: a list is something Siri AI can find,
/// a title is plain text, and nothing here has to ask which movie was meant.
struct WhatComesOutNextIntent: AppIntent {
    static let title: LocalizedStringResource = "What Comes Out Next"
    static let description = IntentDescription(
        """
        Says which movies on one of the person's MovieCal lists come out next, with their release \
        dates, soonest first. It covers only movies they haven't watched. For one movie's date, \
        use When Does a Movie Come Out instead.
        """,
        searchKeywords: ["upcoming", "coming soon", "next release", "new movies", "film", "calendar"]
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "List",
        description: "The MovieCal list to look at. Leave empty for the person's own watchlist, unless they name another list."
    )
    var list: WatchlistEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Say what comes out next on \(\.$list)")
    }

    @Dependency private var answers: SiriAnswerService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = try await answers.whatsNext(listID: list?.id)
        return .result(dialog: "\(answer.spoken)", view: AnswerCard(answer: answer))
    }
}

struct WhatsOnListIntent: AppIntent {
    static let title: LocalizedStringResource = "What's on My List"
    static let description = IntentDescription(
        """
        Says how many movies are left to watch on one of the person's MovieCal lists and names the \
        first ones in the order the list opens in, or the latest added if it has none. On a shared \
        list it can also be asked for the list order, the person's own order or everyone's order, \
        as in "What's first in my order on Movie Night?" It doesn't change the list.
        """,
        searchKeywords: [
            "watchlist", "to watch", "saved movies", "film", "read my list", "how many", "what's first", "top of my list",
            "my order", "everyone's order",
        ]
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "List",
        description: "The MovieCal list to read. Leave empty for the person's own watchlist, unless they name another list."
    )
    var list: WatchlistEntity?

    @Parameter(
        title: "Order",
        description: """
        Which order of a shared list to read. Leave empty unless the person says "list order", "my \
        order" or "everyone's order". "My list" is not an order.
        """
    )
    var order: OrderToRead?

    static var parameterSummary: some ParameterSummary {
        Summary("Say what's on \(\.$list)") {
            \.$order
        }
    }

    @Dependency private var answers: SiriAnswerService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = try await answers.whatsOn(listID: list?.id, in: order)
        return .result(dialog: "\(answer.spoken)", view: AnswerCard(answer: answer))
    }
}

struct MovieReleaseDateIntent: AppIntent {
    static let title: LocalizedStringResource = "When Does a Movie Come Out"
    static let description = IntentDescription(
        """
        Says when one movie comes out or came out, as in "When does Dune: Part Three come out?" It \
        works for any movie, on a list or not, and doesn't open the app. If several movies fit the \
        title, it gives the date of each.
        """,
        searchKeywords: ["release date", "film", "premiere", "out yet", "when is"]
    )
    static let openAppWhenRun = false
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
        Summary("Say when \(\.$movieTitle) comes out") {
            \.$year
        }
    }

    @Dependency private var answers: SiriAnswerService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = try await answers.releaseDate(ofMovieTitled: movieTitle, year: year)
        return .result(dialog: "\(answer.spoken)", view: AnswerCard(answer: answer))
    }
}

@available(iOS 27.3, *)
extension WhatComesOutNextIntent: ToolIntent {}

@available(iOS 27.3, *)
extension WhatsOnListIntent: ToolIntent {}

@available(iOS 27.3, *)
extension MovieReleaseDateIntent: ToolIntent {}
