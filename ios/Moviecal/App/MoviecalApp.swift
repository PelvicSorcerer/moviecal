import AppIntents
import Foundation
import SwiftUI

/// `authStore`/`apiClient` depend on parsing the app's Info.plist
/// configuration, which is static per build but not statically provable at
/// compile time. A parse failure here means the shipped build itself is
/// misconfigured -- not something the app can recover from by retrying --
/// but per MOV-107 review feedback it must still surface as a graceful
/// screen (`ConfigurationErrorView`), never a `try!` crash on every launch.
@MainActor
private struct AppDependencies {
    let authStore: AuthStore
    let apiClient: APIClient
    let socialSignIn: SocialSignInViewModel
    let siteLinks: SiteLinks
    let navigator = AppNavigator()
    let openingPage: OpeningPageSetting
    let firstSteps: FirstSteps
    let friends: FriendsViewModel
    let votes: TonightsVotes
    let notifications: PlanNotifications
    let homeZip: HomeZipSetting
    let bestSeats: BestSeats
    let siriLibrary: SiriLibrary

    init() throws {
        let environment = try APIEnvironment.fromInfoPlist()
        let authClient = try Self.makeAuthClient()
        siteLinks = SiteLinks(environment: environment)
        apiClient = APIClient(
            environment: environment,
            tokenProvider: SupabaseAuthTokenProvider(authClient: authClient)
        )
        let library = SiriLibrary(apiClient: apiClient, authClient: authClient)
        siriLibrary = library
        apiClient.onListsChanged = { [weak library] in Task { @MainActor in library?.scheduleSync() } }
        let opening = OpeningPageSetting(navigator: navigator, apiClient: apiClient)
        openingPage = opening
        let homeZip = HomeZipSetting(apiClient: apiClient)
        self.homeZip = homeZip
        let bestSeats = BestSeats(apiClient: apiClient)
        self.bestSeats = bestSeats
        let steps = FirstSteps()
        firstSteps = steps
        let notifications = PlanNotifications(apiClient: apiClient, system: .live)
        self.notifications = notifications
        AppDelegate.onDeviceToken = notifications.received
        let friends = FriendsViewModel(apiClient: apiClient)
        self.friends = friends
        friends.plans.onOpened = NotificationSystem.live.clearPlan
        let votes = TonightsVotes(apiClient: apiClient)
        self.votes = votes
        let opener = PlanNotificationOpener(
            friends: friends, votes: votes, navigator: navigator,
            recipient: { [weak notifications] in notifications?.lastRecipient }, isCovered: { UIApplication.shared.isCovered }
        )
        AppDelegate.onTap = opener.tapped
        AppDelegate.onArrival = opener.arrived
        let store = AuthStore(
            authClient: authClient, appleUsers: .keychain, aroundSignOut: notifications.signOut
        ) { user in
            library.accountChanged(to: user?.id)
            steps.accountChanged(to: user?.id, createdAt: user?.createdAt)
            opening.accountChanged(to: user?.id)
            homeZip.accountChanged(to: user?.id)
            bestSeats.accountChanged(to: user?.id)
            notifications.accountChanged(to: user?.id)
            opener.accountChanged(to: user?.id)
        }
        authStore = store
        navigator.keepsSettingsOpen = { [weak store] in store?.isDeletingAccount == true }
        socialSignIn = SocialSignInViewModel(
            authStore: store,
            unsavedClient: LiveUnsavedAuthClient(configuration: try SupabaseAuthConfiguration.fromInfoPlist()),
            requestGoogle: systemGoogleSignIn(),
            makeAPIClient: { accessToken in
                APIClient(
                    environment: environment,
                    tokenProvider: FixedAuthTokenProvider(accessToken: accessToken)
                )
            }
        )

        // Siri's actions run in this process and share its one auth client.
        let siriWatchlist = SiriWatchlistService(apiClient: apiClient, authClient: authClient, library: library)
        let siriLists = SiriListService(apiClient: apiClient, watchlist: siriWatchlist)
        let siriRemoval = SiriRemovalService(apiClient: apiClient, watchlist: siriWatchlist)
        let siriOrder = SiriOrderService(apiClient: apiClient, watchlist: siriWatchlist)
        let siriShowtimes = SiriShowtimesService(apiClient: apiClient, watchlist: siriWatchlist)
        let siriOpener = SiriOpenService(watchlist: siriWatchlist, lists: siriLists, navigator: navigator, library: library)
        let siriAnswers = SiriAnswerService(apiClient: apiClient, watchlist: siriWatchlist, opener: siriOpener)
        let siriFriends = SiriFriendsService(apiClient: apiClient, watchlist: siriWatchlist)
        let siriPlans = SiriPlanService(
            apiClient: apiClient, watchlist: siriWatchlist, friends: siriFriends, navigator: navigator,
            onPlan: friends.plans.received
        )
        let siriVotes = SiriVoteService(apiClient: apiClient, watchlist: siriWatchlist, navigator: navigator, votes: votes)
        let siriSeats = SiriSeatService(apiClient: apiClient, watchlist: siriWatchlist)
        AppDependencyManager.shared.add(dependency: siriWatchlist)
        AppDependencyManager.shared.add(dependency: siriLists)
        AppDependencyManager.shared.add(dependency: siriRemoval)
        AppDependencyManager.shared.add(dependency: siriOrder)
        AppDependencyManager.shared.add(dependency: siriShowtimes)
        AppDependencyManager.shared.add(dependency: siriOpener)
        AppDependencyManager.shared.add(dependency: siriAnswers)
        AppDependencyManager.shared.add(dependency: siriFriends)
        AppDependencyManager.shared.add(dependency: siriPlans)
        AppDependencyManager.shared.add(dependency: siriVotes)
        AppDependencyManager.shared.add(dependency: siriSeats)
        AppDependencyManager.shared.add(dependency: library)
    }

    private static func makeAuthClient() throws -> any SupabaseAuthClientProtocol {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-UITestMockAuth") {
            return UITestFakeSupabaseAuthClient()
        }
        #endif
        return LiveSupabaseAuthClient.moviecal(configuration: try SupabaseAuthConfiguration.fromInfoPlist())
    }
}

@main
struct MoviecalApp: App {
    @UIApplicationDelegateAdaptor private var appDelegate: AppDelegate
    private let dependencies: Result<AppDependencies, Error>
    @Environment(\.scenePhase) private var scenePhase

    init() {
        dependencies = Result { try AppDependencies() }
        Task { await NetworkCacheCleanup().runIfNeeded() }
    }

    var body: some Scene {
        WindowGroup {
            switch dependencies {
            case .success(let dependencies):
                RootView(
                    authStore: dependencies.authStore,
                    apiClient: dependencies.apiClient,
                    socialSignIn: dependencies.socialSignIn,
                    siteLinks: dependencies.siteLinks,
                    navigator: dependencies.navigator,
                    openingPage: dependencies.openingPage,
                    firstSteps: dependencies.firstSteps,
                    friends: dependencies.friends,
                    votes: dependencies.votes
                )
                .environment(dependencies.siriLibrary)
                .environment(dependencies.notifications)
                .environment(dependencies.homeZip)
                .environment(dependencies.bestSeats)
                // In the meantime, someone may have been taken off a list, or
                // changed what iOS allows.
                .onChange(of: scenePhase, initial: true) { _, phase in
                    guard phase == .active else { return }
                    dependencies.siriLibrary.scheduleSync()
                    Task { await dependencies.notifications.refresh() }
                }
            case .failure(let error):
                ConfigurationErrorView(error: error)
            }
        }
    }
}
