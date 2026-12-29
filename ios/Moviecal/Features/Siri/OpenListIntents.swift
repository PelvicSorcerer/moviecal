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

/// Opens Help Me Order on a list. The questions are answered in the app, not by voice.
struct HelpMeOrderIntent: AppIntent {
    static let title: LocalizedStringResource = "Help Me Order a Movie Watchlist"
    static let description = IntentDescription(
        """
        Brings up the MovieCal app to help the person decide which order to watch their movies in, as \
        in "Help me order my MovieCal watchlist". The app then asks which of two movies they would \
        rather watch, a few movies at a time, or checks the order once every movie has a place. This doesn't change anything by itself. To move one movie, use Move a Movie \
        in a List instead.
        """,
        searchKeywords: ["sort", "rank", "arrange", "prioritize", "decide", "what to watch first", "film", "list"]
    )
    static let openAppWhenRun = true
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "List",
        description: "The MovieCal list to put in order. Leave empty for the person's own watchlist."
    )
    var list: WatchlistEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Help me order \(\.$list)")
    }

    @Dependency private var opener: SiriOpenService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard opener.isSignedIn else { return .result(dialog: OpenMoviePageIntent.signInFirst) }
        try await opener.helpOrder(listID: list?.id)
        return .result(dialog: "Let’s work out the order together.")
    }
}

@available(iOS 27.3, *)
extension HelpMeOrderIntent: ToolIntent {}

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
