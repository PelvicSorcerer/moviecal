import AppIntents
import Foundation
import GoogleSignIn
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

    init() throws {
        let environment = try APIEnvironment.fromInfoPlist()
        let authClient = try Self.makeAuthClient()
        let store = AuthStore(authClient: authClient, appleUsers: .keychain)
        authStore = store
        siteLinks = SiteLinks(environment: environment)
        apiClient = APIClient(
            environment: environment,
            tokenProvider: SupabaseAuthTokenProvider(authClient: authClient)
        )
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
        let siriWatchlist = SiriWatchlistService(apiClient: apiClient, authClient: authClient)
        let siriLists = SiriListService(apiClient: apiClient, watchlist: siriWatchlist)
        let siriRemoval = SiriRemovalService(apiClient: apiClient, watchlist: siriWatchlist)
        let siriShowtimes = SiriShowtimesService(apiClient: apiClient, watchlist: siriWatchlist)
        let siriOpener = SiriOpenService(watchlist: siriWatchlist, lists: siriLists, navigator: navigator)
        let siriAnswers = SiriAnswerService(apiClient: apiClient, watchlist: siriWatchlist, opener: siriOpener)
        AppDependencyManager.shared.add(dependency: siriWatchlist)
        AppDependencyManager.shared.add(dependency: siriLists)
        AppDependencyManager.shared.add(dependency: siriRemoval)
        AppDependencyManager.shared.add(dependency: siriShowtimes)
        AppDependencyManager.shared.add(dependency: siriOpener)
        AppDependencyManager.shared.add(dependency: siriAnswers)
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
    private let dependencies: Result<AppDependencies, Error>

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
                    navigator: dependencies.navigator
                )
                .onOpenURL { GIDSignIn.sharedInstance.handle($0) }
            case .failure(let error):
                ConfigurationErrorView(error: error)
            }
        }
    }
}
