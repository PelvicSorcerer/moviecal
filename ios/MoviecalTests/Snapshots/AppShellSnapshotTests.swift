import SwiftUI
import XCTest
@testable import Moviecal

/// Snapshot coverage for the stable app-shell screens added in the
/// navigation-shell issue: the signed-out entry point and each of the
/// signed-in tabs' and Settings' content states.
@MainActor
final class AppShellSnapshotTests: XCTestCase {
    /// Resolves in milliseconds on an idle machine. The deadline only bounds a
    /// hang: on an overloaded CI runner one second was not enough, and the
    /// signed-out screen was compared with the signed-in reference (MOV-562).
    private func waitForSignedIn(
        _ authStore: AuthStore,
        email: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) async {
        let deadline = Date().addingTimeInterval(30)
        while authStore.state != .signedIn(email: email) && Date() < deadline {
            await Task.yield()
        }
        XCTAssertEqual(authStore.state, .signedIn(email: email), file: file, line: line)
    }

    func testSignInSnapshot() {
        let authStore = AuthStore(authClient: MockSupabaseAuthClient())
        let socialSignIn = SocialSignInViewModel(
            authStore: authStore,
            unsavedClient: MockUnsavedAuthClient(),
            requestGoogle: { _ in nil },
            makeAPIClient: { _ in self.makeAPIClient() }
        )
        let view = SignInView(authStore: authStore, socialSignIn: socialSignIn, links: siteLinks)
        assertSnapshot(of: view, named: "SignIn")
        assertSnapshot(of: view.environment(\.colorScheme, .dark), named: "SignIn-Dark")
        assertSnapshot(of: view.dynamicTypeSize(.accessibility3), named: "SignIn-LargeText")

        let joinList = FakeInviteServer.makeViewModel()
        XCTAssertTrue(joinList.open(URL(string: FakeInviteServer.link)!, isSignedIn: false))
        assertSnapshot(of: view.environment(joinList), named: "SignIn-InviteWaiting")

        let viewModel = SignInViewModel(authStore: authStore)
        viewModel.email = "person@example.com"
        viewModel.password = "example-password"
        assertSnapshot(
            of: SignInView(
                authStore: authStore,
                socialSignIn: socialSignIn,
                links: siteLinks,
                viewModel: viewModel,
                isPasswordShown: true
            ),
            named: "SignIn-PasswordShown"
        )
    }

    func testNewSocialAccountSnapshots() {
        assertSnapshot(
            of: NavigationStack {
                NewSocialAccountQuestionView(
                    provider: .apple,
                    isWorking: false,
                    errorMessage: nil,
                    onCreate: {},
                    connectForm: { EmptyView() }
                )
            },
            named: "AppleAccount-Question"
        )
        assertSnapshot(
            of: NavigationStack {
                ConnectSocialAccountView(
                    provider: .google,
                    isWorking: false,
                    errorMessage: "Check your email and password and try again.",
                    onConnect: { _, _ in }
                )
            },
            named: "GoogleAccount-Connect"
        )
    }

    func testSearchIdleSnapshot() {
        assertSnapshot(of: SearchContentView(state: .idle, onRetry: {}), named: "Search-Idle")
    }

    func testSearchNoResultsSnapshot() {
        assertSnapshot(of: SearchContentView(state: .noResults, onRetry: {}), named: "Search-NoResults")
    }

    private func searchResults(
        lists: [WatchlistSummary],
        savedMovies: [Int: [String: String]] = [:],
        changeErrors: [Int: String] = [:]
    ) -> some View {
        let result = MovieSearchResult(
            tmdbId: 603,
            title: "The Matrix",
            releaseDate: "1999-03-31",
            posterPath: nil,
            overview: "A hacker discovers the truth."
        )
        let content = SearchContentView(
            state: .loaded([result]),
            listsState: .loaded(lists),
            savedMovies: savedMovies,
            changeErrors: changeErrors,
            onRetry: {}
        )
        // The rows open a page, so they are dimmed outside a stack.
        return NavigationStack { content.toolbar(.hidden, for: .navigationBar) }
    }

    private var searchLists: [WatchlistSummary] {
        [
            WatchlistSummary(
                id: "personal", kind: .personal, name: "My Watchlist",
                ownerUserId: "user-1", role: .owner, canEdit: true
            ),
            WatchlistSummary(
                id: "shared", kind: .shared, name: "Movie Night",
                ownerUserId: "user-2", role: .editor, canEdit: true
            )
        ]
    }

    func testSearchWithResultsSnapshot() {
        assertSnapshot(of: searchResults(lists: [searchLists[0]]), named: "Search-WithResults")
    }

    func testSearchWithResultsAddedSnapshot() {
        assertSnapshot(
            of: searchResults(lists: searchLists, savedMovies: [603: ["personal": "a", "shared": "b"]]),
            named: "Search-WithResults-Added"
        )
    }

    func testSearchWithResultsLostListSnapshot() {
        assertSnapshot(
            of: searchResults(
                lists: [searchLists[0]],
                changeErrors: [603: "Movie Night is no longer available to you."]
            ),
            named: "Search-WithResults-LostList"
        )
    }

    func testSearchFailedSnapshot() {
        assertSnapshot(
            of: SearchContentView(state: .failed("Unable to search movies. Try again."), onRetry: {}),
            named: "Search-Failed"
        )
    }

    private var siteLinks: SiteLinks {
        SiteLinks(environment: APIEnvironment(baseURL: URL(string: "https://moviecal.test")!))
    }

    private func makeAPIClient() -> APIClient {
        APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: SnapshotStubTokenProvider(),
            session: MockURLProtocol.makeSession()
        )
    }

    func testSettingsSnapshotWhenSignedIn() async {
        let mockClient = MockSupabaseAuthClient()
        let authStore = AuthStore(authClient: mockClient)
        mockClient.emit(.initialSession, session: MockSupabaseAuthClient.makeSession(email: "person@example.com"))
        await waitForSignedIn(authStore, email: "person@example.com")

        let suite = "AppShellSnapshotTests.settings"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        let openingPage = OpeningPageSetting(
            navigator: AppNavigator(), apiClient: makeAPIClient(), defaults: defaults
        )
        assertSnapshot(
            of: SettingsView(apiClient: makeAPIClient(), authStore: authStore, links: siteLinks)
                .environment(openingPage),
            named: "Settings"
        )
    }

    /// Made-up link: the real one is a secret.
    private func calendarPage(
        _ state: CalendarSubscriptionViewModel.LoadState,
        rotationErrorMessage: String? = nil,
        didCopyLink: Bool = false,
        appleCalendarFailed: Bool = false
    ) -> some View {
        NavigationStack {
            CalendarSubscriptionContentView(
                state: state,
                rotationErrorMessage: rotationErrorMessage,
                didCopyLink: didCopyLink,
                appleCalendarFailed: appleCalendarFailed
            )
        }
    }

    private var madeUpCalendar: CalendarSubscriptionViewModel.LoadState {
        .loaded(URL(string: "https://calendar.example.test/")!)
    }

    func testCalendarSubscriptionLoadingSnapshot() {
        assertSnapshot(of: calendarPage(.loading), named: "CalendarSubscription-Loading")
    }

    func testCalendarSubscriptionLoadedSnapshot() {
        assertSnapshot(of: calendarPage(madeUpCalendar), named: "CalendarSubscription-Loaded")
    }

    func testCalendarSubscriptionLargeTextSnapshot() {
        assertSnapshot(
            of: calendarPage(madeUpCalendar, didCopyLink: true).dynamicTypeSize(.accessibility3),
            named: "CalendarSubscription-LargeText",
            size: CGSize(width: 390, height: 1900)
        )
    }

    func testCalendarSubscriptionActionErrorsSnapshot() {
        assertSnapshot(
            of: calendarPage(
                madeUpCalendar,
                rotationErrorMessage: "Unable to reset your calendar link. Try again.",
                appleCalendarFailed: true
            ),
            named: "CalendarSubscription-ActionErrors"
        )
    }

    func testCalendarSubscriptionErrorSnapshot() {
        assertSnapshot(
            of: calendarPage(.failed("Unable to load your calendar subscription link. Try again.")),
            named: "CalendarSubscription-Error"
        )
    }

    func testCalendarAppStepsSnapshots() {
        for app in OtherCalendarApp.allCases {
            assertSnapshot(
                of: NavigationStack { CalendarAppStepsView(app: app, didCopyLink: false, onCopyLink: {}) },
                named: "CalendarSteps-\(app.rawValue)"
            )
        }
    }

    private var sampleLists: [WatchlistSummary] {
        [
            WatchlistSummary(id: "p1", kind: .personal, name: "Watchlist", ownerUserId: "u1", role: .owner, canEdit: true),
            WatchlistSummary(id: "s1", kind: .shared, name: "Movie Night", ownerUserId: "u1", role: .owner, canEdit: true),
            WatchlistSummary(id: "s2", kind: .shared, name: "Family Picks", ownerUserId: "u2", role: .editor, canEdit: true),
        ]
    }

    private var sampleOverviews: [String: WatchlistOverview] {
        [
            "p1": WatchlistOverview(
                movieCount: 3,
                toWatchCount: 2,
                upcomingReleases: [.init(releaseDate: "2026-12-31", title: "A Movie With a Rather Long Title")]
            ),
            "s1": WatchlistOverview(movieCount: 0, toWatchCount: 0, upcomingReleases: []),
            "s2": WatchlistOverview(movieCount: 2, toWatchCount: 0, upcomingReleases: []),
        ]
    }

    private func index(_ lists: [WatchlistSummary]) -> WatchlistsContentView {
        WatchlistsContentView(state: .loaded(lists), overviews: sampleOverviews, today: "2026-12-25", onRetry: {})
    }

    func testWatchlistsIndexWithoutCountsSnapshot() {
        assertSnapshot(
            of: NavigationStack {
                WatchlistsContentView(state: .loaded(sampleLists), onRetry: {})
                    .mainTabTitle("Watchlists")
            },
            named: "Watchlists-WithoutCounts"
        )
    }

    func testWatchlistsIndexSnapshot() {
        assertSnapshot(
            of: NavigationStack {
                index(sampleLists)
                    .mainTabTitle("Watchlists")
            },
            named: "Watchlists-Index"
        )
    }

    /// The title with the + menu and the account button, which have to fit beside it.
    func testMainTabHeaderSnapshots() {
        let watchlists = NavigationStack {
            index(sampleLists)
                .mainTabTitle("Watchlists")
                .toolbar {
                    AddListMenu(onCreate: {}, onImport: {}, onJoin: {})
                    AccountButton()
                }
        }
        assertSnapshot(of: watchlists, named: "Header-Watchlists")
        assertSnapshot(of: watchlists.dynamicTypeSize(.accessibility3), named: "Header-Watchlists-LargeText")
        assertSnapshot(
            of: SearchView(apiClient: makeAPIClient(), path: .constant([]), term: .constant(nil)),
            named: "Header-Search"
        )
    }

    func testWatchlistsIndexPersonalOnlySnapshot() {
        assertSnapshot(
            of: NavigationStack {
                index([sampleLists[0]])
                    .mainTabTitle("Watchlists")
            },
            named: "Watchlists-PersonalOnly"
        )
    }

    func testWatchlistsIndexEmptySnapshot() {
        assertSnapshot(of: WatchlistsContentView(state: .loaded([]), onRetry: {}), named: "Watchlists-Empty")
    }

    func testWatchlistsIndexErrorSnapshot() {
        assertSnapshot(
            of: WatchlistsContentView(state: .failed("Unable to load your watchlists. Pull to refresh to try again."), onRetry: {}),
            named: "Watchlists-Error"
        )
    }

    func testWatchlistsIndexLargeTextDarkSnapshot() {
        assertSnapshot(
            of: NavigationStack {
                index(sampleLists)
                    .mainTabTitle("Watchlists")
            }
            .dynamicTypeSize(.accessibility3)
            .preferredColorScheme(.dark),
            named: "Watchlists-LargeText-Dark"
        )
    }

    private func sampleDetail(_ summary: WatchlistSummary, items: [WatchlistItem]) -> WatchlistDetailViewModel.LoadState {
        .loaded(WatchlistDetail(watchlist: summary, items: items))
    }

    /// The Matrix's release date, so that lists opened in their default order,
    /// soonest first, still show it.
    private let matrixDay = "1999-03-31"

    private var sampleItem: WatchlistItem {
        WatchlistItem(
            id: "i1",
            addedAt: "2026-06-13T05:00:00.000Z",
            movie: Movie(
                id: 42, tmdbId: 603, title: "The Matrix", releaseDate: "1999-03-31", posterPath: nil, overview: nil,
                showtimesDates: ShowtimesFixtures.dates("1999-03-31")
            )
        )
    }

    func testSharedDetailOwnerSnapshot() {
        assertSnapshot(
            of: NavigationStack {
                WatchlistDetailContentView(state: sampleDetail(sampleLists[1], items: [sampleItem]), onRetry: {}, today: matrixDay)
                    .navigationTitle("Movie Night")
                    .navigationBarTitleDisplayMode(.inline)
                    .listSubtitle(sampleLists[1])
            },
            named: "WatchlistDetail-Owner"
        )
    }

    func testSharedDetailEditorSnapshot() {
        assertSnapshot(
            of: NavigationStack {
                WatchlistDetailContentView(
                    state: sampleDetail(sampleLists[2], items: [sampleItem]), onRetry: {}, tonight: .offer, today: matrixDay
                )
                .navigationTitle("Family Picks")
                .navigationBarTitleDisplayMode(.inline)
                .listSubtitle(sampleLists[2])
            },
            named: "WatchlistDetail-Editor"
        )
    }

    private func screen(
        _ summary: WatchlistSummary, isConfirmingDelete: Bool = false, isConfirmingLeave: Bool = false
    ) -> some View {
        NavigationStack {
            WatchlistDetailScreen(
                summary: summary,
                apiClient: makeAPIClient(),
                isConfirmingDelete: isConfirmingDelete,
                isConfirmingLeave: isConfirmingLeave,
                onListChanged: { XCTFail("Nothing was changed") }
            )
        }
    }

    /// The owner's More menu holds Rename, Invite People, Members and Delete List,
    /// and an editor's holds Rename and Leave List.
    func testListToolbarSnapshots() {
        assertSnapshot(of: screen(sampleLists[1]), named: "WatchlistToolbar-Owner")
        assertSnapshot(of: screen(sampleLists[2]), named: "WatchlistToolbar-Editor")
    }

    /// Asking changes nothing: no request to delete is sent, and Cancel is there.
    func testDeleteListAsksFirst() async throws {
        try await assertAsksFirst(
            screen(sampleLists[1], isConfirmingDelete: true),
            title: "Permanently Delete “Movie Night”?",
            message: WatchlistSummary.deletionConsequences(name: "Movie Night"),
            action: "Delete List"
        )
    }

    func testLeaveListAsksFirst() async throws {
        try await assertAsksFirst(
            screen(sampleLists[2], isConfirmingLeave: true),
            title: "Leave “Family Picks”?",
            message: "You lose access to its movies right away and they leave your calendar. "
                + "You can rejoin only with an invite link.",
            action: "Leave List"
        )
    }

    private func assertAsksFirst(
        _ screen: some View, title: String, message: String, action: String
    ) async throws {
        var deletes = 0
        MockURLProtocol.requestHandler = { request in
            if request.httpMethod == "DELETE" { deletes += 1 }
            throw URLError(.notConnectedToInternet)
        }
        defer { MockURLProtocol.requestHandler = nil }
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: screen)
        window.makeKeyAndVisible()
        defer { window.isHidden = true }

        func presented(_ controller: UIViewController?) -> UIAlertController? {
            guard let controller else { return nil }
            if let alert = controller as? UIAlertController { return alert }
            return presented(controller.presentedViewController)
                ?? controller.children.lazy.compactMap { presented($0) }.first
        }
        let deadline = Date().addingTimeInterval(30)
        while presented(window.rootViewController) == nil && Date() < deadline {
            try await Task.sleep(for: .milliseconds(50))
        }

        let alert = try XCTUnwrap(presented(window.rootViewController))
        XCTAssertEqual(alert.title, title)
        XCTAssertEqual(alert.message, message)
        XCTAssertEqual(Set(alert.actions.map(\.title)), [action, "Cancel"])
        XCTAssertEqual(alert.actions.first { $0.title == action }?.style, .destructive)
        XCTAssertEqual(alert.actions.first { $0.title == "Cancel" }?.style, .cancel)
        XCTAssertEqual(deletes, 0)
    }

    func testSharedDetailEmptySnapshot() {
        assertSnapshot(
            of: NavigationStack {
                WatchlistDetailContentView(state: sampleDetail(sampleLists[2], items: []), onRetry: {})
                    .navigationTitle("Family Picks")
                    .navigationBarTitleDisplayMode(.inline)
                    .listSubtitle(sampleLists[2])
            },
            named: "WatchlistDetail-Empty"
        )
    }

    func testSharedDetailErrorSnapshot() {
        assertSnapshot(
            of: WatchlistDetailContentView(state: .failed("Unable to load this watchlist. Pull to refresh to try again."), onRetry: {}),
            named: "WatchlistDetail-Error"
        )
    }

    func testSharedDetailUnavailableSnapshot() {
        assertSnapshot(
            of: WatchlistDetailContentView(state: .unavailable, onRetry: {}),
            named: "WatchlistDetail-Unavailable"
        )
    }

    private var personalItems: [WatchlistItem] {
        [
            WatchlistItem(
                id: "i1",
                addedAt: "2026-06-13T05:00:00.000Z",
                movie: Movie(
                    id: 42,
                    tmdbId: 603,
                    title: "The Matrix",
                    releaseDate: "1999-03-31",
                    posterPath: nil,
                    overview: "A hacker learns that the world he lives in is a simulation, and joins the people fighting the machines that run it.",
                    imdbId: "tt0133093",
                    showtimesDates: ShowtimesFixtures.dates("1999-03-31")
                )
            ),
            WatchlistItem(
                id: "i2",
                addedAt: "2026-06-12T05:00:00.000Z",
                movie: Movie(id: 43, tmdbId: 604, title: "Untitled Sequel", releaseDate: nil, posterPath: nil, overview: nil)
            ),
        ]
    }

    private func personalList(_ items: [WatchlistItem]) -> some View {
        NavigationStack {
            WatchlistDetailContentView(state: sampleDetail(sampleLists[0], items: items), onRetry: {}, today: matrixDay)
                .navigationTitle("My Watchlist")
                .navigationBarTitleDisplayMode(.inline)
        }
    }

    func testWatchlistEmptySnapshot() {
        assertSnapshot(of: personalList([]), named: "Watchlist-Empty")
    }

    func testWatchlistWithItemsSnapshot() {
        assertSnapshot(of: personalList(personalItems), named: "Watchlist-WithItems")
    }

    func testWatchlistLargeTextSnapshot() {
        assertSnapshot(of: personalList(personalItems).dynamicTypeSize(.accessibility3), named: "Watchlist-LargeText")
    }

    func testWatchlistLongListSnapshot() {
        let items = (1...30).map { index in
            WatchlistItem(
                id: "i\(index)",
                addedAt: "2026-06-13T05:00:00.000Z",
                movie: Movie(
                    id: index, tmdbId: index, title: "Movie \(index)", releaseDate: "1999-03-31", posterPath: nil,
                    overview: nil, showtimesDates: ShowtimesFixtures.dates("1999-03-31")
                )
            )
        }
        assertSnapshot(of: personalList(items), named: "Watchlist-LongList")
    }

    func testWatchlistSortAndFilterSnapshots() {
        func movie(
            _ id: String, _ title: String, _ releaseDate: String?, near: NearHome.Status? = nil
        ) -> WatchlistItem {
            WatchlistItem(
                id: id,
                addedAt: "2026-06-13T05:00:00.000Z",
                movie: Movie(id: 1, tmdbId: 1, title: title, releaseDate: releaseDate, posterPath: nil, overview: nil,
                             showtimesDates: ShowtimesFixtures.dates(releaseDate),
                             theaterStatus: near == nil
                                 ? ShowtimesFixtures.status(releaseDate, today: "2026-06-20") : .playing,
                             nearHome: near.map { NearHome(status: $0, checkedOn: "2026-06-19") })
            )
        }
        let items = [
            movie("i1", "The Matrix", "1999-03-31"),
            movie("i2", "Untitled Sequel", nil),
            movie("i3", "Next Week", "2026-06-27"),
            movie("i4", "Last Winter", "2026-01-16"),
        ]
        func list(_ items: [WatchlistItem], _ arrangement: WatchlistArrangement) -> some View {
            NavigationStack {
                WatchlistDetailContentView(
                    state: sampleDetail(sampleLists[0], items: items),
                   
                    onRetry: {},
                    arrangement: arrangement,
                    today: "2026-06-20"
                )
                .navigationTitle("My Watchlist")
                .navigationBarTitleDisplayMode(.inline)
            }
        }
        let soonest = WatchlistArrangement(sort: .releaseSoonest)
        assertSnapshot(of: list(items, soonest), named: "Watchlist-SoonestFirst")
        assertSnapshot(of: list([items[0]], soonest), named: "Watchlist-AllLeftTheaters")
        let elsewhere = [
            movie("i5", "Scrooged", "1988-11-22", near: .no),
            movie("i6", "The Holdovers", "2023-10-27", near: .no),
        ]
        let nearby = movie("i7", "Playing Nearby", "2026-06-12", near: .yes)
        assertSnapshot(of: list(items + elsewhere + [nearby], soonest), named: "Watchlist-NotFoundNearby")
        assertSnapshot(
            of: list(elsewhere, WatchlistArrangement(filter: .released)), named: "Watchlist-OnlyNotFoundNearby"
        )
        assertSnapshot(of: list([items[0]], WatchlistArrangement(filter: .upcoming)), named: "Watchlist-FilterEmpty")
        assertSnapshot(
            of: list([items[0]], WatchlistArrangement(filter: .upcoming)).dynamicTypeSize(.accessibility3),
            named: "Watchlist-FilterEmpty-LargeText"
        )
    }

    func testWatchlistWatchedSnapshots() {
        var items = personalItems
        items[0].watchedAt = "2026-06-20T00:00:00.000Z"
        func list(_ items: [WatchlistItem], _ show: WatchlistShow, recent: [String: WatchedChange] = [:]) -> some View {
            NavigationStack {
                WatchlistDetailContentView(
                    state: sampleDetail(sampleLists[0], items: items),
                   
                    onRetry: {},
                    show: show,
                    recentChanges: recent,
                    today: matrixDay
                )
                .navigationTitle("My Watchlist")
                .navigationBarTitleDisplayMode(.inline)
            }
        }
        assertSnapshot(of: list(items, .watched), named: "Watchlist-Watched")
        assertSnapshot(of: list(personalItems, .watched), named: "Watchlist-WatchedEmpty")
        assertSnapshot(
            of: list(items, .toWatch, recent: ["i1": WatchedChange(watched: true, watchedAt: "2026-06-20T00:00:00.000Z")]),
            named: "Watchlist-JustWatched"
        )
    }
}

private struct SnapshotStubTokenProvider: AuthTokenProviding {
    func currentAccessToken() async throws -> String {
        "test-access-token"
    }
}
