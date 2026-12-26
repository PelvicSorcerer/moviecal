import XCTest
@testable import Moviecal

/// Only an unfolded iPhone Duo in portrait moves the search field (MOV-599).
final class SearchFieldPositionTests: XCTestCase {
    private func position(phone: Bool, regularWidth: Bool, verticalToolbar: Bool) -> SearchFieldPosition {
        SearchFieldPosition(isPhone: phone, isRegularWidth: regularWidth, hasVerticalToolbar: verticalToolbar)
    }

    func testUnfoldedPortraitPutsTheFieldBelowTheTitle() {
        XCTAssertEqual(position(phone: true, regularWidth: true, verticalToolbar: false), .belowTitle)
    }

    func testUnfoldedLandscapeStaysAutomatic() {
        XCTAssertEqual(position(phone: true, regularWidth: true, verticalToolbar: true), .automatic)
    }

    func testFoldedAndOtherPhonesStayAutomatic() {
        XCTAssertEqual(position(phone: true, regularWidth: false, verticalToolbar: true), .automatic)
        XCTAssertEqual(position(phone: true, regularWidth: false, verticalToolbar: false), .automatic)
    }

    func testIPadStaysAutomatic() {
        XCTAssertEqual(position(phone: false, regularWidth: true, verticalToolbar: false), .automatic)
    }
}
