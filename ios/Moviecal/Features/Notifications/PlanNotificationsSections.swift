import SwiftUI

/// Offers notifications on the Friends tab, before Apple's own question.
struct NotificationsOfferSection: View {
    let onTurnOn: () -> Void
    let onNotNow: () -> Void

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text("Know when friends make plans")
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Text("Get a notification when a friend asks you to a movie, a time is picked or changed, or a plan is cancelled.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            Button("Turn On", action: onTurnOn)
                .accessibilityLabel("Turn on notifications")
                .accessibilityIdentifier("friends.notifications-on")
            Button("Not Now", action: onNotNow)
                .accessibilityIdentifier("friends.notifications-not-now")
        }
    }
}

/// The switch in Settings, or why there is none.
struct PlanNotificationsSection: View {
    let notifications: PlanNotifications

    var body: some View {
        Section {
            if notifications.permission == .blocked {
                LabeledContent("Movie Plan Notifications", value: "Off")
                Button("Open iOS Settings") { Task { await notifications.turnOn() } }
                    .accessibilityIdentifier("settings.notifications-ios")
            } else {
                Toggle("Movie Plan Notifications", isOn: Binding(
                    // Stays put while Apple's question is on screen.
                    get: { notifications.isOn || notifications.isAsking },
                    set: { isOn in
                        if isOn { Task { await notifications.turnOn() } } else { notifications.turnOff() }
                    }
                ))
                .disabled(notifications.permission == nil || notifications.isAsking)
                .accessibilityIdentifier("settings.notifications")
            }
        } footer: {
            if notifications.permission == .blocked {
                Text("Notifications are turned off for MovieCal in iOS Settings. Turn them on there to hear about your movie plans.")
            } else {
                Text("MovieCal tells you when a friend asks you to a movie, a time is picked or changed, or a plan is cancelled.")
            }
        }
    }
}
