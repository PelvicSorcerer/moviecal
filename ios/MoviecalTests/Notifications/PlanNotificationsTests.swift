import XCTest
@testable import Moviecal

/// Turning movie plan notifications on and off. Ana and Ben share the phone.
@MainActor
final class PlanNotificationsTests: XCTestCase {
    private let suite = "PlanNotificationsTests"
    private let ana = UUID()
    private let ben = UUID()
    private let tokenData = Data([0x0A, 0xFF])
    private var defaults: UserDefaults!
    private var phone: FakePhone!
    private var server: FakePushServer!

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        phone = FakePhone()
        server = FakePushServer()
        MockURLProtocol.requestHandler = server.handle
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        defaults.removePersistentDomain(forName: suite)
    }

    /// A new start of the app.
    private func launch(as account: UUID?, patience: Duration = .seconds(20)) async -> PlanNotifications {
        let notifications = PlanNotifications(
            apiClient: FakeImportServer.makeClient(), system: phone.system, defaults: defaults, patience: patience
        )
        await signIn(notifications, as: account)
        return notifications
    }

    private func signIn(_ notifications: PlanNotifications, as account: UUID?) async {
        notifications.accountChanged(to: account)
        await notifications.firstRead?.value
    }

    /// Apple's answer to registering, and the request that follows.
    private func deliverToken(to notifications: PlanNotifications, _ data: Data? = nil) async {
        notifications.received(deviceToken: data ?? tokenData)
        await notifications.lastRequest?.value
    }

    /// Ana with notifications on and the server told.
    private func launchTurnedOn() async -> PlanNotifications {
        let notifications = await launch(as: ana)
        await notifications.turnOn()
        await deliverToken(to: notifications)
        return notifications
    }

    // MARK: - Asking

    func testNothingHappensWithoutATap() async {
        let notifications = await launch(as: ana)

        XCTAssertTrue(notifications.shouldOffer)
        XCTAssertFalse(notifications.isOn)
        XCTAssertEqual(phone.questions, 0)
        XCTAssertEqual(phone.registrations, 0)
    }

    func testDoesNotOfferBeforeIOSHasAnsweredOrSignedOut() async {
        let notifications = PlanNotifications(
            apiClient: FakeImportServer.makeClient(), system: phone.system, defaults: defaults
        )
        notifications.accountChanged(to: ana)
        XCTAssertFalse(notifications.shouldOffer)
        await signIn(notifications, as: nil)
        XCTAssertFalse(notifications.shouldOffer)
    }

    func testTurningOnAsksOnceAndTellsTheServer() async {
        var notifications = await launch(as: ana)
        phone.whileAsking = { [unowned notifications] in
            XCTAssertTrue(notifications.isAsking)
            XCTAssertFalse(notifications.shouldOffer)
        }
        await notifications.turnOn()

        XCTAssertEqual(phone.questions, 1)
        XCTAssertTrue(notifications.isOn)
        XCTAssertFalse(notifications.shouldOffer)
        XCTAssertTrue(phone.isRegistered)
        await deliverToken(to: notifications)
        XCTAssertEqual(server.requests, ["PUT 0aff"])

        // Once per start is enough, however often the app is opened.
        await notifications.refresh()
        XCTAssertEqual(phone.registrations, 1)
        notifications = await launch(as: ana)
        XCTAssertTrue(notifications.isOn)
        XCTAssertFalse(notifications.shouldOffer)
        XCTAssertEqual(phone.registrations, 2)
        XCTAssertEqual(phone.questions, 1)
    }

    func testRefusingApplesQuestionPutsTheCardAwayAndIOSSettingsCanTurnThemOn() async {
        phone.answer = .blocked
        let notifications = await launch(as: ana)
        await notifications.turnOn()

        XCTAssertFalse(notifications.isOn)
        XCTAssertFalse(notifications.shouldOffer)
        XCTAssertEqual(notifications.permission, .blocked)
        XCTAssertFalse(phone.isRegistered)

        await notifications.turnOn()
        XCTAssertEqual(phone.settingsOpenings, 1)
        XCTAssertEqual(phone.questions, 1)

        phone.permission = .allowed
        await notifications.refresh()
        XCTAssertTrue(notifications.isOn)
        XCTAssertTrue(phone.isRegistered)
    }

    func testNotNowPutsTheCardAwayForGood() async {
        var notifications = await launch(as: ana)
        notifications.turnOff()
        XCTAssertFalse(notifications.shouldOffer)
        notifications = await launch(as: ana)
        XCTAssertFalse(notifications.shouldOffer)
        XCTAssertEqual(phone.questions, 0)
    }

    func testAPhoneRestoredFromABackupOffersAgain() async {
        _ = await launchTurnedOn()
        phone = FakePhone()
        let notifications = await launch(as: ana)

        XCTAssertFalse(notifications.isOn)
        XCTAssertTrue(notifications.shouldOffer)
        XCTAssertEqual(phone.registrations, 0)
    }

    func testTurnedOffInIOSSettings() async {
        let notifications = await launchTurnedOn()
        phone.permission = .blocked
        await notifications.refresh()
        XCTAssertFalse(notifications.isOn)
        XCTAssertFalse(notifications.shouldOffer)
    }

    // MARK: - Stopping

    func testTurningOffStopsAndTellsTheServer() async {
        let notifications = await launchTurnedOn()
        let clearings = phone.clearings
        notifications.turnOff()
        XCTAssertFalse(notifications.isOn)
        XCTAssertFalse(phone.isRegistered, "At once, without the server")
        XCTAssertEqual(phone.clearings, clearings + 1)
        await notifications.lastRequest?.value
        XCTAssertEqual(server.requests, ["PUT 0aff", "DELETE 0aff"])
    }

    func testTheLastTapWins() async {
        let notifications = await launch(as: ana)
        await notifications.turnOn()
        server.slowness = 0.1
        notifications.received(deviceToken: tokenData)
        while server.requests.isEmpty { await Task.yield() }
        notifications.turnOff()
        await notifications.turnOn()
        await deliverToken(to: notifications)
        XCTAssertEqual(server.requests, ["PUT 0aff", "DELETE 0aff", "PUT 0aff"])

        notifications.turnOff()
        await deliverToken(to: notifications)
        XCTAssertEqual(server.requests.last, "DELETE 0aff", "A late token changes nothing")
        XCTAssertFalse(phone.isRegistered)
    }

    func testSigningOutTellsTheServerFirst() async throws {
        let notifications = await launchTurnedOn()
        let server = server!
        try await notifications.signOut {
            XCTAssertEqual(server.requests, ["PUT 0aff", "DELETE 0aff"])
            notifications.accountChanged(to: nil)
        }
        XCTAssertFalse(phone.isRegistered)
        XCTAssertFalse(notifications.isOn)
    }

    func testSigningOutOffline() async throws {
        let notifications = await launchTurnedOn()
        server.isRefusing = true
        try await notifications.signOut { notifications.accountChanged(to: nil) }
        XCTAssertFalse(phone.isRegistered)
    }

    func testSigningOutDoesNotWaitForASlowServer() async throws {
        let notifications = await launch(as: ana, patience: .milliseconds(20))
        await notifications.turnOn()
        await deliverToken(to: notifications)
        server.slowness = 1
        let start = ContinuousClock.now
        try await notifications.signOut { notifications.accountChanged(to: nil) }
        XCTAssertLessThan(ContinuousClock.now - start, .milliseconds(900))
        XCTAssertFalse(phone.isRegistered)
        await notifications.lastRequest?.value
    }

    func testATokenThatArrivesWhileSigningOutIsIgnored() async throws {
        let notifications = await launch(as: ana)
        await notifications.turnOn()
        try await notifications.signOut {
            notifications.received(deviceToken: self.tokenData)
            notifications.accountChanged(to: nil)
        }
        await deliverToken(to: notifications)
        XCTAssertEqual(server.requests, [])
        XCTAssertFalse(phone.isRegistered)
    }

    func testAFailedSignOutKeepsNotifications() async {
        let notifications = await launchTurnedOn()
        do {
            try await notifications.signOut { throw URLError(.timedOut) }
            XCTFail("The error should reach the person")
        } catch {}
        await deliverToken(to: notifications)
        XCTAssertTrue(notifications.isOn)
        XCTAssertEqual(server.requests, ["PUT 0aff", "DELETE 0aff", "PUT 0aff"])
    }

    func testASessionThatEndsStopsThem() async {
        let notifications = await launchTurnedOn()
        notifications.accountChanged(to: nil)
        XCTAssertFalse(phone.isRegistered)

        // Also when it ended while the app was closed.
        _ = await launchTurnedOn()
        XCTAssertTrue(phone.isRegistered)
        _ = await launch(as: nil)
        XCTAssertFalse(phone.isRegistered)
    }

    // MARK: - Two people, one phone

    func testEachAccountIsAskedAndKeepsItsOwnChoice() async {
        let notifications = await launchTurnedOn()
        await signIn(notifications, as: nil)
        await signIn(notifications, as: ben)
        XCTAssertTrue(notifications.shouldOffer)
        XCTAssertFalse(notifications.isOn)
        XCTAssertFalse(phone.isRegistered)

        notifications.turnOff()
        // Straight to Ana, with no signing out in between.
        await signIn(notifications, as: ana)
        XCTAssertTrue(notifications.isOn)
        XCTAssertTrue(phone.isRegistered)
        await signIn(notifications, as: ben)
        XCTAssertFalse(notifications.shouldOffer)
        XCTAssertFalse(phone.isRegistered)
    }

    func testKnowsWhoItLastGotNotificationsFor() async {
        let first = await launchTurnedOn()
        XCTAssertNil(first.lastRecipient)
        // A session that ended while the app was closed.
        let notifications = await launch(as: nil)
        XCTAssertEqual(notifications.lastRecipient, ana)
        await signIn(notifications, as: ana)
        XCTAssertEqual(notifications.lastRecipient, ana)
        notifications.accountChanged(to: nil)
        notifications.forget()
        XCTAssertNil(notifications.lastRecipient)
    }

    func testDeletingAnAccountForgetsOnlyItsChoice() async {
        let notifications = await launchTurnedOn()
        await signIn(notifications, as: ben)
        await notifications.turnOn()
        notifications.accountChanged(to: nil)
        notifications.forget()

        await signIn(notifications, as: ben)
        XCTAssertTrue(notifications.shouldOffer)
        await signIn(notifications, as: ana)
        XCTAssertTrue(notifications.isOn)
    }

    /// Until the server has moved the phone to Ben, it could still send Ana's.
    func testAFailureStopsAPhoneTheServerMayStillHaveUnderSomeoneElse() async {
        let notifications = await launchTurnedOn()
        server.isRefusing = true
        await signIn(notifications, as: nil)
        await signIn(notifications, as: ben)
        await notifications.turnOn()
        await deliverToken(to: notifications)
        XCTAssertFalse(phone.isRegistered)

        server.isRefusing = false
        await notifications.refresh()
        await deliverToken(to: notifications)
        XCTAssertTrue(phone.isRegistered)
        XCTAssertEqual(server.requests.last, "PUT 0aff")
    }

    func testAFailureLeavesAPhoneTheServerKnowsAloneAndTriesAgain() async {
        _ = await launchTurnedOn()
        server.isRefusing = true
        let notifications = await launch(as: ana)
        await deliverToken(to: notifications)
        XCTAssertTrue(phone.isRegistered)
        XCTAssertTrue(notifications.isOn)

        let registrations = phone.registrations
        await notifications.refresh()
        XCTAssertEqual(phone.registrations, registrations + 1)
    }

    func testTheTokenIsNeverSaved() async {
        _ = await launchTurnedOn()
        let saved = defaults.persistentDomain(forName: suite) ?? [:]
        XCTAssertFalse(saved.isEmpty)
        XCTAssertFalse("\(saved)".lowercased().contains("0aff"))
        XCTAssertFalse(saved.values.contains { $0 is Data })
    }

    // MARK: - Signing out through the app's own store

    func testTheAuthStoreSignsOutThroughIt() async throws {
        let client = MockSupabaseAuthClient()
        var wasSignedIn = false
        let store = AuthStore(authClient: client, aroundSignOut: { work in
            wasSignedIn = client.signOutCallCount == 0
            try await work()
        })
        try await store.signOut()
        XCTAssertTrue(wasSignedIn)
        XCTAssertEqual(client.signOutCallCount, 1)
    }
}
