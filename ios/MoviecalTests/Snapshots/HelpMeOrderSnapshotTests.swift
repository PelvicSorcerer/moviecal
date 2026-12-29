import SwiftUI
import XCTest
@testable import Moviecal

/// The steps of Help Me Order. An extension, so the lane without a simulator skips
/// these with the other snapshots.
extension AppShellSnapshotTests {
    private func movies(placed: Int) -> [WatchlistItem] {
        ["Paper Lanterns", "The Night Train", "Harbor Lights", "Autumn Road", "Winter Lights", "Salt Road", "The Long Way Back to Lisbon"]
            .enumerated().map { index, title in
                WatchlistItem(
                    id: "i\(index)", addedAt: "2026-12-0\(index + 1)T05:00:00.000Z",
                    movie: Movie(id: index, tmdbId: index, title: title, releaseDate: nil, posterPath: nil, overview: nil),
                    listPlace: index < placed ? ListPlace(position: index) : nil
                )
            }
    }

    private func picking(_ picks: Int, kind: WatchlistSummary.Kind = .personal, placed: Int = 0) -> some View {
        let list = WatchlistSummary(id: "l", kind: kind, name: "L", ownerUserId: "u", role: .owner, canEdit: true)
        let helper = HelpMeOrder(
            detail: WatchlistDetail(watchlist: list, items: movies(placed: placed), canChangeOrder: true), orders: [.list],
            apiClient: APIClient(
                environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
                tokenProvider: NoToken()
            ),
            shuffle: { $0 }
        )
        helper.picked.dropFirst(picks).forEach(helper.toggle)
        return HelpMeOrderView(helper: helper)
    }

    private func question(notice: String? = nil, isWorking: Bool = false) -> some View {
        let movies = movies(placed: 6)
        return NavigationStack {
            OrderQuestionView(
                questions: PlacingQuestions(movie: movies[6], placed: Array(movies.prefix(6))),
                listProgress: OrderProgress(placed: 6, total: 30), progress: "Movie 3 of 5 in this round",
                notice: notice, isWorking: isWorking, onSkip: {}, onAbout: { _ in }
            ) { _ in }
            .navigationTitle("Help Me Order")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func roundDone(placed: Int, isCheck: Bool = false) -> some View {
        NavigationStack {
            OrderRoundDoneView(
                rows: ListOrderRows(movies(placed: placed)), changedIds: ["i1", "i2"], isCheck: isCheck,
                audience: isCheck ? "List order · The same for everyone" : nil, nextRoundSize: isCheck ? nil : 2,
                onNextRound: {}, onClose: {}
            )
            .navigationTitle(isCheck ? "Check Done" : "Round Done")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    func testHelpMeOrderRoundDoneSnapshots() {
        assertSnapshot(of: roundDone(placed: 5), named: "HelpOrder-RoundDone")
        assertSnapshot(of: roundDone(placed: 7, isCheck: true).preferredColorScheme(.dark), named: "HelpOrder-CheckDone-Dark")
        assertSnapshot(
            of: roundDone(placed: 5).dynamicTypeSize(.accessibility5), named: "HelpOrder-RoundDone-LargeText",
            size: CGSize(width: 390, height: 2600)
        )
    }

    /// Opened on a list where every movie has a place.
    func testHelpMeOrderCheckSnapshots() {
        assertSnapshot(of: picking(0, placed: 7), named: "HelpOrder-Check")
        assertSnapshot(
            of: picking(0, kind: .shared, placed: 7).dynamicTypeSize(.accessibility5), named: "HelpOrder-Check-LargeText",
            size: CGSize(width: 390, height: 2050)
        )
    }

    func testHelpMeOrderPickingSnapshots() {
        assertSnapshot(of: picking(2, kind: .shared), named: "HelpOrder-Picking")
        assertSnapshot(of: picking(5).preferredColorScheme(.dark), named: "HelpOrder-Picking-Five-Dark")
        assertSnapshot(
            of: picking(1, kind: .shared).dynamicTypeSize(.accessibility5), named: "HelpOrder-Picking-LargeText",
            size: CGSize(width: 390, height: 1600)
        )
    }

    func testHelpMeOrderQuestionSnapshots() {
        assertSnapshot(of: question(), named: "HelpOrder-Question")
        assertSnapshot(
            of: question(notice: "The order changed in the meantime, so we’re asking about Salt Road again."),
            named: "HelpOrder-Question-Again"
        )
        assertSnapshot(
            of: question().dynamicTypeSize(.accessibility5), named: "HelpOrder-Question-LargeText",
            size: CGSize(width: 390, height: 2050)
        )
    }

    func testHelpMeOrderAboutSnapshots() async {
        func about(_ configure: (FakeMovieServer) -> Void = { _ in }) async -> some View {
            let server = FakeMovieServer()
            configure(server)
            server.start()
            let info = OrderMovieInfo(movie: FakeMovieServer.row, apiClient: FakeImportServer.makeClient())
            await info.load()
            MockURLProtocol.requestHandler = nil
            return NavigationStack {
                OrderMovieInfoContentView(info: info)
                    .navigationTitle("About")
                    .navigationBarTitleDisplayMode(.inline)
            }
        }
        let page = await about()
        assertSnapshot(of: page, named: "HelpOrder-About")
        assertSnapshot(
            of: page.dynamicTypeSize(.accessibility5), named: "HelpOrder-About-LargeText",
            size: CGSize(width: 390, height: 2600)
        )
        let failed = await about { $0.detailsStatus = 503 }
        assertSnapshot(of: failed.preferredColorScheme(.dark), named: "HelpOrder-About-Failed-Dark")
    }
}

private struct NoToken: AuthTokenProviding {
    func currentAccessToken() async throws -> String { throw URLError(.userAuthenticationRequired) }
}
