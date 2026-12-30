import SwiftUI
import XCTest
@testable import Moviecal

/// The showtimes sheet. An extension, so the lane without a simulator skips
/// these with the other snapshots.
extension AppShellSnapshotTests {
    private typealias Make = ShowtimesFixtures

    /// With a home ZIP code of 38017, or without one but with that one remembered.
    /// `change` is what the person did since.
    private func showtimesSheet(
        _ state: ShowtimesViewModel.LoadState, hasHome: Bool = true,
        change: (ShowtimesViewModel) async -> Void = { _ in }
    ) async -> some View {
        let suite = "ShowtimesSnapshotTests"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        MockURLProtocol.requestHandler = Self.homeZipServer(hasHome ? "38017" : nil)
        defer { MockURLProtocol.requestHandler = nil }
        let savedZip = SavedZipCode(defaults: defaults)
        savedZip.save("38017")
        let viewModel = ShowtimesViewModel(
            movie: Make.movie,
            apiClient: APIClient(
                environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
                tokenProvider: ShowtimesStubTokenProvider(),
                session: MockURLProtocol.makeSession()
            ),
            savedZip: savedZip,
            today: "2026-12-26",
            state: state,
            locate: { throw CurrentLocation.Problem.refused }
        )
        await viewModel.begin()
        await change(viewModel)
        return NavigationStack { ShowtimesContentView(viewModel: viewModel) }
    }

    private static func homeZipServer(_ zip: String?) -> (URLRequest) throws -> (HTTPURLResponse, Data) {
        { request in
            let reply = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (reply, Data(zip.map { #"{"zip":"\#($0)"}"# }?.utf8 ?? #"{"zip":null}"#.utf8))
        }
    }

    func testShowtimesElsewhereSnapshots() async {
        let none = ShowtimesViewModel.LoadState.loaded(Make.response(Make.source()))
        assertSnapshot(of: await showtimesSheet(none, hasHome: false), named: "Showtimes-WithoutHome")
        let form = await showtimesSheet(none) { $0.editZip() }
        assertSnapshot(of: form, named: "Showtimes-ZipForm")
        assertSnapshot(
            of: form.dynamicTypeSize(.accessibility5), named: "Showtimes-ZipForm-LargeText",
            size: CGSize(width: 390, height: 1500)
        )
        let refused = await showtimesSheet(none) { await $0.useCurrentLocation() }
        assertSnapshot(of: refused, named: "Showtimes-LocationRefused")
        assertSnapshot(
            of: refused.dynamicTypeSize(.accessibility5), named: "Showtimes-LocationRefused-LargeText",
            size: CGSize(width: 390, height: 1500)
        )
        let elsewhere = await showtimesSheet(.loading) {
            $0.zipDraft = "38103"
            $0.submitZip()
        }
        assertSnapshot(of: elsewhere, named: "Showtimes-Elsewhere")
    }

    func testHomeZipSettingSnapshots() async {
        let suite = "HomeZipSnapshotTests"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        MockURLProtocol.requestHandler = Self.homeZipServer("72712")
        defer { MockURLProtocol.requestHandler = nil }
        let setting = HomeZipSetting(apiClient: FakeImportServer.makeClient(), savedZip: SavedZipCode(defaults: defaults))
        await setting.load()
        let settings = SettingsView(
            apiClient: FakeImportServer.makeClient(), authStore: AuthStore(authClient: MockSupabaseAuthClient()),
            links: SiteLinks(environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!))
        )
        .environment(setting)
        assertSnapshot(of: settings, named: "Settings-HomeZip")
        assertSnapshot(
            of: settings.dynamicTypeSize(.accessibility5), named: "Settings-HomeZip-LargeText",
            size: CGSize(width: 390, height: 2000)
        )
    }

    func testShowtimesResultsSnapshots() async {
        let page = "https://tickets.example.test"
        let results = Make.response(
            Make.source(
                theaters: [
                    Make.theater("Malco Cinema Grill", miles: 4.1, showings: [
                        Make.showing("1", "2026-12-26T13:00"),
                        Make.showing("2", "2026-12-26T16:15", soldOut: true),
                        Make.showing("3", "2026-12-26T19:30", format: "IMAX"),
                    ], ticketsUrl: page),
                    Make.theater("Paradiso", miles: 11.8, showings: [
                        Make.showing("4", "2026-12-26T18:45", format: "Dolby Cinema", bookingUrl: page),
                        Make.showing("5", "2026-12-27T00:15", bookingUrl: page),
                    ]),
                ],
                credit: Make.credit
            ),
            Make.source("AMC", .unavailable)
        )
        let size = CGSize(width: 390, height: 1000)
        let sheet = await showtimesSheet(.loaded(results))
        assertSnapshot(of: sheet, named: "Showtimes-Results", size: size)
        assertSnapshot(
            of: sheet.dynamicTypeSize(.accessibility3),
            named: "Showtimes-Results-LargeText",
            size: CGSize(width: 390, height: 2000)
        )
    }

    func testShowtimesFartherTheaterSnapshot() async {
        let theater = Make.theater("Far Away Cinema", miles: 41.3, showings: [Make.showing("1", "2026-12-26T19:00")])
        assertSnapshot(
            of: await showtimesSheet(.loaded(Make.response(Make.source(farther: theater, credit: Make.credit)))),
            named: "Showtimes-Farther"
        )
    }

    func testShowtimesNoShowingsSnapshot() async {
        assertSnapshot(of: await showtimesSheet(.loaded(Make.response(Make.source()))), named: "Showtimes-None")
    }

    func testShowtimesLimitReachedSnapshots() async {
        await Make.inCentralTime {
            let limited = Make.source("Other theater", .limitReached, resetsAt: Make.resetsAt)
            assertSnapshot(of: await showtimesSheet(.loaded(Make.response(limited))), named: "Showtimes-LimitReached")
            assertSnapshot(
                of: await showtimesSheet(.loaded(Make.response(Make.source("AMC", .busy), limited))), named: "Showtimes-Busy"
            )
        }
    }

    func testShowtimesFailedSnapshot() async {
        assertSnapshot(of: await showtimesSheet(.failed), named: "Showtimes-Failed")
    }
}
