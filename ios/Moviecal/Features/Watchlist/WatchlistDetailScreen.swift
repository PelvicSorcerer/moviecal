import SwiftUI

/// The screen for one list, personal or shared.
struct WatchlistDetailScreen: View {
    let summary: WatchlistSummary
    /// Asks the index to reload after a rename or a lost list.
    let onListChanged: () async -> Void

    @State private var viewModel: WatchlistDetailViewModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var isRenaming = false
    @State private var currentName: String?
    private let apiClient: APIClient

    init(summary: WatchlistSummary, apiClient: APIClient, onListChanged: @escaping () async -> Void) {
        self.summary = summary
        self.onListChanged = onListChanged
        self.apiClient = apiClient
        _viewModel = State(
            initialValue: WatchlistDetailViewModel(watchlistId: summary.id, apiClient: apiClient)
        )
    }

    var body: some View {
        WatchlistDetailContentView(
            state: viewModel.state,
            websiteURL: apiClient.websiteURL,
            onRetry: { await viewModel.load() },
            onRemove: { item in await viewModel.remove(item: item) }
        )
        .navigationTitle(displayName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if summary.kind == .shared && summary.canEdit && viewModel.state != .unavailable {
                ToolbarItem(placement: .primaryAction) {
                    Button("Rename") { isRenaming = true }
                        .accessibilityIdentifier("rename-shared-list-button")
                }
            }
        }
        .sheet(isPresented: $isRenaming) {
            WatchlistNameEditorView(
                viewModel: WatchlistNameEditorViewModel(
                    mode: .rename(id: summary.id),
                    initialName: displayName,
                    apiClient: apiClient
                ),
                onFinish: { outcome in
                    if case .saved(let saved) = outcome {
                        currentName = saved.name
                        await onListChanged()
                    }
                    await viewModel.load()
                }
            )
        }
        .alert(
            "Couldn't Remove Movie",
            isPresented: Binding(
                get: { viewModel.removalErrorMessage != nil },
                set: { if !$0 { viewModel.dismissRemovalError() } }
            ),
            actions: { Button("OK", role: .cancel) {} },
            message: { Text(viewModel.removalErrorMessage ?? "") }
        )
        .task(id: scenePhase) {
            if scenePhase == .active {
                await viewModel.load()
            }
        }
        .onChange(of: viewModel.state) { _, newState in
            // The screen stays, to say why the list is gone.
            if newState == .unavailable {
                AccessibilityNotification.ScreenChanged().post()
                Task { await onListChanged() }
            }
        }
    }

    /// The freshest known name: the loaded detail, else a just-saved rename,
    /// else the name from the index row.
    private var displayName: String {
        if summary.kind == .personal { return "My Watchlist" }
        if case .loaded(let detail) = viewModel.state { return detail.watchlist.name }
        return currentName ?? summary.name
    }
}

/// The list screen's content for each load state, apart from the screen so it
/// can be snapshot-tested without a network round trip.
struct WatchlistDetailContentView: View {
    let state: WatchlistDetailViewModel.LoadState
    let websiteURL: URL
    let onRetry: () async -> Void
    var onRemove: (WatchlistItem) async -> Void = { _ in }

    var body: some View {
        Group {
            switch state {
            case .idle, .loading:
                ProgressView()
            case .unavailable:
                ContentUnavailableView(
                    "Watchlist Unavailable",
                    systemImage: "lock",
                    description: Text("This watchlist was removed or you no longer have access.")
                )
            case .loaded(let detail) where detail.items.isEmpty:
                ContentUnavailableView(
                    "No Movies Yet",
                    systemImage: "bookmark",
                    description: Text("Movies added to this list appear here.")
                )
                .safeAreaInset(edge: .top) {
                    if detail.watchlist.kind == .shared {
                        Text(detail.watchlist.roleDescription)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .padding(.top, 8)
                    }
                }
            case .loaded(let detail):
                List {
                    Section {
                        ForEach(detail.items) { item in
                            row(item, canEdit: detail.watchlist.canEdit)
                        }
                    } header: {
                        if detail.watchlist.kind == .shared {
                            Text(detail.watchlist.roleDescription)
                        }
                    }
                }
                .listStyle(.plain)
            case .failed(let message):
                ContentUnavailableView {
                    Label("Couldn't Load Watchlist", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(message)
                } actions: {
                    Button("Retry") {
                        Task { await onRetry() }
                    }
                }
            }
        }
        .refreshable { await onRetry() }
    }

    @ViewBuilder
    private func row(_ item: WatchlistItem, canEdit: Bool) -> some View {
        let row = WatchlistMovieRow(movie: item.movie, websiteURL: websiteURL)
        if canEdit {
            // VoiceOver offers the swipe action as a custom action on the row.
            row
                .swipeActions { removeButton(item) }
                .contextMenu { removeButton(item) }
        } else {
            row
        }
    }

    private func removeButton(_ item: WatchlistItem) -> some View {
        Button(role: .destructive) {
            Task { await onRemove(item) }
        } label: {
            Label("Remove", systemImage: "trash")
        }
    }
}
