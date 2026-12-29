import AppIntents
import SwiftUI

/// Siri's questions about the friends circle. They say other people's names, so
/// they always need an unlocked phone. Joining, inviting, renaming, removing and
/// leaving stay in the app (`docs/technical/siri.md`).
struct WhatFriendsWantToSeeIntent: AppIntent {
    static let title: LocalizedStringResource = "What Friends Want to See"
    static let description = IntentDescription(
        """
        Says which movies the person and their MovieCal friends both want to see, and which friends, \
        as in "What do my friends want to see in MovieCal?" It shows interest only, not a plan or \
        a promise to go. Someone in several friends circles hears which circle each friend is in. For one movie, use Who Wants to See a Movie instead.
        """,
        searchKeywords: ["friends", "circle", "together", "in common", "shared interest", "film"]
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Dependency private var friends: SiriFriendsService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = try await friends.whatFriendsWant()
        return .result(dialog: "\(answer.spoken)", view: AnswerCard(answer: answer))
    }
}

struct WhoWantsToSeeMovieIntent: AppIntent {
    static let title: LocalizedStringResource = "Who Wants to See a Movie"
    static let description = IntentDescription(
        """
        Says which of the person's MovieCal friends want to see one movie too, as in "Who wants to \
        see Dune: Part Three in MovieCal?" It works only for movies on the person's own watchlist, \
        or on a shared list they chose to compare with their friends' lists. It shows \
        interest only, not a plan or a promise to go. Someone in several friends circles hears which \
        circle each friend is in. If several movies fit the title, it answers for each.
        """,
        searchKeywords: ["friends", "circle", "who else", "together", "interested", "film"]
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
        Summary("Say who wants to see \(\.$movieTitle)") {
            \.$year
        }
    }

    @Dependency private var friends: SiriFriendsService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = try await friends.whoWants(movieTitled: movieTitle, year: year)
        return .result(dialog: "\(answer.spoken)", view: AnswerCard(answer: answer))
    }
}

struct OpenFriendsIntent: AppIntent {
    static let title: LocalizedStringResource = "Open Friends"
    static let description = IntentDescription(
        """
        Brings up the MovieCal app on its Friends tab, with the person's friends circle and the \
        movies they all want to see. To say what friends want to see without opening the app, use \
        What Friends Want to See instead.
        """,
        searchKeywords: ["friends", "circle", "show", "go to", "together"]
    )
    static let openAppWhenRun = true
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Dependency private var opener: SiriOpenService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard opener.isSignedIn else { return .result(dialog: OpenMoviePageIntent.signInFirst) }
        opener.openFriends()
        return .result(dialog: "Opening Friends.")
    }
}

@available(iOS 27.3, *)
extension WhatFriendsWantToSeeIntent: ToolIntent {}

@available(iOS 27.3, *)
extension WhoWantsToSeeMovieIntent: ToolIntent {}

@available(iOS 27.3, *)
extension OpenFriendsIntent: ToolIntent {}
