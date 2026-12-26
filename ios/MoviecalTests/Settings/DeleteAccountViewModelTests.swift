import Auth
import AuthenticationServices
import XCTest
@testable import Moviecal

@MainActor
final class DeleteAccountViewModelTests: XCTestCase {
    private struct Token: AuthTokenProviding {
        func currentAccessToken() async throws -> String { "token" }
    }

    private enum Answer {
        case status(Int, String)
        case fails(URLError.Code)
    }

    private var mockClient: MockSupabaseAuthClient!
    private var authStore: AuthStore!
    private var viewModel: DeleteAccountViewModel!
    private var zipDefaults: UserDefaults!
    private let siriDonations = RecordingSiriAddDonations()
    private let appleUsers = AppleUserStore(storage: InMemoryAuthStorage())
    private let session = MockSupabaseAuthClient.makeSession()

    private var usesApple = false
    private var getAnswer: Answer?
    private var deleteAnswer = Answer.status(200, #"{"appleAccess":"none"}"#)
    private var onDeleteRequest: () -> Void = {}
    /// Requests as "METHOD body".
    private var requests: [String] = []
    private var approvals = 0
    private var approval: Result<String, Error> = .success("apple-code")

    override func setUp() async throws {
        zipDefaults = UserDefaults(suiteName: "DeleteAccountViewModelTests")
        SavedZipCode(defaults: zipDefaults).save("10001")
        try appleUsers.save(appleUserID: "apple-user", accountID: session.user.id)
        mockClient = MockSupabaseAuthClient()
        authStore = AuthStore(
            authClient: mockClient,
            appleUsers: appleUsers,
            savedZip: SavedZipCode(defaults: zipDefaults),
            siriDonations: siriDonations,
            appleCredentialState: { _ in .revoked }
        )
        viewModel = DeleteAccountViewModel(
            apiClient: APIClient(
                environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
                tokenProvider: Token(),
                session: MockURLProtocol.makeSession()
            ),
            authStore: authStore
        )
        MockURLProtocol.requestHandler = { [unowned self] in try respond(to: $0) }
        mockClient.emit(.signedIn, session: session)
        await wait { self.authStore.state == .signedIn(email: "person@example.com") }
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        zipDefaults.removePersistentDomain(forName: "DeleteAccountViewModelTests")
    }

    private func wait(line: UInt = #line, until condition: () -> Bool) async {
        let deadline = Date().addingTimeInterval(30)
        while !condition() && Date() < deadline { await Task.yield() }
        XCTAssertTrue(condition(), line: line)
    }

    private nonisolated func respond(to request: URLRequest) throws -> (HTTPURLResponse, Data) {
        var body = Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 1024)
            let count = stream.read(&buffer, maxLength: buffer.count)
            body = Data(buffer.prefix(max(0, count)))
            stream.close()
        }
        let answer = DispatchQueue.main.sync {
            MainActor.assumeIsolated {
                XCTAssertEqual(request.url?.path, "/api/v1/account")
                let method = request.httpMethod!
                requests.append(body.isEmpty ? method : "\(method) \(String(decoding: body, as: UTF8.self))")
                if method == "GET" { return getAnswer ?? .status(200, preview) }
                onDeleteRequest()
                return deleteAnswer
            }
        }
        switch answer {
        case .fails(let code):
            throw URLError(code)
        case .status(let status, let text):
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
            return (response, Data(text.utf8))
        }
    }

    private var preview: String {
        """
        {"email":"person@example.com","usesApple":\(usesApple),"ownedSharedLists":[
          {"id":"a","name":"Family","otherMemberCount":2,"nextOwnerEmail":"next@example.com"},
          {"id":"b","name":"Just Me","otherMemberCount":0,"nextOwnerEmail":null}]}
        """
    }

    private let codeRequest = #"DELETE {"appleAuthorizationCode":"apple-code"}"#

    private func delete(withoutApple: Bool = false) async {
        await viewModel.delete(withoutApple: withoutApple) {
            approvals += 1
            return try approval.get()
        }
    }

    private func assertStillSignedIn(line: UInt = #line) {
        XCTAssertEqual(mockClient.localSignOutCallCount, 0, line: line)
        XCTAssertNotNil(mockClient.currentSession, line: line)
        XCTAssertNil(authStore.deletedAccount, line: line)
        XCTAssertFalse(viewModel.isDeleting, line: line)
    }

    private func assertDeleted(appleAccessRemains: Bool, line: UInt = #line) async {
        await wait(line: line) { self.authStore.state == .signedOut }
        XCTAssertEqual(
            authStore.deletedAccount, DeletedAccountNotice(appleAccessRemains: appleAccessRemains), line: line
        )
        XCTAssertNil(viewModel.problem, line: line)
    }

    // MARK: - Before deleting

    func testNamesEachListAndItsNextOwnerWithoutDeleting() async {
        await viewModel.load()

        guard case .loaded(let account) = viewModel.state else { return XCTFail("not loaded") }
        XCTAssertEqual(account.ownedSharedLists, [
            OwnedSharedList(id: "a", name: "Family", nextOwnerEmail: "next@example.com"),
            OwnedSharedList(id: "b", name: "Just Me", nextOwnerEmail: nil),
        ])
        XCTAssertEqual(requests, ["GET"])
        assertStillSignedIn()
    }

    func testNothingCanBeDeletedWhenThePreviewDoesNotLoad() async {
        // A next owner that is missing must not read as "nobody else is on it".
        let noOwner = #"{"email":null,"usesApple":false,"ownedSharedLists":[{"id":"a","name":"Family"}]}"#
        for answer in [Answer.status(500, "{}"), .fails(.timedOut), .status(200, noOwner)] {
            getAnswer = answer
            await viewModel.load()
            XCTAssertEqual(viewModel.state, .failed)
            await delete()
        }
        XCTAssertEqual(requests, ["GET", "GET", "GET"])
        assertStillSignedIn()
    }

    // MARK: - Deleting

    func testDeletesWithoutAskingAppleAndClearsTheDevice() async {
        await viewModel.load()
        await delete()

        XCTAssertEqual(approvals, 0)
        XCTAssertEqual(requests, ["GET", "DELETE"])
        await assertDeleted(appleAccessRemains: false)
        XCTAssertEqual(mockClient.localSignOutCallCount, 1)
        XCTAssertEqual(mockClient.signOutCallCount, 0)
        XCTAssertNil(appleUsers.appleUserID(for: session.user.id))
        XCTAssertNil(SavedZipCode(defaults: zipDefaults).value)
        XCTAssertEqual(siriDonations.log, ["cleared"])
        await wait { !self.authStore.isDeletingAccount }
    }

    func testSendsApplesCodeAndSaysWhatIsLeftToDo() async {
        for (access, remains) in [("revoked", false), ("manual", true)] {
            try? await setUp()
            requests = []
            usesApple = true
            deleteAnswer = .status(200, #"{"appleAccess":"\#(access)"}"#)
            await viewModel.load()
            await delete()

            XCTAssertEqual(requests, ["GET", codeRequest])
            await assertDeleted(appleAccessRemains: remains)
        }
        XCTAssertEqual(approvals, 2)
    }

    func testClosingApplesSheetDeletesNothingAndShowsNoError() async {
        usesApple = true
        approval = .failure(ASAuthorizationError(.canceled))
        await viewModel.load()
        await delete()

        XCTAssertNil(viewModel.problem)
        XCTAssertEqual(requests, ["GET"])
        assertStillSignedIn()
    }

    func testOffersDeletingWithoutAppleWhenAppleFails() async {
        usesApple = true
        approval = .failure(ASAuthorizationError(.failed))
        deleteAnswer = .status(200, #"{"appleAccess":"manual"}"#)
        await viewModel.load()
        XCTAssertFalse(viewModel.canDeleteWithoutApple)
        await delete()

        XCTAssertEqual(viewModel.problem, .appleFailed)
        XCTAssertTrue(viewModel.canDeleteWithoutApple)
        assertStillSignedIn()

        await delete(withoutApple: true)
        XCTAssertEqual(approvals, 1)
        XCTAssertEqual(requests, ["GET", "DELETE"])
        await assertDeleted(appleAccessRemains: true)
    }

    func testOffersDeletingWithoutAppleForAnotherAppleAccount() async {
        usesApple = true
        deleteAnswer = .status(409, #"{"error":"no"}"#)
        await viewModel.load()
        await delete()

        XCTAssertEqual(viewModel.problem, .differentAppleAccount)
        XCTAssertTrue(viewModel.canDeleteWithoutApple)
        assertStillSignedIn()
    }

    // MARK: - When it goes wrong

    func testAFailureThatDeletedNothingSaysSo() async {
        await viewModel.load()
        for answer in [Answer.fails(.notConnectedToInternet), .status(400, "{}"), .status(500, "{}")] {
            deleteAnswer = answer
            await delete()
            XCTAssertEqual(viewModel.problem, .failed)
            assertStillSignedIn()
        }
    }

    func testARefusedSignInIsNotReportedAsDeletedOnTheFirstTry() async {
        deleteAnswer = .status(401, "{}")
        await viewModel.load()
        await delete()

        XCTAssertEqual(viewModel.problem, .signInExpired)
        assertStillSignedIn()
    }

    func testAnUnclearOutcomeSaysSoAndTheNextTryFindsOut() async {
        usesApple = true
        for answer in [Answer.fails(.networkConnectionLost), .fails(.timedOut), .status(504, ""), .status(200, "?")] {
            try? await setUp()
            requests = []
            approvals = 0
            getAnswer = nil
            deleteAnswer = answer
            await viewModel.load()
            await delete()
            XCTAssertEqual(viewModel.problem, .unconfirmed)
            assertStillSignedIn()

            // Coming back to the app must not sign out without a word.
            await authStore.checkAppleCredential()
            assertStillSignedIn()

            getAnswer = .fails(.notConnectedToInternet)
            await delete()
            XCTAssertEqual(viewModel.problem, .unconfirmed)

            getAnswer = .status(401, "{}")
            await delete()
            XCTAssertEqual(approvals, 1, "Apple must not be asked about an account that is gone")
            XCTAssertEqual(requests, ["GET", codeRequest, "GET", "GET"])
            await assertDeleted(appleAccessRemains: true)
        }
    }

    func testTryingAgainDeletesAnAccountThatIsStillThere() async {
        deleteAnswer = .fails(.networkConnectionLost)
        await viewModel.load()
        await delete()
        deleteAnswer = .status(200, #"{"appleAccess":"none"}"#)
        await delete()

        XCTAssertEqual(requests, ["GET", "DELETE", "GET", "DELETE"])
        await assertDeleted(appleAccessRemains: false)
    }

    func testComingBackToThePageAfterAnUnclearOutcomeFindsOut() async {
        deleteAnswer = .fails(.networkConnectionLost)
        await viewModel.load()
        await delete()
        getAnswer = .status(401, "{}")
        await viewModel.load()

        await assertDeleted(appleAccessRemains: false)
    }

    // MARK: - Apple reporting the ended access

    func testAppleReportingTheEndedAccessDuringDeletionKeepsTheMessage() async {
        usesApple = true
        deleteAnswer = .status(200, #"{"appleAccess":"revoked"}"#)
        var check: Task<Void, Never>?
        onDeleteRequest = { [authStore] in check = Task { await authStore!.checkAppleCredential() } }
        await viewModel.load()
        await delete()
        await check?.value
        await authStore.checkAppleCredential()

        await assertDeleted(appleAccessRemains: false)
        XCTAssertEqual(mockClient.localSignOutCallCount, 1, "only the deletion signs out")
    }

    func testAppleIsHeededAgainAfterAFailedDeletion() async {
        deleteAnswer = .status(400, "{}")
        await viewModel.load()
        await delete()
        await authStore.checkAppleCredential()

        await wait { self.authStore.state == .signedOut }
        XCTAssertNil(authStore.deletedAccount)
    }

    func testTheMessageGoesAwayWhenSomeoneSignsIn() async {
        await viewModel.load()
        await delete()
        await assertDeleted(appleAccessRemains: false)

        mockClient.emit(.signedIn, session: MockSupabaseAuthClient.makeSession(email: "other@example.com"))
        await wait { self.authStore.state == .signedIn(email: "other@example.com") }
        XCTAssertNil(authStore.deletedAccount)
    }
}
