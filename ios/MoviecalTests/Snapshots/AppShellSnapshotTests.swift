import SwiftUI
import XCTest
@testable import Moviecal

/// Snapshot coverage for the stable app-shell screens added in the
/// navigation-shell issue: the signed-out entry point and each of the
/// three signed-in tabs' placeholder/content states.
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
        let appleSignIn = AppleSignInViewModel(
            authStore: authStore,
            unsavedClient: MockUnsavedAuthClient(),
            makeAPIClient: { _ in self.makeAPIClient() }
        )
        let view = SignInView(authStore: authStore, appleSignIn: appleSignIn, links: siteLinks)
        assertSnapshot(of: view, named: "SignIn")
        assertSnapshot(of: view.environment(\.colorScheme, .dark), named: "SignIn-Dark")
        assertSnapshot(of: view.dynamicTypeSize(.accessibility3), named: "SignIn-LargeText")

        let viewModel = SignInViewModel(authStore: authStore)
        viewModel.email = "person@example.com"
        viewModel.password = "example-password"
        assertSnapshot(
            of: SignInView(
                authStore: authStore,
                appleSignIn: appleSignIn,
                links: siteLinks,
                viewModel: viewModel,
                isPasswordShown: true
            ),
            named: "SignIn-PasswordShown"
        )
    }

    func testNewAppleAccountSnapshots() {
        assertSnapshot(
            of: NavigationStack {
                NewAppleAccountQuestionView(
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
                ConnectAppleAccountView(
                    isWorking: false,
                    errorMessage: "Check your email and password and try again.",
                    onConnect: { _, _ in }
                )
            },
            named: "AppleAccount-Connect"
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
    ) -> SearchContentView {
        let result = MovieSearchResult(
            tmdbId: 603,
            title: "The Matrix",
            releaseDate: "1999-03-31",
            posterPath: nil,
            overview: "A hacker discovers the truth."
        )
        return SearchContentView(
            state: .loaded([result]),
            listsState: .loaded(lists),
            savedMovies: savedMovies,
            changeErrors: changeErrors,
            onRetry: {}
        )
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

        // Rendering happens synchronously before the view's `.task` runs, so
        // this captures the calendar section's idle/loading appearance
        // regardless of whether a request handler is registered.
        assertSnapshot(of: SettingsView(apiClient: makeAPIClient(), authStore: authStore, links: siteLinks), named: "Settings")
    }

    func testCalendarSubscriptionLoadingSnapshot() {
        assertSnapshot(
            of: Form { Section("Calendar Subscription") { CalendarSubscriptionSectionView(state: .loading, onRetry: {}) } },
            named: "CalendarSubscription-Loading"
        )
    }

    func testCalendarSubscriptionLoadedSnapshot() {
        let url = URL(string: "https://calendar.example.test/")!
        assertSnapshot(
            of: Form { Section("Calendar Subscription") { CalendarSubscriptionSectionView(state: .loaded(url), onRetry: {}) } },
            named: "CalendarSubscription-Loaded",
            size: CGSize(width: 390, height: 1100)
        )
    }

    func testCalendarSubscriptionLargeTextSnapshot() {
        let url = URL(string: "https://calendar.example.test/")!
        assertSnapshot(
            of: Form { Section("Calendar Subscription") { CalendarSubscriptionSectionView(state: .loaded(url), didCopyLink: true, onRetry: {}) } }
                .dynamicTypeSize(.accessibility3),
            named: "CalendarSubscription-LargeText"
        )
    }

    func testCalendarSubscriptionRotateConfirmationSnapshot() {
        let url = URL(string: "https://calendar.example.test/")!
        assertSnapshot(
            of: Form {
                Section("Calendar Subscription") {
                    CalendarSubscriptionSectionView(
                        state: .loaded(url),
                        isConfirmingRotation: true,
                        onRetry: {}
                    )
                }
            },
            named: "CalendarSubscription-RotateConfirm",
            size: CGSize(width: 390, height: 1100)
        )
    }

    func testCalendarSubscriptionRotatedSnapshot() {
        let url = URL(string: "https://calendar.example.test/rotated")!
        assertSnapshot(
            of: Form {
                Section("Calendar Subscription") {
                    CalendarSubscriptionSectionView(state: .loaded(url), onRetry: {})
                }
            },
            named: "CalendarSubscription-Rotated",
            size: CGSize(width: 390, height: 1100)
        )
    }

    func testCalendarSubscriptionErrorSnapshot() {
        assertSnapshot(
            of: Form {
                Section("Calendar Subscription") {
                    CalendarSubscriptionSectionView(state: .failed("Unable to load your calendar subscription link. Try again."), onRetry: {})
                }
            },
            named: "CalendarSubscription-Error"
        )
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
                    .navigationTitle("Watchlist")
            },
            named: "Watchlists-WithoutCounts"
        )
    }

    func testWatchlistsIndexSnapshot() {
        assertSnapshot(
            of: NavigationStack {
                index(sampleLists)
                    .navigationTitle("Watchlist")
            },
            named: "Watchlists-Index"
        )
    }

    func testWatchlistsIndexPersonalOnlySnapshot() {
        assertSnapshot(
            of: NavigationStack {
                index([sampleLists[0]])
                    .navigationTitle("Watchlist")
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
                    .navigationTitle("Watchlist")
            }
            .dynamicTypeSize(.accessibility3)
            .preferredColorScheme(.dark),
            named: "Watchlists-LargeText-Dark"
        )
    }

    private func sampleDetail(_ summary: WatchlistSummary, items: [WatchlistItem]) -> WatchlistDetailViewModel.LoadState {
        .loaded(WatchlistDetail(watchlist: summary, items: items))
    }

    private var sampleItem: WatchlistItem {
        WatchlistItem(
            id: "i1",
            addedAt: "2026-06-13T05:00:00.000Z",
            movie: Movie(id: 42, tmdbId: 603, title: "The Matrix", releaseDate: "1999-03-31", posterPath: nil, overview: nil)
        )
    }

    func testSharedDetailOwnerSnapshot() {
        assertSnapshot(
            of: NavigationStack {
                WatchlistDetailContentView(state: sampleDetail(sampleLists[1], items: [sampleItem]), websiteURL: websiteURL, onRetry: {})
                    .navigationTitle("Movie Night")
                    .navigationBarTitleDisplayMode(.inline)
            },
            named: "WatchlistDetail-Owner"
        )
    }

    func testSharedDetailEditorSnapshot() {
        assertSnapshot(
            of: NavigationStack {
                WatchlistDetailContentView(state: sampleDetail(sampleLists[2], items: [sampleItem]), websiteURL: websiteURL, onRetry: {})
                    .navigationTitle("Family Picks")
                    .navigationBarTitleDisplayMode(.inline)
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

    /// The owner's More menu holds Invite People, Members and Delete List,
    /// and an editor's holds Leave List.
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
            of: WatchlistDetailContentView(state: sampleDetail(sampleLists[2], items: []), websiteURL: websiteURL, onRetry: {}),
            named: "WatchlistDetail-Empty"
        )
    }

    func testSharedDetailErrorSnapshot() {
        assertSnapshot(
            of: WatchlistDetailContentView(state: .failed("Unable to load this watchlist. Pull to refresh to try again."), websiteURL: websiteURL, onRetry: {}),
            named: "WatchlistDetail-Error"
        )
    }

    func testSharedDetailUnavailableSnapshot() {
        assertSnapshot(
            of: WatchlistDetailContentView(state: .unavailable, websiteURL: websiteURL, onRetry: {}),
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
                    imdbId: "tt0133093"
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
            WatchlistDetailContentView(state: sampleDetail(sampleLists[0], items: items), websiteURL: websiteURL, onRetry: {})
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
                movie: Movie(id: index, tmdbId: index, title: "Movie \(index)", releaseDate: "1999-03-31", posterPath: nil, overview: nil)
            )
        }
        assertSnapshot(of: personalList(items), named: "Watchlist-LongList")
    }

    func testWatchlistSortAndFilterSnapshots() {
        func movie(_ id: String, _ title: String, _ releaseDate: String?) -> WatchlistItem {
            WatchlistItem(
                id: id,
                addedAt: "2026-06-13T05:00:00.000Z",
                movie: Movie(id: 1, tmdbId: 1, title: title, releaseDate: releaseDate, posterPath: nil, overview: nil)
            )
        }
        let items = [
            movie("i1", "The Matrix", "1999-03-31"),
            movie("i2", "Untitled Sequel", nil),
            movie("i3", "Next Week", "2026-06-27"),
        ]
        func list(_ items: [WatchlistItem], _ arrangement: WatchlistArrangement) -> some View {
            NavigationStack {
                WatchlistDetailContentView(
                    state: sampleDetail(sampleLists[0], items: items),
                    websiteURL: websiteURL,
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
                    websiteURL: websiteURL,
                    onRetry: {},
                    show: show,
                    recentChanges: recent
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

    private var websiteURL: URL { URL(string: "https://api.moviecal.test")! }
}

private struct SnapshotStubTokenProvider: AuthTokenProviding {
    func currentAccessToken() async throws -> String {
        "test-access-token"
    }
}
