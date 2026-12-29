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
    @State private var addingTo: WatchlistSummary?
    @State private var isSettingUpCalendar = false
    @Binding private var path: NavigationPath
    @Environment(JoinListViewModel.self) private var joinList: JoinListViewModel?
    @Environment(AppNavigator.self) private var navigator: AppNavigator?
    @Environment(FirstSteps.self) private var firstSteps: FirstSteps?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(TonightsVotes.self) private var votes: TonightsVotes?
    private let apiClient: APIClient

    init(apiClient: APIClient, path: Binding<NavigationPath>) {
        _path = path
        self.apiClient = apiClient
        _viewModel = State(initialValue: WatchlistsViewModel(apiClient: apiClient))
    }

    var body: some View {
        let account = votes?.account
        WatchlistsContentView(
            state: viewModel.state,
            overviews: viewModel.overviews,
            firstStep: firstStep,
            onFirstStep: act,
            onRetry: { await load() }
        )
        .mainTabTitle("Watchlists")
        .toolbar {
            AddListMenu(
                onCreate: { isCreating = true },
                onImport: { isImporting = true },
                onJoin: { joinList?.start() }
            )
            AccountButton()
        }
        .sheet(isPresented: $isCreating) {
            WatchlistNameEditorView(
                viewModel: WatchlistNameEditorViewModel(mode: .create, apiClient: apiClient),
                onFinish: { _ in await load() }
            )
        }
        .sheet(isPresented: $isImporting, onDismiss: { Task { await load() } }) {
            ImportListView(apiClient: apiClient)
        }
        .sheet(item: $addingTo, onDismiss: { Task { await load() } }) { list in
            AddMoviesView(list: list.named("My Watchlist"), apiClient: apiClient)
                .closesWhenNavigating()
        }
        .sheet(isPresented: $isSettingUpCalendar) {
            NavigationStack {
                CalendarSubscriptionView(apiClient: apiClient)
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) { SheetCloseButton() }
                    }
            }
            .closesWhenNavigating()
        }
        // Siri can put another list in this one's place.
        .navigationDestination(for: WatchlistSummary.self) { detail($0).id([$0.id, "\(account ?? 0)"]) }
        .navigationDestination(for: VoteOpening.self) { opening in
            if let tonight = votes?.vote(on: opening.list) {
                VoteScreen(tonight: tonight).id([opening.list.id, "\(account ?? 0)"])
            }
        }
        .navigationDestination(for: VoteNoticeOpening.self) { opening in
            VoteNoticeScreen(notice: opening.notice, apiClient: apiClient).id(opening)
        }
        .task(id: joinList?.joined) {
            guard let joined = joinList?.joined else { return }
            await load()
            guard !Task.isCancelled else { return }
            joinList?.clearJoined()
            if case .loaded(let lists) = viewModel.state,
               let list = lists.first(where: { $0.id == joined.watchlist.id }) {
                path = NavigationPath([list])
            }
        }
        .task(id: scenePhase) {
            if scenePhase == .active {
                await load()
            }
        }
        // A list can be renamed or deleted in Settings, on the way to deleting the account.
        .onChange(of: navigator?.isShowingSettings) { _, isShowing in
            if isShowing == false { Task { await load() } }
        }
    }

    private var lists: [WatchlistSummary] {
        if case .loaded(let lists) = viewModel.state { lists } else { [] }
    }

    private var firstStep: FirstSteps.Step? {
        firstSteps?.step(for: lists, overviews: viewModel.overviews)
    }

    /// Every load says whether the person has started.
    private func load() async {
        let account = firstSteps?.account
        await viewModel.load()
        firstSteps?.loaded(lists, overviews: viewModel.overviews, for: account)
    }

    private func act(_ action: FirstSteps.Action) {
        switch action {
        case .findMovie: addingTo = lists.first { $0.kind == .personal }
        case .joinList: joinList?.start()
        case .importList: isImporting = true
        case .setUpCalendar: isSettingUpCalendar = true
        case .closeTip: withAnimation(reduceMotion ? nil : .default) { firstSteps?.end(.calendarTip) }
        }
    }

    private func detail(_ summary: WatchlistSummary) -> some View {
        WatchlistDetailScreen(
            summary: summary,
            apiClient: apiClient,
            tonight: votes?.vote(on: summary),
            onListChanged: { await load() }
        )
    }
}

/// The ways to get another list, in one menu so that the title has room.
struct AddListMenu: ToolbarContent {
    let onCreate: () -> Void
    let onImport: () -> Void
    let onJoin: () -> Void

    var body: some ToolbarContent {
        ToolbarItem(placement: .primaryAction) {
            Menu {
                Button("New Shared List", systemImage: "person.2", action: onCreate)
                    .accessibilityIdentifier("new-shared-list-button")
                Button("Import a List", systemImage: "square.and.arrow.down", action: onImport)
                    .accessibilityIdentifier("import-list-button")
                Button("Join with an Invite Link", systemImage: "link", action: onJoin)
                    .accessibilityIdentifier("join-list-button")
            } label: {
                Label("Add a List", systemImage: "plus")
            }
            .accessibilityIdentifier("add-list-menu")
        }
    }
}

struct WatchlistsContentView: View {
    let state: WatchlistsViewModel.LoadState
    var overviews: [String: WatchlistOverview] = [:]
    /// The phone's date, which picks each list's next release.
    var today = WatchlistOverview.day()
    var firstStep: FirstSteps.Step?
    var onFirstStep: (FirstSteps.Action) -> Void = { _ in }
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
                List {
                    Section {
                        ForEach(lists) { summary in
                            NavigationLink(value: summary) {
                                WatchlistSummaryRow(summary: summary, overview: overviews[summary.id], today: today)
                                    .showsToSiri(summary)
                            }
                        }
                    }
                    switch firstStep {
                    case .welcome: WelcomeSection(onAction: onFirstStep)
                    case .calendarTip: CalendarTipSection(onAction: onFirstStep)
                    case .calendarSetUp, nil: EmptyView()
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
