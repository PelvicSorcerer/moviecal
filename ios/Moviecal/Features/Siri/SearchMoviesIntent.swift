import AppIntents

/// "Search MovieCal for Dune", through Apple's own category for searching in an
/// app. Siri handles that category itself, so this can't also be a tool.
@available(iOS 27.0, *)
@AppIntent(schema: .system.searchInApp)
struct SearchMoviesIntent: ShowInAppSearchResultsIntent {
    static let searchScopes: [StringSearchScope] = [.movies]

    var criteria: StringSearchCriteria

    @Dependency private var opener: SiriOpenService

    /// Signed out, the app stays on its sign-in screen.
    @MainActor
    func perform() async throws -> some IntentResult {
        opener.search(for: criteria.term)
        return .result()
    }
}
