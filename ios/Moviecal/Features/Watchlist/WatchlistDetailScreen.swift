import SwiftUI

/// The screen for one list, personal or shared.
struct WatchlistDetailScreen: View {
    let summary: WatchlistSummary
    /// Asks the index to reload after a rename, or a deleted, left or lost list.
    let onListChanged: () async -> Void

    @State private var viewModel: WatchlistDetailViewModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    @Environment(SiriLibrary.self) private var siriLibrary: SiriLibrary?
    @Environment(AppNavigator.self) private var navigator: AppNavigator?
    @State private var isRenaming = false
    @State private var isAdding = false
    @State private var showtimesMovie: Movie?
    @State private var isInviting = false
    @State private var isShowingMembers = false
    @State private var isConfirmingDelete: Bool
    @State private var isConfirmingLeave: Bool
    @State private var isConfirmingClear = false
    @State private var clearingOrder = ListOrderKind.list
    @State private var currentName: String?
    private let apiClient: APIClient
    /// Tonight's vote, or nil where there is none to offer.
    private let tonight: TonightsVote?

    init(
        summary: WatchlistSummary,
        apiClient: APIClient,
        tonight: TonightsVote? = nil,
        isConfirmingDelete: Bool = false,
        isConfirmingLeave: Bool = false,
        onListChanged: @escaping () async -> Void
    ) {
        self.summary = summary
        self.onListChanged = onListChanged
        self.apiClient = apiClient
        self.tonight = tonight
        _isConfirmingDelete = State(initialValue: isConfirmingDelete)
        _isConfirmingLeave = State(initialValue: isConfirmingLeave)
        _viewModel = State(
            initialValue: WatchlistDetailViewModel(watchlistId: summary.id, apiClient: apiClient)
        )
    }

    var body: some View {
        WatchlistDetailContentView(
            state: viewModel.state,
            onRetry: {
                await viewModel.load()
                await tonight?.load()
            },
            onRemove: { item in await viewModel.remove(item: item) },
            show: viewModel.show,
            recentChanges: viewModel.recentChanges,
            savingIds: viewModel.savingIds,
            onShow: { viewModel.select($0) },
            onSetWatched: { item, watched in
                // The pressed button is gone, so say what happened.
                AccessibilityNotification.Announcement(
                    watched ? "Marked \(item.movie.title) as watched" : "Moved \(item.movie.title) to To watch"
                ).post()
                await viewModel.setWatched(watched, item: item)
            },
            arrangement: viewModel.arrangement,
            onArrange: { viewModel.arrange($0) },
            onShowtimes: { showtimesMovie = $0 },
            onAdd: canAdd ? { isAdding = true } : nil,
            isArranging: viewModel.isArranging,
            onArrangeList: { viewModel.startArranging($0) },
            onNewOrder: { viewModel.startNewOrder() },
            onChangeOrder: { change, order, announcement in
                if let announcement { AccessibilityNotification.Announcement(announcement).post() }
                viewModel.changeOrder(change, in: order)
            },
            onPlaceAll: { viewModel.placeAllSoonestFirst() },
            onHelp: { viewModel.startHelping(with: $0) },
            tonight: tonight?.banner,
            onTonight: { navigator?.watchlistPath.append(VoteOpening(list: $0)) }
        )
        .navigationDestination(for: WatchlistItem.self) { item in
            let placement = MoviePlacement(watchlistId: summary.id, name: displayName, itemId: item.id)
            MoviePageScreen(
                opening: MovieOpening(
                    movie: item.movie, placements: [placement], watched: .known(at: item.watchedAt)
                ),
                apiClient: apiClient,
                onChange: { await viewModel.load() }
            )
        }
        .navigationTitle(displayName)
        // While arranging, the rows' own header says whose order it is.
        .listSubtitle(viewModel.loadedDetail?.watchlist ?? summary, isShown: offersListActions)
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(viewModel.isArranging)
        .toolbar {
            if viewModel.isArranging {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        Task { await viewModel.finishArranging() }
                    }
                    .accessibilityIdentifier("done-arranging-button")
                }
            }
            if canAdd && !viewModel.isArranging {
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        isAdding = true
                    } label: {
                        Label("Add Movies", systemImage: "plus")
                    }
                    .accessibilityIdentifier("add-movies-button")
                    .disabled(isEnding)
                }
            }
            if summary.kind == .shared && offersListActions && !WatchlistSummary.showsRoleUnderTitle {
                ToolbarItem(placement: .secondaryAction) {
                    // Says what the title area can't before iOS 26. There is nothing to tap.
                    Button((viewModel.loadedDetail?.watchlist ?? summary).roleDescription) {}
                        .disabled(true)
                }
            }
            if summary.kind == .shared && summary.canEdit && offersListActions {
                // In the More menu, so that the list's name fits beside Add.
                ToolbarItem(placement: .secondaryAction) {
                    Button {
                        isRenaming = true
                    } label: {
                        Label("Rename", systemImage: "pencil")
                    }
                    .accessibilityIdentifier("rename-shared-list-button")
                    .disabled(isEnding)
                }
            }
            if summary.canInvite && offersListActions {
                ToolbarItem(placement: .secondaryAction) {
                    Button {
                        isInviting = true
                    } label: {
                        Label("Invite People", systemImage: "person.badge.plus")
                    }
                    .accessibilityIdentifier("invite-people-button")
                    .disabled(isEnding)
                }
            }
            if summary.canManageMembers && offersListActions {
                ToolbarItem(placement: .secondaryAction) {
                    Button {
                        isShowingMembers = true
                    } label: {
                        Label("Members", systemImage: "person.2")
                    }
                    .accessibilityIdentifier("list-members-button")
                    .disabled(isEnding)
                }
            }
            if viewModel.loadedDetail?.watchlist.canChooseWhoOrders == true && offersListActions {
                ToolbarItem(placement: .secondaryAction) {
                    Button {
                        viewModel.startChoosingWhoCanOrder()
                    } label: {
                        Label("Who Can Change the List Order", systemImage: "arrow.up.arrow.down")
                    }
                    .accessibilityIdentifier("who-can-order-button")
                    .disabled(isEnding)
                }
            }
            if canClear(.list) && offersListActions {
                ToolbarItem(placement: .secondaryAction) {
                    clearButton(.list).accessibilityIdentifier("clear-list-order-button")
                }
            }
            if canClear(.own) && offersListActions {
                ToolbarItem(placement: .secondaryAction) {
                    clearButton(.own).accessibilityIdentifier("clear-my-order-button")
                }
            }
            if summary.canLeave && offersListActions {
                ToolbarItem(placement: .secondaryAction) {
                    Button(role: .destructive) {
                        isConfirmingLeave = true
                    } label: {
                        Label("Leave List", systemImage: "rectangle.portrait.and.arrow.right")
                    }
                    .accessibilityIdentifier("leave-shared-list-button")
                    .disabled(isEnding)
                }
            }
            if summary.canDelete && offersListActions {
                // Last in the More menu, away from Rename.
                ToolbarItem(placement: .secondaryAction) {
                    Button(role: .destructive) {
                        isConfirmingDelete = true
                    } label: {
                        Label("Delete List", systemImage: "trash")
                    }
                    .accessibilityIdentifier("delete-shared-list-button")
                    .disabled(isEnding)
                }
            }
        }
        .disabled(isEnding)
        .listOrderAlerts(
            kind: summary.kind, isClearing: $isConfirmingClear, clearing: clearingOrder, viewModel: viewModel
        )
        .overlay {
            if isEnding {
                ProgressView(viewModel.isLeavingList ? "Leaving…" : "Deleting…")
                    .padding(24)
                    .background(.regularMaterial, in: .rect(cornerRadius: 16))
            }
        }
        .alert("Permanently Delete “\(displayName)”?", isPresented: $isConfirmingDelete) {
            Button("Delete List", role: .destructive) {
                Task {
                    await viewModel.deleteList()
                    if viewModel.isListDeleted { await onListChanged() }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(WatchlistSummary.deletionConsequences(name: displayName))
        }
        .alert(
            "Couldn’t Delete List",
            isPresented: Binding(
                get: { viewModel.deleteListErrorMessage != nil },
                set: { if !$0 { viewModel.dismissDeleteListError() } }
            ),
            actions: { Button("OK", role: .cancel) {} },
            message: { Text(viewModel.deleteListErrorMessage ?? "") }
        )
        .alert("Leave “\(displayName)”?", isPresented: $isConfirmingLeave) {
            Button("Leave List", role: .destructive) {
                Task {
                    await viewModel.leaveList()
                    if viewModel.hasLeftList { await onListChanged() }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(WatchlistSummary.leavingConsequences)
        }
        .alert(
            "Couldn’t Leave List",
            isPresented: Binding(
                get: { viewModel.leaveListErrorMessage != nil },
                set: { if !$0 { viewModel.dismissLeaveListError() } }
            ),
            actions: { Button("OK", role: .cancel) {} },
            message: { Text(viewModel.leaveListErrorMessage ?? "") }
        )
        // Runs only while this screen is still open, so a person who already
        // went back is not taken out of another list.
        .onChange(of: viewModel.isListDeleted || viewModel.hasLeftList) { _, hasEnded in
            if hasEnded { dismiss() }
        }
        .sheet(isPresented: $isAdding, onDismiss: { Task { await viewModel.load() } }) {
            AddMoviesView(list: summary.named(displayName), apiClient: apiClient)
                .closesWhenNavigating()
        }
        .sheet(isPresented: Binding(
            get: { viewModel.isAskingWhoFor },
            set: { if !$0 { viewModel.stopAskingWhoFor() } }
        )) {
            OrderAudienceView(onlyOwnerCanChange: viewModel.loadedDetail?.onlyOwnerCanChangeOrder ?? false) {
                viewModel.startArranging($0)
            }
            .closesWhenNavigating()
        }
        .sheet(isPresented: Binding(
            get: { viewModel.isChoosingWhoCanOrder },
            set: { if !$0 { viewModel.stopChoosingWhoCanOrder() } }
        )) {
            WhoCanOrderView(
                onlyOwner: viewModel.loadedDetail?.onlyOwnerCanChangeOrder ?? false,
                isSaving: viewModel.isSavingWhoCanOrder,
                errorMessage: viewModel.whoCanOrderErrorMessage
            ) { onlyOwner in
                Task { await viewModel.setOnlyOwnerCanChangeOrder(onlyOwner) }
            }
            .closesWhenNavigating()
        }
        .sheet(item: Binding(
            get: { viewModel.helper },
            set: { if $0 == nil { viewModel.finishHelping() } }
        )) { helper in
            HelpMeOrderView(helper: helper)
                .closesWhenNavigating()
        }
        .sheet(isPresented: $isShowingMembers) {
            ListMembersView(
                viewModel: ListMembersViewModel(
                    watchlistId: summary.id, listName: displayName, apiClient: apiClient
                ),
                onUnavailable: { await viewModel.load() }
            )
            .closesWhenNavigating()
        }
        .sheet(isPresented: $isInviting) {
            InviteLinkView(
                viewModel: InviteLinkViewModel(
                    watchlistId: summary.id, listName: displayName, apiClient: apiClient
                ),
                onUnavailable: { await viewModel.load() }
            )
            .closesWhenNavigating()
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
        .sheet(item: $showtimesMovie) { movie in
            ShowtimesView(viewModel: ShowtimesViewModel(movie: movie, apiClient: apiClient))
                .closesWhenNavigating()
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
        .alert(
            "Couldn't Update Movie",
            isPresented: Binding(
                get: { viewModel.watchedErrorMessage != nil },
                set: { if !$0 { viewModel.dismissWatchedError() } }
            ),
            actions: { Button("OK", role: .cancel) {} },
            message: { Text(viewModel.watchedErrorMessage ?? "") }
        )
        .task(id: scenePhase) {
            if scenePhase == .active {
                await viewModel.load()
            }
        }
        .onHomeZipChange { await viewModel.load() }
        .task(id: siriRequest) { await openHelpForSiri() }
        // Also on the way back from the vote.
        .task(id: scenePhase) {
            if scenePhase == .active { await tonight?.load() }
        }
        .leavesOutStartedMovies(of: tonight)
        .onChange(of: viewModel.state) { _, newState in
            // The screen stays, to say why the list is gone.
            if newState == .unavailable {
                AccessibilityNotification.ScreenChanged().post()
                siriLibrary?.scheduleSync()
                Task { await onListChanged() }
            }
        }
    }

    private struct SiriRequest: Equatable {
        let number: Int?
        let isLoaded: Bool
    }

    private var siriRequest: SiriRequest {
        let isLoaded = if case .loaded = viewModel.state { true } else { false }
        return SiriRequest(number: navigator?.arrivals, isLoaded: isLoaded)
    }

    /// Opens Help Me Order when Siri asked for it on this list, once the list has
    /// loaded and any other sheet has closed: SwiftUI would drop a second one.
    private func openHelpForSiri() async {
        guard siriRequest.isLoaded, navigator?.listToOrder == summary.id else { return }
        while UIApplication.shared.isCovered || viewModel.helper != nil {
            do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
        }
        navigator?.listToOrder = nil
        viewModel.startHelping()
    }

    private var canAdd: Bool { viewModel.state.canAdd(to: summary) }

    /// The More menu's actions, which wait while the list is being arranged.
    private var offersListActions: Bool { viewModel.state != .unavailable && !viewModel.isArranging }

    private func canClear(_ order: ListOrderKind) -> Bool {
        guard let detail = viewModel.loadedDetail else { return false }
        return detail.canChange(order) && detail.isArranged(order)
    }

    private func clearButton(_ order: ListOrderKind) -> some View {
        Button {
            clearingOrder = order
            isConfirmingClear = true
        } label: {
            Label(ListOrderText.clear(summary.kind, order), systemImage: "arrow.uturn.backward")
        }
        .disabled(isEnding)
    }

    /// The list is being deleted or left.
    private var isEnding: Bool { viewModel.isDeletingList || viewModel.isLeavingList }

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
    let onRetry: () async -> Void
    var onRemove: (WatchlistItem) async -> Void = { _ in }
    var show = WatchlistShow.toWatch
    var recentChanges: [String: WatchedChange] = [:]
    var savingIds: Set<String> = []
    var onShow: (WatchlistShow) -> Void = { _ in }
    var onSetWatched: (WatchlistItem, Bool) async -> Void = { _, _ in }
    var arrangement = WatchlistArrangement()
    var onArrange: (WatchlistArrangement) -> Void = { _ in }
    var onShowtimes: (Movie) -> Void = { _ in }
    /// Opens the add screen, or `nil` for someone who can't add.
    var onAdd: (() -> Void)?
    var isArranging = false
    var onArrangeList: (ListOrderKind) -> Void = { _ in }
    /// Starts an order that isn't in the sort menu yet.
    var onNewOrder: () -> Void = {}
    /// A change to one of the orders, and what VoiceOver says about it.
    var onChangeOrder: (ListOrderChange, ListOrderKind, String?) -> Void = { _, _, _ in }
    var onPlaceAll: () -> Void = {}
    var onHelp: (ListOrderKind?) -> Void = { _ in }
    var tonight: TonightBanner?
    var onTonight: (WatchlistSummary) -> Void = { _ in }
    var today = WatchlistArrangement.day()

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
                ContentUnavailableView {
                    Label("No Movies Yet", systemImage: "bookmark")
                } description: {
                    Text("Movies added to this list appear here.")
                } actions: {
                    if let onAdd {
                        Button("Add Movies", action: onAdd)
                            .buttonStyle(.borderedProminent)
                    }
                }
            case .loaded(let detail) where isArranging:
                let order = arrangement.sort.order ?? .list
                let rows = ListOrderRows(detail.items.shown(.toWatch), in: order)
                ArrangeListView(
                    rows: rows,
                    isArranged: detail.isArranged(order),
                    kind: detail.watchlist.kind,
                    onChange: { onChangeOrder($0, order, rows.announcement(for: $0)) },
                    onPlaceAll: onPlaceAll,
                    onHelp: { onHelp(order) }
                )
            case .loaded(let detail):
                list(detail)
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

    /// The switch between the two views, over the rows of the one selected.
    private func list(_ detail: WatchlistDetail) -> some View {
        let shownItems = detail.items.shown(show, recent: recentChanges)
        // Watched keeps its own order, most recently watched first.
        let arranges = show == .toWatch && !shownItems.isEmpty
        let groups = arranges
            ? arrangement.groups(of: shownItems, today: today)
            : WatchlistArrangement.Groups(current: shownItems)
        // The groups at the end, each under its own heading.
        let sections = [
            ("No showtimes found nearby", groups.elsewhere),
            ("Left theaters", groups.leftTheaters),
            ("Not placed yet", groups.notPlaced),
        ].filter { !$0.1.isEmpty }
        let offersTonight = show == .toWatch && tonight?.isOffer == true
        // Movies move only while all of them are on screen.
        let movingOrder = arranges && arrangement.filter == .all ? arrangement.sort.order : nil
        let orderRows = movingOrder.flatMap { detail.canChange($0) ? ListOrderRows(shownItems, in: $0) : nil }
        return List {
            Section {
                if let tonight, !tonight.isOffer, show == .toWatch {
                    TonightRow(banner: tonight, list: detail.watchlist)
                }
                Picker("Movies to show", selection: Binding(get: { show }, set: onShow)) {
                    ForEach(WatchlistShow.allCases, id: \.self) { value in
                        Text("\(value.label) (\(detail.items.count(of: value)))").tag(value)
                    }
                }
                .pickerStyle(.segmented)
                .listRowSeparator(.hidden)
                if arranges || offersTonight {
                    ListControlsRow(
                        arrangement: arrangement,
                        detail: detail,
                        showsSort: arranges,
                        onArrangeList: onArrangeList,
                        onNewOrder: onNewOrder,
                        onHelp: onHelp,
                        onChange: onArrange,
                        onTonight: offersTonight ? { onTonight(detail.watchlist) } : nil
                    )
                }
                ForEach(groups.current) { item in
                    row(item, canEdit: detail.watchlist.canEdit, orderRows: orderRows)
                }
                if arranges && groups.current.isEmpty && sections.isEmpty {
                    ArrangementEmptyRow { onArrange(WatchlistArrangement(sort: arrangement.sort)) }
                }
            }
            ForEach(sections, id: \.0) { heading, items in
                Section(heading) {
                    ForEach(items) { item in
                        row(item, canEdit: detail.watchlist.canEdit, orderRows: orderRows)
                    }
                }
            }
            if arranges && arrangement.filter != .all {
                Section { FilterNote() }
            }
        }
        .listStyle(.plain)
        .overlay {
            if shownItems.isEmpty {
                ContentUnavailableView(
                    show == .watched ? "Nothing Watched Yet" : "You've Watched Everything Here",
                    systemImage: show == .watched ? "eye" : "checkmark.circle",
                    description: Text(
                        show == .watched
                            ? "Mark a movie as watched and it moves here."
                            : "Every movie on this list is under Watched."
                    )
                )
                // Leaves the switch above tappable and the list scrollable.
                .allowsHitTesting(false)
            }
        }
    }

    @ViewBuilder
    private func row(_ item: WatchlistItem, canEdit: Bool, orderRows: ListOrderRows?) -> some View {
        if let change = recentChanges[item.id] {
            WatchedConfirmationRow(
                movie: item.movie,
                watched: change.watched,
                isSaving: savingIds.contains(item.id),
                onUndo: { Task { await onSetWatched(item, false) } }
            )
        } else {
            movieRow(item, canEdit: canEdit, orderRows: orderRows)
        }
    }

    @ViewBuilder
    private func movieRow(_ item: WatchlistItem, canEdit: Bool, orderRows: ListOrderRows?) -> some View {
        // Any list the person can see can be marked, since marks are their own.
        let hasShowtimes = item.watchedAt == nil
            && item.movie.offersShowtimesOnLists(on: today)
        let row = WatchlistMovieRow(
            movie: item.movie,
            isWatched: item.watchedAt != nil,
            onSetWatched: { watched in
                // An undone mark may still be saving.
                guard !savingIds.contains(item.id) else { return }
                Task { await onSetWatched(item, watched) }
            },
            onShowtimes: hasShowtimes ? { onShowtimes(item.movie) } : nil
        )
        .opensPage(for: item)
        let moves = orderRows.map { rows in
            ListOrderMoveButtons(item: item, rows: rows) { onChangeOrder($0, rows.order, rows.announcement(for: $0)) }
        }
        if canEdit {
            // VoiceOver offers the swipe action as a custom action on the row.
            row
                .swipeActions { removeButton(item) }
                .contextMenu {
                    moves
                    removeButton(item)
                }
                .accessibilityActions { moves }
        } else if let moves {
            row.contextMenu { moves }.accessibilityActions { moves }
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

extension WatchlistSummary {
    /// Whether the title area has room for a second line.
    static var showsRoleUnderTitle: Bool {
        if #available(iOS 26.0, *) { true } else { false }
    }
}

extension View {
    /// Says under a shared list's name whose it is. Before iOS 26 the More menu says it.
    @ViewBuilder
    func listSubtitle(_ list: WatchlistSummary, isShown: Bool = true) -> some View {
        if #available(iOS 26.0, *), list.kind == .shared {
            navigationSubtitle(isShown ? list.roleDescription : "")
        } else {
            self
        }
    }
}
