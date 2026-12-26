import SwiftUI
import XCTest
@testable import Moviecal

/// The Delete Account page and the message afterwards. An extension, so the
/// lane without a simulator skips these.
extension AppShellSnapshotTests {
    private func page(
        lists: [OwnedSharedList] = [],
        usesApple: Bool = false,
        problem: DeleteAccountViewModel.Problem? = nil
    ) -> some View {
        page(
            .loaded(AccountDeletionPreview(email: "person@example.com", usesApple: usesApple, ownedSharedLists: lists)),
            problem: problem
        )
    }

    private func page(
        _ state: DeleteAccountViewModel.LoadState, problem: DeleteAccountViewModel.Problem? = nil
    ) -> some View {
        NavigationStack {
            DeleteAccountContentView(
                state: state,
                problem: problem,
                canDeleteWithoutApple: problem == .differentAppleAccount,
                listScreen: { _ in EmptyView() }
            )
        }
    }

    func testDeleteAccountSnapshots() {
        let lists = [
            OwnedSharedList(id: "a", name: "Family", nextOwnerEmail: "next@example.com"),
            OwnedSharedList(id: "b", name: "Just Me", nextOwnerEmail: nil),
        ]
        assertSnapshot(of: page(), named: "DeleteAccount-NoLists")
        assertSnapshot(of: page(lists: lists, usesApple: true), named: "DeleteAccount-SharedLists")
        assertSnapshot(
            of: page(lists: lists, usesApple: true).dynamicTypeSize(.accessibility3),
            named: "DeleteAccount-SharedLists-LargeText",
            size: CGSize(width: 390, height: 2600)
        )
        assertSnapshot(
            of: page(usesApple: true, problem: .differentAppleAccount), named: "DeleteAccount-DifferentApple"
        )
        assertSnapshot(of: page(.failed), named: "DeleteAccount-Failed")
    }

    func testAccountDeletedSnapshots() async {
        for (appleAccessRemains, name) in [(false, "SignIn-AccountDeleted"), (true, "SignIn-AccountDeleted-Apple")] {
            let authStore = AuthStore(authClient: MockSupabaseAuthClient())
            await authStore.finishDeletingAccount(appleAccessRemains: appleAccessRemains)
            let environment = APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!)
            let socialSignIn = SocialSignInViewModel(
                authStore: authStore,
                unsavedClient: MockUnsavedAuthClient(),
                requestGoogle: { _ in nil },
                makeAPIClient: {
                    APIClient(environment: environment, tokenProvider: FixedAuthTokenProvider(accessToken: $0))
                }
            )
            assertSnapshot(
                of: SignInView(
                    authStore: authStore, socialSignIn: socialSignIn, links: SiteLinks(environment: environment)
                ),
                named: name
            )
        }
    }
}
