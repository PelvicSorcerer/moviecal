import XCTest
@testable import Moviecal

@MainActor
final class ImportListViewModelTests: XCTestCase {
    private var server = FakeImportServer()

    override func setUp() {
        super.setUp()
        server = FakeImportServer()
        MockURLProtocol.requestHandler = server.handle
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private func pasted(_ text: String) async -> ImportListViewModel {
        let viewModel = ImportListViewModel(apiClient: FakeImportServer.makeClient())
        await viewModel.loadLists()
        viewModel.text = text
        viewModel.findMatches()
        await viewModel.matchTask?.value
        return viewModel
    }

    func testListsKeepOnlyEditableAndDefaultToPersonal() async {
        let viewModel = await pasted("")

        XCTAssertEqual(viewModel.lists.map(\.id), ["s1", "p1"])
        XCTAssertEqual(viewModel.watchlistId, "p1")
    }

    func testEmptyPasteIsRefused() async {
        let viewModel = await pasted("\n  \n***\n")

        XCTAssertNil(viewModel.rows)
        XCTAssertEqual(viewModel.inputError, "Paste at least one movie title.")
        XCTAssertTrue(server.matchedLines.isEmpty)
    }

    func testMoreThanTwoHundredLinesIsRefused() async {
        let viewModel = await pasted((1...201).map { "Movie \($0)" }.joined(separator: "\n"))

        XCTAssertNil(viewModel.rows)
        XCTAssertEqual(viewModel.inputError, "That is 201 titles. Paste up to 200 at a time.")
    }

    func testTwoHundredLinesAreAccepted() async {
        let viewModel = await pasted((1...200).map { "Movie \($0)" }.joined(separator: "\n\n"))

        XCTAssertEqual(viewModel.rows?.count, 200)
        XCTAssertEqual(server.matchedLines.count, 200)
    }

    func testLinesAreSentAsTypedAndSortedIntoCheckAndMatched() async {
        let viewModel = await pasted("1. Heat (1995) ★★★★\nAmbiguous + Twin\n- ★★★★ x")

        XCTAssertTrue(server.matchedQueries.contains { $0.contains("%2B") })
        XCTAssertEqual(Set(server.matchedLines), ["1. Heat (1995) ★★★★", "Ambiguous + Twin", "- ★★★★ x"])
        XCTAssertEqual(viewModel.matched.map(\.line), ["1. Heat (1995) ★★★★"])
        // The server read no title in the last line.
        XCTAssertEqual(viewModel.needsCheck.map(\.line), ["Ambiguous + Twin"])
        XCTAssertTrue(server.added.isEmpty, "Nothing is saved before confirming")
    }

    func testFailedSearchCanBeRetried() async {
        server.failingLines = ["Heat"]
        let viewModel = await pasted("Heat\nArrival")
        XCTAssertTrue(viewModel.hasFailedSearches)
        XCTAssertEqual(viewModel.matched.map(\.line), ["Arrival"])

        server.failingLines = []
        viewModel.retryFailedSearches()
        await viewModel.matchTask?.value

        XCTAssertFalse(viewModel.hasFailedSearches)
        XCTAssertEqual(viewModel.matched.map(\.line), ["Heat", "Arrival"])
        XCTAssertEqual(server.matchedLines.filter { $0 == "Arrival" }.count, 1)
    }

    func testSavesLastLineFirstOnceEachAndReportsDuplicates() async {
        server.alreadyOnList = [FakeImportServer.id("Arrival")]
        let viewModel = await pasted("Heat\nArrival\nAlien\nHeat")
        XCTAssertEqual(viewModel.saveCount, 3)

        await viewModel.save()

        XCTAssertEqual(server.added, ["Alien", "Arrival", "Heat"].map(FakeImportServer.id))
        XCTAssertEqual(viewModel.saveResult, .init(added: 2, existing: 1, listName: "My Watchlist"))
        XCTAssertNil(viewModel.orderedList, "Nobody has ordered this list")
        XCTAssertTrue(viewModel.isDone)
    }

    /// There, new movies go to the bottom, oldest addition first.
    func testAnArrangedListGetsTheFirstLineFirst() async {
        server.isArranged = true
        let viewModel = await pasted("Heat\nArrival\nAlien")

        await viewModel.save()

        XCTAssertEqual(server.added, ["Heat", "Arrival", "Alien"].map(FakeImportServer.id))
        XCTAssertEqual(
            viewModel.saveResultText, "Added 3 movies to My Watchlist. They’re at the bottom until you place them."
        )
        XCTAssertNil(viewModel.helper, "Importing asks nothing by itself")
        viewModel.startHelping()
        XCTAssertEqual(viewModel.helper?.step, .picking)
        XCTAssertEqual(viewModel.helper?.rows.waiting.count, 3)
        viewModel.finishHelping()
        XCTAssertNotNil(viewModel.orderedList, "Nothing was placed, so the offer stays")

        viewModel.startHelping()
        server.canChangeOrder = false
        if let first = viewModel.helper?.rows.waiting.first { viewModel.helper?.toggle(first.id) }
        viewModel.helper?.start()
        await viewModel.helper?.task?.value
        XCTAssertEqual(viewModel.helper?.step, .readOnly)
        viewModel.finishHelping()
        XCTAssertNil(viewModel.orderedList, "They can no longer change the order")
    }

    func testFailedSaveStaysAndCanBeSavedAgain() async {
        server.failingAdds = [FakeImportServer.id("Arrival")]
        let viewModel = await pasted("Heat\nArrival\nAmbiguous")

        await viewModel.save()

        XCTAssertEqual(viewModel.matched.map(\.line), ["Arrival"])
        XCTAssertTrue(viewModel.matched[0].saveFailed)
        XCTAssertEqual(viewModel.needsCheck.map(\.line), ["Ambiguous"])
        XCTAssertFalse(viewModel.isDone)

        server.failingAdds = []
        await viewModel.save()

        XCTAssertEqual(viewModel.matched, [])
        XCTAssertEqual(viewModel.saveResult?.added, 1)
    }

    func testTooManyLookupsSaysToWait() async {
        let wait = "Too many movie lookups are happening right now. Wait a minute, then try again."
        server.failingLines = ["Heat"]
        let viewModel = await pasted("Heat\nArrival")
        XCTAssertEqual(viewModel.needsCheck.map(\.failureText), ["The search for this line failed."])

        server.isLimited = true
        viewModel.retryFailedSearches()
        await viewModel.matchTask?.value
        XCTAssertEqual(viewModel.needsCheck.map(\.failureText), [wait])

        await viewModel.save()
        XCTAssertEqual(viewModel.saveResultText, "Added 0 movies to My Watchlist. Some could not be saved. \(wait)")

        server.isLimited = false
        server.failingAdds = [FakeImportServer.id("Arrival")]
        await viewModel.save()
        XCTAssertEqual(viewModel.saveResultText, "Added 0 movies to My Watchlist. Some could not be saved. Try saving again.")
    }

    func testChooseRemoveAndStartOver() async throws {
        let viewModel = await pasted("Ambiguous\nHeat")
        let check = try XCTUnwrap(viewModel.needsCheck.first)

        viewModel.choose(check.suggestions[0], forRow: check.id)
        XCTAssertEqual(viewModel.matched.map(\.line), ["Ambiguous", "Heat"])

        viewModel.remove(check.id)
        XCTAssertEqual(viewModel.matched.map(\.line), ["Heat"])

        viewModel.startOver()
        XCTAssertNil(viewModel.rows)
        XCTAssertEqual(viewModel.text, "Ambiguous\nHeat")
    }
}
