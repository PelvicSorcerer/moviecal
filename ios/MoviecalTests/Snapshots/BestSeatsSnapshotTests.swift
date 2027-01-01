import SwiftUI
import XCTest
@testable import Moviecal

/// Best seats, alone and with showtimes. An extension, so the lane without a
/// simulator skips these with the other snapshots.
extension AppShellSnapshotTests {
    private typealias Make = ShowtimesFixtures

    /// Without an answer, the notes couldn't be loaded.
    private func bestSeats(_ answer: String?) async -> BestSeats {
        MockURLProtocol.requestHandler = { request in
            guard let answer else { throw URLError(.notConnectedToInternet) }
            let reply = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (reply, Data(answer.utf8))
        }
        defer { MockURLProtocol.requestHandler = nil }
        let bestSeats = BestSeats(apiClient: FakeImportServer.makeClient())
        await bestSeats.load()
        return bestSeats
    }

    func testBestSeatsInShowtimesSnapshots() async {
        func showing(_ id: String, _ time: String, _ auditorium: String?, format: String? = nil) -> TheaterShowtimes.Showing {
            var showing = Make.showing(id, "2026-12-26T\(time)", format: format, bookingUrl: "https://tickets.example.test")
            showing.auditorium = auditorium
            return showing
        }
        let malco = TheaterShowtimes(
            id: "malco", name: "Malco Cinema Grill", city: "Collierville", distanceMiles: 4.1, showings: [
                showing("1", "12:00", "Auditorium 1"), showing("2", "12:40", "Auditorium 11"),
                showing("3", "16:15", "Auditorium 2", format: "IMAX"), showing("4", "19:30", "Auditorium 11"),
            ]
        )
        let amc = Make.theater("AMC Fiesta Square", miles: 9.2, showings: [showing("5", "18:45", nil)])
        let viewModel = ShowtimesViewModel(
            movie: Make.movie, apiClient: FakeImportServer.makeClient(), today: "2026-12-26",
            state: .loaded(Make.response(Make.source(theaters: [malco, amc])))
        )
        func sheet(_ answer: String?) async -> some View {
            NavigationStack { ShowtimesContentView(viewModel: viewModel) }.environment(await bestSeats(answer))
        }
        let size = CGSize(width: 390, height: 1000)
        let filled = await sheet(SeatNoteFixtures.answer)
        assertSnapshot(of: filled, named: "BestSeats-Showtimes", size: size)
        assertSnapshot(
            of: filled.dynamicTypeSize(.accessibility5), named: "BestSeats-Showtimes-LargeText",
            size: CGSize(width: 390, height: 2600)
        )
        assertSnapshot(of: await sheet(#"{"theaters":[]}"#), named: "BestSeats-Showtimes-NoNotes", size: size)
        assertSnapshot(of: await sheet(nil), named: "BestSeats-Showtimes-Failed", size: size)
    }

    func testBestSeatsInAPlanSnapshots() async {
        func plan(_ auditorium: String?, _ answer: String?) async -> some View {
            let time = MoviePlan.Time(
                id: "1", theaterName: "Malco Cinema Grill", startsAt: "2027-01-08T19:00", format: nil, markedBy: ["a", "s"],
                auditorium: auditorium, bookingUrl: "https://tickets.example.test"
            )
            let plan = MoviePlan(
                id: "p", circle: .init(id: "c", name: "Friday Crew"), movie: Make.movie, people: [
                    .init(id: "a", name: "Adam", isYou: true, answer: .times, going: true),
                    .init(id: "s", name: "Sam", isYou: false, answer: .times, going: true),
                ],
                times: [time], credits: [], pickedTimeId: "1"
            )
            return PlanContentView(plan: plan, circle: nil, hasCalendar: true).environment(await bestSeats(answer))
        }
        let tall = CGSize(width: 390, height: 2300)
        let rows = await plan("Auditorium 11", SeatNoteFixtures.answer)
        assertSnapshot(of: rows, named: "BestSeats-Plan-Rows")
        assertSnapshot(of: rows.dynamicTypeSize(.accessibility5), named: "BestSeats-Plan-Rows-LargeText", size: tall)
        let offer = await plan(nil, SeatNoteFixtures.answer)
        assertSnapshot(of: offer, named: "BestSeats-Plan-Offer")
        assertSnapshot(of: offer.dynamicTypeSize(.accessibility5), named: "BestSeats-Plan-Offer-LargeText", size: tall)
        assertSnapshot(of: await plan("Auditorium 11", #"{"theaters":[]}"#), named: "BestSeats-Plan-NoNotes")
        assertSnapshot(of: await plan("Auditorium 11", nil), named: "BestSeats-Plan-Failed")
    }

    func testBestSeatsOfATheaterSnapshots() async {
        func list(_ answer: String) async -> some View {
            let seats = await bestSeats(answer)
            return NavigationStack {
                TheaterSeatsView(
                    bestSeats: seats, theaterId: "malco", theaterName: "Malco Cinema Grill",
                    playing: ["Auditorium 1", "Auditorium 11"]
                )
            }
        }
        let filled = await list(SeatNoteFixtures.answer)
        assertSnapshot(of: filled, named: "BestSeats-Theater")
        assertSnapshot(
            of: filled.dynamicTypeSize(.accessibility5), named: "BestSeats-Theater-LargeText",
            size: CGSize(width: 390, height: 2000)
        )
        assertSnapshot(of: await list(#"{"theaters":[]}"#), named: "BestSeats-Theater-Empty")
    }

    func testBestSeatsFormSnapshots() async {
        let seats = await bestSeats(SeatNoteFixtures.answer)
        func form(_ note: SeatNote?, error: String? = nil) -> some View {
            SeatNoteForm(
                bestSeats: seats, theaterId: "malco", theaterName: "Malco Cinema Grill", subject: .init(note: note),
                errorMessage: error
            )
        }
        assertSnapshot(of: form(nil, error: "You already have a note for this auditorium."), named: "BestSeats-Form-Refused")
        let filled = form(seats.note(for: "11", at: "malco"))
        assertSnapshot(of: filled, named: "BestSeats-Form")
        assertSnapshot(
            of: filled.dynamicTypeSize(.accessibility5), named: "BestSeats-Form-LargeText",
            size: CGSize(width: 390, height: 1700)
        )
    }
}
