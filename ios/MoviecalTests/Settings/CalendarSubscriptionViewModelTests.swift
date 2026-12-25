import XCTest
@testable import Moviecal

@MainActor
final class CalendarSubscriptionViewModelTests: XCTestCase {
    private var baseURL: URL!

    override func setUp() {
        super.setUp()
        baseURL = URL(string: "https://api.moviecal.test")!
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        baseURL = nil
        super.tearDown()
    }

    private func makeClient() -> APIClient {
        APIClient(
            environment: APIEnvironment(baseURL: baseURL),
            tokenProvider: StubTokenProvider(),
            session: MockURLProtocol.makeSession()
        )
    }

    func testInitialStateIsIdle() {
        let viewModel = CalendarSubscriptionViewModel(apiClient: makeClient())
        XCTAssertEqual(viewModel.state, .idle)
    }

    func testLoadSuccessPopulatesLoadedState() async {
        let json = #"{ "subscriptionUrl": "https://calendar.example.test/" }"#
            .data(using: .utf8)!

        MockURLProtocol.requestHandler = { request in
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, json)
        }

        let viewModel = CalendarSubscriptionViewModel(apiClient: makeClient())
        await viewModel.load()

        XCTAssertEqual(
            viewModel.state,
            .loaded(URL(string: "https://calendar.example.test/")!)
        )
    }

    func testLoadFailurePopulatesFailedStateWithMessage() async {
        MockURLProtocol.requestHandler = { _ in
            throw URLError(.notConnectedToInternet)
        }

        let viewModel = CalendarSubscriptionViewModel(apiClient: makeClient())
        await viewModel.load()

        guard case .failed(let message) = viewModel.state else {
            return XCTFail("Expected .failed, got \(viewModel.state)")
        }
        XCTAssertFalse(message.isEmpty)
    }

    func testWebcalURLKeepsEverythingButTheScheme() {
        XCTAssertEqual(
            CalendarSubscriptionViewModel.webcalURL(
                for: URL(string: "https://calendar.example.test:8443/api/calendar/made-up-token")!
            ),
            URL(string: "webcal://calendar.example.test:8443/api/calendar/made-up-token")
        )
        XCTAssertEqual(
            CalendarSubscriptionViewModel.webcalURL(for: URL(string: "http://localhost:3100/feed")!),
            URL(string: "webcal://localhost:3100/feed")
        )
        XCTAssertNil(CalendarSubscriptionViewModel.webcalURL(for: URL(string: "file:///feed")!))
    }

    func testCopyAndOpenUseTheNewLinkAfterAReset() async {
        var requestCount = 0
        MockURLProtocol.requestHandler = { request in
            requestCount += 1
            let name = requestCount == 1 ? "old" : "new"
            let json = #"{ "subscriptionUrl": "https://calendar.example.test/\#(name)" }"#
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, json.data(using: .utf8)!)
        }
        var copied: [String] = []
        var opened: [URL] = []
        let viewModel = CalendarSubscriptionViewModel(
            apiClient: makeClient(),
            copyToClipboard: { copied.append($0) }
        )
        await viewModel.load()
        viewModel.copyLink()
        XCTAssertTrue(viewModel.didCopyLink)

        viewModel.requestRotation()
        await viewModel.confirmRotation()
        XCTAssertFalse(viewModel.didCopyLink, "The clipboard holds the old link after a reset")

        viewModel.copyLink()
        viewModel.openInAppleCalendar { url, completion in
            opened.append(url)
            completion(true)
        }

        XCTAssertEqual(
            copied,
            ["https://calendar.example.test/old", "https://calendar.example.test/new"]
        )
        XCTAssertEqual(opened, [URL(string: "webcal://calendar.example.test/new")!])
        XCTAssertFalse(viewModel.appleCalendarFailed)
    }

    func testRefusedOpenIsReported() async {
        MockURLProtocol.requestHandler = { request in
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, #"{ "subscriptionUrl": "https://calendar.example.test/" }"#.data(using: .utf8)!)
        }
        let viewModel = CalendarSubscriptionViewModel(apiClient: makeClient())
        await viewModel.load()

        viewModel.openInAppleCalendar { _, completion in completion(false) }

        XCTAssertTrue(viewModel.appleCalendarFailed)
    }

    func testRequestRotationRequiresLoadedState() async {
        let viewModel = CalendarSubscriptionViewModel(apiClient: makeClient())
        XCTAssertEqual(viewModel.state, .idle)

        viewModel.requestRotation()

        XCTAssertFalse(viewModel.isConfirmingRotation)
    }

    func testRequestRotationSetsConfirmingFlag() async {
        let json = #"{ "subscriptionUrl": "https://calendar.example.test/" }"#
            .data(using: .utf8)!
        MockURLProtocol.requestHandler = { request in
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, json)
        }

        let viewModel = CalendarSubscriptionViewModel(apiClient: makeClient())
        await viewModel.load()

        viewModel.requestRotation()

        XCTAssertTrue(viewModel.isConfirmingRotation)
    }

    func testCancelRotationClearsFlagWithoutCallingAPI() async {
        let loadJSON = #"{ "subscriptionUrl": "https://calendar.example.test/" }"#
            .data(using: .utf8)!
        var requestCount = 0
        MockURLProtocol.requestHandler = { request in
            requestCount += 1
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, loadJSON)
        }

        let viewModel = CalendarSubscriptionViewModel(apiClient: makeClient())
        await viewModel.load()
        XCTAssertEqual(requestCount, 1)

        viewModel.requestRotation()
        viewModel.cancelRotation()

        XCTAssertFalse(viewModel.isConfirmingRotation)
        XCTAssertEqual(requestCount, 1, "Cancelling must not issue a rotation request")
        XCTAssertEqual(
            viewModel.state,
            .loaded(URL(string: "https://calendar.example.test/")!)
        )
    }

    func testConfirmRotationSuccessUpdatesURLAndClearsConfirmation() async {
        var requestCount = 0
        MockURLProtocol.requestHandler = { request in
            requestCount += 1
            let json = requestCount == 1
                ? #"{ "subscriptionUrl": "https://calendar.example.test/old" }"#
                : #"{ "subscriptionUrl": "https://calendar.example.test/new" }"#
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, json.data(using: .utf8)!)
        }

        let viewModel = CalendarSubscriptionViewModel(apiClient: makeClient())
        await viewModel.load()
        viewModel.requestRotation()

        await viewModel.confirmRotation()

        XCTAssertFalse(viewModel.isConfirmingRotation)
        XCTAssertNil(viewModel.rotationErrorMessage)
        XCTAssertEqual(
            viewModel.state,
            .loaded(URL(string: "https://calendar.example.test/new")!)
        )
    }

    func testConfirmRotationFailureKeepsPreviousURLAndSetsError() async {
        var requestCount = 0
        MockURLProtocol.requestHandler = { request in
            requestCount += 1
            if requestCount == 1 {
                let json = #"{ "subscriptionUrl": "https://calendar.example.test/old" }"#
                    .data(using: .utf8)!
                let response = HTTPURLResponse(
                    url: request.url!,
                    statusCode: 200,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]
                )!
                return (response, json)
            }
            throw URLError(.notConnectedToInternet)
        }

        let viewModel = CalendarSubscriptionViewModel(apiClient: makeClient())
        await viewModel.load()
        viewModel.requestRotation()

        await viewModel.confirmRotation()

        XCTAssertFalse(viewModel.isConfirmingRotation)
        XCTAssertEqual(
            viewModel.state,
            .loaded(URL(string: "https://calendar.example.test/old")!),
            "A failed rotation must leave the previously displayed URL intact"
        )
        XCTAssertNotNil(viewModel.rotationErrorMessage)
    }

    func testDismissRotationErrorClearsMessage() async {
        var requestCount = 0
        MockURLProtocol.requestHandler = { request in
            requestCount += 1
            if requestCount == 1 {
                let json = #"{ "subscriptionUrl": "https://calendar.example.test/old" }"#
                    .data(using: .utf8)!
                let response = HTTPURLResponse(
                    url: request.url!,
                    statusCode: 200,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]
                )!
                return (response, json)
            }
            throw URLError(.notConnectedToInternet)
        }

        let viewModel = CalendarSubscriptionViewModel(apiClient: makeClient())
        await viewModel.load()
        viewModel.requestRotation()
        await viewModel.confirmRotation()
        XCTAssertNotNil(viewModel.rotationErrorMessage)

        viewModel.dismissRotationError()

        XCTAssertNil(viewModel.rotationErrorMessage)
    }

    func testRetryAfterFailureCanSucceed() async {
        var requestCount = 0
        MockURLProtocol.requestHandler = { request in
            requestCount += 1
            if requestCount == 1 {
                throw URLError(.notConnectedToInternet)
            }
            let json = #"{ "subscriptionUrl": "https://calendar.example.test/" }"#
                .data(using: .utf8)!
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, json)
        }

        let viewModel = CalendarSubscriptionViewModel(apiClient: makeClient())
        await viewModel.load()
        guard case .failed = viewModel.state else {
            return XCTFail("Expected first load to fail, got \(viewModel.state)")
        }

        await viewModel.load()
        XCTAssertEqual(
            viewModel.state,
            .loaded(URL(string: "https://calendar.example.test/")!)
        )
    }
}

private struct StubTokenProvider: AuthTokenProviding {
    func currentAccessToken() async throws -> String {
        "test-access-token"
    }
}
