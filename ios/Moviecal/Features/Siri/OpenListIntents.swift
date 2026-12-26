import AppIntents

/// Opens one of the person's lists, or all of them when none is named. Like
/// `OpenMovieIntent`, it leaves the list optional so that someone signed out
/// gets the sign-in screen instead of a question.
struct OpenListIntent: AppIntent {
    static let title: LocalizedStringResource = "Open Movie Watchlist"
    static let description = IntentDescription(
        """
        Brings up the MovieCal app on one of the person's movie watchlists, as in "Open my family \
        list in MovieCal". This only displays the list. To say what is on a list without opening \
        the app, use What's on My List instead.
        """,
        searchKeywords: ["show", "view", "go to", "pull up", "shared list", "film", "my lists"]
    )
    static let openAppWhenRun = true
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "List",
        description: "The MovieCal list to open. Leave empty to show all of the person's lists."
    )
    var list: WatchlistEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Open \(\.$list)")
    }

    @Dependency private var opener: SiriOpenService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard opener.isSignedIn else { return .result(dialog: OpenMoviePageIntent.signInFirst) }
        guard let list else {
            opener.openLists()
            return .result(dialog: "Here are your lists.")
        }
        try await opener.open(listID: list.id)
        return .result(dialog: "Opening \(list.name).")
    }
}

@available(iOS 27.3, *)
extension OpenListIntent: ToolIntent {}

/// What Spotlight runs when someone taps a list it found. Hiding it could keep
/// Spotlight from using it, so Shortcuts shows it too.
struct OpenFoundListIntent: OpenIntent {
    static let title: LocalizedStringResource = "Open List from Search Results"
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "List") var target: WatchlistEntity

    @Dependency private var opener: SiriOpenService

    @MainActor
    func perform() async throws -> some IntentResult {
        try await opener.open(listID: target.id)
        return .result()
    }
}

/// What Spotlight runs when someone taps a movie it found.
struct OpenFoundMovieIntent: OpenIntent {
    static let title: LocalizedStringResource = "Open Movie from Search Results"
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "Movie") var target: MovieEntity

    @Dependency private var opener: SiriOpenService

    @MainActor
    func perform() async throws -> some IntentResult {
        opener.open(tmdbId: target.id)
        return .result()
    }
}
