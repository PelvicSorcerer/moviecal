import AuthenticationServices
import SwiftUI

/// The app's auth gate: renders `SignInView` while signed out and
/// `MainTabView` once `AuthStore` reports a signed-in session, switching
/// automatically as `authStore.state` changes.
struct RootView: View {
    let authStore: AuthStore
    let apiClient: APIClient
    let appleSignIn: AppleSignInViewModel
    let siteLinks: SiteLinks

    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        content
            // `AuthStore` checks at launch. These cover a person who stops using
            // Apple with the app while it is running or in the background.
            .onReceive(
                NotificationCenter.default
                    .publisher(for: ASAuthorizationAppleIDProvider.credentialRevokedNotification)
                    .receive(on: RunLoop.main)
            ) { _ in
                Task { await authStore.checkAppleCredential() }
            }
            .onChange(of: scenePhase) { _, phase in
                guard phase == .active else { return }
                Task { await authStore.checkAppleCredential() }
            }
    }

    @ViewBuilder private var content: some View {
        switch authStore.state {
        case .unknown:
            ProgressView()
        case .signedOut:
            SignInView(authStore: authStore, appleSignIn: appleSignIn, links: siteLinks)
        case .signedIn:
            MainTabView(apiClient: apiClient, authStore: authStore, siteLinks: siteLinks)
        }
    }
}
