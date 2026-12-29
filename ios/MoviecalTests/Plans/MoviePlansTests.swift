import XCTest
@testable import Moviecal

@MainActor
final class MoviePlansTests: XCTestCase {
    private var isOffline = false

    override func setUp() async throws {
        MockURLProtocol.requestHandler = { request in
            // Another test's last request can still arrive here.
            guard !self.isOffline, request.url?.path == "/api/v1/friends/plans"
            else { throw URLError(.notConnectedToInternet) }
            let body = #"""
            { "plans": [{
                "id": "p", "circle": { "id": "c1", "name": "Friday Crew" },
                "movie": { "id": 1, "tmdbId": 603, "title": "The Matrix" }, "credits": [],
                "canManage": false, "isOver": false,
                "people": [{ "id": "Ana", "name": "Ana", "isYou": true, "answer": "none" },
                           { "id": "Sam", "name": "Sam", "isYou": false, "answer": "not_this_time" }],
                "times": [{ "id": "t", "theaterName": "Paradiso", "startsAt": "2027-01-01T19:30", "format": "IMAX",
                            "markedBy": [], "isPast": false }]
            }] }
            """#
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (response, Data(body.utf8))
        }
    }

    override func tearDown() async throws { MockURLProtocol.requestHandler = nil }

    func testLoadsWithTheCircleAndIsClearedWithIt() async {
        let plans = MoviePlans(apiClient: FakeImportServer.makeClient())
        await plans.load()
        XCTAssertNil(plans.plans, "In no circle")

        plans.circlesChanged(to: ["c1": "Ana"])
        await plans.firstLoad?.value
        XCTAssertEqual(plans.plans?.first?.friends.map(\.answer), [.notThisTime])
        XCTAssertEqual(plans.plans?.first?.times.map(\.place), ["Paradiso, IMAX"])
        XCTAssertEqual(plans.plans?.first?.times.map(\.day), ["2027-01-01"])

        plans.circlesChanged(to: [:])
        XCTAssertNil(plans.plans)
    }

    func testAFailedReloadKeepsThePlans() async {
        let plans = MoviePlans(apiClient: FakeImportServer.makeClient())
        plans.circlesChanged(to: ["c1": "Ana"])
        await plans.firstLoad?.value
        isOffline = true
        await plans.load()
        XCTAssertTrue(plans.loadFailed)
        XCTAssertEqual(plans.plans?.count, 1)
    }

    func testWhatIsSaidAboutAnswers() {
        func plan(_ answers: [MoviePlan.Person.Answer]) -> MoviePlan {
            let friends = zip(["Sam", "Priya", "Leo", "Nina"], answers).map {
                MoviePlan.Person(id: $0, name: $0, isYou: false, answer: $1)
            }
            let you = MoviePlan.Person(id: "Ana", name: "Ana", isYou: true, answer: .times)
            return MoviePlan(
                id: "p", circle: .init(id: "c1", name: "Friday Crew"), movie: ShowtimesFixtures.movie,
                people: [you] + friends, times: [], credits: []
            )
        }
        XCTAssertEqual(plan([.none, .none]).answeredText, "No answers yet")
        XCTAssertEqual(plan([.times, .none]).answeredText, "1 friend has answered")
        XCTAssertEqual(plan([.times, .notThisTime]).answeredText, "2 friends have answered")
        XCTAssertEqual(plan([.times, .times, .notThisTime, .none]).answerSentences, [
            "Sam and Priya marked times.", "Leo said not this time.", "Nina hasn’t answered yet.",
        ])
    }
}
