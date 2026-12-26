import SwiftUI
import XCTest
@testable import Moviecal

/// The invite sheet, with a made-up link that must never be drawn. An
/// extension, so the lane without a simulator skips these.
extension AppShellSnapshotTests {
    private struct Token: AuthTokenProviding {
        func currentAccessToken() async throws -> String { "token" }
    }

    private func answer(_ status: Int, _ body: String) {
        MockURLProtocol.requestHandler = { request in
            let response = HTTPURLResponse(
                url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil
            )!
            return (response, Data(body.utf8))
        }
    }

    private func inviteSnapshot(
        _ viewModel: InviteLinkViewModel, named name: String, size: DynamicTypeSize = .large
    ) {
        assertSnapshot(of: InviteLinkView(viewModel: viewModel, onUnavailable: {}).dynamicTypeSize(size), named: name)
    }

    func testInviteLinkSnapshots() async {
        defer { MockURLProtocol.requestHandler = nil }
        let viewModel = InviteLinkViewModel(
            watchlistId: "s1",
            listName: "Movie Night",
            apiClient: APIClient(
                environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
                tokenProvider: Token(),
                session: MockURLProtocol.makeSession()
            ),
            copyToClipboard: { _ in }
        )
        inviteSnapshot(viewModel, named: "Invite-Start")

        answer(201, #"{"inviteUrl":"https://moviecal.test/watchlist/invite/made-up"}"#)
        await viewModel.create()
        inviteSnapshot(viewModel, named: "Invite-Created")

        await viewModel.create()
        viewModel.copyLink()
        inviteSnapshot(viewModel, named: "Invite-Replaced-LargeText", size: .accessibility3)

        answer(500, "{}")
        await viewModel.turnOff()
        inviteSnapshot(viewModel, named: "Invite-Error")

        answer(200, #"{"revoked":true}"#)
        await viewModel.turnOff()
        inviteSnapshot(viewModel, named: "Invite-TurnedOff")

        answer(404, "{}")
        await viewModel.create()
        inviteSnapshot(viewModel, named: "Invite-Unavailable")
    }
}
