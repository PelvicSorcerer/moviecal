import XCTest
@testable import Moviecal

final class SiteLinksTests: XCTestCase {
    private func links(_ address: String) -> [String] {
        let links = SiteLinks(environment: APIEnvironment(baseURL: URL(string: address)!))
        return [links.createAccount, links.forgotPassword, links.privacy].map(\.url.absoluteString)
    }

    func testPagesAreOnTheConfiguredSite() {
        XCTAssertEqual(links("https://moviecal.test"), [
            "https://moviecal.test/sign-up",
            "https://moviecal.test/forgot-password",
            "https://moviecal.test/privacy",
        ])
    }

    func testTrailingSlashAndPortAreKept() {
        XCTAssertEqual(links("http://localhost:3100/"), [
            "http://localhost:3100/sign-up",
            "http://localhost:3100/forgot-password",
            "http://localhost:3100/privacy",
        ])
    }
}
