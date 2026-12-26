import SwiftUI

/// Settings tab: account info, the calendar subscription's own page
/// (MOV-602), the privacy policy, and sign-out.
struct SettingsView: View {
    let apiClient: APIClient
    let authStore: AuthStore
    let links: SiteLinks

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
            }
            .navigationTitle("Settings")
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
