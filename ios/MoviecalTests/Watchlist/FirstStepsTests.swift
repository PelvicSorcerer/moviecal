import SwiftUI
import XCTest
@testable import Moviecal

/// When the welcome and the calendar tip show, and that they end for good. Each
/// `launch()` stands for a new start of the app.
@MainActor
final class FirstStepsTests: XCTestCase {
    private let suite = "FirstStepsTests"
    private let account = UUID()
    private let today = "2026-12-26"
    private let now = Date(timeIntervalSince1970: 1_798_300_000)
    private var defaults: UserDefaults!

    private let personal = WatchlistSummary(
        id: "p", kind: .personal, name: "Personal", ownerUserId: "u", role: .owner, canEdit: true
    )
    private let shared = WatchlistSummary(
        id: "s", kind: .shared, name: "Horror", ownerUserId: "o", role: .editor, canEdit: true
    )
    private let empty = WatchlistOverview(movieCount: 0, toWatchCount: 0, upcomingReleases: [])
    private let watchedOnly = WatchlistOverview(movieCount: 1, toWatchCount: 0, upcomingReleases: [])

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        defaults.removePersistentDomain(forName: suite)
    }

    private func upcoming(_ date: String) -> WatchlistOverview {
        WatchlistOverview(movieCount: 1, toWatchCount: 1, upcomingReleases: [.init(releaseDate: date, title: "Dune")])
    }

    private func launch(as id: UUID? = nil, age: TimeInterval = 60) -> FirstSteps {
        let steps = FirstSteps(defaults: defaults)
        steps.accountChanged(to: id ?? account, createdAt: now.addingTimeInterval(-age))
        return steps
    }

    private func step(
        _ steps: FirstSteps, _ lists: [WatchlistSummary], _ overviews: [String: WatchlistOverview]
    ) -> FirstSteps.Step? {
        steps.step(for: lists, overviews: overviews, today: today, now: now)
    }

    // MARK: - Welcome

    func testWelcomesAnAccountWithNothingYet() {
        XCTAssertEqual(step(launch(), [personal], ["p": empty]), .welcome)
        XCTAssertEqual(step(launch(age: 90 * 86_400), [personal], ["p": empty]), .welcome)
    }

    func testNoWelcomeUntilListsAndCountsAreKnown() {
        XCTAssertNil(step(launch(), [], [:]))
        XCTAssertNil(step(launch(), [personal], [:]))
        XCTAssertNil(step(FirstSteps(defaults: defaults), [personal], ["p": empty]))
    }

    func testNoWelcomeWithAMovieOrASecondList() {
        XCTAssertNil(step(launch(), [personal], ["p": watchedOnly]))
        XCTAssertNil(step(launch(), [personal, shared], ["p": empty, "s": empty]))
        XCTAssertNil(step(launch(), [shared], ["s": empty]))
    }

    func testAMovieEndsTheWelcomeForGood() {
        let steps = launch()
        steps.loaded([personal], overviews: ["p": watchedOnly], for: account)

        XCTAssertNil(step(steps, [personal], ["p": empty]))
        XCTAssertNil(step(launch(), [personal], ["p": empty]))
    }

    func testASecondListEndsTheWelcomeEvenWithoutCounts() {
        let steps = launch()
        steps.loaded([personal, shared], overviews: [:], for: account)

        XCTAssertNil(step(launch(), [personal], ["p": empty]))
    }

    func testAnEmptyOrFailedLoadKeepsTheWelcome() {
        let steps = launch()
        steps.loaded([personal], overviews: ["p": empty], for: account)
        steps.loaded([personal], overviews: [:], for: account)
        steps.loaded([], overviews: [:], for: account)

        XCTAssertEqual(step(steps, [personal], ["p": empty]), .welcome)
    }

    // MARK: - Calendar tip

    func testOffersTheCalendarOnceSomethingIsComingOut() {
        XCTAssertEqual(step(launch(), [personal], ["p": upcoming(today)]), .calendarTip)
        XCTAssertEqual(step(launch(), [personal, shared], ["p": empty, "s": upcoming("2027-03-19")]), .calendarTip)
        // The server's list starts a day early, for phones behind its date.
        XCTAssertNil(step(launch(), [personal], ["p": upcoming("2026-12-25")]))
        XCTAssertNil(step(launch(), [personal], ["p": watchedOnly]))
        XCTAssertNil(step(launch(), [personal], [:]))
    }

    func testTheTipIsOnlyForAccountsUnderThirtyDaysOld() {
        let month = FirstSteps.newAccountPeriod
        XCTAssertEqual(month, 30 * 86_400)
        XCTAssertEqual(step(launch(age: month - 1), [personal], ["p": upcoming(today)]), .calendarTip)
        XCTAssertNil(step(launch(age: month), [personal], ["p": upcoming(today)]))
    }

    func testTheTipEndsForGoodAndLeavesTheWelcomeAlone() {
        let steps = launch()
        steps.end(.calendarTip)

        XCTAssertNil(step(steps, [personal], ["p": upcoming(today)]))
        XCTAssertNil(step(launch(), [personal], ["p": upcoming(today)]))
        XCTAssertEqual(step(launch(), [personal], ["p": empty]), .welcome)
    }

    func testACalendarCountsAsSetUpForItsAccountOnly() {
        XCTAssertFalse(launch().hasCalendar)
        launch().end(.calendarTip)
        XCTAssertFalse(launch().hasCalendar, "Only looked at the page")
        launch().end(.calendarSetUp)
        XCTAssertTrue(launch().hasCalendar)
        XCTAssertFalse(launch(as: UUID()).hasCalendar)
    }

    // MARK: - Accounts

    func testEachAccountOnThePhoneHasItsOwn() {
        let other = UUID()
        let steps = launch()
        steps.end(.welcome)
        steps.end(.calendarTip)

        steps.accountChanged(to: nil, createdAt: nil)
        steps.accountChanged(to: other, createdAt: now)
        XCTAssertEqual(step(steps, [personal], ["p": empty]), .welcome)
        steps.end(.welcome)
        XCTAssertEqual(step(steps, [personal], ["p": upcoming(today)]), .calendarTip)

        XCTAssertNil(step(launch(), [personal], ["p": empty]))
        XCTAssertNil(step(launch(), [personal], ["p": upcoming(today)]))
        XCTAssertNil(step(launch(as: other), [personal], ["p": empty]))
    }

    func testALoadForTheLastAccountDoesNotEndTheNextOnesWelcome() {
        let steps = launch(as: UUID())
        steps.loaded([personal, shared], overviews: ["p": watchedOnly], for: account)

        XCTAssertEqual(step(steps, [personal], ["p": empty]), .welcome)
    }

    func testADeletedAccountLeavesNothingBehind() {
        let other = UUID()
        launch(as: other).end(.welcome)
        let steps = launch()
        steps.end(.welcome)

        // Deleting signs the person out first.
        steps.accountChanged(to: nil, createdAt: nil)
        steps.forget()
        steps.loaded([personal, shared], overviews: [:], for: account)

        let saved = defaults.data(forKey: "first-steps-ended").map { String(decoding: $0, as: UTF8.self) }
        XCTAssertEqual(saved, #"{"\#(other.uuidString)":["welcome"]}"#)
        XCTAssertEqual(step(launch(), [personal], ["p": empty]), .welcome)
    }

    // MARK: - Screens

    private var apiClient: APIClient {
        APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: FixedAuthTokenProvider(accessToken: "token"),
            session: MockURLProtocol.makeSession()
        )
    }

    private func waitUntil(_ condition: () -> Bool, line: UInt = #line) async throws {
        let deadline = Date().addingTimeInterval(20)
        while !condition(), Date() < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition(), line: line)
    }

    private func show(_ view: some View) -> UIWindow {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: view)
        window.isHidden = false
        window.layoutIfNeeded()
        return window
    }

    func testOpeningTheCalendarPageEndsTheTip() async throws {
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        let steps = launch()
        XCTAssertEqual(step(steps, [personal], ["p": upcoming(today)]), .calendarTip)

        let window = show(NavigationStack { CalendarSubscriptionView(apiClient: apiClient) }.environment(steps))
        defer { window.isHidden = true }

        try await waitUntil { step(steps, [personal], ["p": upcoming(today)]) == nil }
    }
}
