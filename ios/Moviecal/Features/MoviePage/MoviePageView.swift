import SwiftUI

/// One movie's page, pushed inside the tab it was opened from.
struct MoviePageScreen: View {
    @State private var viewModel: MoviePageViewModel
    @State private var isShowingShowtimes = false
    @State private var planSheet: PlanSheet?
    @State private var isOpeningPlan = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(FriendsViewModel.self) private var friends: FriendsViewModel?
    private let apiClient: APIClient

    init(opening: MovieOpening, apiClient: APIClient, onChange: @escaping () async -> Void) {
        self.apiClient = apiClient
        _viewModel = State(
            initialValue: MoviePageViewModel(opening: opening, apiClient: apiClient, onChange: onChange)
        )
    }

    var body: some View {
        MoviePageContentView(
            viewModel: viewModel,
            websiteURL: apiClient.websiteURL,
            circles: friends?.circles ?? [],
            hasPlan: { friends?.plans.plan(for: viewModel.movie, in: $0) != nil },
            isOpeningPlan: isOpeningPlan,
            onPlan: { circle in Task { await openPlan(with: circle) } },
            onShowtimes: { isShowingShowtimes = true }
        )
        .showsToSiri(viewModel.movie)
        // Named for the system, while the page shows the title itself.
        .navigationTitle(viewModel.movie.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(removing: .title)
        .sheet(isPresented: $isShowingShowtimes) {
            ShowtimesView(viewModel: ShowtimesViewModel(movie: viewModel.movie, apiClient: apiClient))
                .closesWhenNavigating()
        }
        .sheet(item: $planSheet) { sheet in
            if let friends { PlanSheetView(sheet: sheet, friends: friends) }
        }
        .alert(
            "Couldn't Update Movie",
            isPresented: Binding(
                get: { viewModel.errorMessage != nil },
                set: { if !$0 { viewModel.dismissError() } }
            ),
            actions: { Button("OK", role: .cancel) {} },
            message: { Text(viewModel.errorMessage ?? "") }
        )
        .task(id: scenePhase) {
            if scenePhase == .active {
                await viewModel.load()
            }
        }
    }

    /// Looks for a plan a friend may have just started before making another.
    private func openPlan(with circle: MovieCircle) async {
        guard let friends, !isOpeningPlan else { return }
        isOpeningPlan = true
        defer { isOpeningPlan = false }
        let movie = viewModel.movie
        // One joined on another phone may not be known here yet.
        if friends.circle(circle.id) == nil { await friends.refresh() }
        if friends.plans.plan(for: movie, in: circle.id) == nil { await friends.plans.load() }
        if let plan = friends.plans.plan(for: movie, in: circle.id) {
            planSheet = .see(plan.id)
        } else {
            planSheet = .make(friends.draft(for: movie, with: circle))
        }
    }
}

/// The page's content, apart from the loading so it can be snapshot-tested.
struct MoviePageContentView: View {
    let viewModel: MoviePageViewModel
    let websiteURL: URL
    /// All of the person's circles.
    var circles: [FriendCircle] = []
    var hasPlan: (FriendCircle.ID) -> Bool = { _ in false }
    var isOpeningPlan = false
    var onPlan: (MovieCircle) -> Void = { _ in }
    var onShowtimes: () -> Void = {}

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    private var movie: Movie { viewModel.movie }
    private var isLargeText: Bool { dynamicTypeSize.isAccessibilitySize }
    private var isWide: Bool { horizontalSizeClass == .regular && !isLargeText }

    var body: some View {
        ScrollView {
            Group {
                if isWide {
                    twoColumns
                } else {
                    oneColumn
                }
            }
            .padding(EdgeInsets(top: 8, leading: 20, bottom: 32, trailing: 20))
        }
    }

    private var oneColumn: some View {
        VStack(alignment: .leading, spacing: 24) {
            let layout = isLargeText
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
                : AnyLayout(HStackLayout(alignment: .bottom, spacing: 18))
            layout {
                MoviePagePoster(movie: movie, width: 136)
                heading
            }
            buttons
            friendsBox
            standing
            about
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// For an unfolded iPhone Duo.
    private var twoColumns: some View {
        HStack(alignment: .top, spacing: 36) {
            VStack(alignment: .leading, spacing: 20) {
                MoviePagePoster(movie: movie, width: 220)
                standing
            }
            .frame(width: 280, alignment: .leading)
            VStack(alignment: .leading, spacing: 24) {
                heading
                buttons
                friendsBox
                about
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var heading: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(movie.title)
                .font(.title.bold())
                .accessibilityAddTraits(.isHeader)
            Group {
                if isWide {
                    Text(facts.map(\.shown).joined(separator: " · "))
                        .accessibilityLabel(facts.map(\.spoken).joined(separator: ", "))
                } else {
                    ForEach(facts, id: \.shown) { Text($0.shown).accessibilityLabel($0.spoken) }
                }
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
        }
    }

    /// The date, runtime and genres, without the ones TMDb doesn't have.
    private var facts: [(shown: String, spoken: String)] {
        let date = movie.releaseDate.map { _ in movie.formattedReleaseDate }
        let genres = viewModel.details?.genres.joined(separator: ", ")
        return [
            (date, date), (viewModel.details?.runtimeText, viewModel.details?.spokenRuntime), (genres, genres),
        ].compactMap { shown, spoken in
            guard let shown, let spoken, !shown.isEmpty else { return nil }
            return (shown, spoken)
        }
    }

    @ViewBuilder private var friendsBox: some View {
        // Still only the first of them (MOV-700).
        if let first = viewModel.friendCircles.first {
            MovieFriendsBox(
                friends: first.friends, circle: circles.first { $0.id == first.id }, hasPlan: hasPlan(first.id),
                isOpening: isOpeningPlan, onPlan: { onPlan(first) }
            )
        }
    }

    // MARK: - Buttons

    @ViewBuilder private var buttons: some View {
        let trailer = viewModel.details?.trailerUrl
        if viewModel.mainAction != nil || trailer != nil {
            // Side by side when both labels fit on one line.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 10) { buttonPair(trailer) }
                    .labelStyle(OneLineLabelStyle())
                // The words need the whole width.
                VStack(spacing: 10) { buttonPair(trailer) }
                    .labelStyle(.titleOnly)
            }
            .controlSize(.large)
            .buttonBorderShape(.capsule)
            .font(.headline)
        }
    }

    @ViewBuilder private func buttonPair(_ trailer: URL?) -> some View {
        mainButton
            .buttonStyle(.borderedProminent)
        if let trailer {
            Link(destination: trailer) {
                wideLabel("Trailer", systemImage: "play.fill")
            }
            .buttonStyle(.bordered)
            .tint(.accentColor)
            .accessibilityHint("Opens YouTube")
        }
    }

    @ViewBuilder private var mainButton: some View {
        switch viewModel.mainAction {
        case .showtimes:
            Button(action: onShowtimes) {
                wideLabel("Showtimes", systemImage: "ticket")
            }
        case .rateOnLetterboxd:
            Link(destination: movie.letterboxdURL) {
                wideLabel("Rate on Letterboxd", systemImage: "arrow.up.right")
            }
        case .addToList:
            listControl {
                wideLabel($0, systemImage: "plus")
            }
        case nil:
            EmptyView()
        }
    }

    private func wideLabel(_ title: String, systemImage: String) -> some View {
        Label(title, systemImage: systemImage)
            .frame(maxWidth: .infinity)
    }

    /// Adds to the only list at once, or offers the same picker as Search.
    @ViewBuilder private func listControl(@ViewBuilder label: (String) -> some View) -> some View {
        let lists = viewModel.editableLists ?? []
        let isSaving = !viewModel.savingListIds.isEmpty
        if let list = lists.first, lists.count == 1 {
            Button {
                setOnList(list, true)
            } label: {
                label(isSaving ? "Adding…" : "Add to \(list.name)")
            }
            .disabled(isSaving)
        } else if lists.count > 1 {
            Menu {
                listToggles(lists)
            } label: {
                label(isSaving ? "Saving…" : "Add to a List")
            }
            .menuStyle(.button)
        }
    }

    private func listToggles(_ lists: [WatchlistSummary]) -> some View {
        MovieListToggles(
            lists: lists,
            listIds: viewModel.listIds,
            savingIds: viewModel.savingListIds,
            onSetOnList: setOnList
        )
    }

    private func setOnList(_ list: WatchlistSummary, _ onList: Bool) {
        Task {
            if let message = await viewModel.setOnList(list, onList: onList) {
                AccessibilityNotification.Announcement(message).post()
            }
        }
    }

    // MARK: - Watched mark and lists

    @ViewBuilder private var standing: some View {
        if viewModel.isOnAList {
            MoviePageCard {
                if case .known(let watchedAt) = viewModel.watched {
                    watchedRow(watchedAt)
                    Divider()
                }
                listsRow
            }
        } else if viewModel.placements != nil, viewModel.mainAction == .showtimes,
                  viewModel.editableLists?.isEmpty == false {
            // Showtimes leads here, so adding needs a place of its own.
            MoviePageCard {
                listControl { title in
                    MoviePageRow(title: title) { Image(systemName: "plus") }
                }
            }
        }
    }

    private func watchedRow(_ watchedAt: String?) -> some View {
        let isWatched = watchedAt != nil
        let date = watchedAt.flatMap(Self.watchedDay)
        return Button {
            Task { await viewModel.setWatched(!isWatched) }
        } label: {
            MoviePageRow(title: isWatched ? "Watched" : "Mark as Watched", subtitle: date) {
                Image(systemName: isWatched ? "checkmark.circle.fill" : "circle")
                    .font(.title2)
                    .foregroundStyle(isWatched ? Color.green : .secondary)
            }
        }
        .disabled(viewModel.isSavingWatched)
        .accessibilityLabel(["Watched", date].compactMap { $0 }.joined(separator: ", "), isEnabled: isWatched)
        .accessibilityHint(isWatched ? "Marks the movie as not watched" : "")
        .accessibilityAddTraits(isWatched ? .isSelected : [])
    }

    @ViewBuilder private var listsRow: some View {
        let names = (viewModel.placements ?? []).map(\.name).joined(separator: ", ")
        if let lists = viewModel.editableLists, !lists.isEmpty {
            Menu {
                listToggles(lists)
            } label: {
                MoviePageRow(title: "On your lists", subtitle: names, stacksLargeText: true) {
                    Text(viewModel.savingListIds.isEmpty ? "Change" : "Saving…")
                        .foregroundStyle(Color.accentColor)
                }
            }
            .accessibilityLabel("On your lists: \(names)")
            .accessibilityHint("Changes which lists the movie is on")
        } else {
            MoviePageRow(title: "On your lists", subtitle: names) { EmptyView() }
                .accessibilityElement(children: .combine)
        }
    }

    /// The day a mark was made, where the person is: "Dec 23, 2026".
    static func watchedDay(_ timestamp: String) -> String? {
        let date = (try? Date(timestamp, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(timestamp, strategy: .iso8601))
        return date.map { Movie.formattedReleaseDate(WatchlistArrangement.day($0)) }
    }

    // MARK: - About the movie

    @ViewBuilder private var about: some View {
        let overview = movie.overview ?? ""
        if !overview.isEmpty || viewModel.details != nil {
            VStack(alignment: .leading, spacing: 8) {
                Text("Overview")
                    .font(.title3.bold())
                    .accessibilityAddTraits(.isHeader)
                Text(overview.isEmpty ? "No overview yet." : overview)
                    .foregroundStyle(overview.isEmpty ? .secondary : .primary)
            }
        }
        if viewModel.isLoading {
            ProgressView("Loading details…")
                .frame(maxWidth: .infinity)
        } else if viewModel.loadFailed {
            VStack(alignment: .leading, spacing: 4) {
                Text(["Couldn't load everything about this movie.", viewModel.tooManyLookupsText]
                    .compactMap { $0 }.joined(separator: " "))
                Button("Retry") {
                    Task { await viewModel.load() }
                }
                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
            }
        }
        if let details = viewModel.details {
            MoviePageCredits(cast: details.cast, directors: details.directors, isFullWidth: !isWide)
        }
        links
        // TMDb asks for this wording. The website's footer has it too.
        Text("This product uses the TMDb API but is not endorsed or certified by TMDb.")
            .font(.caption)
            .foregroundStyle(.secondary)
    }

    private var links: some View {
        MoviePageCard {
            linkRow("IMDb", movie.imdbURL(websiteURL: websiteURL))
            // Once watched, the main button goes there.
            if viewModel.mainAction != .rateOnLetterboxd {
                Divider()
                linkRow("Letterboxd", movie.letterboxdURL)
            }
        }
    }

    private func linkRow(_ title: String, _ destination: URL) -> some View {
        Link(destination: destination) {
            MoviePageRow(title: title) {
                Image(systemName: "arrow.up.right")
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityHint("Opens \(title)")
    }
}

/// Keeps a button at least as wide as its words.
private struct OneLineLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        Label(configuration)
            .labelStyle(.titleAndIcon)
            .lineLimit(1)
            .fixedSize()
    }
}
