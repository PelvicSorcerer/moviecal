import Auth
import AuthenticationServices
import XCTest
@testable import Moviecal

@MainActor
final class AppleSignInViewModelTests: XCTestCase {
    private let credential = AppleCredential(idToken: "apple-token", nonce: "nonce", userID: "apple-user")
    private let newSession = MockSupabaseAuthClient.makeSession(email: "new@example.com", accessToken: "new")
    private let existingSession = MockSupabaseAuthClient.makeSession(accessToken: "existing")
    private var connectedSession: Session!

    private var mockClient: MockSupabaseAuthClient!
    private var unsavedClient: MockUnsavedAuthClient!
    private var authStore: AuthStore!
    private var viewModel: AppleSignInViewModel!

    /// Requests to moviecal's server, as "METHOD token".
    private var requests: [String] = []
    private var discardedTokens: [String] = []
    private var statuses: [String: Int] = [:]
    private var isNew = true

    override func setUp() {
        super.setUp()
        connectedSession = existingSession
        connectedSession.accessToken = "connected"
        mockClient = MockSupabaseAuthClient()
        unsavedClient = MockUnsavedAuthClient()
        unsavedClient.appleResult = .success(newSession)
        unsavedClient.passwordResult = .success(existingSession)
        unsavedClient.connectResult = .success(connectedSession)
        authStore = AuthStore(authClient: mockClient, appleCredentialState: { _ in .authorized })
        viewModel = AppleSignInViewModel(
            authStore: authStore,
            unsavedClient: unsavedClient,
            makeAPIClient: {
                APIClient(
                    environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
                    tokenProvider: FixedAuthTokenProvider(accessToken: $0),
                    session: MockURLProtocol.makeSession()
                )
            }
        )
        MockURLProtocol.requestHandler = { [unowned self] in try respond(to: $0) }
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private nonisolated func respond(to request: URLRequest) throws -> (HTTPURLResponse, Data) {
        let method = request.httpMethod!
        let token = request.value(forHTTPHeaderField: "Authorization")!.replacingOccurrences(of: "Bearer ", with: "")
        let body = request.httpBodyStream.map(Self.read) ?? Data()

        return DispatchQueue.main.sync {
            MainActor.assumeIsolated {
                XCTAssertEqual(request.url?.path, "/api/v1/new-account")
                requests.append("\(method) \(token)")
                if let json = try? JSONSerialization.jsonObject(with: body) as? [String: String] {
                    discardedTokens.append(contentsOf: json.values)
                }
                let status = statuses[method] ?? (method == "GET" ? 200 : 204)
                let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
                return (response, method == "GET" ? Data(#"{"isNew":\#(isNew)}"#.utf8) : Data())
            }
        }
    }

    private nonisolated static func read(_ stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 {
            data.append(contentsOf: buffer[..<count])
        }
        return data
    }

    private func authError(_ code: ErrorCode) -> AuthError {
        .api(
            message: "no",
            errorCode: code,
            underlyingData: Data(),
            underlyingResponse: HTTPURLResponse(
                url: URL(string: "https://project.example.co")!, statusCode: 422, httpVersion: nil, headerFields: nil
            )!
        )
    }

    private func assertNothingSaved(line: UInt = #line) {
        XCTAssertNil(mockClient.currentSession, line: line)
    }

    // MARK: - The request

    func testRequestAsksOnlyForEmailWithAFreshHashedNonce() {
        let first = ASAuthorizationAppleIDProvider().createRequest()
        let second = ASAuthorizationAppleIDProvider().createRequest()

        viewModel.prepare(first)
        viewModel.prepare(second)

        XCTAssertEqual(first.requestedScopes, [.email])
        XCTAssertEqual(first.nonce?.count, 64)
        XCTAssertNotEqual(first.nonce, second.nonce)
    }

    func testNonceIsHashedAsSHA256Hex() {
        XCTAssertEqual(
            AppleNonce(value: "abc").sha256,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        )
    }

    func testClosingApplesSheetShowsNoError() async {
        await viewModel.finish(.failure(ASAuthorizationError(.canceled)))
        XCTAssertNil(viewModel.errorMessage)

        await viewModel.finish(.failure(ASAuthorizationError(.failed)))
        XCTAssertNotNil(viewModel.errorMessage)
    }

    // MARK: - Signing in

    func testKnownAccountSignsInWithoutAQuestion() async {
        isNew = false

        await viewModel.signIn(with: credential)

        XCTAssertEqual(mockClient.currentSession, newSession)
        XCTAssertNil(viewModel.question)
        XCTAssertEqual(unsavedClient.appleCredentials, [credential])
        XCTAssertEqual(requests, ["GET new"])
    }

    func testNewAccountIsAskedAboutBeforeAnythingIsSaved() async {
        await viewModel.signIn(with: credential)

        XCTAssertEqual(viewModel.question, .createOrConnect)
        XCTAssertFalse(viewModel.isWorking)
        assertNothingSaved()
    }

    func testDoesNotSignInWhenItCannotTellWhetherTheAccountIsNew() async {
        statuses["GET"] = 500

        await viewModel.signIn(with: credential)

        XCTAssertNotNil(viewModel.errorMessage)
        XCTAssertNil(viewModel.question)
        assertNothingSaved()
    }

    func testOnlyOffersConnectingWhenSignUpsAreOff() async {
        unsavedClient.appleResult = .failure(authError(.signupDisabled))

        await viewModel.signIn(with: credential)
        XCTAssertEqual(viewModel.question, .connectOnly)

        await viewModel.connect(email: "person@example.com", password: "secret")
        XCTAssertEqual(mockClient.currentSession, connectedSession)
        XCTAssertEqual(requests, [], "there is no new account to remove")
    }

    // MARK: - Creating the account

    func testCreatingKeepsTheAccountThenSignsIn() async {
        await viewModel.signIn(with: credential)
        await viewModel.createAccount()

        XCTAssertEqual(requests, ["GET new", "POST new"])
        XCTAssertEqual(mockClient.currentSession, newSession)
        XCTAssertNil(viewModel.question)
    }

    func testFailureToKeepTheAccountDoesNotSignIn() async {
        await viewModel.signIn(with: credential)
        statuses["POST"] = 500
        await viewModel.createAccount()

        XCTAssertNotNil(viewModel.errorMessage)
        XCTAssertEqual(viewModel.question, .createOrConnect)
        assertNothingSaved()
    }

    // MARK: - Connecting an existing account

    func testConnectingRemovesTheUnusedAccountThenConnectsApple() async {
        await viewModel.signIn(with: credential)
        await viewModel.connect(email: "person@example.com", password: "secret")

        XCTAssertEqual(requests, ["GET new", "DELETE existing"])
        XCTAssertEqual(discardedTokens, ["new"])
        XCTAssertEqual(unsavedClient.connections, [existingSession])
        XCTAssertEqual(mockClient.currentSession, connectedSession)
        XCTAssertNil(viewModel.question)
    }

    func testWrongPasswordRemovesNothingAndCanBeRetried() async {
        await viewModel.signIn(with: credential)
        unsavedClient.passwordResult = .failure(authError(.invalidCredentials))
        await viewModel.connect(email: "person@example.com", password: "wrong")

        XCTAssertEqual(requests, ["GET new"])
        XCTAssertEqual(viewModel.errorMessage, "Check your email and password and try again.")
        XCTAssertEqual(viewModel.question, .createOrConnect)
        assertNothingSaved()
    }

    func testRefusalToRemoveTheAccountStopsBeforeConnecting() async {
        await viewModel.signIn(with: credential)

        for status in [409, 410, 500] {
            statuses["DELETE"] = status
            await viewModel.connect(email: "person@example.com", password: "secret")

            XCTAssertNotNil(viewModel.errorMessage)
            XCTAssertEqual(unsavedClient.connections, [])
            assertNothingSaved()
        }
    }

    func testRetryAfterAFailedConnectionDoesNotRemoveAnAccountAgain() async {
        await viewModel.signIn(with: credential)
        unsavedClient.connectResult = .failure(URLError(.timedOut))
        await viewModel.connect(email: "person@example.com", password: "secret")
        XCTAssertNotNil(viewModel.errorMessage)
        assertNothingSaved()

        unsavedClient.connectResult = .success(connectedSession)
        await viewModel.connect(email: "person@example.com", password: "secret")

        XCTAssertEqual(requests, ["GET new", "DELETE existing"])
        XCTAssertEqual(mockClient.currentSession, connectedSession)
    }

    func testCancellingLeavesNothingBehind() async {
        await viewModel.signIn(with: credential)
        viewModel.cancel()
        await viewModel.createAccount()
        await viewModel.connect(email: "person@example.com", password: "secret")

        XCTAssertNil(viewModel.question)
        XCTAssertEqual(requests, ["GET new"])
        assertNothingSaved()
    }
}

final class MockUnsavedAuthClient: UnsavedAuthClientProtocol, @unchecked Sendable {
    var appleResult: Result<Session, Error> = .failure(MockSupabaseAuthClient.MockError.notConfigured)
    var passwordResult: Result<Session, Error> = .failure(MockSupabaseAuthClient.MockError.notConfigured)
    var connectResult: Result<Session, Error> = .failure(MockSupabaseAuthClient.MockError.notConfigured)
    private(set) var appleCredentials: [AppleCredential] = []
    private(set) var connections: [Session] = []

    func session(for credential: AppleCredential) async throws -> Session {
        appleCredentials.append(credential)
        return try appleResult.get()
    }

    func session(email: String, password: String) async throws -> Session {
        try passwordResult.get()
    }

    func connect(_ credential: AppleCredential, to session: Session) async throws -> Session {
        connections.append(session)
        return try connectResult.get()
    }
}
