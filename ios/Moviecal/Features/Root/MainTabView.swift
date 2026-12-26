import SwiftUI

/// The signed-in app shell: standard `TabView` navigation across the three
/// v1 feature areas, each in its own `NavigationStack` per HIG guidance.
struct MainTabView: View {
    let apiClient: APIClient
    let authStore: AuthStore
    let siteLinks: SiteLinks

    private enum Tab {
        case search, watchlist, settings
    }

    @State private var tab = Tab.search
    @Environment(JoinListViewModel.self) private var joinList: JoinListViewModel?

    var body: some View {
        TabView(selection: $tab) {
            SearchView(apiClient: apiClient)
                .tabItem {
                    Label("Search", systemImage: "magnifyingglass")
                }
                .tag(Tab.search)

            WatchlistView(apiClient: apiClient)
                .tabItem {
                    Label("Watchlist", systemImage: "bookmark")
                }
                .tag(Tab.watchlist)

            SettingsView(apiClient: apiClient, authStore: authStore, links: siteLinks)
                .tabItem {
                    Label("Settings", systemImage: "gearshape")
                }
                .tag(Tab.settings)
        }
        // Someone who had to sign in again starts on Search.
        .onChange(of: joinList?.joined) { _, joined in
            if joined != nil { tab = .watchlist }
        }
    }
}
