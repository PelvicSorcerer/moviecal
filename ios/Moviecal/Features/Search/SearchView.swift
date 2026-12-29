import SwiftUI

/// The Search tab: debounced TMDb movie search over
/// `GET /api/v1/movies/search`. Each result says which lists it is on and can
/// be added to, or taken off, any list the person can edit.
///
/// With a `target`, it is the add screen of that list instead: every result has
/// one button, for that list only.
struct SearchView: View {
    @State private var viewModel: SearchViewModel
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.hasVerticalToolbar) private var hasVerticalToolbar
    @Environment(\.dismiss) private var dismiss
    @Environment(AppNavigator.self) private var navigator: AppNavigator?
    /// The add screen opens ready to type.
    @State private var isSearching: Bool
    @FocusState private var isFieldFocused: Bool
    @Binding private var path: [MovieOpening]
    /// What Siri was asked to search for.
    @Binding private var term: String?
    private let apiClient: APIClient
    private let target: WatchlistSummary?

    init(
        apiClient: APIClient,
        path: Binding<[MovieOpening]>,
        term: Binding<String?>,
        target: WatchlistSummary? = nil
    ) {
        self.target = target
        _isSearching = State(initialValue: target != nil)
        _path = path
        _term = term
        _viewModel = State(initialValue: SearchViewModel(apiClient: apiClient))
        self.apiClient = apiClient
    }

    var body: some View {
        NavigationStack(path: $path) {
            SearchContentView(
                state: viewModel.state,
                listsState: viewModel.listsState,
                savedMovies: viewModel.savedMovies,
                saving: viewModel.saving,
                changeErrors: viewModel.changeErrors,
                target: target,
                offer: viewModel.offer,
                placedText: viewModel.placedText,
                onRetry: { await viewModel.retry() },
                onRetryLists: { await viewModel.refreshLists() },
                onSetOnList: { tmdbId, list, onList in
                    if let message = await viewModel.setOnList(tmdbId, list, onList: onList) {
                        AccessibilityNotification.Announcement(message).post()
                    }
                },
                onPlace: viewModel.startPlacing,
                onLeaveLast: viewModel.leaveLast
            )
            .onChange(of: viewModel.offer) { _, offer in
                if let offer { AccessibilityNotification.Announcement("\(offer.title). \(offer.explanation)").post() }
            }
            .onChange(of: viewModel.placedText) { _, text in
                if let text { AccessibilityNotification.Announcement(text).post() }
            }
            .sheet(item: Binding(
                get: { viewModel.placing },
                set: { if $0 == nil { viewModel.finishPlacing() } }
            )) { helper in
                HelpMeOrderView(helper: helper).closesWhenNavigating()
            }
            .navigationDestination(for: MovieOpening.self) { opening in
                MoviePageScreen(
                    opening: opening, apiClient: apiClient, onChange: { await viewModel.refreshLists() }
                )
                // Siri can put another movie's page in this one's place.
                .id(opening.movie.tmdbId)
            }
            .mainTabTitle(target == nil ? "Search" : "Add Movies", isTab: target == nil)
            .searchable(
                text: $viewModel.query,
                isPresented: $isSearching,
                placement: searchFieldPosition.placement,
                prompt: "Movies"
            )
            .searchFocused($isFieldFocused)
            // Keeps Done in reach while typing.
            .searchPresentationToolbarBehavior(target == nil ? .automatic : .avoidHidingContent)
            .toolbar {
                if target != nil {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                            .accessibilityIdentifier("add-movies-done-button")
                    }
                } else {
                    AccountButton()
                }
            }
            // The lists may have changed on another tab.
            .onAppear {
                guard case .loaded = viewModel.state else { return }
                Task { await viewModel.refreshLists() }
            }
            // So may they in Settings, on the way to deleting the account.
            .onChange(of: navigator?.isShowingSettings) { _, isShowing in
                guard isShowing == false, case .loaded = viewModel.state else { return }
                Task { await viewModel.refreshLists() }
            }
        }
        // A tap on the Search tab while it's showing. Search can still be active
        // with the keyboard put away, so the field needs the focus as well.
        .onChange(of: navigator?.searchFieldRequests) {
            guard target == nil else { return }
            isSearching = true
            isFieldFocused = true
        }
        .onChange(of: term, initial: true) {
            guard let term else { return }
            viewModel.query = term
            self.term = nil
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
    /// The one list to add to, named as the app shows it, or `nil` for any list.
    var target: WatchlistSummary?
    var offer: PlacingOffer?
    var placedText: String?
    let onRetry: () async -> Void
    var onRetryLists: () async -> Void = {}
    var onSetOnList: (Int, WatchlistSummary, Bool) async -> Void = { _, _, _ in }
    var onPlace: () -> Void = {}
    var onLeaveLast: () -> Void = {}

    private var lists: [WatchlistSummary] {
        if case .loaded(let lists) = listsState { lists } else { [] }
    }

    /// The lists a row's button changes. A target the person has lost is gone
    /// from `lists`, so its rows have no button.
    var rowLists: [WatchlistSummary] {
        guard let target else { return lists }
        return lists.contains { $0.id == target.id } ? [target] : []
    }

    /// Says which list the buttons add to, so that nobody adds to the wrong one.
    var targetNote: String? {
        guard let target else { return nil }
        if case .loaded = listsState, rowLists.isEmpty {
            return "\(target.name) is no longer available to you."
        }
        return "Adding to \(target.name)"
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
        content
            .safeAreaInset(edge: .top, spacing: 0) {
                if let targetNote {
                    Text(targetNote)
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.horizontal)
                        .padding(.vertical, 8)
                        .background(.bar)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if let offer {
                    PlacingOfferBar(offer: offer, onPlace: onPlace, onLeaveLast: onLeaveLast)
                } else if let placedText {
                    PlacedNote(text: placedText)
                }
            }
    }

    private var content: some View {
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
                            lists: rowLists,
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

/// One result: poster, title, date, the lists it is on and one button to
/// change them. The rest is on the movie's page.
private struct SearchResultRow: View {
    let movie: Movie
    let lists: [WatchlistSummary]
    let listIds: Set<String>
    let savingIds: Set<String>
    let errorMessage: String?
    let onSetOnList: (WatchlistSummary, Bool) -> Void

    private var standing: SearchRowStanding {
        SearchRowStanding(title: movie.title, lists: lists, listIds: listIds, savingIds: savingIds)
    }

    var body: some View {
        MovieRow(movie: movie) {
            if let status = standing.status {
                Text(status)
                    .font(.subheadline)
                    .foregroundStyle(standing.isSaving ? Color.secondary : .green)
            }
            if let errorMessage {
                Text(errorMessage)
                    .font(.caption)
                    .foregroundStyle(.red)
            }
        } control: {
            control
                .accessibilityLabel(standing.buttonLabel)
        }
        // Only the control itself responds, not the whole row.
        .buttonStyle(.borderless)
    }

    /// Never disabled: a tap on a disabled button would open the page. A list
    /// that is still saving ignores another change.
    @ViewBuilder private var control: some View {
        if let list = lists.first, lists.count == 1 {
            Button {
                onSetOnList(list, !standing.isOnAList)
            } label: {
                symbol
            }
        } else if lists.count > 1 {
            Menu {
                MovieListToggles(
                    lists: lists, listIds: listIds, savingIds: savingIds, onSetOnList: onSetOnList
                )
            } label: {
                symbol
            }
            .menuStyle(.button)
        }
    }

    private var symbol: some View {
        MovieRowSymbol(
            name: standing.isOnAList ? "checkmark" : "plus",
            style: standing.isOnAList ? .filled : .tinted,
            color: standing.isOnAList ? .green : .accentColor
        )
    }
}

/// What a result's row says about the lists the person can change.
struct SearchRowStanding {
    let title: String
    let lists: [WatchlistSummary]
    let listIds: Set<String>
    let savingIds: Set<String>

    private var names: [String] { lists.filter { listIds.contains($0.id) }.map(\.name) }

    var isOnAList: Bool { !names.isEmpty }
    var isSaving: Bool { !savingIds.isEmpty }

    /// The line under the date, or `nil` when there is nothing to say.
    var status: String? {
        if isSaving {
            guard lists.count == 1 else { return "Saving…" }
            return isOnAList ? "Removing…" : "Adding…"
        }
        return switch names.count {
        case 0: nil
        case 1: "On \(names[0])"
        default: "On \(names.count) lists"
        }
    }

    /// What VoiceOver calls the button.
    var buttonLabel: String {
        if lists.count == 1 {
            return isOnAList ? "Remove \(title) from \(lists[0].name)" : "Add \(title) to \(lists[0].name)"
        }
        return isOnAList ? "Change lists for \(title)" : "Add \(title) to a list"
    }
}

extension MovieSearchResult {
    /// The same movie as a list shows it, for its date and poster.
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
