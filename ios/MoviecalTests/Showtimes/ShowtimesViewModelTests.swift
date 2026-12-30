import XCTest
@testable import Moviecal

@MainActor
final class ShowtimesViewModelTests: XCTestCase {
    private var defaults: UserDefaults!
    private var savedZip: SavedZipCode!
    /// The showtimes requests.
    private var requests: [URL] = []
    /// What the server has as the home ZIP code.
    private var home: String?
    private var homeFails = false
    private var zipBodies: [String] = []
    private let suite = "ShowtimesViewModelTests"

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        savedZip = SavedZipCode(defaults: defaults)
        requests = []
        zipBodies = []
        home = nil
        homeFails = false
        answer(200)
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        defaults.removePersistentDomain(forName: suite)
    }

    private func answer(_ status: Int) {
        MockURLProtocol.requestHandler = { request in
            if let (status, body) = self.answerAboutZip(request) {
                return (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            self.requests.append(request.url!)
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
            return (response, status == 200 ? ShowtimesFixtures.answerJSON : Data())
        }
    }

    private func answerAboutZip(_ request: URLRequest) -> (Int, String)? {
        let path = request.url!.path
        guard path.hasSuffix("-zip") else { return nil }
        XCTAssertNil(request.url!.query, "A home ZIP code never goes in the address")
        if request.httpMethod != "GET", request.httpMethod != "DELETE" {
            zipBodies.append(String(decoding: FakeImportServer.body(of: request), as: UTF8.self))
        }
        if homeFails { return (500, #"{"error":"No."}"#) }
        switch request.httpMethod {
        case "PUT":
            guard !zipBodies.last!.contains("00000") else {
                return (422, #"{"code":"unknown_zip","error":"We don’t know that ZIP code."}"#)
            }
            home = String(zipBodies.last!.filter(\.isNumber))
        case "DELETE":
            home = nil
            return (204, "")
        default: break
        }
        return (200, home.map { #"{"zip":"\#($0)"}"# } ?? #"{"zip":null}"#)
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

    private func begun(releaseDate: String? = "2026-12-18") async -> ShowtimesViewModel {
        let viewModel = makeViewModel(releaseDate: releaseDate)
        await viewModel.begin()
        return viewModel
    }

    private var api: APIClient { FakeImportServer.makeClient() }

    // MARK: - Where it starts

    func testStartsFromTheHomeZipCodeSavedAnywhere() async {
        home = "72712"
        savedZip.save("38017")
        let viewModel = await begun()
        XCTAssertEqual(viewModel.search?.zip, "72712")
        XCTAssertTrue(viewModel.isAtHome)
        XCTAssertNil(viewModel.otherHomeZip)
        XCTAssertNil(viewModel.zipToSaveAsHome)

        // Changed on the website, and later not to be had.
        home = "10001"
        let second = await begun()
        XCTAssertEqual(second.search?.zip, "10001")
        homeFails = true
        let third = await begun()
        XCTAssertEqual(third.search?.zip, "10001")
    }

    func testAnotherZipCodeLastsWhileTheScreenIsOpen() async {
        home = "72712"
        let viewModel = await begun()
        viewModel.editZip()
        viewModel.zipDraft = "59001"
        viewModel.submitZip()
        XCTAssertEqual(viewModel.search?.zip, "59001")
        XCTAssertEqual(viewModel.otherHomeZip, "72712")
        XCTAssertNil(savedZip.value)
        XCTAssertEqual(home, "72712")

        viewModel.goHome()
        XCTAssertTrue(viewModel.isAtHome)
        viewModel.editZip()
        viewModel.zipDraft = "59001"
        viewModel.submitZip()
        viewModel.startOver()
        await viewModel.begin()
        XCTAssertEqual(viewModel.search?.zip, "72712")
    }

    func testWithoutAHomeZipCodeItOffersToSaveTheOneSearched() async {
        savedZip.save("38017")
        let viewModel = await begun()
        XCTAssertEqual(viewModel.search?.zip, "38017")
        XCTAssertEqual(viewModel.zipToSaveAsHome, "38017")
        XCTAssertNil(home)
        await viewModel.saveAsHome()
        XCTAssertEqual(home, "38017")
        XCTAssertTrue(viewModel.isAtHome)
        XCTAssertNil(viewModel.zipToSaveAsHome)

        // Unknown, so saving could replace one unseen.
        homeFails = true
        savedZip.clear()
        savedZip.save("38017")
        let unsure = await begun()
        XCTAssertNil(unsure.zipToSaveAsHome)
    }

    func testChoosingAPlaceBeforeTheHomeZipCodeArrivesCounts() async {
        home = "72712"
        let viewModel = makeViewModel()
        viewModel.editZip()
        viewModel.zipDraft = "59001"
        viewModel.submitZip()
        await viewModel.begin()
        XCTAssertEqual(viewModel.search?.zip, "59001")
        XCTAssertEqual(viewModel.otherHomeZip, "72712")
    }

    // MARK: - The setting

    func testTheSettingOffersARememberedZipCodeAndSavesItOnlyWhenAsked() async {
        savedZip.save("38017")
        let setting = HomeZipSetting(apiClient: api, savedZip: savedZip)
        await setting.load()
        XCTAssertTrue(setting.isKnown)
        XCTAssertNil(setting.zip)
        setting.edit()
        XCTAssertEqual(setting.draft, "38017")
        XCTAssertNil(home)

        var isSaved = await setting.save()
        XCTAssertTrue(isSaved)
        XCTAssertEqual(home, "38017")
        XCTAssertEqual(setting.zip, "38017")

        for (draft, error) in [("380", "Enter a five-digit ZIP code."), ("00000", "We don’t know that ZIP code.")] {
            setting.draft = draft
            isSaved = await setting.save()
            XCTAssertFalse(isSaved)
            XCTAssertEqual(setting.draftError, error)
            XCTAssertEqual(setting.zip, "38017")
        }

        await setting.remove()
        XCTAssertNil(home)
        XCTAssertNil(setting.zip)
        XCTAssertNil(savedZip.home)
    }

    func testTheSettingSaysWhenItCannotCheckOrRemove() async {
        home = "72712"
        let setting = HomeZipSetting(apiClient: api, savedZip: savedZip)
        await setting.load()
        homeFails = true
        await setting.load()
        XCTAssertEqual(setting.zip, "72712")
        XCTAssertEqual(setting.errorMessage, "We couldn’t check your home ZIP code.")
        await setting.remove()
        XCTAssertEqual(setting.zip, "72712")
        XCTAssertEqual(setting.errorMessage, "We couldn’t remove your home ZIP code. Try again.")

        savedZip.clear()
        setting.accountChanged(to: UUID())
        XCTAssertNil(setting.zip)
        XCTAssertNil(setting.errorMessage)
    }

    func testALateReplyIsNotKeptAfterSigningOut() async {
        home = "72712"
        let zips = savedZip!
        let late = Task { try? await zips.refreshHome(with: api) }
        await Task.yield()
        zips.clear()
        _ = await late.value
        XCTAssertNil(zips.home)
    }

    // MARK: - Searching

    func testAsksNothingUntilAZipCodeIsSubmitted() async {
        let viewModel = await begun()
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
        let viewModel = await begun()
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

    func testRejectsAnInvalidZipCode() async {
        let viewModel = await begun()
        viewModel.zipDraft = "3801"
        viewModel.submitZip()
        XCTAssertEqual(viewModel.zipError, "Enter a five-digit ZIP code.")
        XCTAssertTrue(viewModel.isEditingZip)
        XCTAssertNil(viewModel.search)
        XCTAssertNil(savedZip.value)
        viewModel.zipDraft = "38017"
        XCTAssertNil(viewModel.zipError)
    }

    func testStartsWithTheSavedZipCodeAndTheFirstUsefulDay() async {
        savedZip.save("38017")
        let playing = await begun()
        XCTAssertEqual(playing.search, .init(zip: "38017", date: "2026-12-25"))
        let coming = await begun(releaseDate: "2027-01-08")
        XCTAssertEqual(coming.search, .init(zip: "38017", date: "2027-01-08"))
    }

    func testChangingTheDayOrZipCodeSearchesAgain() async {
        savedZip.save("38017")
        let viewModel = await begun()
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
        let viewModel = await begun()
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
        let viewModel = await begun()
        await viewModel.load()
        XCTAssertEqual(viewModel.statusText, ShowtimesResponse.busyText)

        answer(200)
        viewModel.retry()
        await viewModel.load()
        XCTAssertEqual(viewModel.statusText, "Showtimes at 1 theater.")
    }

    func testAnOlderSearchNeverReplacesANewerOne() async {
        savedZip.save("38017")
        let viewModel = await begun()
        let older = Task { await viewModel.load() }
        await Task.yield()
        viewModel.changeDate("2026-12-26")
        await older.value
        XCTAssertEqual(viewModel.state, .loading)
    }

    func testSigningOutForgetsTheZipCode() async throws {
        savedZip.save("38017")
        home = "72712"
        _ = try await savedZip.refreshHome(with: api)
        let authClient = MockSupabaseAuthClient()
        let store = AuthStore(authClient: authClient, savedZip: savedZip)
        authClient.emit(.initialSession, session: MockSupabaseAuthClient.makeSession())
        await wait { store.state != .unknown }
        XCTAssertEqual(savedZip.start, "72712")

        authClient.emit(.signedOut, session: nil)
        await wait { store.state == .signedOut }
        XCTAssertNil(savedZip.start)
    }

    private func wait(until condition: () -> Bool) async {
        let deadline = Date().addingTimeInterval(30)
        while !condition() && Date() < deadline { await Task.yield() }
    }
}

struct ShowtimesStubTokenProvider: AuthTokenProviding {
    func currentAccessToken() async throws -> String { "test-access-token" }
}
