import XCTest
@testable import Moviecal

/// Opening and arranging a list against a server that keeps its order.
/// `HelpMeOrderTests.swift` goes on with it.
@MainActor
final class ListOrderViewModelTests: XCTestCase {
    private struct Stub: AuthTokenProviding {
        func currentAccessToken() async throws -> String { "test-access-token" }
    }

    struct Movie {
        let id: String
        var position: Int?
        var ownPosition: Int?
        /// In everyone's order, which the server works out.
        var everyones: Int?
        var watched = false
        var release = "null"
        var placedAt = "2026-06-20T00:00:00.000Z"
        var roughly = false
        /// Whether it plays near this person's home.
        var near = "unknown"
        var status = "unknown"
    }

    /// Oldest addition first.
    var movies: [Movie] = []
    var canChange = true
    /// The owner's choice. Nil for a reply saved before there was one.
    var onlyOwnerCanChange: Bool?
    var role = "editor"
    private var listKind = "shared"
    /// Nil for a server that doesn't know these orders.
    var canChangeOwn: Bool?
    private var everyonesOrder = "null"
    private var knowsOrders = true
    var requests: [String] = []
    /// Answers the change with this number, counted from 1, with a status (0 for no connection).
    var failures: [Int: Int] = [:]
    /// Sent with those answers.
    var refusalCode = "after_item_not_placed"
    var isOffline = false

    override func setUp() {
        super.setUp()
        MockURLProtocol.requestHandler = { [unowned self] in try self.answer($0) }
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private func answer(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        func respond(_ status: Int, _ body: String = "") -> (HTTPURLResponse, Data) {
            (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
        }
        if isOffline { throw URLError(.notConnectedToInternet) }
        let path = request.url!.path.replacingOccurrences(of: "/api/v1/watchlists/s1", with: "")
        if request.httpMethod == "GET" { return respond(200, listBody) }
        let body = String(decoding: FakeImportServer.body(of: request), as: UTF8.self)
        requests.append("\(request.httpMethod!) \(path)\(body.isEmpty ? "" : " \(body)")")
        if let status = failures[requests.count] {
            if status == 0 { throw URLError(.timedOut) }
            return respond(status, #"{"error":"No.","code":"\#(refusalCode)"}"#)
        }

        if path == "/items" {
            let added = movies.last!.id
            return respond(201, #"{"item":{"id":"\#(added)","addedAt":"","movie":{"id":1,"tmdbId":603,"title":"\#(added)","releaseDate":null,"posterPath":null,"overview":null}}}"#)
        }

        let id = path.split(separator: "/").dropFirst().first.map(String.init) ?? ""
        let sent = (try? JSONSerialization.jsonObject(with: Data(body.utf8))) as? [String: Any]
        if request.httpMethod == "PATCH" {
            onlyOwnerCanChange = sent?["onlyOwnerCanChange"] as? Bool
            return respond(204)
        }
        let isOwn = path.contains("own-")
        let position = isOwn ? \Movie.ownPosition : \Movie.position
        var order = movies.filter { $0[keyPath: position] != nil }
            .sorted { $0[keyPath: position]! < $1[keyPath: position]! }.map(\.id)
        switch (request.httpMethod!, path.hasSuffix("order")) {
        case ("PUT", _):
            order.removeAll { $0 == id }
            if let moved = movies.firstIndex(where: { $0.id == id }) {
                movies[moved].placedAt = String(format: "2026-07-01T00:00:00.%03dZ", requests.count)
                movies[moved].roughly = sent?["roughly"] as? Bool ?? false
            }
            order.insert(id, at: (sent?["afterItemId"] as? String).map { order.firstIndex(of: $0)! + 1 } ?? 0)
        case ("DELETE", false): order.removeAll { $0 == id }
        case ("POST", _): order += sent?["itemIds"] as? [String] ?? []
        default: order = []
        }
        for index in movies.indices {
            // With gaps, as the server has them.
            movies[index][keyPath: position] = order.firstIndex(of: movies[index].id).map { $0 * 10 + 5 }
        }
        return request.httpMethod == "POST" ? respond(200, #"{"placedCount":1}"#) : respond(204)
    }

    private var listBody: String {
        let items = movies.enumerated().reversed().map { index, movie in
            func json(_ position: Int?) -> String {
                position.map { #"{"position":\#($0),"placedAt":"\#(movie.placedAt)","roughly":\#(movie.roughly)}"# } ?? "null"
            }
            return #"{"id":"\#(movie.id)","addedAt":"2026-06-1\#(index)T05:00:00.000Z","watchedAt":\#(movie.watched ? #""2026-06-20T00:00:00.000Z""# : "null")"#
                + (knowsOrders ? #","listPlace":\#(json(movie.position))"# : "")
                + (canChangeOwn == nil ? "" : #","ownPlace":\#(json(movie.ownPosition)),"everyonesPlace":\#(movie.everyones.map(String.init) ?? "null")"#)
                + #","movie":{"id":1,"tmdbId":603,"title":"\#(movie.id)","releaseDate":\#(movie.release),"posterPath":null,"overview":null,"theaterStatus":"\#(movie.status)","nearHome":{"status":"\#(movie.near)","checkedOn":null}}}"#
        }.joined(separator: ",")
        let isArranged = movies.contains { $0.position != nil }
        let choice = onlyOwnerCanChange.map { #","onlyOwnerCanChange":\#($0)"# } ?? ""
        let order = knowsOrders ? #","listOrder":{"arranged":\#(isArranged),"canChange":\#(canChange)\#(choice)}"# : ""
        let isOwnArranged = movies.contains { $0.ownPosition != nil }
        let others = canChangeOwn.map {
            #","ownOrder":{"arranged":\#(isOwnArranged),"canChange":\#($0)},"everyonesOrder":\#(everyonesOrder)"#
        } ?? ""
        return #"{"watchlist":{"id":"s1","kind":"\#(listKind)","name":"Movie Night","ownerUserId":"u2","role":"\#(role)","canEdit":true},"items":[\#(items)],"page":{"limit":50,"nextCursor":null}\#(order)\#(others)}"#
    }

    func opened(_ movies: [Movie]) async -> WatchlistDetailViewModel {
        self.movies = movies
        let client = APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: Stub(), session: MockURLProtocol.makeSession()
        )
        let viewModel = WatchlistDetailViewModel(watchlistId: "s1", apiClient: client)
        await viewModel.load()
        return viewModel
    }

    var arranged: [Movie] {
        [Movie(id: "a", position: 1), Movie(id: "b", position: 2), Movie(id: "c", position: 3), Movie(id: "d")]
    }

    private var unarranged: [Movie] { ["a", "b", "c"].map { Movie(id: $0) } }

    func order(_ viewModel: WatchlistDetailViewModel, _ kind: ListOrderKind = .list) -> String {
        guard case .loaded(let detail) = viewModel.state else { return "not loaded" }
        let rows = ListOrderRows(detail.items.shown(.toWatch), in: kind)
        return rows.placed.map(\.id).joined() + "|" + rows.waiting.map(\.id).joined()
    }

    // MARK: - Opening

    func testAnArrangedListOpensInItsOrderAndAnyOtherOnSoonestFirst() async {
        let first = await opened(arranged)
        XCTAssertEqual(first.arrangement.sort, .custom)
        XCTAssertEqual(order(first), "abc|d")

        let second = await opened(unarranged)
        XCTAssertEqual(second.arrangement.sort, .releaseSoonest)
    }

    func testAReplyWithoutTheNewFieldsCountsAsNotArranged() async {
        knowsOrders = false
        let viewModel = await opened(arranged)

        XCTAssertEqual(order(viewModel), "|abcd")
        XCTAssertEqual(viewModel.arrangement.sort, .releaseSoonest)
        viewModel.arrange(WatchlistArrangement(sort: .custom))
        XCTAssertFalse(viewModel.isArranging)
    }

    func testAnotherSortIsKeptAndDoesNotChangeTheOrder() async {
        let viewModel = await opened(arranged)

        viewModel.arrange(WatchlistArrangement(sort: .title))
        await viewModel.load()

        XCTAssertEqual(viewModel.arrangement.sort, .title)
        XCTAssertEqual(requests, [])
        viewModel.arrange(WatchlistArrangement(sort: .custom))
        XCTAssertFalse(viewModel.isArranging, "It has an order to show")
    }

    func testAnOrderThatIsClearedMeanwhileGoesBackToSoonestFirst() async {
        let viewModel = await opened(arranged)

        movies = unarranged
        await viewModel.load()

        XCTAssertEqual(viewModel.arrangement.sort, .releaseSoonest)
    }

    func testAFailedRemovalOfTheOnlyPlacedMovieKeepsTheOrder() async {
        let viewModel = await opened([Movie(id: "a", position: 1), Movie(id: "b")])
        guard case .loaded(let detail) = viewModel.state, let a = detail.items.first(where: { $0.id == "a" })
        else { return XCTFail("Not loaded") }
        failures = [1: 500]

        await viewModel.remove(item: a)

        XCTAssertEqual(order(viewModel), "a|b")
        XCTAssertEqual(viewModel.arrangement.sort, .custom)
    }

    func testChoosingCustomOrderOnAnUnarrangedListStartsArranging() async {
        let viewModel = await opened(unarranged)

        viewModel.arrange(WatchlistArrangement(sort: .custom, filter: .upcoming))
        XCTAssertTrue(viewModel.isArranging)
        XCTAssertEqual(viewModel.arrangement, WatchlistArrangement(sort: .custom, filter: .all))

        // Nothing was placed, so there is no order to show.
        await viewModel.finishArranging()
        XCTAssertFalse(viewModel.isArranging)
        XCTAssertEqual(viewModel.arrangement.sort, .releaseSoonest)
        XCTAssertEqual(requests, [])
    }

    func testArrangingShowsEveryMovieAndNeedsTheServersLeave() async {
        let viewModel = await opened(arranged)
        viewModel.arrange(WatchlistArrangement(sort: .custom, filter: .upcoming))
        viewModel.startArranging(.list)
        XCTAssertTrue(viewModel.isArranging)
        XCTAssertEqual(viewModel.arrangement, WatchlistArrangement(sort: .custom, filter: .all))

        canChange = false
        let reader = await opened(arranged)
        reader.startArranging(.list)
        reader.changeOrder(.place("c", after: nil))
        XCTAssertFalse(reader.isArranging)
        XCTAssertNil(reader.orderTask)
        XCTAssertEqual(order(reader), "abc|d")
    }

    // MARK: - Moving

    func testAMoveShowsAtOnceAndPlacesOnlyThatMovie() async {
        let viewModel = await opened(unarranged)
        viewModel.arrange(WatchlistArrangement(sort: .custom))

        viewModel.changeOrder(.place("c", after: nil))

        XCTAssertEqual(order(viewModel), "c|ab")
        await viewModel.orderTask?.value
        XCTAssertEqual(requests, [#"PUT /items/c/place {"afterItemId":null}"#])
        await viewModel.finishArranging()
        XCTAssertEqual(viewModel.arrangement.sort, .custom)
        XCTAssertEqual(order(viewModel), "c|ab")
    }

    func testQuickMovesAreSavedOneAfterAnother() async {
        let viewModel = await opened(arranged)

        viewModel.changeOrder(.place("d", after: "b"))
        viewModel.changeOrder(.place("a", after: "d"))
        viewModel.changeOrder(.unplace("b"))
        XCTAssertEqual(order(viewModel), "dac|b")
        await viewModel.orderTask?.value

        XCTAssertEqual(requests, [
            #"PUT /items/d/place {"afterItemId":"b"}"#, #"PUT /items/a/place {"afterItemId":"d"}"#, "DELETE /items/b/place",
        ])
        XCTAssertEqual(order(viewModel), "dac|b")
    }

    func testARefreshWhileArrangingLosesNoMove() async {
        let viewModel = await opened(arranged)
        viewModel.startArranging(.list)

        viewModel.changeOrder(.place("c", after: nil))
        viewModel.changeOrder(.place("d", after: "c"))
        await viewModel.load()
        XCTAssertEqual(order(viewModel), "cdab|")
        await viewModel.orderTask?.value

        XCTAssertEqual(order(viewModel), "cdab|")
        XCTAssertTrue(viewModel.isArranging)
        isOffline = true
        await viewModel.load()
        XCTAssertEqual(order(viewModel), "cdab|", "A failed refresh keeps the list too")
    }

    func testAFailedSaveGoesBackToTheServersOrderAndSaysSo() async {
        for status in [0, 409, 500] {
            requests = []
            failures = [2: status]
            let viewModel = await opened(arranged)

            viewModel.changeOrder(.place("b", after: nil))
            viewModel.changeOrder(.place("c", after: nil))
            viewModel.changeOrder(.place("d", after: "c"))
            await viewModel.orderTask?.value

            XCTAssertEqual(order(viewModel), "bac|d", "\(status)")
            XCTAssertEqual(requests.count, 2, "Later moves were made on top of the lost one")
            XCTAssertNotNil(viewModel.orderErrorMessage)
            viewModel.changeOrder(.place("c", after: nil))
            XCTAssertNil(viewModel.orderErrorMessage)
            await viewModel.orderTask?.value
            XCTAssertEqual(order(viewModel), "cba|d")
        }
    }

    func testAMoveMadeOfflineGoesBack() async {
        let viewModel = await opened(arranged)
        isOffline = true

        viewModel.changeOrder(.place("c", after: nil))
        XCTAssertEqual(order(viewModel), "cab|d")
        await viewModel.orderTask?.value

        XCTAssertEqual(order(viewModel), "abc|d")
        XCTAssertNotNil(viewModel.orderErrorMessage)
    }

    func testClearingShowsSoonestFirst() async {
        let viewModel = await opened(arranged)

        viewModel.changeOrder(.clear)
        await viewModel.orderTask?.value

        XCTAssertEqual(requests, ["DELETE /order"])
        XCTAssertEqual(order(viewModel), "|abcd")
        XCTAssertEqual(viewModel.arrangement.sort, .releaseSoonest)
    }

    func testAFailedClearKeepsTheOrder() async {
        failures = [1: 500]
        let viewModel = await opened(arranged)

        viewModel.changeOrder(.clear)
        await viewModel.orderTask?.value

        XCTAssertEqual(order(viewModel), "abc|d")
        XCTAssertEqual(viewModel.arrangement.sort, .custom)
    }

    /// Leaving the watched one out would tell the others that it is watched.
    func testStartWithAllPlacesEveryMovieAlsoWatchedOnes() async {
        let viewModel = await opened([
            Movie(id: "a", release: #""2026-08-01""#),
            Movie(id: "w", watched: true, release: #""2026-07-01""#),
            Movie(id: "c", release: #""2026-06-21""#),
        ])
        viewModel.arrange(WatchlistArrangement(sort: .custom))

        viewModel.placeAllSoonestFirst(today: "2026-06-20")
        await viewModel.orderTask?.value

        XCTAssertEqual(requests, [#"POST /order {"itemIds":["c","w","a"]}"#])
        XCTAssertEqual(order(viewModel), "ca|")
    }

    /// Everyone on a shared list sees its order, so one person's home stays out of it.
    func testStartWithAllGoesByHomeExceptInTheOrderOfASharedList() async {
        canChangeOwn = true
        let cases: [(kind: String, order: ListOrderKind, request: String)] = [
            ("shared", .list, #"POST /order {"itemIds":["a","c","b","d"]}"#),
            ("shared", .own, #"POST /own-order {"itemIds":["b","a","d","c"]}"#),
            ("personal", .list, #"POST /order {"itemIds":["b","a","d","c"]}"#),
        ]
        for (kind, order, request) in cases {
            listKind = kind
            requests = []
            let viewModel = await opened([
                Movie(id: "a", release: #""1988-11-22""#, near: "no"),
                Movie(id: "b", release: #""1999-03-31""#, near: "yes"),
                Movie(id: "c", release: #""1991-12-11""#, near: "no", status: "left"),
                Movie(id: "d", release: #""1995-06-30""#, status: "left"),
            ])
            viewModel.startArranging(order)

            viewModel.placeAllSoonestFirst(today: "2026-06-20")
            await viewModel.orderTask?.value

            XCTAssertEqual(requests, [request], "\(kind) \(order)")
        }
    }

    func testAWatchedMovieComesBackToItsPlace() async {
        let viewModel = await opened(arranged)
        guard case .loaded(let detail) = viewModel.state, let b = detail.items.first(where: { $0.id == "b" })
        else { return XCTFail("Not loaded") }
        MockURLProtocol.requestHandler = { [unowned self] request in
            guard request.url!.path.hasSuffix("/watched") else { return try self.answer(request) }
            let watched = request.httpMethod == "PUT"
            self.movies[1].watched = watched
            let body = #"{"id":"b","watchedAt":\#(watched ? #""2026-06-20T00:00:00.000Z""# : "null")}"#
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
        }

        await viewModel.setWatched(true, item: b)
        XCTAssertEqual(order(viewModel), "ac|d")
        await viewModel.setWatched(false, item: b)
        XCTAssertEqual(order(viewModel), "abc|d")
    }

    // MARK: - My order and everyone's order

    func testAListOpensOnTheListOrderThenOnesOwnAndNeverOnEveryones() async {
        canChangeOwn = true
        let own = await opened([Movie(id: "a"), Movie(id: "b", ownPosition: 5)])
        XCTAssertEqual(own.arrangement.sort, .own)
        XCTAssertEqual(order(own, .own), "b|a")

        let both = await opened([Movie(id: "a", position: 1), Movie(id: "b", ownPosition: 5)])
        XCTAssertEqual(both.arrangement.sort, .custom)

        everyonesOrder = #"{"orderCount":2,"peopleCount":3}"#
        let everyones = await opened([Movie(id: "a", everyones: 2), Movie(id: "b", everyones: 1), Movie(id: "c")])
        XCTAssertEqual(everyones.arrangement.sort, .releaseSoonest)
        everyones.arrange(WatchlistArrangement(sort: .everyones))
        XCTAssertEqual(order(everyones, .everyones), "ba|c")
        everyones.changeOrder(.place("c", after: nil), in: .everyones)
        XCTAssertNil(everyones.orderTask, "Nobody can move movies in it")

        everyonesOrder = "null"
        await everyones.load()
        XCTAssertEqual(everyones.arrangement.sort, .releaseSoonest, "It went away")
    }

    func testStartingToArrangeASharedListAsksWhoItIsFor() async {
        canChangeOwn = true
        let viewModel = await opened(unarranged)
        viewModel.arrange(WatchlistArrangement(sort: .title, filter: .upcoming))

        viewModel.startNewOrder()
        XCTAssertTrue(viewModel.isAskingWhoFor)
        XCTAssertFalse(viewModel.isArranging)
        viewModel.stopAskingWhoFor()
        XCTAssertEqual(viewModel.arrangement, WatchlistArrangement(sort: .title, filter: .upcoming))

        viewModel.startNewOrder()
        viewModel.startArranging(.own)
        XCTAssertFalse(viewModel.isAskingWhoFor)
        XCTAssertTrue(viewModel.isArranging)
        XCTAssertEqual(viewModel.arrangement, WatchlistArrangement(sort: .own, filter: .all))
    }

    func testOnlyOnesOwnOrderIsStartedWithoutAskingWhenTheListsCannotBeChanged() async {
        canChangeOwn = true
        canChange = false
        let viewModel = await opened(arranged)

        viewModel.startNewOrder()

        XCTAssertFalse(viewModel.isAskingWhoFor)
        XCTAssertTrue(viewModel.isArranging)
        XCTAssertEqual(viewModel.arrangement.sort, .own)
        await viewModel.finishArranging()
        XCTAssertEqual(viewModel.arrangement.sort, .custom, "Nothing was placed, so back to what the list opens on")
    }

    func testTheTwoOrdersDoNotChangeEachOther() async {
        canChangeOwn = true
        let viewModel = await opened(arranged)
        viewModel.startArranging(.own)

        viewModel.changeOrder(.place("d", after: nil), in: .own)
        viewModel.changeOrder(.place("b", after: "d"), in: .own)
        viewModel.changeOrder(.place("c", after: nil), in: .list)
        viewModel.changeOrder(.unplace("d"), in: .own)
        XCTAssertEqual(order(viewModel, .own), "b|acd")
        XCTAssertEqual(order(viewModel), "cab|d")
        await viewModel.load()
        XCTAssertEqual(order(viewModel, .own), "b|acd", "A refresh loses no move")
        await viewModel.orderTask?.value
        await viewModel.finishArranging()

        XCTAssertEqual(requests, [
            #"PUT /items/d/own-place {"afterItemId":null}"#, #"PUT /items/b/own-place {"afterItemId":"d"}"#,
            #"PUT /items/c/place {"afterItemId":null}"#, "DELETE /items/d/own-place",
        ])
        XCTAssertEqual(order(viewModel, .own), "b|acd")
        XCTAssertEqual(order(viewModel), "cab|d")
    }

    func testStartWithAllAndClearInOnesOwnOrder() async {
        canChangeOwn = true
        let viewModel = await opened([Movie(id: "a", position: 1), Movie(id: "b")])
        viewModel.startArranging(.own)

        viewModel.placeAllSoonestFirst(today: "2026-06-20")
        await viewModel.orderTask?.value
        await viewModel.finishArranging()
        XCTAssertEqual(order(viewModel, .own), "ab|")
        viewModel.changeOrder(.clear, in: .own)
        await viewModel.orderTask?.value

        XCTAssertEqual(requests, [#"POST /own-order {"itemIds":["a","b"]}"#, "DELETE /own-order"])
        XCTAssertEqual(order(viewModel, .own), "|ab")
        XCTAssertEqual(order(viewModel), "a|b")
        XCTAssertEqual(viewModel.arrangement.sort, .custom)
    }

    func testAFailedMoveInOnesOwnOrderGoesBack() async {
        canChangeOwn = true
        failures = [1: 409]
        let viewModel = await opened([Movie(id: "a", ownPosition: 1), Movie(id: "b")])

        viewModel.changeOrder(.place("b", after: nil), in: .own)
        XCTAssertEqual(order(viewModel, .own), "ba|")
        await viewModel.orderTask?.value

        XCTAssertEqual(order(viewModel, .own), "a|b")
        XCTAssertNotNil(viewModel.orderErrorMessage)
    }
}
