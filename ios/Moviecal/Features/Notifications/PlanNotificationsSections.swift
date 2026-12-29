import SwiftUI

/// Offers notifications on the Friends tab or in a vote, before Apple's own question.
struct NotificationsOfferSection: View {
    var title = "Know when friends make plans"
    var detail = "Get a notification when a friend asks you to a movie, a time is picked or changed, or a plan is cancelled."
    var place = "friends"
    let onTurnOn: () -> Void
    let onNotNow: () -> Void

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text(title)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Text(detail)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            Button("Turn On", action: onTurnOn)
                .accessibilityLabel("Turn on notifications")
                .accessibilityIdentifier("\(place).notifications-on")
            Button("Not Now", action: onNotNow)
                .accessibilityIdentifier("\(place).notifications-not-now")
        }
    }
}

/// The switch in Settings, or why there is none.
struct PlanNotificationsSection: View {
    let notifications: PlanNotifications

    var body: some View {
        Section {
            if notifications.permission == .blocked {
                LabeledContent("Notifications", value: "Off")
                Button("Open iOS Settings") { Task { await notifications.turnOn() } }
                    .accessibilityIdentifier("settings.notifications-ios")
            } else {
                Toggle("Notifications", isOn: Binding(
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
                Text("Notifications are turned off for MovieCal in iOS Settings. Turn them on there to hear about your movie plans and votes.")
            } else {
                Text("""
                    MovieCal tells you when a friend asks you to a movie, a time is picked or changed, or a plan is \
                    cancelled. On shared lists, it tells you when someone starts a vote for tonight, there are more \
                    movies to vote on, or the result is ready.
                    """)
            }
        }
    }
}
