import SwiftUI

/// The Search tab: debounced TMDb movie search over
/// `GET /api/v1/movies/search`. Each result says which lists it is on and can
/// be added to, or taken off, any list the person can edit.
struct SearchView: View {
    @State private var viewModel: SearchViewModel
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.hasVerticalToolbar) private var hasVerticalToolbar
    private let apiClient: APIClient

    init(apiClient: APIClient) {
        _viewModel = State(initialValue: SearchViewModel(apiClient: apiClient))
        self.apiClient = apiClient
    }

    var body: some View {
        NavigationStack {
            SearchContentView(
                state: viewModel.state,
                listsState: viewModel.listsState,
                savedMovies: viewModel.savedMovies,
                saving: viewModel.saving,
                changeErrors: viewModel.changeErrors,
                websiteURL: apiClient.websiteURL,
                onRetry: { await viewModel.retry() },
                onRetryLists: { await viewModel.refreshLists() },
                onSetOnList: { tmdbId, list, onList in
                    if let message = await viewModel.setOnList(tmdbId, list, onList: onList) {
                        AccessibilityNotification.Announcement(message).post()
                    }
                }
            )
            .navigationDestination(for: MovieOpening.self) { opening in
                MoviePageScreen(
                    opening: opening, apiClient: apiClient, onChange: { await viewModel.refreshLists() }
                )
            }
            .navigationTitle("Search")
            .searchable(text: $viewModel.query, placement: searchFieldPosition.placement, prompt: "Movies")
            // The lists may have changed on another tab.
            .onAppear {
                guard case .loaded = viewModel.state else { return }
                Task { await viewModel.refreshLists() }
            }
        }
    }

    private var searchFieldPosition: SearchFieldPosition {
        SearchFieldPosition(
            isPhone: UIDevice.current.userInterfaceIdiom == .phone,
            isRegularWidth: horizontalSizeClass == .regular,
            hasVerticalToolbar: hasVerticalToolbar
        )
    }
}

/// Where the Search tab asks the system to put its search field.
enum SearchFieldPosition {
    case automatic
    case belowTitle

    /// An unfolded iPhone Duo has a regular width in both orientations, so the
    /// automatic field goes to the top trailing corner. In landscape, where the
    /// system's toolbar is vertical, the title shares that row. In portrait the
    /// title drops below the field, so ask for the field under the title.
    init(isPhone: Bool, isRegularWidth: Bool, hasVerticalToolbar: Bool) {
        self = isPhone && isRegularWidth && !hasVerticalToolbar ? .belowTitle : .automatic
    }

    var placement: SearchFieldPlacement {
        switch self {
        case .automatic: .automatic
        case .belowTitle: .navigationBarDrawer(displayMode: .always)
        }
    }
}

extension EnvironmentValues {
    /// Whether the system puts its toolbar on a vertical edge here, as on a
    /// folded iPhone Duo or an unfolded one in landscape.
    var hasVerticalToolbar: Bool {
        if #available(iOS 27.1, *) {
            toolbarVerticalEdge != nil
        } else {
            false
        }
    }
}

/// The Search tab's presentational content, factored out of `SearchView`
/// so each search state can be rendered and snapshot-tested directly,
/// without depending on a real or mocked network round trip.
struct SearchContentView: View {
    let state: SearchViewModel.SearchState
    var listsState: SearchViewModel.ListsState = .loading
    var savedMovies: [Int: [String: String]] = [:]
    var saving: Set<SearchViewModel.Placement> = []
    var changeErrors: [Int: String] = [:]
    var websiteURL = URL(string: "https://moviecal.test")!
    let onRetry: () async -> Void
    var onRetryLists: () async -> Void = {}
    var onSetOnList: (Int, WatchlistSummary, Bool) async -> Void = { _, _, _ in }

    private var lists: [WatchlistSummary] {
        if case .loaded(let lists) = listsState { lists } else { [] }
    }

    /// Leaves the lists out unless each one is known by name.
    func opening(_ result: MovieSearchResult) -> MovieOpening {
        let saved = savedMovies[result.tmdbId] ?? [:]
        let placements = lists.compactMap { list in
            saved[list.id].map { MoviePlacement(watchlistId: list.id, name: list.name, itemId: $0) }
        }
        let isComplete = !lists.isEmpty && placements.count == saved.count
        return MovieOpening(movie: result.movie, placements: isComplete ? placements : nil)
    }

    var body: some View {
        Group {
            switch state {
            case .idle:
                ContentUnavailableView(
                    "Search Movies",
                    systemImage: "magnifyingglass",
                    description: Text("Search for a movie by title.")
                )
            case .loading:
                ProgressView()
            case .loaded(let results):
                List {
                    if listsState == .failed {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Couldn't load your lists.")
                            Button("Retry") {
                                Task { await onRetryLists() }
                            }
                            .buttonStyle(.borderless)
                            .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                        }
                    }
                    ForEach(results) { result in
                        SearchResultRow(
                            movie: result.movie,
                            websiteURL: websiteURL,
                            lists: lists,
                            listIds: Set((savedMovies[result.tmdbId] ?? [:]).keys),
                            savingIds: Set(saving.filter { $0.tmdbId == result.tmdbId }.map(\.listId)),
                            errorMessage: changeErrors[result.tmdbId],
                            onSetOnList: { list, onList in
                                Task { await onSetOnList(result.tmdbId, list, onList) }
                            }
                        )
                        .opensPage(for: opening(result))
                    }
                }
                .listStyle(.plain)
            case .noResults:
                ContentUnavailableView.search
            case .failed(let message):
                ContentUnavailableView {
                    Label("Couldn't Search Movies", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(message)
                } actions: {
                    Button("Retry") {
                        Task { await onRetry() }
                    }
                }
            }
        }
    }
}

/// One result, like the website's card: poster, title, date, overview, IMDb
/// link, the lists it is on and a way to change them. At accessibility text
/// sizes the poster sits above the text so the text keeps the full width.
private struct SearchResultRow: View {
    let movie: Movie
    let websiteURL: URL
    let lists: [WatchlistSummary]
    let listIds: Set<String>
    let savingIds: Set<String>
    let errorMessage: String?
    let onSetOnList: (WatchlistSummary, Bool) -> Void

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        layout {
            poster
            VStack(alignment: .leading, spacing: 4) {
                Text(movie.title)
                    .font(.headline)
                Text(movie.formattedReleaseDate)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                if let overview = movie.overview, !overview.isEmpty {
                    Text(overview)
                        .font(.footnote)
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 3)
                }
                Link("IMDb", destination: movie.imdbURL(websiteURL: websiteURL))
                    .font(.subheadline)
                    .buttonStyle(.borderless)
                    .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                    .accessibilityLabel("IMDb page for \(movie.title)")
                ForEach(lists.filter { listIds.contains($0.id) }) { list in
                    // Not a `Label`: a list row would space its icon widely.
                    HStack(spacing: 4) {
                        Image(systemName: "checkmark.circle.fill")
                            .accessibilityHidden(true)
                        Text("On \(list.name)")
                    }
                    .font(.caption)
                    .foregroundStyle(.green)
                }
                action
                if let errorMessage {
                    Text(errorMessage)
                        .font(.caption)
                        .foregroundStyle(.red)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder private var action: some View {
        if let list = lists.first, lists.count == 1 {
            let onList = listIds.contains(list.id)
            let isSaving = savingIds.contains(list.id)
            Button {
                onSetOnList(list, !onList)
            } label: {
                if isSaving {
                    Text(onList ? "Removing…" : "Adding…")
                } else {
                    Text(onList ? "Remove" : "Add to \(list.name)")
                }
            }
            .buttonStyle(.bordered)
            .frame(minHeight: 44)
            .disabled(isSaving)
            .accessibilityLabel(onList ? "Remove \(movie.title) from \(list.name)" : "Add \(movie.title) to \(list.name)")
        } else if lists.count > 1 {
            Menu {
                MovieListToggles(
                    lists: lists, listIds: listIds, savingIds: savingIds, onSetOnList: onSetOnList
                )
            } label: {
                if !savingIds.isEmpty {
                    Text("Saving…")
                } else {
                    Text(listIds.isEmpty ? "Add to a List" : "Change Lists")
                }
            }
            .menuStyle(.button)
            .buttonStyle(.bordered)
            .frame(minHeight: 44)
            .accessibilityLabel(listIds.isEmpty ? "Add \(movie.title) to a list" : "Change lists for \(movie.title)")
        }
    }

    private var poster: some View {
        AsyncImage(url: movie.posterURL) { phase in
            if let image = phase.image {
                image.resizable().aspectRatio(contentMode: .fill)
            } else {
                Image(systemName: "film")
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color(.secondarySystemFill))
            }
        }
        .frame(width: 60, height: 90)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .accessibilityHidden(true)
    }
}

private extension MovieSearchResult {
    /// The same movie as a list shows it, for its date, poster and IMDb link.
    /// A search result has no local ID.
    var movie: Movie {
        Movie(
            id: tmdbId,
            tmdbId: tmdbId,
            title: title,
            releaseDate: releaseDate,
            posterPath: posterPath,
            overview: overview
        )
    }
}
