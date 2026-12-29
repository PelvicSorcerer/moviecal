import UIKit
import UserNotifications

/// What iOS lets the app do with notifications.
enum NotificationPermission {
    case notAsked, allowed, blocked
}

/// iOS's side of notifications, replaced in tests.
@MainActor
struct NotificationSystem {
    var permission: () async -> NotificationPermission
    /// Brings up Apple's question the first time, and does nothing after that.
    var ask: () async -> Void
    /// Asks Apple for this phone's token, which arrives at `AppDelegate`.
    var register: () -> Void
    /// Stops notifications from the server, also when offline.
    var unregister: () -> Void
    /// Takes MovieCal's notifications off the phone.
    var clear: () -> Void
    /// Takes one plan's notification off the phone.
    var clearPlan: (MoviePlan.ID) -> Void
    var openSettings: () -> Void

    static let live = NotificationSystem(
        permission: { NotificationPermission(await UNUserNotificationCenter.current().notificationSettings()) },
        ask: { _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) },
        register: {
            // The server sends only through Apple's production service, which
            // doesn't reach builds run from Xcode.
            #if !DEBUG
            UIApplication.shared.registerForRemoteNotifications()
            #endif
        },
        unregister: { UIApplication.shared.unregisterForRemoteNotifications() },
        clear: {
            UNUserNotificationCenter.current().removeAllDeliveredNotifications()
            UNUserNotificationCenter.current().removeAllPendingNotificationRequests()
        },
        clearPlan: { id in
            Task {
                let center = UNUserNotificationCenter.current()
                let old = await center.deliveredNotifications()
                    .filter { PlanNotice($0.request.content.userInfo).planId == id }
                center.removeDeliveredNotifications(withIdentifiers: old.map(\.request.identifier))
            }
        },
        openSettings: {
            guard let url = URL(string: UIApplication.openNotificationSettingsURLString) else { return }
            UIApplication.shared.open(url)
        }
    )
}

private extension NotificationPermission {
    init(_ settings: UNNotificationSettings) {
        switch settings.authorizationStatus {
        case .notDetermined: self = .notAsked
        case .denied: self = .blocked
        default:
            // Allowed, but with every place they could show turned off.
            let places = [settings.alertSetting, settings.lockScreenSetting, settings.notificationCenterSetting]
            self = places.contains(.enabled) ? .allowed : .blocked
        }
    }
}

/// Only here because iOS hands over the device token, and a tap that starts the
/// app, no other way. A failure to get a token is silent: the app tries again
/// when it next opens.
final class AppDelegate: NSObject, UIApplicationDelegate {
    @MainActor static var onDeviceToken: (Data) -> Void = { _ in }
    @MainActor static var onTap: (PlanNotice) -> Void = { _ in }
    /// Returns whether to show one that arrives while the app is open.
    @MainActor static var onArrival: (PlanNotice) -> Bool = { _ in true }

    /// iOS reports a tap that started the app only to a delegate set by now.
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.setNotificationCategories([.moviePlan, .tonightsVote])
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Self.onDeviceToken(deviceToken)
    }
}

/// iOS calls these on the main thread.
extension AppDelegate: UNUserNotificationCenterDelegate {
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let isShown = Self.onArrival(PlanNotice(notification.request.content.userInfo))
        completionHandler(isShown ? [.banner, .list, .sound] : [])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
            Self.onTap(PlanNotice(response.notification.request.content.userInfo))
        }
        completionHandler()
    }
}

extension UNNotificationCategory {
    /// With previews hidden, the lock screen shows only these words.
    static let moviePlan = UNNotificationCategory(
        identifier: PlanNotice.category, actions: [], intentIdentifiers: [],
        hiddenPreviewsBodyPlaceholder: "Movie plan", options: []
    )
    static let tonightsVote = UNNotificationCategory(
        identifier: VoteNotice.category, actions: [], intentIdentifiers: [],
        hiddenPreviewsBodyPlaceholder: "Tonight’s vote", options: []
    )
}
