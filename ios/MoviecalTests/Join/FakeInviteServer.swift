import Foundation
@testable import Moviecal

/// Answers the two invite requests for one made-up link.
final class FakeInviteServer {
    static let link = "https://moviecal.pelvicsorcerer.com/watchlist/invite/made-up-token-for-tests"

    var status = 200
    var name = "Friday Movie Night"
    var alreadyJoined = false
    private(set) var requests: [String] = []
    private(set) var tokens: [String] = []
    private(set) var urls: [String] = []
    private let lock = NSLock()

    @MainActor
    static func makeViewModel() -> JoinListViewModel {
        let apiClient = FakeImportServer.makeClient()
        return JoinListViewModel(apiClient: apiClient, friends: FriendsViewModel(apiClient: apiClient))
    }

    func handle(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        lock.lock()
        defer { lock.unlock() }
        let url = request.url!
        requests.append("\(request.httpMethod!) \(url.path)")
        urls.append(url.absoluteString)
        let body = try JSONDecoder().decode([String: String].self, from: FakeImportServer.body(of: request))
        tokens.append(body["token"]!)

        let answer = switch (status, url.lastPathComponent) {
        case (200, "preview"):
            """
            { "watchlist": { "name": "\(name)" }, "alreadyJoined": \(alreadyJoined), "addsToCalendar": \(!alreadyJoined) }
            """
        case (200, _):
            """
            { "joined": \(!alreadyJoined), "watchlist": { "id": "s1", "kind": "shared", "name": "\(name)",
              "ownerUserId": "u2", "canEdit": true } }
            """
        default:
            #"{ "error": "Invite link is invalid or expired." }"#
        }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!
        return (response, Data(answer.utf8))
    }
}
