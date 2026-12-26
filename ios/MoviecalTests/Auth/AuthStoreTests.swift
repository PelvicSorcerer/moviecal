import Auth
import AuthenticationServices
import XCTest
@testable import Moviecal

@MainActor
final class AuthStoreTests: XCTestCase {
    private var mockClient: MockSupabaseAuthClient!
    private var store: AuthStore!

    override func setUp() {
        super.setUp()
        mockClient = MockSupabaseAuthClient()
        store = AuthStore(authClient: mockClient)
    }

    override func tearDown() {
        mockClient = nil
        store = nil
        super.tearDown()
    }

    private func waitForState(
        _ expected: AuthState,
        timeout: TimeInterval = 30,
        file: StaticString = #filePath,
        line: UInt = #line
    ) async {
        let deadline = Date().addingTimeInterval(timeout)
        while store.state != expected && Date() < deadline {
            await Task.yield()
        }
        XCTAssertEqual(store.state, expected, file: file, line: line)
    }

    // MARK: - Initial state / observation

    func testInitialStateIsUnknownBeforeAnyAuthStateEvent() {
        XCTAssertEqual(store.state, .unknown)
    }

    func testNoStoredSessionOnLaunchTransitionsToSignedOut() async {
        mockClient.emit(.initialSession, session: nil)
        await waitForState(.signedOut)
    }

    func testStoredSessionOnLaunchTransitionsToSignedIn() async {
        let session = MockSupabaseAuthClient.makeSession(email: "returning-user@example.com")
        mockClient.emit(.initialSession, session: session)
        await waitForState(.signedIn(email: "returning-user@example.com"))
    }

    // MARK: - Sign in

    func testSignInSuccessTransitionsStateToSignedIn() async throws {
        let session = MockSupabaseAuthClient.makeSession(email: "new-user@example.com")
        mockClient.signInResult = .success(session)

        try await store.signIn(email: "new-user@example.com", password: "correct horse battery staple")

        XCTAssertEqual(mockClient.signInCallCount, 1)
        await waitForState(.signedIn(email: "new-user@example.com"))
    }

    func testSignInFailurePropagatesAndLeavesStateUnchanged() async {
        struct InvalidCredentials: Error, Equatable {}
        mockClient.signInResult = .failure(InvalidCredentials())

        do {
            try await store.signIn(email: "person@example.com", password: "wrong-password")
            XCTFail("Expected sign-in to throw")
        } catch is InvalidCredentials {
            // expected
        } catch {
            XCTFail("Expected InvalidCredentials, got \(error)")
        }

        XCTAssertEqual(store.state, .unknown, "a failed sign-in must not be reported as signed in")
    }

    // MARK: - Sign out

    func testSignOutClearsSessionAndTransitionsToSignedOut() async throws {
        let session = MockSupabaseAuthClient.makeSession()
        mockClient.emit(.initialSession, session: session)
        await waitForState(.signedIn(email: "person@example.com"))

        try await store.signOut()

        XCTAssertEqual(mockClient.signOutCallCount, 1)
        await waitForState(.signedOut)
    }

    func testSignOutFailurePropagatesAndLeavesSessionSignedIn() async {
        struct TransportFailure: Error, Equatable {}
        let session = MockSupabaseAuthClient.makeSession()
        mockClient.emit(.initialSession, session: session)
        mockClient.signOutError = TransportFailure()

        await waitForState(.signedIn(email: "person@example.com"))

        do {
            try await store.signOut()
            XCTFail("Expected sign-out to throw")
        } catch is TransportFailure {
            // expected
        } catch {
            XCTFail("Expected TransportFailure, got \(error)")
        }

        XCTAssertEqual(store.state, .signedIn(email: "person@example.com"))
    }

    func testSigningOutClearsSiriDonations() async {
        let siriDonations = RecordingSiriAddDonations()
        mockClient = MockSupabaseAuthClient()
        store = AuthStore(authClient: mockClient, siriDonations: siriDonations)
        mockClient.emit(.initialSession, session: MockSupabaseAuthClient.makeSession())
        await waitForState(.signedIn(email: "person@example.com"))
        XCTAssertEqual(siriDonations.log, [])

        mockClient.emit(.signedOut, session: nil)
        await waitForState(.signedOut)

        XCTAssertEqual(siriDonations.log, ["cleared"])
    }

    func testTellsWhoseAccountItIs() async {
        var accounts: [UUID?] = []
        mockClient = MockSupabaseAuthClient()
        store = AuthStore(authClient: mockClient, onAccount: { accounts.append($0) })
        let session = MockSupabaseAuthClient.makeSession()
        mockClient.emit(.initialSession, session: session)
        await waitForState(.signedIn(email: "person@example.com"))
        mockClient.emit(.signedOut, session: nil)
        await waitForState(.signedOut)

        XCTAssertEqual(accounts, [session.user.id, nil])
    }

    // MARK: - Apple credential

    private func signInWithApple(
        _ credentialState: ASAuthorizationAppleIDProvider.CredentialState?
    ) async throws {
        store = AuthStore(authClient: mockClient, appleCredentialState: { _ in credentialState })
        try await store.adopt(MockSupabaseAuthClient.makeSession(), appleUserID: "apple-user")
        await waitForState(.signedIn(email: "person@example.com"))
        XCTAssertEqual(store.appleUserID, "apple-user")
    }

    func testSignsOutOnThisDeviceOnlyWhenAppleIsNoLongerUsed() async throws {
        let expected: [(ASAuthorizationAppleIDProvider.CredentialState?, Int)] = [
            (.revoked, 1), (.notFound, 1), (.authorized, 0), (.transferred, 0), (nil, 0),
        ]
        for (state, signOuts) in expected {
            mockClient = MockSupabaseAuthClient()
            try await signInWithApple(state)

            await store.checkAppleCredential()

            XCTAssertEqual(mockClient.localSignOutCallCount, signOuts)
            XCTAssertEqual(mockClient.signOutCallCount, 0)
            if signOuts > 0 { await waitForState(.signedOut) }
        }
    }

    func testChecksAppleCredentialAtLaunch() async throws {
        let session = MockSupabaseAuthClient.makeSession()
        let appleUsers = AppleUserStore(storage: InMemoryAuthStorage())
        try appleUsers.save(appleUserID: "apple-user", accountID: session.user.id)
        // A new client: the store from setUp would take this one's events.
        mockClient = MockSupabaseAuthClient()
        store = AuthStore(authClient: mockClient, appleUsers: appleUsers, appleCredentialState: { _ in .revoked })

        mockClient.emit(.initialSession, session: session)

        await waitForState(.signedOut)
        XCTAssertEqual(mockClient.localSignOutCallCount, 1)
    }

    func testAnotherAccountIgnoresAnEarlierAppleRecord() async throws {
        let appleUsers = AppleUserStore(storage: InMemoryAuthStorage())
        try appleUsers.save(appleUserID: "apple-user", accountID: UUID())
        // A new client: the store from setUp would take this one's events.
        mockClient = MockSupabaseAuthClient()
        store = AuthStore(authClient: mockClient, appleUsers: appleUsers, appleCredentialState: { _ in .revoked })

        mockClient.emit(.initialSession, session: MockSupabaseAuthClient.makeSession())
        await waitForState(.signedIn(email: "person@example.com"))
        await store.checkAppleCredential()

        XCTAssertNil(store.appleUserID)
        XCTAssertEqual(mockClient.localSignOutCallCount, 0)
    }
}
