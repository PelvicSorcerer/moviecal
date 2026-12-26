import SwiftUI

extension WatchlistSummary {
    /// Plain-language ownership/sharing description, shown under the name and
    /// used as part of the VoiceOver label so state never relies on color or icon.
    var roleDescription: String {
        switch (kind, role) {
        case (.personal, _): "Personal"
        case (.shared, .owner): "Shared · You own this list"
        case (.shared, .editor): "Shared with you · Editor"
        }
    }

    var iconName: String {
        kind == .personal ? "bookmark" : "person.2"
    }
}

/// The Watchlists tab's index of every list the caller may read, with a
/// destination per list. Reloads whenever the app becomes active so a list
/// whose access was revoked while backgrounded disappears.
struct WatchlistsIndexScreen: View {
    @State private var viewModel: WatchlistsViewModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var isCreating = false
    @State private var isImporting = false
    @Binding private var path: NavigationPath
    @Environment(JoinListViewModel.self) private var joinList: JoinListViewModel?
    private let apiClient: APIClient

    init(apiClient: APIClient, path: Binding<NavigationPath>) {
        _path = path
        self.apiClient = apiClient
        _viewModel = State(initialValue: WatchlistsViewModel(apiClient: apiClient))
    }

    var body: some View {
        WatchlistsContentView(
            state: viewModel.state,
            overviews: viewModel.overviews,
            onRetry: { await viewModel.load() }
        )
        .navigationTitle("Watchlists")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    isCreating = true
                } label: {
                    Label("New Shared List", systemImage: "plus")
                }
                .accessibilityIdentifier("new-shared-list-button")
            }
            ToolbarItem(placement: .primaryAction) {
                Button {
                    isImporting = true
                } label: {
                    Label("Import a List", systemImage: "square.and.arrow.down")
                }
                .accessibilityIdentifier("import-list-button")
            }
            ToolbarItem(placement: .primaryAction) {
                Button {
                    joinList?.start()
                } label: {
                    Label("Join with an Invite Link", systemImage: "link")
                }
                .accessibilityIdentifier("join-list-button")
            }
        }
        .sheet(isPresented: $isCreating) {
            WatchlistNameEditorView(
                viewModel: WatchlistNameEditorViewModel(mode: .create, apiClient: apiClient),
                onFinish: { _ in await viewModel.load() }
            )
        }
        .sheet(isPresented: $isImporting, onDismiss: { Task { await viewModel.load() } }) {
            ImportListView(apiClient: apiClient)
        }
        // Siri can put another list in this one's place.
        .navigationDestination(for: WatchlistSummary.self) { detail($0).id($0.id) }
        .task(id: joinList?.joined) {
            guard let joined = joinList?.joined else { return }
            await viewModel.load()
            guard !Task.isCancelled else { return }
            joinList?.clearJoined()
            if case .loaded(let lists) = viewModel.state,
               let list = lists.first(where: { $0.id == joined.watchlist.id }) {
                path = NavigationPath([list])
            }
        }
        .task(id: scenePhase) {
            if scenePhase == .active {
                await viewModel.load()
            }
        }
    }

    private func detail(_ summary: WatchlistSummary) -> some View {
        WatchlistDetailScreen(
            summary: summary,
            apiClient: apiClient,
            onListChanged: { await viewModel.load() }
        )
    }
}

struct WatchlistsContentView: View {
    let state: WatchlistsViewModel.LoadState
    var overviews: [String: WatchlistOverview] = [:]
    /// The phone's date, which picks each list's next release.
    var today = WatchlistOverview.day()
    let onRetry: () async -> Void

    var body: some View {
        Group {
            switch state {
            case .idle, .loading:
                ProgressView()
            case .loaded(let lists) where lists.isEmpty:
                ContentUnavailableView(
                    "No Watchlists",
                    systemImage: "bookmark",
                    description: Text("Your watchlists appear here.")
                )
            case .loaded(let lists):
                List(lists) { summary in
                    NavigationLink(value: summary) {
                        WatchlistSummaryRow(summary: summary, overview: overviews[summary.id], today: today)
                            .showsToSiri(summary)
                    }
                }
                .listStyle(.insetGrouped)
            case .failed(let message):
                ContentUnavailableView {
                    Label("Couldn't Load Watchlists", systemImage: "exclamationmark.triangle")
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
}

struct WatchlistSummaryRow: View {
    let summary: WatchlistSummary
    var overview: WatchlistOverview?
    var today = WatchlistOverview.day()

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: summary.iconName)
                .foregroundStyle(.tint)
                .frame(minWidth: 28)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(summary.kind == .personal ? "My Watchlist" : summary.name)
                    .font(.headline)
                Text(summary.roleDescription)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                if let overview {
                    Text(overview.countText)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    if let next = overview.nextReleaseText(today: today) {
                        Text(next)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}
