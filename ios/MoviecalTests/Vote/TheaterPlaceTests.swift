import CoreLocation
import XCTest
@testable import Moviecal

/// Choosing the ZIP code for a vote at a theater.
@MainActor
final class TheaterPlaceTests: XCTestCase {
    private static let suite = "theater-place-tests"

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        UserDefaults(suiteName: Self.suite)!.removePersistentDomain(forName: Self.suite)
        super.tearDown()
    }

    /// With this home ZIP code on the server, and 72756 as the one nearest to the phone.
    static func makePlace(home: String?, isOffline: Bool = false, refusal: CurrentLocation.Problem? = nil) -> TheaterPlace {
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        MockURLProtocol.requestHandler = { request in
            if isOffline { throw URLError(.notConnectedToInternet) }
            XCTAssertNotEqual(request.httpMethod, "PUT", "Nothing here is saved as home")
            let zip = request.url!.path.hasSuffix("nearest-zip") ? "72756" : home
            let body = #"{"zip":\#(zip.map { "\"\($0)\"" } ?? "null")}"#
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
        }
        return TheaterPlace(apiClient: FakeImportServer.makeClient(), savedZip: SavedZipCode(defaults: defaults)) {
            if let refusal { throw refusal }
            return CLLocationCoordinate2D(latitude: 36.33, longitude: -94.12)
        }
    }

    func testItStartsAtHomeAndAnotherPlaceStaysUntilGoingBack() async {
        let place = Self.makePlace(home: "72712")
        XCTAssertNil(place.zip)
        await place.begin()
        XCTAssertEqual(place.zip, "72712")

        await place.useCurrentLocation()
        XCTAssertEqual(place.zip, "72756")
        await place.begin()
        XCTAssertEqual(place.zip, "72756", "Choosing home and theater again keeps it")
        XCTAssertNil(SavedZipCode(defaults: UserDefaults(suiteName: Self.suite)!).value, "It isn't saved")

        place.goHome()
        XCTAssertEqual(place.zip, "72712")
    }

    func testAZipThatIsKnownStaysOnScreenWhileItIsReadAgain() async {
        let place = Self.makePlace(home: "72712")
        await place.begin()
        var isDone = false
        let again = Task {
            await place.begin()
            isDone = true
        }
        while !isDone {
            XCTAssertFalse(place.isLoading)
            XCTAssertEqual(place.zip, "72712")
            await Task.yield()
        }
        await again.value
    }

    func testWithoutAHomeZipOneHasToBeTyped() async {
        for isOffline in [false, true] {
            let place = Self.makePlace(home: nil, isOffline: isOffline)
            await place.begin()
            XCTAssertTrue(place.isEditing)
            for draft in ["", "7271", "abcde", "727121"] {
                place.draft = draft
                XCTAssertNil(place.zip)
            }
            place.draft = " 72712 "
            XCTAssertEqual(place.zip, "72712")
        }
    }

    func testRefusingTheLocationLeavesTyping() async {
        let place = Self.makePlace(home: "72712", refusal: .refused)
        await place.begin()
        await place.useCurrentLocation()

        XCTAssertTrue(place.isEditing)
        XCTAssertNil(place.zip, "Not the one from before, which isn't on screen any more")
        XCTAssertEqual(place.problem, CurrentLocation.Problem.refused.message)
        place.draft = "72756"
        XCTAssertNil(place.problem)
        XCTAssertEqual(place.zip, "72756")
    }
}
