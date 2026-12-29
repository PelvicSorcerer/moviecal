import SwiftUI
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
}
