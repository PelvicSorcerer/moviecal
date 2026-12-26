import Observation
import SwiftUI

/// Where the signed-in app is, so that Siri's actions can move it. It may be set
/// before the tabs exist, as when an action starts the app, and they then open
/// there. To make another screen reachable, add its place here.
@Observable
@MainActor
final class AppNavigator {
    enum Tab {
        case search, watchlist, settings
    }

    var tab = Tab.search
    /// The movie pages open on the Search tab.
    var searchPath: [MovieOpening] = []
    /// What to put in the search field. The Search tab takes it and clears it.
    var searchTerm: String?
    /// The list open on the Watchlist tab, and what was opened from it.
    var watchlistPath = NavigationPath()
    /// Counts the requests to open something, so that a sheet can get out of the way.
    private(set) var arrivals = 0

    /// Opens the movie's page on the Search tab, in place of any page there. The
    /// page loads its lists and watched mark itself.
    func open(_ movie: MovieSearchResult) {
        searchPath = [MovieOpening(movie: movie.movie)]
        tab = .search
        arrivals += 1
    }

    func search(for term: String) {
        searchPath = []
        searchTerm = term
        tab = .search
        arrivals += 1
    }

    /// Opens the list on the Watchlist tab, or the index of lists without one.
    /// The list's own screen says so if the person can't open it anymore.
    func open(_ list: WatchlistSummary?) {
        watchlistPath = NavigationPath(list.map { [$0] } ?? [])
        tab = .watchlist
        arrivals += 1
    }

    /// The next person to sign in starts fresh.
    func reset() {
        tab = .search
        searchPath = []
        searchTerm = nil
        watchlistPath = NavigationPath()
    }
}

extension View {
    /// Closes this sheet when something is opened behind it. Leave it off a sheet
    /// where closing would lose what the person typed.
    func closesWhenNavigating() -> some View {
        modifier(ClosesWhenNavigating())
    }
}

private struct ClosesWhenNavigating: ViewModifier {
    @Environment(AppNavigator.self) private var navigator: AppNavigator?
    @Environment(\.dismiss) private var dismiss

    func body(content: Content) -> some View {
        content.onChange(of: navigator?.arrivals) { dismiss() }
    }
}
