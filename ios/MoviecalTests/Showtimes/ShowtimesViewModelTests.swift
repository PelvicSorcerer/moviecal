import XCTest
@testable import Moviecal

@MainActor
final class ShowtimesViewModelTests: XCTestCase {
    private var defaults: UserDefaults!
    private var savedZip: SavedZipCode!
    private var requests: [URL] = []
    private let suite = "ShowtimesViewModelTests"

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        savedZip = SavedZipCode(defaults: defaults)
        requests = []
        answer(200)
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        defaults.removePersistentDomain(forName: suite)
    }

    private func answer(_ status: Int) {
        MockURLProtocol.requestHandler = { request in
            self.requests.append(request.url!)
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
            return (response, status == 200 ? ShowtimesFixtures.answerJSON : Data())
        }
    }

    private func makeViewModel(releaseDate: String? = "2026-12-18") -> ShowtimesViewModel {
        ShowtimesViewModel(
            movie: Movie(id: 1, tmdbId: 603, title: "The Matrix", releaseDate: releaseDate, posterPath: nil, overview: nil),
            apiClient: APIClient(
                environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
                tokenProvider: ShowtimesStubTokenProvider(),
                session: MockURLProtocol.makeSession()
            ),
            savedZip: savedZip,
            today: "2026-12-25"
        )
    }

    func testAsksNothingUntilAZipCodeIsSubmitted() async {
        let viewModel = makeViewModel()
        XCTAssertTrue(viewModel.isEditingZip)
        viewModel.zipDraft = "38017"
        XCTAssertNil(viewModel.search)
        await viewModel.load()
        XCTAssertEqual(requests, [])

        viewModel.submitZip()
        XCTAssertEqual(viewModel.search, .init(zip: "38017", date: "2026-12-25"))
        XCTAssertFalse(viewModel.isEditingZip)
        XCTAssertEqual(savedZip.value, "38017")
        await viewModel.load()
        XCTAssertEqual(requests.map(\.query), ["tmdb_id=603&zip=38017&date=2026-12-25"])
        XCTAssertEqual(viewModel.statusText, "Showtimes at 1 theater.")
    }

    func testGoingBackToADayAsksNothingUntilTryAgain() async {
        savedZip.save("38017")
        let viewModel = makeViewModel()
        await viewModel.load()
        viewModel.changeDate("2026-12-26")
        await viewModel.load()

        viewModel.changeDate("2026-12-25")
        XCTAssertNotEqual(viewModel.state, .loading)
        await viewModel.load()
        XCTAssertEqual(requests.count, 2)

        viewModel.retry()
        await viewModel.load()
        XCTAssertEqual(requests.count, 3)
    }

    func testRejectsAnInvalidZipCode() {
        let viewModel = makeViewModel()
        viewModel.zipDraft = "3801"
        viewModel.submitZip()
        XCTAssertEqual(viewModel.zipError, "Enter a five-digit ZIP code.")
        XCTAssertTrue(viewModel.isEditingZip)
        XCTAssertNil(viewModel.search)
        XCTAssertNil(savedZip.value)
        viewModel.zipDraft = "38017"
        XCTAssertNil(viewModel.zipError)
    }

    func testStartsWithTheSavedZipCodeAndTheFirstUsefulDay() {
        savedZip.save("38017")
        XCTAssertEqual(makeViewModel().search, .init(zip: "38017", date: "2026-12-25"))
        XCTAssertEqual(makeViewModel(releaseDate: "2027-01-08").search, .init(zip: "38017", date: "2027-01-08"))
    }

    func testChangingTheDayOrZipCodeSearchesAgain() async {
        savedZip.save("38017")
        let viewModel = makeViewModel()
        await viewModel.load()

        viewModel.changeDate("2026-12-26")
        XCTAssertEqual(viewModel.state, .loading)
        XCTAssertEqual(viewModel.search, .init(zip: "38017", date: "2026-12-26"))
        await viewModel.load()

        // Submitting the same ZIP code keeps the answer.
        let loaded = viewModel.state
        viewModel.editZip()
        XCTAssertEqual(viewModel.zipDraft, "38017")
        viewModel.submitZip()
        XCTAssertEqual(viewModel.state, loaded)

        viewModel.editZip()
        viewModel.zipDraft = "59001"
        viewModel.submitZip()
        XCTAssertEqual(viewModel.search, .init(zip: "59001", date: "2026-12-26"))
        XCTAssertEqual(viewModel.state, .loading)
    }

    func testAFailedSearchCanBeRetried() async {
        savedZip.save("38017")
        answer(503)
        let viewModel = makeViewModel()
        await viewModel.load()
        XCTAssertEqual(viewModel.state, .failed)
        XCTAssertEqual(viewModel.statusText, "We couldn’t get showtimes. Try again.")

        answer(200)
        viewModel.retry()
        XCTAssertEqual(viewModel.search?.attempt, 1)
        XCTAssertEqual(viewModel.state, .loading)
        await viewModel.load()
        XCTAssertEqual(viewModel.statusText, "Showtimes at 1 theater.")
    }

    func testTooManyMovieLookupsSaysToWait() async {
        savedZip.save("38017")
        MockURLProtocol.requestHandler = { request in
            let response = HTTPURLResponse(url: request.url!, statusCode: 503, httpVersion: nil, headerFields: nil)!
            return (response, Data(#"{ "error": "TMDb is temporarily unavailable.", "code": "rate_limited" }"#.utf8))
        }
        let viewModel = makeViewModel()
        await viewModel.load()
        XCTAssertEqual(viewModel.statusText, ShowtimesResponse.busyText)

        answer(200)
        viewModel.retry()
        await viewModel.load()
        XCTAssertEqual(viewModel.statusText, "Showtimes at 1 theater.")
    }

    func testAnOlderSearchNeverReplacesANewerOne() async {
        savedZip.save("38017")
        let viewModel = makeViewModel()
        let older = Task { await viewModel.load() }
        await Task.yield()
        viewModel.changeDate("2026-12-26")
        await older.value
        XCTAssertEqual(viewModel.state, .loading)
    }

    func testSigningOutForgetsTheZipCode() async throws {
        savedZip.save("38017")
        let authClient = MockSupabaseAuthClient()
        let store = AuthStore(authClient: authClient, savedZip: savedZip)
        authClient.emit(.initialSession, session: MockSupabaseAuthClient.makeSession())
        await wait { store.state != .unknown }
        XCTAssertEqual(savedZip.value, "38017")

        authClient.emit(.signedOut, session: nil)
        await wait { store.state == .signedOut }
        XCTAssertNil(savedZip.value)
    }

    private func wait(until condition: () -> Bool) async {
        let deadline = Date().addingTimeInterval(30)
        while !condition() && Date() < deadline { await Task.yield() }
    }
}

struct ShowtimesStubTokenProvider: AuthTokenProviding {
    func currentAccessToken() async throws -> String { "test-access-token" }
}
