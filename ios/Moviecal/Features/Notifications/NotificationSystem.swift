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

/// Only here because iOS hands over the device token no other way. A failure to
/// get one is silent: the app tries again when it next opens.
final class AppDelegate: NSObject, UIApplicationDelegate {
    @MainActor static var onDeviceToken: (Data) -> Void = { _ in }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Self.onDeviceToken(deviceToken)
    }
}
