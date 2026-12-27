import XCTest
@testable import Moviecal

final class InviteTokenTests: XCTestCase {
    private let token = "made-up-token_123"

    private func parse(_ text: String, site: String = "https://moviecal.pelvicsorcerer.com") -> String? {
        InviteToken(pasted: text, site: URL(string: site)!)?.value
    }

    func testAcceptsBothWebsiteAddresses() {
        for text in [
            "https://moviecal.pelvicsorcerer.com/watchlist/invite/\(token)",
            "https://moviecal-nine.vercel.app/watchlist/invite/\(token)",
            "  https://moviecal.pelvicsorcerer.com/watchlist/invite/\(token)/\n",
            "HTTPS://MovieCal.PelvicSorcerer.com/watchlist/invite/\(token)?utm=x#top",
            "Join my list: https://moviecal.pelvicsorcerer.com/watchlist/invite/\(token). See you there",
        ] {
            XCTAssertEqual(parse(text), token, text)
        }
    }

    func testAcceptsTheSiteThisBuildTalksTo() {
        let local = "http://localhost:3100/watchlist/invite/\(token)"
        XCTAssertEqual(parse(local, site: "http://localhost:3100"), token)
        XCTAssertNil(parse(local))
        XCTAssertNil(parse(local, site: "http://localhost:3000"))
    }

    func testRefusesEverythingElse() {
        for text in [
            "",
            token,
            "http://moviecal.pelvicsorcerer.com/watchlist/invite/\(token)",
            "https://example.com/watchlist/invite/\(token)",
            "https://moviecal.pelvicsorcerer.com.example.com/watchlist/invite/\(token)",
            "https://moviecal.pelvicsorcerer.com@example.com/watchlist/invite/\(token)",
            "https://someone@moviecal.pelvicsorcerer.com/watchlist/invite/\(token)",
            "https://moviecal.pelvicsorcerer.com:8443/watchlist/invite/\(token)",
            "https://moviecal.pelvicsorcerer.com/watchlist/\(token)",
            "https://moviecal.pelvicsorcerer.com/api/calendar/\(token)",
            "https://moviecal.pelvicsorcerer.com/watchlist/invite/short",
            "https://moviecal.pelvicsorcerer.com/watchlist/invite/\(token)/more",
            "https://moviecal.pelvicsorcerer.com/watchlist/invite/\(token)%2Fmore",
            "https://moviecal.pelvicsorcerer.com/watchlist/invite/" + String(repeating: "a", count: 129),
        ] {
            XCTAssertNil(parse(text), text)
        }
    }

    func testPrintingATokenHidesIt() {
        let parsed = InviteToken(pasted: FakeInviteServer.link, site: URL(string: "https://moviecal.test")!)!
        var dumped = ""
        dump(parsed, to: &dumped)
        for text in ["\(parsed)", String(reflecting: parsed), dumped] {
            XCTAssertFalse(text.contains(parsed.value), text)
        }
    }

    func testWhichTappedLinksAreInvites() {
        let site = URL(string: "https://moviecal.test")!
        let invites = [
            FakeInviteServer.link,
            "https://moviecal.pelvicsorcerer.com/watchlist/invite/short",
            "https://moviecal.test/watchlist/invite/\(token)",
        ]
        let circles = [
            FakeCircleServer.link,
            "https://moviecal.pelvicsorcerer.com/friends/join/short",
            "https://moviecal.test/friends/join/\(token)",
        ]
        let others = [
            "https://example.com/watchlist/invite/\(token)",
            "https://moviecal.pelvicsorcerer.com/watchlist/\(token)",
            "https://moviecal.pelvicsorcerer.com/friends/invite/\(token)",
            "http://moviecal.pelvicsorcerer.com/watchlist/invite/\(token)",
            "https://example.com/friends/join/\(token)",
            "http://moviecal.pelvicsorcerer.com/friends/join/\(token)",
            "https://moviecal.pelvicsorcerer.com/friends",
            "com.googleusercontent.apps.123-abc:/oauth2redirect/google?code=made-up",
        ]
        for link in invites { XCTAssertEqual(InviteToken.kind(of: URL(string: link)!, site: site), .list, link) }
        for link in circles { XCTAssertEqual(InviteToken.kind(of: URL(string: link)!, site: site), .circle, link) }
        for link in others { XCTAssertNil(InviteToken.kind(of: URL(string: link)!, site: site), link) }
    }
}
