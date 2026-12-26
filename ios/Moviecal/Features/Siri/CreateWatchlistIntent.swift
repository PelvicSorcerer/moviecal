import AppIntents

/// Makes a list without opening the app. It doesn't ask to confirm: nobody else
/// sees the list until the person invites them in the app.
struct CreateWatchlistIntent: AppIntent {
    static let title: LocalizedStringResource = "Create Movie Watchlist"
    static let description = IntentDescription(
        """
        Creates a new, empty watchlist for movies in MovieCal, with the name the person gives. It \
        holds movies to watch, not reminders, tasks or notes. Run it once per list. If it can't tell whether the list was made, don't run it again unless the person asks.
        """,
        searchKeywords: ["watchlist", "new list", "movies", "shared list"]
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "Name",
        description: "The new list's name, such as Horror Night. At most 80 characters.",
        requestValueDialog: "What should the list be called?"
    )
    var name: String

    static var parameterSummary: some ParameterSummary {
        Summary("Create a movie watchlist called \(\.$name)")
    }

    @Dependency private var lists: SiriListService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let name = try await lists.createList(named: name)
        return .result(dialog: "I made the list \(name) in MovieCal. Only you can see it until you invite people in the app.")
    }
}

@available(iOS 27.3, *)
extension CreateWatchlistIntent: ToolIntent {}
