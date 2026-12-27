import XCTest
@testable import Moviecal

/// The main tabs' titles share the top row only where there is room (MOV-624).
final class MainTabTitlePositionTests: XCTestCase {
    func testPhoneUsesTheTopRow() {
        XCTAssertEqual(MainTabTitlePosition(isPhone: true), .topRow)
    }

    func testIPadStaysAutomatic() {
        XCTAssertEqual(MainTabTitlePosition(isPhone: false), .automatic)
    }
}
