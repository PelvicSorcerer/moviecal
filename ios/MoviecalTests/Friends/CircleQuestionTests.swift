import XCTest
@testable import Moviecal

final class CircleQuestionTests: XCTestCase {
    private func circle(_ names: [String], you: String) -> FriendCircle {
        FriendCircle(id: "c1", name: "Friday Crew", isInCharge: names[0] == you, members: names.map {
            .init(id: $0, name: $0, isYou: $0 == you)
        })
    }

    func testLeavingSaysWhatHappensToTheCircle() {
        let question = CircleQuestion.leave
        XCTAssertTrue(question.message(in: circle(["Ana"], you: "Ana")).contains("the circle is deleted"))
        XCTAssertTrue(question.message(in: circle(["Ana", "Sam"], you: "Ana")).contains("Sam will be in charge"))
        XCTAssertFalse(question.message(in: circle(["Sam", "Ana"], you: "Ana")).contains("in charge"))
        XCTAssertEqual(question.title(in: circle(["Ana"], you: "Ana")), "Leave Friday Crew?")
    }

    func testWhoIsInACircle() {
        func text(_ names: [String]) -> String {
            CirclePreview(alreadyJoined: false, circle: .init(name: "Friday Crew", memberNames: names)).whoIsInIt
        }
        XCTAssertEqual(text(["Sam"]), "Sam uses it to find movies you both want to see.")
        XCTAssertTrue(text(["Sam", "Priya", "Leo"]).hasSuffix("use it to find movies they all want to see."))
    }
}
