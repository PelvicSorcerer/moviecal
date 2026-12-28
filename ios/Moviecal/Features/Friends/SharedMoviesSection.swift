import SwiftUI

/// "Friends want to see these too" on the Friends tab. The words speak of
/// wanting to see a movie, never of going.
struct SharedMoviesSection: View {
    let circle: FriendCircle
    /// Nil while loading.
    let movies: [SharedMovie]?
    var newIds: Set<Int> = []
    var loadFailed = false
    /// Whether the person has shared lists that don't count yet.
    var offersLists = false
    var today = WatchlistArrangement.day()
    var onInvite: () -> Void = {}
    var onLists: () -> Void = {}
    var onOpen: (Movie) -> Void = { _ in }
    var onRetry: () async -> Void = {}

    var body: some View {
        if circle.members.count == 1 {
            Section {
                Text("It’s only you here so far. Invite your friends to see which movies you all want to see.")
                    .foregroundStyle(.secondary)
                Button("Invite a Friend", action: onInvite)
                    .accessibilityIdentifier("friends.invite")
            }
        } else {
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
                    let rows = SharedMovieRow.rows(for: movies.filter(\.isNews), in: circle, new: newIds, today: today)
                    if rows.isEmpty, !loadFailed {
                        Text(
                            movies.allSatisfy(\.isNews)
                                ? "When a friend wants to see a movie that you want to see too, it shows up here."
                                : "The movies you have in common so far are all on lists you share. Others show up here."
                        )
                        .foregroundStyle(.secondary)
                        if offersLists {
                            Button("Choose Lists to Compare", action: onLists)
                                .accessibilityIdentifier("friends.lists")
                        }
                    }
                    ForEach(rows) { row in
                        Button { onOpen(row.movie) } label: { SharedMovieRowView(row: row, circle: circle) }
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
}

private struct SharedMovieRowView: View {
    let row: SharedMovieRow
    let circle: FriendCircle

    var body: some View {
        MovieRow(movie: row.movie, date: date) {
            FriendNames(names: row.names, people: circle.initials(of: row.people.map { ($0.id, $0.name) }), size: .small)
                .padding(.top, 3)
        } control: {
            RowChevron()
        }
        .foregroundStyle(Color.primary)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.spoken)
        .accessibilityAddTraits(.isButton)
    }

    private var date: Text {
        guard row.isNew else { return Text(row.date) }
        return Text("\(Text("New").bold().foregroundStyle(Color.accentColor)) · \(row.date)")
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
