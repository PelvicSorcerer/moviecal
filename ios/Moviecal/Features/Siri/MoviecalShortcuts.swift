import AppIntents

/// The actions Siri and the Shortcuts app offer with no setup. Every phrase
/// must name the app. A free-text movie title can't be part of a phrase, so
/// Siri asks for it.
struct MoviecalShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddMovieToWatchlistIntent(),
            phrases: [
                "Add a movie to \(.applicationName)",
                "Add a movie to my \(.applicationName) watchlist",
                "Add a movie with \(.applicationName)",
            ],
            shortTitle: "Add Movie",
            systemImageName: "bookmark"
        )
    }
}
