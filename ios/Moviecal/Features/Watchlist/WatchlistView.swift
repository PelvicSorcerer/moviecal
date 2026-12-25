import SwiftUI

/// The Watchlist tab: an index of the personal list and every authorized
/// shared list (`GET /api/v1/watchlists`), each pushing its own detail.
struct WatchlistView: View {
    let apiClient: APIClient

    var body: some View {
        NavigationStack {
            WatchlistsIndexScreen(apiClient: apiClient)
        }
    }
}
