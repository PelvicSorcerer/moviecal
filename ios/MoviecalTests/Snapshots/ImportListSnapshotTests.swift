import SwiftUI
import XCTest
@testable import Moviecal

/// Each step of "Import a List". An extension, so the lane without a simulator
/// skips these with the other snapshots.
extension AppShellSnapshotTests {
    private func importSnapshot(_ viewModel: ImportListViewModel, named name: String, size: DynamicTypeSize = .large) {
        let view = NavigationStack {
            ImportListContentView(viewModel: viewModel, apiClient: FakeImportServer.makeClient(), onDone: {})
                .navigationTitle("Import a List")
                .navigationBarTitleDisplayMode(.inline)
        }
        assertSnapshot(of: view.dynamicTypeSize(size), named: name)
    }

    func testImportStepSnapshots() async {
        let server = FakeImportServer()
        MockURLProtocol.requestHandler = server.handle
        defer { MockURLProtocol.requestHandler = nil }
        let viewModel = ImportListViewModel(apiClient: FakeImportServer.makeClient())
        await viewModel.loadLists()
        importSnapshot(viewModel, named: "Import-Paste")

        viewModel.text = "Heat (1995)\nAmbiguous Twin\nArrival"
        server.failingLines = ["Arrival"]
        viewModel.findMatches()
        await viewModel.matchTask?.value
        importSnapshot(viewModel, named: "Import-Check")
        importSnapshot(viewModel, named: "Import-Check-LargeText", size: .accessibility3)

        for row in viewModel.needsCheck {
            viewModel.remove(row.id)
        }
        await viewModel.save()
        importSnapshot(viewModel, named: "Import-Done")

        viewModel.startOver()
        server.isArranged = true
        viewModel.text = "Alien\nSolaris"
        viewModel.findMatches()
        await viewModel.matchTask?.value
        await viewModel.save()
        importSnapshot(viewModel, named: "Import-Done-Ordered")
        importSnapshot(viewModel, named: "Import-Done-Ordered-LargeText", size: .accessibility3)
    }
}
