import SwiftUI
import XCTest
@testable import Moviecal

/// The page the app opens on, with each `launch()` standing for a new start.
@MainActor
final class OpeningPageSettingTests: XCTestCase {
    private let suite = "OpeningPageSettingTests"
    private let account = UUID()
    private var defaults: UserDefaults!
    private var navigator: AppNavigator!
    /// The lists the server has, or nil when it can't be reached.
    private var served: [WatchlistSummary]?

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        served = [list("p", "Personal", .personal), list("s", "Horror")]
        MockURLProtocol.requestHandler = { [unowned self] request in
            guard let served else { throw URLError(.notConnectedToInternet) }
            let lists = served.map {
                """
                {"id":"\($0.id)","kind":"\($0.kind.rawValue)","name":"\($0.name)","ownerUserId":"u",\
                "role":"owner","canEdit":true}
                """
            }
            let body = #"{"watchlists":[\#(lists.joined(separator: ","))],"page":{"limit":50,"nextCursor":null}}"#
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
        }
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        defaults.removePersistentDomain(forName: suite)
    }

    private func list(_ id: String, _ name: String, _ kind: WatchlistSummary.Kind = .shared) -> WatchlistSummary {
        WatchlistSummary(id: id, kind: kind, name: name, ownerUserId: "u", role: .owner, canEdit: true)
    }

    private func newSetting() -> OpeningPageSetting {
        navigator = AppNavigator()
        return OpeningPageSetting(
            navigator: navigator,
            apiClient: APIClient(
                environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
                tokenProvider: FixedAuthTokenProvider(accessToken: "token"),
                session: MockURLProtocol.makeSession()
            ),
            defaults: defaults
        )
    }

    private func launch(as id: UUID? = nil) -> OpeningPageSetting {
        let setting = newSetting()
        setting.accountChanged(to: id ?? account)
        return setting
    }

    private func assertShows(_ tab: AppNavigator.Tab, _ list: WatchlistSummary? = nil, line: UInt = #line) {
        XCTAssertEqual(navigator.tab, tab, line: line)
        XCTAssertEqual(navigator.watchlistPath, NavigationPath(list.map { [$0] } ?? []), line: line)
    }

    func testOpensOnWatchlistsUntilAnotherPageIsChosen() {
        XCTAssertEqual(launch().page, .watchlists)
        assertShows(.watchlist)
    }

    func testEachChoiceHoldsAtTheNextLaunch() {
        launch().choose(.search)
        assertShows(.watchlist)
        XCTAssertEqual(launch().page, .search)
        assertShows(.search)

        launch().choose(.friends)
        XCTAssertEqual(launch().page, .friends)
        assertShows(.friends)

        launch().choose(.list(list("s", "Horror")))
        XCTAssertEqual(launch().page, .list(list("s", "Horror")))
        assertShows(.watchlist, list("s", "Horror"))

        launch().choose(.watchlists)
        XCTAssertEqual(launch().page, .watchlists)
        assertShows(.watchlist)
    }

    func testALostListFallsBackToWatchlistsForGood() async {
        launch().choose(.list(list("gone", "Old")))
        let setting = launch()
        assertShows(.watchlist, list("gone", "Old"))

        await setting.check()

        XCTAssertEqual(setting.page, .watchlists)
        assertShows(.watchlist)
        XCTAssertEqual(launch().page, .watchlists)
    }

    func testLosingTheListLeavesAnotherPageAlone() async {
        launch().choose(.list(list("gone", "Old")))
        let setting = launch()
        navigator.open(list("s", "Horror"))

        await setting.check()

        XCTAssertEqual(setting.page, .watchlists)
        assertShows(.watchlist, list("s", "Horror"))
    }

    func testARenamedListStaysChosenUnderItsNewName() async {
        launch().choose(.list(list("s", "Scary")))
        let setting = launch()

        await setting.check()

        XCTAssertEqual(setting.page, .list(list("s", "Horror")))
        assertShows(.watchlist, list("s", "Scary"))
        XCTAssertEqual(launch().page, .list(list("s", "Horror")))
    }

    func testOfflineOpensTheListAndKeepsTheChoice() async {
        served = nil
        launch().choose(.list(list("s", "Horror")))
        let setting = launch()

        let lists = await setting.check()

        XCTAssertNil(lists)
        XCTAssertEqual(setting.page, .list(list("s", "Horror")))
        assertShows(.watchlist, list("s", "Horror"))
    }

    func testAnotherAccountStartsOnWatchlists() {
        let setting = launch()
        setting.choose(.search)
        navigator.search(for: "Dune")

        setting.accountChanged(to: nil)
        setting.accountChanged(to: UUID())

        XCTAssertEqual(setting.page, .watchlists)
        assertShows(.watchlist)
        XCTAssertNil(navigator.searchTerm)

        setting.accountChanged(to: account)
        XCTAssertEqual(setting.page, .search, "The first account's choice still counts for it")
        assertShows(.search)
    }

    func testARefreshedSessionMovesNothing() {
        launch().choose(.search)
        let setting = launch()
        navigator.tab = .watchlist
        navigator.isShowingSettings = true

        setting.accountChanged(to: account)

        XCTAssertEqual(navigator.tab, .watchlist)
        XCTAssertTrue(navigator.isShowingSettings)
    }

    func testADeletedAccountLeavesNothingBehind() {
        let setting = launch()
        setting.choose(.search)
        setting.forget()

        XCTAssertNil(defaults.data(forKey: "opening-page"))
        XCTAssertEqual(launch().page, .watchlists)
    }

    func testWhatSiriOpensWinsBeforeAndAfterTheAppStarts() {
        launch().choose(.friends)

        let setting = newSetting()
        navigator.open(list("s", "Horror"))
        setting.accountChanged(to: account)
        assertShows(.watchlist, list("s", "Horror"))

        launch().choose(.list(list("p", "Personal", .personal)))
        _ = launch()
        navigator.search(for: "Dune")
        XCTAssertEqual(navigator.tab, .search)
    }
}
