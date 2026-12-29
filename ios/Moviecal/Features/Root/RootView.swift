import AuthenticationServices
import GoogleSignIn
import SwiftUI

/// The app's auth gate: renders `SignInView` while signed out and
/// `MainTabView` once `AuthStore` reports a signed-in session, switching
/// automatically as `authStore.state` changes.
struct RootView: View {
    let authStore: AuthStore
    let apiClient: APIClient
    let socialSignIn: SocialSignInViewModel
    let siteLinks: SiteLinks
    let navigator: AppNavigator
    let openingPage: OpeningPageSetting
    let firstSteps: FirstSteps

    /// Kept here, above the sign-in screen, so an invite survives signing in.
    @State private var joinList: JoinListViewModel
    /// Cleared with `friends`, so answers never go out as someone else's.
    @State private var votes: TonightsVotes
    /// Signing out clears it.
    let friends: FriendsViewModel
    @Environment(PlanNotifications.self) private var notifications: PlanNotifications?
    @Environment(\.scenePhase) private var scenePhase

    init(
        authStore: AuthStore,
        apiClient: APIClient,
        socialSignIn: SocialSignInViewModel,
        siteLinks: SiteLinks,
        navigator: AppNavigator,
        openingPage: OpeningPageSetting,
        firstSteps: FirstSteps,
        friends: FriendsViewModel
    ) {
        self.authStore = authStore
        self.apiClient = apiClient
        self.socialSignIn = socialSignIn
        self.siteLinks = siteLinks
        self.navigator = navigator
        self.openingPage = openingPage
        self.firstSteps = firstSteps
        self.friends = friends
        _votes = State(initialValue: TonightsVotes(apiClient: apiClient))
        _joinList = State(initialValue: JoinListViewModel(apiClient: apiClient, friends: friends))
    }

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
            // iOS hands over invite links here too, also when one starts the app.
            .onOpenURL { open($0) }
            .environment(joinList)
            .environment(votes)
            .environment(friends)
            .environment(navigator)
            .environment(openingPage)
            .environment(firstSteps)
            .sheet(isPresented: $joinList.isPresented, onDismiss: joinList.closed) {
                if let circle = joinList.circle {
                    JoinCircleSheet(
                        viewModel: circle,
                        onClose: { joinList.isPresented = false },
                        // The session may have ended while joining.
                        onJoined: { if isSignedIn { navigator.openFriends(circle: $0) } },
                        onSignIn: {
                            joinList.waitForSignIn()
                            Task { await authStore.endSession() }
                        }
                    )
                } else {
                    JoinListView(viewModel: joinList, onSignIn: { await authStore.endSession() })
                }
            }
            // SwiftUI closes an open sheet, and drops the new one, when this
            // view shows a sheet over it. So the invite waits for its turn.
            .task(id: joinList.isWaitingToShow) {
                while joinList.isWaitingToShow, UIApplication.shared.isCovered {
                    do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
                }
                joinList.show()
            }
            .onChange(of: authStore.state) { old, state in
                switch state {
                case .signedIn:
                    // Another account, with no signing out in between.
                    if case .signedIn = old {
                        friends.clear()
                        votes.clear()
                        Task { await friends.load() }
                    }
                    joinList.resumeAfterSignIn()
                case .signedOut:
                    navigator.reset()
                    friends.clear()
                    votes.clear()
                    joinList.signedOut()
                    if authStore.deletedAccount != nil {
                        openingPage.forget()
                        friends.forget()
                        firstSteps.forget()
                        notifications?.forget()
                    }
                case .unknown: break
                }
            }
    }

    private var isSignedIn: Bool { if case .signedIn = authStore.state { true } else { false } }

    private func open(_ url: URL) {
        if joinList.open(url, isSignedIn: isSignedIn) {
            navigator.makeWayForInvite()
        } else {
            GIDSignIn.sharedInstance.handle(url)
        }
    }

    @ViewBuilder private var content: some View {
        switch authStore.state {
        case .unknown:
            ProgressView()
        case .signedOut:
            SignInView(authStore: authStore, socialSignIn: socialSignIn, links: siteLinks)
        case .signedIn:
            MainTabView(
                apiClient: apiClient, authStore: authStore, siteLinks: siteLinks, friends: friends, navigator: navigator
            )
        }
    }
}

extension UIApplication {
    /// Whether a sheet, an alert or a dialog is open, wherever it came from.
    var isCovered: Bool {
        connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .contains { $0.rootViewController?.presentedViewController != nil }
    }
}
