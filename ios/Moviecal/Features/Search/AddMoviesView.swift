import SwiftUI

/// Search opened from a list, to add movies to that list. A separate screen from
/// the Search tab, so that the tab never keeps a list picked earlier.
struct AddMoviesView: View {
    let list: WatchlistSummary
    let apiClient: APIClient

    @State private var path: [MovieOpening] = []

    var body: some View {
        SearchView(apiClient: apiClient, path: $path, term: .constant(nil), target: list)
    }
}
