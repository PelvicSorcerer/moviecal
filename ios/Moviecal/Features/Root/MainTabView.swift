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
    @Environment(\.scenePhase) private var scenePhase

    private var isOnFriends: Bool { navigator.tab == .friends }

    /// iOS also sets the selection when the tab that is showing is tapped, which
    /// a change of `navigator.tab` wouldn't tell.
    private var tappedTab: Binding<AppNavigator.Tab> {
        Binding { navigator.tab } set: { navigator.tap($0) }
    }

    private var tabLabel: String {
        let news = [friends.shared.hasNew ? "new movies" : nil, friends.plans.hasNews ? "news in your plans" : nil]
        return (["Friends"] + news.compactMap { $0 }).joined(separator: ", ")
    }

    var body: some View {
        TabView(selection: tappedTab) {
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

            FriendsView(viewModel: friends, apiClient: apiClient)
                .tabItem {
                    Label("Friends", systemImage: "person.2")
                        .accessibilityLabel(tabLabel)
                }
                // Without words, a badge is a dot.
                .badge(friends.shared.hasNew || friends.plans.hasNews ? Text(verbatim: "") : nil)
                .tag(AppNavigator.Tab.friends)
        }
        // Here, so that the tab can say there is something new before it's opened.
        // Also catches being removed while the app was in the background.
        .task(id: [scenePhase == .active, isOnFriends]) {
            if scenePhase == .active { await friends.load() }
        }
        .onChange(of: isOnFriends && scenePhase != .background, initial: true) { _, isLooking in
            friends.shared.setLooking(isLooking)
        }
        .sheet(isPresented: $navigator.isShowingSettings) {
            SettingsView(apiClient: apiClient, authStore: authStore, links: siteLinks)
        }
        .alert("That Vote Is Over", isPresented: $navigator.isShowingVoteOver) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("This is the list it was for.")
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
