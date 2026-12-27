import SwiftUI

/// The welcome under a new person's empty watchlist: three ways to start.
struct WelcomeSection: View {
    let onAction: (FirstSteps.Action) -> Void

    var body: some View {
        Section {
            WelcomeRow(
                title: "Find a Movie",
                subtitle: "Add the first one to My Watchlist",
                systemImage: "magnifyingglass"
            ) { onAction(.findMovie) }
                .accessibilityIdentifier("welcome.find")
            WelcomeRow(
                title: "Join a Friend’s List",
                subtitle: "Paste the invite link they sent you",
                systemImage: "person.2"
            ) { onAction(.joinList) }
                .accessibilityIdentifier("welcome.join")
            WelcomeRow(
                title: "Import a List",
                subtitle: "Paste titles from Notes or another app",
                systemImage: "square.and.arrow.down"
            ) { onAction(.importList) }
                .accessibilityIdentifier("welcome.import")
        } header: {
            VStack(alignment: .leading, spacing: 6) {
                Text("Welcome to MovieCal")
                    .font(.title2.bold())
                    .foregroundStyle(Color.primary)
                    .accessibilityAddTraits(.isHeader)
                Text("Keep the movies you want to see in one place, with their release dates.")
                    .font(.callout)
                    .foregroundStyle(Color.secondary)
                    .accessibilityRemoveTraits(.isHeader)
            }
            .textCase(nil)
            .padding(.bottom, 8)
        }
    }
}

private struct WelcomeRow: View {
    let title: String
    let subtitle: String
    let systemImage: String
    let action: () -> Void

    @ScaledMetric(relativeTo: .headline) private var circle = 40

    var body: some View {
        Button(action: action) {
            HStack(spacing: 14) {
                Image(systemName: systemImage)
                    .foregroundStyle(.tint)
                    .frame(width: circle, height: circle)
                    .background(.tint.opacity(0.12), in: .circle)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.headline)
                        .foregroundStyle(.tint)
                    Text(subtitle)
                        .font(.subheadline)
                        .foregroundStyle(Color.secondary)
                }
            }
        }
    }
}

/// Offers the calendar once there is a date to see in it.
struct CalendarTipSection: View {
    let onAction: (FirstSteps.Action) -> Void

    var body: some View {
        Section {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "calendar")
                    .foregroundStyle(.tint)
                    .frame(minWidth: 28)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text("See these dates in your calendar")
                        .font(.headline)
                    Text("Release dates for every movie on your lists, kept up to date for you.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    Button { onAction(.setUpCalendar) } label: {
                        Text("Set Up Calendar")
                            .fontWeight(.semibold)
                            .multilineTextAlignment(.leading)
                            .frame(minHeight: 44)
                            .contentShape(.rect)
                    }
                    .accessibilityIdentifier("calendar-tip.set-up")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button { onAction(.closeTip) } label: {
                    Image(systemName: "xmark")
                        .foregroundStyle(Color.secondary)
                        .frame(width: 44, height: 44)
                        .contentShape(.rect)
                }
                .accessibilityLabel("Close this tip")
                .accessibilityIdentifier("calendar-tip.close")
                // In line with the title, and near the card's edge.
                .padding(.top, -10)
                .padding(.trailing, -12)
            }
            // Only the buttons respond, not the whole row.
            .buttonStyle(.borderless)
        }
        .listSectionSpacing(.compact)
    }
}
