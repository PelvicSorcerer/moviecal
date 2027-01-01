import SwiftUI
import XCTest
@testable import Moviecal

/// The card under Siri's answers about lists. An extension, so the lane without a
/// simulator skips it with the other snapshots.
extension AppShellSnapshotTests {
    func testSiriAnswerCardSnapshots() {
        let answer = SiriAnswer(
            spoken: "",
            heading: "Coming out: My Watchlist",
            lines: [
                .init(title: "Dune: Part Three", detail: "Dec 31, 2026"),
                .init(title: "The Lord of the Rings: The Hunt for Gollum", detail: "Dec 17, 2027"),
            ],
            hidden: 3
        )
        let size = CGSize(width: 360, height: 180)
        assertSnapshot(of: AnswerCard(answer: answer), named: "Siri-Answer", size: size)
        assertSnapshot(of: AnswerCard(answer: answer).preferredColorScheme(.dark), named: "Siri-Answer-Dark", size: size)
    }

    func testSiriFriendsCardSnapshots() {
        let answer = SiriAnswer(
            spoken: "",
            heading: "Friends want to see these too",
            lines: [
                .init(title: "Dune: Part Three", detail: "Sam, Priya, Leo, Nina, Bartholomew, Alexandra, Christopher, Maximilian"),
                .init(title: "The Lord of the Rings: The Hunt for Gollum", detail: "Sam"),
            ],
            hidden: 3,
            putsDetailsBelow: true
        )
        let size = CGSize(width: 360, height: 220)
        assertSnapshot(of: AnswerCard(answer: answer), named: "Siri-Friends", size: size)
        assertSnapshot(of: AnswerCard(answer: answer).preferredColorScheme(.dark), named: "Siri-Friends-Dark", size: size)
    }

    func testSiriFriendsCardInTwoCirclesSnapshots() {
        let answer = SiriAnswer(
            spoken: "",
            heading: "Friends want to see these too",
            lines: [
                .init(title: "Dune: Part Three", details: ["Friday Crew: Sam and Ben", "Family: Jo"]),
                .init(title: "The Lord of the Rings: The Hunt for Gollum", details: ["Family: Everyone"]),
            ],
            hidden: 3,
            putsDetailsBelow: true
        )
        let size = CGSize(width: 360, height: 220)
        assertSnapshot(of: AnswerCard(answer: answer), named: "Siri-Friends-TwoCircles", size: size)
        assertSnapshot(
            of: AnswerCard(answer: answer).preferredColorScheme(.dark), named: "Siri-Friends-TwoCircles-Dark", size: size
        )
    }

    func testSiriPlanCardSnapshots() {
        let answer = SiriAnswer(
            spoken: "",
            heading: "Movie plans",
            lines: [
                .init(
                    title: "Dune: Part Three",
                    detail: "Fri, Jan 8, 7:00 PM, Malco Cinema Grill, IMAX · Going: You, Sam, Priya"
                ),
                .init(title: "The Lord of the Rings: The Hunt for Gollum", detail: "2 friends have answered"),
            ],
            putsDetailsBelow: true,
            credits: [.init(name: "API Cinéma", url: "https://api-cinema.com")]
        )
        let size = CGSize(width: 360, height: 220)
        assertSnapshot(of: AnswerCard(answer: answer), named: "Siri-Plans", size: size)
        assertSnapshot(of: AnswerCard(answer: answer).preferredColorScheme(.dark), named: "Siri-Plans-Dark", size: size)
    }

    func testSiriBestSeatsCardSnapshots() {
        let few = SiriAnswer(
            spoken: "",
            heading: "Malco Rogers Towne Cinema",
            lines: [
                .init(
                    title: "Auditorium 11 · Rows F, G (best F)",
                    detail: "Two aisles, four seats on each side and twelve in the middle, with a gap for wheelchairs in row D"
                ),
                .init(title: "Auditorium 2 · Row D", details: []),
            ],
            putsDetailsBelow: true
        )
        let size = CGSize(width: 360, height: 180)
        assertSnapshot(of: AnswerCard(answer: few), named: "Siri-BestSeats", size: size)
        assertSnapshot(of: AnswerCard(answer: few).preferredColorScheme(.dark), named: "Siri-BestSeats-Dark", size: size)
    }

    /// The two tallest cards stay under Apple's limit of 400 points.
    func testSiriBestSeatsFullCardSnapshots() {
        func answer(_ count: Int, layout: String?, hidden: Int = 0) -> SiriAnswer {
            SiriAnswer(
                spoken: "", heading: "Malco Rogers Towne Cinema",
                lines: (1...count).map {
                    .init(title: "Auditorium \($0) · Rows F, G (best F)", details: [layout].compactMap { $0 })
                },
                hidden: hidden, putsDetailsBelow: true
            )
        }
        let size = CGSize(width: 360, height: 480)
        let many = answer(SiriSeatService.cardLimit, layout: nil, hidden: 2)
        assertSnapshot(of: AnswerCard(answer: many), named: "Siri-BestSeats-Many", size: size)
        let layouts = answer(
            SiriSeatService.layoutLimit,
            layout: "Two aisles, four seats on each side and twelve in the middle, with a gap for wheelchairs in row D"
        )
        assertSnapshot(of: AnswerCard(answer: layouts), named: "Siri-BestSeats-Layouts", size: size)
        for answer in [many, layouts] {
            let fitting = CGSize(width: size.width, height: .greatestFiniteMagnitude)
            let height = UIHostingController(rootView: AnswerCard(answer: answer)).sizeThatFits(in: fitting).height
            XCTAssertLessThanOrEqual(height, 400)
        }
    }
}
