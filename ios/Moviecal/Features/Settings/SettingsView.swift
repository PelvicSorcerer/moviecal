import SwiftUI

/// Settings, a sheet opened from the account button: account info, the page the
/// app opens on, notifications, the home ZIP code, the best seats, the calendar subscription's own page (MOV-602), the privacy
/// policy, sign-out and deleting the account.
struct SettingsView: View {
    let apiClient: APIClient
    let authStore: AuthStore
    let links: SiteLinks

    @Environment(OpeningPageSetting.self) private var openingPage: OpeningPageSetting?
    @Environment(PlanNotifications.self) private var notifications: PlanNotifications?
    @Environment(HomeZipSetting.self) private var homeZip: HomeZipSetting?
    @Environment(BestSeats.self) private var bestSeats: BestSeats?
    @State private var openPage: SitePage?
    @State private var isSigningOut = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                if case .signedIn(let email) = authStore.state, let email {
                    Section {
                        LabeledContent("Email", value: email)
                    } footer: {
                        if authStore.appleUserID != nil {
                            Text("Using Sign in with Apple")
                                .accessibilityIdentifier("settings.usingApple")
                        }
                    }
                }

                if let openingPage {
                    Section {
                        OpeningPagePicker(setting: openingPage)
                    }
                }

                if let notifications { PlanNotificationsSection(notifications: notifications) }

                if let homeZip { HomeZipSection(setting: homeZip) }

                if let bestSeats {
                    Section {
                        NavigationLink("Best Seats") { SavedSeatsView(bestSeats: bestSeats) }
                            .accessibilityIdentifier("settings.bestSeats")
                    } footer: {
                        Text("The rows you like in each theater’s auditoriums. Only you can see them.")
                    }
                }

                Section {
                    NavigationLink("Calendar Subscription") {
                        CalendarSubscriptionView(apiClient: apiClient)
                    }
                    .accessibilityIdentifier("settings.calendarSubscription")
                } footer: {
                    Text("See your movie dates in your calendar app.")
                }

                Section {
                    Button("Privacy Policy") { openPage = links.privacy }
                        .accessibilityIdentifier("settings.privacy")
                }

                Section {
                    Button("Sign Out", role: .destructive) {
                        Task { await signOut() }
                    }
                    .disabled(isSigningOut)
                    .accessibilityIdentifier("settings.signOut")
                } footer: {
                    if let errorMessage {
                        Text(errorMessage)
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    NavigationLink {
                        DeleteAccountView(apiClient: apiClient, authStore: authStore)
                    } label: {
                        Text("Delete Account")
                            .foregroundStyle(.red)
                    }
                    .accessibilityIdentifier("settings.deleteAccount")
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // The system moves it to the side where the toolbar is vertical.
                ToolbarItem(placement: .topBarTrailing) {
                    SheetCloseButton()
                        .accessibilityIdentifier("settings.close")
                }
            }
            .sitePageSheet($openPage)
        }
    }

    private func signOut() async {
        isSigningOut = true
        defer { isSigningOut = false }
        do {
            try await authStore.signOut()
        } catch {
            errorMessage = "Unable to sign out. Try again."
        }
    }
}

/// The system's close button, for a sheet that is only read.
struct SheetCloseButton: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        if #available(iOS 26.0, *) {
            Button(role: .close) { dismiss() }
        } else {
            Button("Close", systemImage: "xmark") { dismiss() }
        }
    }
}
