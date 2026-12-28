import SwiftUI
import XCTest
@testable import Moviecal

/// Offering movie plan notifications, and their part of Settings. An extension,
/// so the lane without a simulator skips these with the other snapshots.
extension AppShellSnapshotTests {
    private static let tall = CGSize(width: 390, height: 2400)

    func testNotificationsOfferSnapshots() {
        let circle = FriendCircle(id: "c1", name: "Friday Crew", isInCharge: true, members: [
            .init(id: "1", name: "Adam", isYou: true), .init(id: "2", name: "Sam", isYou: false),
        ])
        let tab = NavigationStack {
            FriendsContentView(state: .inCircles([circle]), shared: [], offersNotifications: true, today: "2026-12-26")
                .mainTabTitle("Friends")
                .toolbar { AccountButton() }
        }
        assertSnapshot(of: tab, named: "Friends-NotificationsOffer")
        assertSnapshot(of: tab.dynamicTypeSize(.accessibility5), named: "Friends-NotificationsOffer-LargeText", size: Self.tall)
    }

    func testNotificationSettingsSnapshots() async {
        let suite = "AppShellSnapshotTests.notifications"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }

        for (name, permission) in [("On", NotificationPermission.allowed), ("Off", .notAsked), ("Blocked", .blocked)] {
            defaults.removePersistentDomain(forName: suite)
            let phone = FakePhone()
            phone.permission = permission
            let notifications = PlanNotifications(
                apiClient: FakeImportServer.makeClient(), system: phone.system, defaults: defaults
            )
            notifications.accountChanged(to: UUID())
            await notifications.refresh()
            if permission == .allowed { await notifications.turnOn() }
            let settings = SettingsView(
                apiClient: FakeImportServer.makeClient(), authStore: AuthStore(authClient: MockSupabaseAuthClient()),
                links: SiteLinks(environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!))
            )
            .environment(notifications)
            assertSnapshot(of: settings, named: "Settings-Notifications\(name)")
            assertSnapshot(
                of: settings.dynamicTypeSize(.accessibility5), named: "Settings-Notifications\(name)-LargeText", size: Self.tall
            )
        }
    }
}
