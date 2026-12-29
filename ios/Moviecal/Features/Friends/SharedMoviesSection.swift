import SwiftUI

/// "Friends want to see these too" on the Friends tab. The words speak of
/// wanting to see a movie, never of going.
struct SharedMoviesSection: View {
    let circles: [FriendCircle]
    /// Nil while loading.
    let movies: [MovieInCommon]?
    var newIds: Set<Int> = []
    var loadFailed = false
    /// Where the person has shared lists that don't count yet.
    var circlesWithListsOff: Set<FriendCircle.ID> = []
    var today = WatchlistArrangement.day()
    var onInvite: (FriendCircle.ID) -> Void = { _ in }
    var onLists: (FriendCircle.ID) -> Void = { _ in }
    var onOpen: (Movie) -> Void = { _ in }
    var onRetry: () async -> Void = {}

    private var isInSeveral: Bool { circles.count > 1 }

    var body: some View {
        let withFriends = circles.filter { $0.members.count > 1 }
        if !withFriends.isEmpty { moviesSection(withFriends) }
        ForEach(circles.filter { $0.members.count == 1 }) { circle in
            Section {
                Text("It’s only you \(isInSeveral ? "in \(circle.name)" : "here") so far. Invite your friends to see which movies you all want to see.")
                    .foregroundStyle(.secondary)
                Button("Invite a Friend") { onInvite(circle.id) }
                    .accessibilityLabel(isInSeveral ? "Invite a Friend to \(circle.name)" : "Invite a Friend")
                    .accessibilityIdentifier("friends.invite")
            }
        }
    }

    private func moviesSection(_ withFriends: [FriendCircle]) -> some View {
        Section {
            if loadFailed {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Couldn’t load the movies your friends want to see too.")
                    Button("Retry") { Task { await onRetry() } }
                        .buttonStyle(.borderless)
                        .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                        .accessibilityIdentifier("friends.movies-retry")
                }
            }
            if let movies {
                let rows = MovieInCommonRow.rows(for: movies, in: circles, new: newIds, today: today)
                if rows.isEmpty, !loadFailed {
                    Text(
                        movies.flatMap(\.circles).contains(where: \.alreadyKnown)
                            ? "The movies you have in common so far are all on lists you share. Others show up here."
                            : "When a friend wants to see a movie that you want to see too, it shows up here."
                    )
                    .foregroundStyle(.secondary)
                    ForEach(withFriends.filter { circlesWithListsOff.contains($0.id) }) { circle in
                        Button(isInSeveral ? "Choose Lists to Compare in \(circle.name)" : "Choose Lists to Compare") {
                            onLists(circle.id)
                        }
                        .accessibilityIdentifier("friends.lists")
                    }
                }
                ForEach(rows) { row in
                    Button { onOpen(row.movie) } label: { MovieInCommonRowView(row: row) }
                        .accessibilityIdentifier("friends.movie-\(row.id)")
                }
            } else if !loadFailed {
                ProgressView().frame(maxWidth: .infinity)
            }
        } header: {
            Text("Friends want to see these too")
                .font(.title3.bold())
                .foregroundStyle(Color.primary)
                .textCase(nil)
        }
    }
}

private struct MovieInCommonRowView: View {
    let row: MovieInCommonRow

    var body: some View {
        MovieRow(movie: row.movie, date: date) {
            if row.namesCircles {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(row.lines) { line in
                        Text("\(Text(verbatim: "\(line.circle.name):").bold().foregroundStyle(Color.primary)) \(Text(verbatim: line.names))")
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
            } else {
                let line = row.lines[0]
                FriendNames(
                    names: line.row.names, people: line.circle.initials(of: line.row.people.map { ($0.id, $0.name) }),
                    size: .small
                )
                .padding(.top, 3)
            }
        } control: {
            RowChevron()
        }
        .foregroundStyle(Color.primary)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.spoken)
        .accessibilityAddTraits(.isButton)
    }

    private var date: Text {
        guard row.first.isNew else { return Text(row.first.date) }
        return Text("\(Text("New").bold().foregroundStyle(Color.accentColor)) · \(row.first.date)")
    }
}

/// On a movie's page: the friends who want to see it too.
struct MovieFriendsBox: View {
    let friends: [MovieFriend]
    /// Gives each friend the color they have on the Friends tab.
    let circle: FriendCircle?
    /// Whether a plan to see it is already running.
    var hasPlan = false
    var isOpening = false
    var onPlan: () -> Void = {}

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            wanting
            Button(action: onPlan) {
                Text(hasPlan ? "See the Plan" : "Plan a Time").frame(maxWidth: .infinity)
            }
            .font(.headline)
            .controlSize(.large)
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .disabled(isOpening)
            .accessibilityIdentifier("movie.plan")
        }
        .padding(16)
        .background(Color.accentColor.opacity(0.12), in: .rect(cornerRadius: 20))
    }

    private var wanting: some View {
        let names = friends.map(\.name).joined(separator: ", ")
        return VStack(alignment: .leading, spacing: 8) {
            Text("Friends who want to see it")
                .font(.headline)
            FriendNames(names: names, people: circle.initials(of: friends.map { ($0.id, $0.name) }))
                .font(.subheadline)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Friends who want to see it: \(names)")
        .accessibilityIdentifier("movie.friends")
    }
}

/// Initials with the names beside them, or under them when they need the width.
struct FriendNames: View {
    let names: String
    let people: [FriendInitials.Person]
    var size = FriendInitials.Size.regular

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 9) {
                FriendInitials(people: people, size: size)
                Text(verbatim: names).lineLimit(1)
            }
            VStack(alignment: .leading, spacing: 6) {
                FriendInitials(people: people, size: size)
                Text(verbatim: names).fixedSize(horizontal: false, vertical: true)
            }
        }
        .font(.subheadline)
    }
}

extension FriendCircle? {
    /// People with the place each has in the circle, which sets their color.
    func initials(of people: [(id: String, name: String)]) -> [FriendInitials.Person] {
        people.enumerated().map { offset, person in
            let place = self?.members.firstIndex { $0.id == person.id }
            return .init(name: person.name, place: place ?? offset)
        }
    }
}

extension FriendCircle {
    func initials(of people: [(id: String, name: String)]) -> [FriendInitials.Person] {
        Optional(self).initials(of: people)
    }
}
