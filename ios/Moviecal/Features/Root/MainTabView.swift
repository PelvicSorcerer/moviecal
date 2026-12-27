import SwiftUI

/// The signed-in app shell: standard `TabView` navigation across the three
/// v1 feature areas, each in its own `NavigationStack` per HIG guidance.
struct MainTabView: View {
    let apiClient: APIClient
    let authStore: AuthStore
    let siteLinks: SiteLinks
    @Bindable var navigator: AppNavigator

    @Environment(JoinListViewModel.self) private var joinList: JoinListViewModel?

    var body: some View {
        TabView(selection: $navigator.tab) {
            SearchView(apiClient: apiClient, path: $navigator.searchPath, term: $navigator.searchTerm)
                .tabItem {
                    Label("Search", systemImage: "magnifyingglass")
                }
                .tag(AppNavigator.Tab.search)

            WatchlistView(apiClient: apiClient, path: $navigator.watchlistPath)
                .tabItem {
                    Label("Watchlists", systemImage: "bookmark")
                }
                .tag(AppNavigator.Tab.watchlist)

            SettingsView(apiClient: apiClient, authStore: authStore, links: siteLinks)
                .tabItem {
                    Label("Settings", systemImage: "gearshape")
                }
                .tag(AppNavigator.Tab.settings)
        }
        // Someone who had to sign in again starts on their opening page. All lists
        // have to show for the joined one to open.
        .onChange(of: joinList?.joined) { _, joined in
            guard joined != nil else { return }
            navigator.watchlistPath = NavigationPath()
            navigator.tab = .watchlist
        }
    }
}
