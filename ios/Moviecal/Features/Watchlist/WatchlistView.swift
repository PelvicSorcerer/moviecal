import SwiftUI

/// The Watchlists tab: an index of the personal list and every authorized
/// shared list (`GET /api/v1/watchlists`), each pushing its own detail.
struct WatchlistView: View {
    let apiClient: APIClient
    @Binding var path: NavigationPath

    var body: some View {
        NavigationStack(path: $path) {
            WatchlistsIndexScreen(apiClient: apiClient, path: $path)
        }
    }
}
