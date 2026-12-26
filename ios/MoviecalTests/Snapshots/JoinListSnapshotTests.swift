import SwiftUI
import XCTest
@testable import Moviecal

/// Each step of "Join a List". An extension, so the lane without a simulator
/// skips these with the other snapshots.
extension AppShellSnapshotTests {
    private func joinSnapshot(_ viewModel: JoinListViewModel, named name: String, size: DynamicTypeSize = .large) {
        let view = NavigationStack {
            JoinListContentView(viewModel: viewModel, onSignIn: {})
                .navigationTitle("Join a List")
                .navigationBarTitleDisplayMode(.inline)
        }
        assertSnapshot(of: view.dynamicTypeSize(size), named: name)
    }

    func testJoinStepSnapshots() async {
        let server = FakeInviteServer()
        MockURLProtocol.requestHandler = server.handle
        defer { MockURLProtocol.requestHandler = nil }
        let viewModel = FakeInviteServer.makeViewModel()
        viewModel.start()
        joinSnapshot(viewModel, named: "Join-Paste")

        viewModel.text = "https://example.com/not-an-invite"
        await viewModel.check()
        joinSnapshot(viewModel, named: "Join-Malformed")

        viewModel.text = FakeInviteServer.link
        await viewModel.check()
        joinSnapshot(viewModel, named: "Join-Invited")
        joinSnapshot(viewModel, named: "Join-Invited-LargeText", size: .accessibility3)

        server.status = 404
        await viewModel.join()
        joinSnapshot(viewModel, named: "Join-Unavailable")

        viewModel.pasteAnother()
        viewModel.text = FakeInviteServer.link
        server.status = 401
        await viewModel.check()
        joinSnapshot(viewModel, named: "Join-SignIn")
    }
}
