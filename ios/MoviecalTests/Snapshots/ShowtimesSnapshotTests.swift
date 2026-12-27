import SwiftUI
import XCTest
@testable import Moviecal

/// The showtimes sheet. An extension, so the lane without a simulator skips
/// these with the other snapshots.
extension AppShellSnapshotTests {
    private typealias Make = ShowtimesFixtures

    private func showtimesSheet(_ state: ShowtimesViewModel.LoadState) -> some View {
        let suite = "ShowtimesSnapshotTests"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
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
            state: state
        )
        return NavigationStack { ShowtimesContentView(viewModel: viewModel) }
    }

    func testShowtimesResultsSnapshots() {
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
        assertSnapshot(of: showtimesSheet(.loaded(results)), named: "Showtimes-Results", size: size)
        assertSnapshot(
            of: showtimesSheet(.loaded(results)).dynamicTypeSize(.accessibility3),
            named: "Showtimes-Results-LargeText",
            size: CGSize(width: 390, height: 1600)
        )
    }

    func testShowtimesFartherTheaterSnapshot() {
        let theater = Make.theater("Far Away Cinema", miles: 41.3, showings: [Make.showing("1", "2026-12-26T19:00")])
        assertSnapshot(
            of: showtimesSheet(.loaded(Make.response(Make.source(farther: theater, credit: Make.credit)))),
            named: "Showtimes-Farther"
        )
    }

    func testShowtimesNoShowingsSnapshot() {
        assertSnapshot(of: showtimesSheet(.loaded(Make.response(Make.source()))), named: "Showtimes-None")
    }

    func testShowtimesLimitReachedSnapshots() async {
        await Make.inCentralTime {
            let limited = Make.source("Other theater", .limitReached, resetsAt: Make.resetsAt)
            assertSnapshot(of: showtimesSheet(.loaded(Make.response(limited))), named: "Showtimes-LimitReached")
            assertSnapshot(
                of: showtimesSheet(.loaded(Make.response(Make.source("AMC", .busy), limited))), named: "Showtimes-Busy"
            )
        }
    }

    func testShowtimesFailedSnapshot() {
        assertSnapshot(of: showtimesSheet(.failed), named: "Showtimes-Failed")
    }
}
