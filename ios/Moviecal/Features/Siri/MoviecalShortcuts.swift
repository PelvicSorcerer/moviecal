import AppIntents

/// The actions Siri and the Shortcuts app offer with no setup. Every phrase
/// must name the app. A free-text movie title can't be part of a phrase, so
/// Siri asks for it. Apple allows ten of these, and this is all ten.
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
        AppShortcut(
            intent: RemoveMovieFromWatchlistIntent(),
            phrases: [
                "Remove a movie from \(.applicationName)",
                "Remove a movie from my \(.applicationName) watchlist",
            ],
            shortTitle: "Remove Movie",
            systemImageName: "bookmark.slash"
        )
        AppShortcut(
            intent: MarkMovieWatchedIntent(),
            phrases: [
                "Mark a movie watched in \(.applicationName)",
                "Mark a movie as watched in \(.applicationName)",
            ],
            shortTitle: "Mark Watched",
            systemImageName: "checkmark.circle"
        )
        AppShortcut(
            intent: FindShowtimesIntent(),
            phrases: [
                "Find showtimes in \(.applicationName)",
                "Get showtimes from \(.applicationName)",
            ],
            shortTitle: "Find Showtimes",
            systemImageName: "ticket"
        )
        AppShortcut(
            intent: CreateWatchlistIntent(),
            phrases: [
                "Create a list in \(.applicationName)",
                "Make a new \(.applicationName) list",
            ],
            shortTitle: "Create List",
            systemImageName: "list.bullet"
        )
        AppShortcut(
            intent: OpenMovieIntent(),
            phrases: [
                "Open a movie in \(.applicationName)",
                "Show a movie in \(.applicationName)",
            ],
            shortTitle: "Open Movie",
            systemImageName: "film"
        )
        AppShortcut(
            intent: WhatComesOutNextIntent(),
            phrases: [
                "What comes out next on \(.applicationName)",
                "What comes out next in \(.applicationName)",
                "What's coming out next on \(.applicationName)",
            ],
            shortTitle: "What’s Next",
            systemImageName: "calendar"
        )
        AppShortcut(
            intent: OpenListIntent(),
            phrases: [
                "Open my lists in \(.applicationName)",
                "Show my \(.applicationName) lists",
            ],
            shortTitle: "Open Lists",
            systemImageName: "list.and.film"
        )
        AppShortcut(
            intent: WhatFriendsWantToSeeIntent(),
            phrases: [
                "What do my friends want to see in \(.applicationName)",
                "What do my friends want to see on \(.applicationName)",
                "What do friends want to see in \(.applicationName)",
            ],
            shortTitle: "Friends’ Movies",
            systemImageName: "person.2"
        )
        AppShortcut(
            intent: WhoWantsToSeeMovieIntent(),
            phrases: [
                "Who wants to see a movie in \(.applicationName)",
                "Who else wants to see a movie in \(.applicationName)",
            ],
            shortTitle: "Who Wants to See",
            systemImageName: "person.2.wave.2"
        )
    }
}
