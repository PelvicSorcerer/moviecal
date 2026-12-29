import XCTest
@testable import Moviecal

/// Who can change a shared list's order: the owner's choice, and what it means for
/// everyone else. Uses the server of `ListOrderViewModelTests`.
extension ListOrderViewModelTests {
    /// The owner chose "Only me", and this person is someone else on the list.
    private func keepToOwner() {
        canChange = false
        onlyOwnerCanChange = true
        canChangeOwn = true
    }

    private func detail(_ viewModel: WatchlistDetailViewModel) throws -> WatchlistDetail {
        try XCTUnwrap(viewModel.loadedDetail)
    }

    // MARK: - The owner's setting

    func testTheOwnerSwitchesBothWaysAndTheOrderStays() async throws {
        role = "owner"
        let viewModel = await opened(arranged)
        for onlyOwner in [true, false] {
            viewModel.startChoosingWhoCanOrder()
            XCTAssertTrue(viewModel.isChoosingWhoCanOrder)
            await viewModel.setOnlyOwnerCanChangeOrder(onlyOwner)

            XCTAssertFalse(viewModel.isChoosingWhoCanOrder)
            XCTAssertFalse(viewModel.isSavingWhoCanOrder)
            XCTAssertEqual(try detail(viewModel).onlyOwnerCanChangeOrder, onlyOwner)
            XCTAssertTrue(try detail(viewModel).canChange(.list))
            XCTAssertEqual(order(viewModel), "abc|d")
        }
        XCTAssertEqual(requests, [
            #"PATCH /order {"onlyOwnerCanChange":true}"#, #"PATCH /order {"onlyOwnerCanChange":false}"#,
        ])

        viewModel.startChoosingWhoCanOrder()
        await viewModel.setOnlyOwnerCanChangeOrder(false)
        XCTAssertEqual(requests.count, 2, "It was chosen already")
        XCTAssertFalse(viewModel.isChoosingWhoCanOrder)
    }

    func testOnlyTheOwnerOfASharedListHasTheSetting() async {
        let viewModel = await opened(arranged)
        viewModel.startChoosingWhoCanOrder()
        XCTAssertFalse(viewModel.isChoosingWhoCanOrder)
        await viewModel.setOnlyOwnerCanChangeOrder(true)
        XCTAssertEqual(requests, [])

        func offers(_ kind: WatchlistSummary.Kind, _ role: WatchlistSummary.Role) -> Bool {
            WatchlistSummary(id: "l", kind: kind, name: "L", ownerUserId: "u", role: role, canEdit: true).canChooseWhoOrders
        }
        XCTAssertTrue(offers(.shared, .owner))
        XCTAssertFalse(offers(.shared, .editor))
        XCTAssertFalse(offers(.personal, .owner))
    }

    func testAChoiceThatIsNotSavedSaysSoAndCanBeMadeAgain() async throws {
        role = "owner"
        failures = [1: 500]
        let viewModel = await opened(arranged)
        viewModel.startChoosingWhoCanOrder()

        await viewModel.setOnlyOwnerCanChangeOrder(true)
        XCTAssertTrue(viewModel.isChoosingWhoCanOrder)
        XCTAssertNotNil(viewModel.whoCanOrderErrorMessage)
        XCTAssertFalse(try detail(viewModel).onlyOwnerCanChangeOrder)

        await viewModel.setOnlyOwnerCanChangeOrder(true)
        XCTAssertFalse(viewModel.isChoosingWhoCanOrder)
        XCTAssertNil(viewModel.whoCanOrderErrorMessage)
        XCTAssertTrue(try detail(viewModel).onlyOwnerCanChangeOrder)
    }

    func testAChoiceWhoseAnswerWasLostCountsOnceTheListHasIt() async throws {
        role = "owner"
        failures = [1: 0]
        let viewModel = await opened(arranged)
        viewModel.startChoosingWhoCanOrder()
        onlyOwnerCanChange = true

        await viewModel.setOnlyOwnerCanChangeOrder(true)

        XCTAssertFalse(viewModel.isChoosingWhoCanOrder)
        XCTAssertNil(viewModel.whoCanOrderErrorMessage)
        XCTAssertTrue(try detail(viewModel).onlyOwnerCanChangeOrder)
    }

    func testTheSettingClosesForSomeoneWhoNoLongerOwnsTheList() async {
        role = "owner"
        failures = [1: 403]
        refusalCode = ""
        let viewModel = await opened(arranged)
        viewModel.startChoosingWhoCanOrder()
        role = "editor"

        await viewModel.setOnlyOwnerCanChangeOrder(true)

        XCTAssertFalse(viewModel.isChoosingWhoCanOrder)
    }

    // MARK: - Everyone else

    func testAReplyWithoutTheChoiceMeansEveryone() async throws {
        let viewModel = await opened(arranged)

        XCTAssertFalse(try detail(viewModel).onlyOwnerCanChangeOrder)
        XCTAssertFalse(try detail(viewModel).isKeptByOwner(.list))
        viewModel.startArranging(.list)
        XCTAssertTrue(viewModel.isArranging)
    }

    func testOthersSeeTheOrderAndMakeOnlyTheirOwn() async throws {
        keepToOwner()
        let viewModel = await opened(arranged)
        XCTAssertEqual(order(viewModel), "abc|d")
        XCTAssertTrue(try detail(viewModel).isKeptByOwner(.list))
        XCTAssertFalse(try detail(viewModel).isKeptByOwner(.own))
        XCTAssertEqual(try detail(viewModel).changeableOrders, [.own])

        viewModel.startArranging(.list)
        XCTAssertFalse(viewModel.isArranging)
        viewModel.startNewOrder()
        XCTAssertFalse(viewModel.isAskingWhoFor)
        XCTAssertTrue(viewModel.isArranging)
        viewModel.changeOrder(.place("d", after: nil), in: .own)
        await viewModel.orderTask?.value

        XCTAssertEqual(requests, [#"PUT /items/d/own-place {"afterItemId":null}"#])
        XCTAssertNil(viewModel.orderErrorMessage)
    }

    func testARefusedMoveSaysWhyAndKeepsMovesInOnesOwnOrder() async throws {
        canChangeOwn = true
        let viewModel = await opened(arranged)
        viewModel.startArranging(.list)
        keepToOwner()
        failures = [1: 403]
        refusalCode = "only_owner_can_change"

        viewModel.changeOrder(.place("c", after: nil))
        viewModel.changeOrder(.place("d", after: nil))
        viewModel.changeOrder(.place("b", after: nil), in: .own)
        await viewModel.orderTask?.value

        XCTAssertEqual(requests, [
            #"PUT /items/c/place {"afterItemId":null}"#, #"PUT /items/b/own-place {"afterItemId":null}"#,
        ])
        XCTAssertEqual(order(viewModel), "abc|d")
        XCTAssertEqual(order(viewModel, .own), "b|acd")
        XCTAssertFalse(viewModel.isArranging)
        XCTAssertTrue(try XCTUnwrap(viewModel.orderErrorMessage).contains("Only the list’s owner"))
    }

    func testAChangeMadeAfterTheChoiceArrivedSaysWhy() async throws {
        let viewModel = await opened(arranged)
        // Such as while "Clear List Order?" was on screen.
        keepToOwner()
        await viewModel.load()

        viewModel.changeOrder(.clear)

        XCTAssertEqual(requests, [])
        XCTAssertEqual(order(viewModel), "abc|d")
        XCTAssertTrue(try XCTUnwrap(viewModel.orderErrorMessage).contains("Only the list’s owner"))
    }

    func testHelpMeOrderSaysWhyItEnds() async throws {
        let viewModel = await opened(arranged)
        viewModel.startHelping(with: .list)
        let helper = try XCTUnwrap(viewModel.helper)
        XCTAssertEqual(helper.picked, ["d"])
        helper.start()
        await helper.task?.value
        keepToOwner()
        failures = [1: 403]
        refusalCode = "only_owner_can_change"

        helper.answer(.movie)
        helper.answer(.movie)
        await helper.task?.value

        XCTAssertEqual(helper.step, .readOnly)
        XCTAssertEqual(helper.readOnlyExplanation, ListOrderText.keptByOwner)
        await viewModel.finishHelping()?.value
        XCTAssertEqual(order(viewModel), "abc|d")
        XCTAssertTrue(try detail(viewModel).isKeptByOwner(.list))
    }

    // MARK: - Starting an order

    func testEveryoneOnTheListStartsArrangingWithAFilterOn() async {
        canChangeOwn = true
        let viewModel = await opened(arranged)
        viewModel.arrange(WatchlistArrangement(sort: .custom, filter: .upcoming))

        viewModel.startNewOrder()
        XCTAssertTrue(viewModel.isAskingWhoFor)
        viewModel.startArranging(.list)

        XCTAssertTrue(viewModel.isArranging)
        XCTAssertEqual(viewModel.arrangement, WatchlistArrangement(sort: .custom, filter: .all))
    }
}
