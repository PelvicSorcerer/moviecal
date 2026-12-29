import SwiftUI
import XCTest
@testable import Moviecal

/// The Friends tab and its screens. An extension, so the lane without a
/// simulator skips these with the other snapshots.
extension AppShellSnapshotTests {
    private static let names = ["Adam", "Sam", "Priya", "Leo", "Nina"]
    /// Tall enough for the largest text, so that anything cut off shows.
    private static let tall = CGSize(width: 390, height: 2400)
    /// Any taller and the picture comes out blank.
    private static let tallest = CGSize(width: 390, height: 2700)

    private func circle(you: String) -> FriendCircle {
        FriendCircle(id: "c1", name: "Friday Crew", isInCharge: you == Self.names[0], members: Self.names.map {
            .init(id: $0, name: $0, isYou: $0 == you)
        })
    }

    /// One movie of each kind, in the order the server gives them.
    private static let shared: [MovieInCommon] = [
        ("Arrival", "2016-11-11", ["Leo"]),
        ("Paddington 2", "2018-01-12", ["Priya"]),
        ("Dune: Part Three", "2026-12-18", ["Sam", "Priya", "Leo", "Nina"]),
        ("Sonic the Hedgehog 4", "2027-03-19", ["Sam", "Nina"]),
    ].enumerated().map { id, movie in
        MovieInCommon(
            movie: Movie(id: id, tmdbId: id, title: movie.0, releaseDate: movie.1, posterPath: nil, overview: nil,
                         showtimesDates: ShowtimesFixtures.dates(movie.1)),
            circles: [.init(circleId: "c1", memberIds: movie.2, alreadyKnown: false)]
        )
    }

    private static let family = FriendCircle(id: "c2", name: "Family", isInCharge: false, members: [
        .init(id: "Jo", name: "Jo", isYou: false), .init(id: "Me", name: "Adam", isYou: true),
    ])

    private func tab(
        _ state: FriendsViewModel.State, notice: String? = nil, shared: [MovieInCommon]? = [], failed: Bool = false,
        asks: FriendCircle? = nil, listsOff: Set<FriendCircle.ID> = []
    ) -> some View {
        NavigationStack {
            FriendsContentView(
                state: state, notice: notice, shared: shared, newIds: [3], sharedFailed: failed, listsQuestion: asks,
                circlesWithListsOff: listsOff, today: "2026-12-26"
            )
                .mainTabTitle("Friends")
                .toolbar { AccountButton() }
        }
    }

    private func screen(you: String, hasLink: Bool = false) -> some View {
        NavigationStack {
            CircleContentView(
                circle: circle(you: you),
                // Midday, so that the date is the same in every time zone.
                invite: hasLink
                    ? CircleInvite(inviteUrl: URL(string: "https://example.test/")!, expiresAt: "2027-01-03T12:00:00.000Z")
                    : nil
            )
            .navigationTitle("Friday Crew")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    func testFriendsTabSnapshots() {
        assertSnapshot(of: tab(.noCircle), named: "Friends-NoCircle")
        assertSnapshot(of: tab(.noCircle, notice: "You’re no longer in Friday Crew."), named: "Friends-Removed")
    }

    func testSeveralCirclesSnapshots() {
        let several = tab(.inCircles([circle(you: "Adam"), Self.family]), notice: "Family: Your invite link is ready.")
        assertSnapshot(of: several, named: "Friends-SeveralCircles")
        assertSnapshot(
            of: several.dynamicTypeSize(.accessibility5), named: "Friends-SeveralCircles-LargeText", size: Self.tall
        )
        let ten = (1...10).map {
            FriendCircle(id: "\($0)", name: "Circle \($0)", isInCharge: false, members: Self.family.members)
        }
        assertSnapshot(of: tab(.inCircles(ten)), named: "Friends-TenCircles", size: CGSize(width: 390, height: 1100))
    }

    func testMoviesInSeveralCirclesSnapshots() {
        let bookClub = FriendCircle(id: "c3", name: "Book Club", isInCharge: true, members: [
            .init(id: "Alone", name: "Adam", isYou: true),
        ])
        let movies = Self.shared.enumerated().map { index, movie in
            let family = MovieInCommon.Circle(circleId: "c2", memberIds: ["Jo"], alreadyKnown: false)
            // One in the first circle only, one in the second only, and two in both.
            return MovieInCommon(movie: movie.movie, circles: index == 0 ? movie.circles : index == 1 ? [family] : movie.circles + [family])
        }
        let state = FriendsViewModel.State.inCircles([circle(you: "Adam"), Self.family, bookClub])
        let several = tab(state, shared: movies)
        assertSnapshot(of: several, named: "Friends-Movies-SeveralCircles", size: CGSize(width: 390, height: 1250))
        assertSnapshot(
            of: several.dynamicTypeSize(.accessibility5), named: "Friends-Movies-SeveralCircles-LargeText", size: Self.tallest
        )
        let asking = tab(.inCircles([circle(you: "Adam"), Self.family]), asks: Self.family, listsOff: ["c1"])
        assertSnapshot(of: asking, named: "Friends-ListsQuestion-SeveralCircles", size: CGSize(width: 390, height: 1000))
        assertSnapshot(
            of: asking.dynamicTypeSize(.accessibility5), named: "Friends-ListsQuestion-SeveralCircles-LargeText",
            size: Self.tallest
        )
    }

    func testSharedMoviesSnapshots() {
        let inCircle = FriendsViewModel.State.inCircles([circle(you: "Adam")])
        assertSnapshot(of: tab(inCircle, shared: Self.shared), named: "Friends-Movies")
        assertSnapshot(
            of: tab(inCircle, shared: Self.shared).dynamicTypeSize(.accessibility5), named: "Friends-Movies-LargeText",
            size: Self.tall
        )
        assertSnapshot(of: tab(inCircle), named: "Friends-NothingShared")
        assertSnapshot(of: tab(inCircle, shared: nil, failed: true), named: "Friends-MoviesFailed")
        let alone = FriendCircle(id: "c1", name: "Friday Crew", isInCharge: true, members: [.init(id: "Adam", name: "Adam", isYou: true)])
        assertSnapshot(of: tab(.inCircles([alone])), named: "Friends-Alone")
    }

    func testListsThatCountSnapshots() {
        let crew = circle(you: "Adam")
        let inCircle = FriendsViewModel.State.inCircles([crew])
        assertSnapshot(of: tab(inCircle, shared: Self.shared, asks: crew), named: "Friends-ListsQuestion")
        assertSnapshot(
            of: tab(inCircle, asks: crew).dynamicTypeSize(.accessibility5),
            named: "Friends-ListsQuestion-LargeText", size: Self.tall
        )
        assertSnapshot(of: tab(inCircle, listsOff: ["c1"]), named: "Friends-NothingShared-ListsOff")

        func screen(_ content: ListsThatCountContentView) -> some View {
            NavigationStack {
                content.navigationTitle("Lists to Compare").navigationBarTitleDisplayMode(.inline)
            }
        }
        let several = screen(ListsThatCountContentView(lists: [
            CountableList(id: "1", name: "Halloween Horror Marathon", counts: false),
            CountableList(id: "2", name: "Our Movies", counts: true),
        ], errorMessage: CountedLists.saveFailedMessage))
        assertSnapshot(of: several, named: "ListsThatCount-Several")
        assertSnapshot(of: several.dynamicTypeSize(.accessibility5), named: "ListsThatCount-Several-LargeText", size: Self.tall)
        let named = screen(ListsThatCountContentView(circleName: "Family", lists: [
            CountableList(id: "2", name: "Our Movies", counts: true),
        ]))
        assertSnapshot(of: named, named: "ListsThatCount-NamesCircle")
        assertSnapshot(of: screen(ListsThatCountContentView(lists: [])), named: "ListsThatCount-None")
        assertSnapshot(of: screen(ListsThatCountContentView(lists: nil, loadFailed: true)), named: "ListsThatCount-Failed")
    }

    func testCircleSnapshots() {
        assertSnapshot(of: screen(you: "Adam", hasLink: true), named: "Circle-InCharge", size: CGSize(width: 390, height: 1200))
        assertSnapshot(of: screen(you: "Priya"), named: "Circle-Member")
        assertSnapshot(
            of: screen(you: "Adam", hasLink: true).dynamicTypeSize(.accessibility5),
            named: "Circle-InCharge-LargeText", size: Self.tallest
        )
    }

    func testJoinAndStartCircleSnapshots() async {
        let server = FakeCircleServer()
        let viewModel = JoinCircleViewModel(friends: server.makeViewModel())
        defer { MockURLProtocol.requestHandler = nil }
        viewModel.text = FakeCircleServer.link
        await viewModel.check()
        let join = NavigationStack {
            JoinCircleContentView(viewModel: viewModel, onClose: {})
                .navigationTitle("Join a Circle")
                .navigationBarTitleDisplayMode(.inline)
        }
        assertSnapshot(of: join, named: "Circle-Join", size: CGSize(width: 390, height: 1100))
        assertSnapshot(of: join.dynamicTypeSize(.accessibility5), named: "Circle-Join-LargeText", size: Self.tallest)
        assertSnapshot(
            of: StartCircleView(onStart: { _, _ in nil }), named: "Circle-Start", size: CGSize(width: 390, height: 1000)
        )
    }

    func testTappedLinkInAnotherCircleSnapshot() async {
        let server = FakeCircleServer(members: ["Ana", "Leo"])
        server.name = "Book Club"
        let friends = server.makeViewModel()
        defer { MockURLProtocol.requestHandler = nil }
        await friends.load()
        let another = JoinCircleViewModel(friends: friends, tapped: FakeCircleServer.link)
        await another.checkTapped()
        assertSnapshot(
            of: JoinCircleSheet(viewModel: another, onClose: {}), named: "Circle-InAnother",
            size: CGSize(width: 390, height: 1100)
        )

        (server.invitedTo, server.alreadyJoined) = ("Book Club", true)
        let own = JoinCircleViewModel(friends: friends, tapped: FakeCircleServer.link)
        await own.checkTapped()
        assertSnapshot(of: JoinCircleSheet(viewModel: own, onClose: {}), named: "Circle-AlreadyJoined")
    }
}
