import SwiftUI

/// The signed-in app shell: standard `TabView` navigation across the three
/// main areas, each in its own `NavigationStack` per HIG guidance, with Settings
/// as a sheet over them.
struct MainTabView: View {
    let apiClient: APIClient
    let authStore: AuthStore
    let siteLinks: SiteLinks
    let friends: FriendsViewModel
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

            FriendsView(viewModel: friends)
                .tabItem {
                    Label("Friends", systemImage: "person.2")
                }
                .tag(AppNavigator.Tab.friends)
        }
        .sheet(isPresented: $navigator.isShowingSettings) {
            SettingsView(apiClient: apiClient, authStore: authStore, links: siteLinks)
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
