import XCTest
@testable import Moviecal

@MainActor
final class WatchlistDetailViewModelTests: XCTestCase {
    private struct Stub: AuthTokenProviding {
        func currentAccessToken() async throws -> String { "test-access-token" }
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private let website = URL(string: "https://api.moviecal.test")!

    private func makeViewModel() -> WatchlistDetailViewModel {
        let client = APIClient(
            environment: APIEnvironment(baseURL: website),
            tokenProvider: Stub(),
            session: MockURLProtocol.makeSession()
        )
        return WatchlistDetailViewModel(watchlistId: "s1", apiClient: client)
    }

    private func respond(_ request: URLRequest, _ status: Int, _ body: String = "") -> (HTTPURLResponse, Data) {
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!
        return (response, Data(body.utf8))
    }

    private func page(_ ids: [String], next: String? = nil) -> String {
        let items = ids.map { id in
            #"{"id":"\#(id)","addedAt":"2026-06-13T05:00:00.000Z","movie":{"id":1,"tmdbId":603,"title":"\#(id)","releaseDate":null,"posterPath":null,"overview":null}}"#
        }.joined(separator: ",")
        let cursor = next.map { "\"\($0)\"" } ?? "null"
        return #"{"watchlist":{"id":"s1","kind":"shared","name":"Movie Night","ownerUserId":"u2","role":"editor","canEdit":true},"items":[\#(items)],"page":{"limit":50,"nextCursor":\#(cursor)}}"#
    }

    private func ids(_ viewModel: WatchlistDetailViewModel) -> [String]? {
        guard case .loaded(let detail) = viewModel.state else { return nil }
        return detail.items.map(\.id)
    }

    /// Loads `a` and `b`, then answers the removal of `a` with `deleteStatus`
    /// and the reload after it with `reload`.
    private func removeFirst(
        deleteStatus: Int,
        reload: @escaping (URLRequest) throws -> (HTTPURLResponse, Data)
    ) async -> WatchlistDetailViewModel {
        MockURLProtocol.requestHandler = { self.respond($0, 200, self.page(["a", "b"])) }
        let viewModel = makeViewModel()
        await viewModel.load()
        guard case .loaded(let detail) = viewModel.state else { return viewModel }

        MockURLProtocol.requestHandler = { request in
            if request.httpMethod == "DELETE" {
                XCTAssertEqual(request.url?.path, "/api/v1/watchlists/s1/items/a")
                return self.respond(request, deleteStatus, deleteStatus == 204 ? "" : #"{"error":"No."}"#)
            }
            return try reload(request)
        }
        await viewModel.remove(item: detail.items[0])
        return viewModel
    }

    func testRemoveShowsTheServersListAfterwards() async {
        let viewModel = await removeFirst(deleteStatus: 204) { self.respond($0, 200, self.page(["b", "c"])) }

        XCTAssertEqual(ids(viewModel), ["b", "c"])
        XCTAssertNil(viewModel.removalErrorMessage)
    }

    func testRemoveOfAnItemAlreadyGoneSucceeds() async {
        let viewModel = await removeFirst(deleteStatus: 404) { self.respond($0, 200, self.page(["b"])) }

        XCTAssertEqual(ids(viewModel), ["b"])
        XCTAssertNil(viewModel.removalErrorMessage)
    }

    func testRemoveAfterAccessLossBecomesUnavailable() async {
        let viewModel = await removeFirst(deleteStatus: 404) { self.respond($0, 404, #"{"error":"Watchlist not found."}"#) }

        XCTAssertEqual(viewModel.state, .unavailable)
        XCTAssertNil(viewModel.removalErrorMessage)
    }

    func testRemoveFailureRestoresTheItemEvenWhenOffline() async {
        MockURLProtocol.requestHandler = { self.respond($0, 200, self.page(["a", "b"])) }
        let viewModel = makeViewModel()
        await viewModel.load()
        guard case .loaded(let detail) = viewModel.state else { return XCTFail("Not loaded") }

        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        await viewModel.remove(item: detail.items[0])

        XCTAssertEqual(ids(viewModel), ["a", "b"])
        XCTAssertEqual(viewModel.removalErrorMessage, "Unable to remove \"a\". Please try again.")
    }

    func testSuccessfulRemoveStaysRemovedWhenTheReloadFails() async {
        let viewModel = await removeFirst(deleteStatus: 204) { _ in throw URLError(.timedOut) }

        XCTAssertEqual(ids(viewModel), ["b"])
    }

    func testLoadsEveryPageOfALongList() async {
        var requests = 0
        MockURLProtocol.requestHandler = { request in
            requests += 1
            return self.respond(request, 200, self.page(["m\(requests)"], next: requests < 25 ? "c\(requests)" : nil))
        }
        let viewModel = makeViewModel()

        await viewModel.load()

        XCTAssertEqual(ids(viewModel)?.count, 25)
    }

    // MARK: - Watched

    private func item(_ id: String, watchedAt: String? = nil) -> WatchlistItem {
        WatchlistItem(
            id: id,
            addedAt: "2026-06-13T05:00:00.000Z",
            movie: Movie(id: 1, tmdbId: 603, title: id, releaseDate: nil, posterPath: nil, overview: nil),
            watchedAt: watchedAt
        )
    }

    func testEachMovieIsInExactlyOneViewAndWatchedIsMostRecentFirst() {
        let items = [
            item("a"),
            item("b", watchedAt: "2026-06-01T00:00:00.000Z"),
            item("c"),
            item("d", watchedAt: "2026-06-02T00:00:00.000Z"),
        ]

        XCTAssertEqual(items.shown(.toWatch).map(\.id), ["a", "c"])
        XCTAssertEqual(items.shown(.watched).map(\.id), ["d", "b"])
        XCTAssertEqual(items.count(of: .toWatch), 2)
        XCTAssertEqual(items.count(of: .watched), 2)
    }

    /// A loaded list of `a` and `b` whose server remembers marks, unless
    /// `failure` says how to fail them.
    private func loadedForMarking(
        failure: (() -> Int?)? = nil
    ) async -> (WatchlistDetailViewModel, () -> [String]) {
        var marked: Set<String> = []
        var requests: [String] = []
        MockURLProtocol.requestHandler = { request in
            let path = request.url!.path
            if path.hasSuffix("/watched") {
                let id = request.url!.pathComponents.dropLast().last!
                requests.append("\(request.httpMethod!) \(id)")
                if let status = failure?() {
                    if status == 0 { throw URLError(.notConnectedToInternet) }
                    return self.respond(request, status, #"{"error":"No."}"#)
                }
                if request.httpMethod == "PUT" { marked.insert(id) } else { marked.remove(id) }
                let watchedAt = marked.contains(id) ? #""2026-06-20T00:00:00.000Z""# : "null"
                return self.respond(request, 200, #"{"id":"\#(id)","watchedAt":\#(watchedAt)}"#)
            }
            var body = self.page(["a", "b"])
            for id in marked {
                body = body.replacingOccurrences(
                    of: #""id":"\#(id)","#,
                    with: #""id":"\#(id)","watchedAt":"2026-06-20T00:00:00.000Z","#
                )
            }
            return self.respond(request, 200, body)
        }
        let viewModel = makeViewModel()
        await viewModel.load()
        return (viewModel, { requests })
    }

    private func shown(_ viewModel: WatchlistDetailViewModel) -> [String] {
        guard case .loaded(let detail) = viewModel.state else { return [] }
        return detail.items.shown(viewModel.show, recent: viewModel.recentChanges).map(\.id)
    }

    func testMarkKeepsAConfirmationUntilTheViewChanges() async {
        let (viewModel, requests) = await loadedForMarking()
        XCTAssertEqual(viewModel.show, .toWatch)

        await viewModel.setWatched(true, item: item("a"))

        XCTAssertEqual(requests(), ["PUT a"])
        XCTAssertEqual(viewModel.recentChanges["a"]?.watched, true)
        XCTAssertEqual(shown(viewModel), ["a", "b"])
        viewModel.select(.watched)
        XCTAssertEqual(shown(viewModel), ["a"])
        viewModel.select(.toWatch)
        XCTAssertEqual(shown(viewModel), ["b"])
    }

    func testSortAndFilterAreKeptAcrossViewsAndReloads() async {
        let (viewModel, _) = await loadedForMarking()
        let chosen = WatchlistArrangement(sort: .title, filter: .released)

        viewModel.arrange(chosen)
        viewModel.select(.watched)
        viewModel.select(.toWatch)
        await viewModel.load()

        XCTAssertEqual(viewModel.arrangement, chosen)
    }

    func testUndoPutsTheMovieBack() async {
        let (viewModel, requests) = await loadedForMarking()

        await viewModel.setWatched(true, item: item("a"))
        await viewModel.setWatched(false, item: item("a"))

        XCTAssertEqual(requests(), ["PUT a", "DELETE a"])
        XCTAssertTrue(viewModel.recentChanges.isEmpty)
        XCTAssertEqual(shown(viewModel), ["a", "b"])
        viewModel.select(.watched)
        XCTAssertEqual(shown(viewModel), [])
    }

    func testUnmarkFromWatched() async {
        let (viewModel, _) = await loadedForMarking()
        await viewModel.setWatched(true, item: item("a"))
        viewModel.select(.watched)

        await viewModel.setWatched(false, item: item("a"))

        XCTAssertEqual(viewModel.recentChanges["a"]?.watched, false)
        XCTAssertEqual(shown(viewModel), ["a"])
        viewModel.select(.toWatch)
        XCTAssertEqual(shown(viewModel), ["a", "b"])
    }

    func testFailedMarkPutsTheMovieBackAndSaysSo() async {
        for status in [0, 500, 404] {
            let (viewModel, _) = await loadedForMarking(failure: { status })

            await viewModel.setWatched(true, item: item("a"))

            XCTAssertTrue(viewModel.recentChanges.isEmpty)
            XCTAssertTrue(viewModel.savingIds.isEmpty)
            XCTAssertEqual(shown(viewModel), ["a", "b"])
            XCTAssertEqual(viewModel.watchedErrorMessage, "Unable to save that for \"a\". Please try again.")
        }
    }

    func testFailedUndoKeepsTheConfirmation() async {
        var fail = false
        let (viewModel, _) = await loadedForMarking(failure: { fail ? 0 : nil })
        await viewModel.setWatched(true, item: item("a"))
        fail = true

        await viewModel.setWatched(false, item: item("a"))

        XCTAssertEqual(viewModel.recentChanges["a"]?.watched, true)
        viewModel.select(.watched)
        XCTAssertEqual(shown(viewModel), ["a"])
        XCTAssertNotNil(viewModel.watchedErrorMessage)
    }

    // MARK: - Deleting the list

    /// Loads the list, then answers its deletion with `deleteStatus` (0 for no
    /// reply) and the reload after a failure with `reloadStatus`.
    private func deleteList(deleteStatus: Int, reloadStatus: Int = 200) async -> (WatchlistDetailViewModel, [String]) {
        MockURLProtocol.requestHandler = { self.respond($0, 200, self.page(["a"])) }
        let viewModel = makeViewModel()
        await viewModel.load()

        var requests: [String] = []
        MockURLProtocol.requestHandler = { request in
            requests.append("\(request.httpMethod!) \(request.url!.path)")
            let status = request.httpMethod == "DELETE" ? deleteStatus : reloadStatus
            if status == 0 { throw URLError(.timedOut) }
            if status == 204 { return self.respond(request, 204) }
            return self.respond(request, status, status == 200 ? self.page(["a"]) : #"{"error":"No."}"#)
        }
        await viewModel.deleteList()
        XCTAssertFalse(viewModel.isDeletingList)
        return (viewModel, requests)
    }

    func testDeleteListSendsOneRequestAndNeverRepeatsIt() async {
        let (viewModel, requests) = await deleteList(deleteStatus: 204)

        XCTAssertEqual(requests, ["DELETE /api/v1/watchlists/s1"])
        XCTAssertTrue(viewModel.isListDeleted)
        XCTAssertNil(viewModel.deleteListErrorMessage)

        MockURLProtocol.requestHandler = { _ in
            XCTFail("Asked again")
            throw URLError(.badURL)
        }
        await viewModel.deleteList()
    }

    func testDeletingAListThatIsAlreadyGoneBecomesUnavailable() async {
        // 404: deleted on another device. 0: deleted, but the reply was lost.
        for status in [404, 0] {
            let (viewModel, _) = await deleteList(deleteStatus: status, reloadStatus: 404)

            XCTAssertEqual(viewModel.state, .unavailable)
            XCTAssertFalse(viewModel.isListDeleted)
            XCTAssertNil(viewModel.deleteListErrorMessage)
        }
    }

    func testRefusedOrFailedDeleteKeepsTheListAndSaysSo() async {
        // 403 is what an editor, or the personal list, would get.
        for (status, reloadStatus) in [(403, 200), (500, 200), (0, 0)] {
            let (viewModel, _) = await deleteList(deleteStatus: status, reloadStatus: reloadStatus)

            XCTAssertEqual(ids(viewModel), ["a"])
            XCTAssertFalse(viewModel.isListDeleted)
            XCTAssertEqual(viewModel.deleteListErrorMessage, "We couldn’t delete this list. Try again.")
            viewModel.dismissDeleteListError()
            XCTAssertNil(viewModel.deleteListErrorMessage)
        }
    }

    func testOnlyASharedListsOwnerCanDeleteIt() {
        func canDelete(_ kind: WatchlistSummary.Kind, _ role: WatchlistSummary.Role) -> Bool {
            WatchlistSummary(id: "x", kind: kind, name: "X", ownerUserId: "u1", role: role, canEdit: true).canDelete
        }

        XCTAssertTrue(canDelete(.shared, .owner))
        XCTAssertFalse(canDelete(.shared, .editor))
        XCTAssertFalse(canDelete(.personal, .owner))
    }

    func testDeletionConsequencesMatchTheWebsite() {
        XCTAssertEqual(
            WatchlistSummary.deletionConsequences(name: "Movie Night"),
            "Deleting Movie Night removes the list and every movie on it for everyone, and turns off its invite link. "
                + "Movies that are only on this list also leave members’ calendars. This cannot be undone."
        )
    }

    // MARK: - Leaving the list

    /// Loads the list, then answers leaving it with `leaveStatus` (0 for no
    /// reply) and the reload after a failure with `reloadStatus`.
    private func leaveList(leaveStatus: Int, reloadStatus: Int = 200) async -> (WatchlistDetailViewModel, [String]) {
        MockURLProtocol.requestHandler = { self.respond($0, 200, self.page(["a"])) }
        let viewModel = makeViewModel()
        await viewModel.load()

        var requests: [String] = []
        MockURLProtocol.requestHandler = { request in
            requests.append("\(request.httpMethod!) \(request.url!.path)")
            let isLeaving = request.httpMethod == "DELETE"
            let status = isLeaving ? leaveStatus : reloadStatus
            if status == 0 { throw URLError(.timedOut) }
            let body = isLeaving ? #"{"left":true,"watchlistId":"s1"}"# : self.page(["a"])
            return self.respond(request, status, status == 200 ? body : #"{"error":"No."}"#)
        }
        await viewModel.leaveList()
        XCTAssertFalse(viewModel.isLeavingList)
        return (viewModel, requests)
    }

    func testLeaveListSendsOneRequestAndNeverRepeatsIt() async {
        let (viewModel, requests) = await leaveList(leaveStatus: 200)

        XCTAssertEqual(requests, ["DELETE /api/v1/watchlists/s1/membership"])
        XCTAssertTrue(viewModel.hasLeftList)
        XCTAssertNil(viewModel.leaveListErrorMessage)

        MockURLProtocol.requestHandler = { _ in
            XCTFail("Asked again")
            throw URLError(.badURL)
        }
        await viewModel.leaveList()
    }

    func testLeavingAListAlreadyLostBecomesUnavailable() async {
        // 404: removed by the owner. 0: left, but the reply was lost.
        for status in [404, 0] {
            let (viewModel, _) = await leaveList(leaveStatus: status, reloadStatus: 404)

            XCTAssertEqual(viewModel.state, .unavailable)
            XCTAssertFalse(viewModel.hasLeftList)
            XCTAssertNil(viewModel.leaveListErrorMessage)
        }
    }

    func testRefusedOrFailedLeaveKeepsTheListAndSaysSo() async {
        // 403 is what the owner would get.
        for (status, reloadStatus) in [(403, 200), (500, 200), (0, 0)] {
            let (viewModel, _) = await leaveList(leaveStatus: status, reloadStatus: reloadStatus)

            XCTAssertEqual(ids(viewModel), ["a"])
            XCTAssertFalse(viewModel.hasLeftList)
            XCTAssertEqual(viewModel.leaveListErrorMessage, "We couldn’t take you off this list. Try again.")
            viewModel.dismissLeaveListError()
            XCTAssertNil(viewModel.leaveListErrorMessage)
        }
    }

    func testOnlyAListThePersonCanEditOffersAdding() {
        func summary(canEdit: Bool) -> WatchlistSummary {
            WatchlistSummary(
                id: "s", kind: .shared, name: "Movie Night", ownerUserId: "u", role: .editor, canEdit: canEdit
            )
        }
        func loaded(canEdit: Bool) -> WatchlistDetailViewModel.LoadState {
            .loaded(WatchlistDetail(watchlist: summary(canEdit: canEdit), items: []))
        }

        XCTAssertTrue(WatchlistDetailViewModel.LoadState.loading.canAdd(to: summary(canEdit: true)))
        XCTAssertFalse(WatchlistDetailViewModel.LoadState.loading.canAdd(to: summary(canEdit: false)))
        XCTAssertFalse(WatchlistDetailViewModel.LoadState.unavailable.canAdd(to: summary(canEdit: true)))
        // The loaded list knows better than the row it was opened from.
        XCTAssertFalse(loaded(canEdit: false).canAdd(to: summary(canEdit: true)))
        XCTAssertTrue(loaded(canEdit: true).canAdd(to: summary(canEdit: false)))
    }

    func testOwnersManageMembersAndEditorsLeave() {
        func list(_ kind: WatchlistSummary.Kind, _ role: WatchlistSummary.Role) -> WatchlistSummary {
            WatchlistSummary(id: "x", kind: kind, name: "X", ownerUserId: "u1", role: role, canEdit: true)
        }

        XCTAssertTrue(list(.shared, .owner).canManageMembers)
        XCTAssertFalse(list(.shared, .editor).canManageMembers)
        XCTAssertFalse(list(.personal, .owner).canManageMembers)
        XCTAssertTrue(list(.shared, .editor).canLeave)
        XCTAssertFalse(list(.shared, .owner).canLeave)
        XCTAssertFalse(list(.personal, .owner).canLeave)
    }

    func testReleaseDateAndIMDbLink() {
        func movie(_ date: String?, imdbId: String?) -> Movie {
            Movie(id: 1, tmdbId: 603, title: "A & B", releaseDate: date, posterPath: nil, overview: nil, imdbId: imdbId)
        }

        XCTAssertEqual(movie("1999-03-31", imdbId: nil).formattedReleaseDate, "Mar 31, 1999")
        XCTAssertEqual(movie(nil, imdbId: nil).formattedReleaseDate, "Release date TBA")
        XCTAssertEqual(movie("2026-02-30", imdbId: nil).formattedReleaseDate, "Release date TBA")
        XCTAssertEqual(
            movie(nil, imdbId: "tt0133093").imdbURL(websiteURL: website).absoluteString,
            "https://www.imdb.com/title/tt0133093/"
        )
        XCTAssertEqual(
            movie(nil, imdbId: nil).imdbURL(websiteURL: website).absoluteString,
            "https://api.moviecal.test/api/movies/imdb/603?title=A%20%26%20B"
        )
        XCTAssertEqual(movie(nil, imdbId: nil).letterboxdURL.absoluteString, "https://letterboxd.com/tmdb/603")
    }
}
