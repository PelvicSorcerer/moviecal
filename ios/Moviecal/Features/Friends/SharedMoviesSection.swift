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

/// On a movie's page: the friends who want to see it too. For someone in several
/// circles, a row for each.
struct MovieFriendsBox: View {
    /// Never empty.
    let wanting: [MovieCircle]
    /// All of the person's circles. They give each friend the color they have on
    /// the Friends tab.
    let circles: [FriendCircle]
    /// Whether a plan to see it is already running in a circle.
    var hasPlan: (FriendCircle.ID) -> Bool = { _ in false }
    var isOpening = false
    var onPlan: (MovieCircle) -> Void = { _ in }

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if circles.count > 1 || wanting.count > 1 {
                Text("Friends who want to see it")
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                ForEach(wanting) { circle in
                    if circle.id != wanting.first?.id { Divider() }
                    row(circle)
                }
            } else if let only = wanting.first {
                friends(only)
                Button { onPlan(only) } label: { Text(title(only)).frame(maxWidth: .infinity) }
                    .font(.headline)
                    .controlSize(.large)
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .disabled(isOpening)
                    .accessibilityIdentifier("movie.plan")
            }
        }
        .padding(16)
        .background(Color.accentColor.opacity(0.12), in: .rect(cornerRadius: 20))
    }

    private func title(_ circle: MovieCircle) -> String { hasPlan(circle.id) ? "See the Plan" : "Plan a Time" }

    private func names(_ circle: MovieCircle) -> String { circle.friends.map(\.name).joined(separator: ", ") }

    private func friends(_ only: MovieCircle) -> some View {
        let circle = circles.first { $0.id == only.id }
        return VStack(alignment: .leading, spacing: 8) {
            Text("Friends who want to see it")
                .font(.headline)
            FriendNames(names: names(only), people: circle.initials(of: only.friends.map { ($0.id, $0.name) }))
                .font(.subheadline)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Friends who want to see it: \(names(only))")
        .accessibilityIdentifier("movie.friends")
    }

    private func row(_ circle: MovieCircle) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10)) : AnyLayout(HStackLayout(spacing: 12))
        return layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: circle.name).font(.headline)
                Text(verbatim: names(circle)).font(.subheadline).foregroundStyle(.secondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(circle.name): \(names(circle))")
            .accessibilityIdentifier("movie.friends-\(circle.id)")
            planButton(circle)
                .font(.subheadline.weight(.semibold))
                .buttonBorderShape(.capsule)
                .disabled(isOpening)
                .accessibilityLabel("\(title(circle)) with \(circle.name)")
                .accessibilityIdentifier("movie.plan-\(circle.id)")
        }
    }

    @ViewBuilder private func planButton(_ circle: MovieCircle) -> some View {
        let button = Button { onPlan(circle) } label: { Text(title(circle)).frame(minHeight: 30) }
        if hasPlan(circle.id) {
            // A bordered button has no color of its own.
            button.buttonStyle(.bordered).tint(Color.accentColor)
        } else {
            button.buttonStyle(.borderedProminent)
        }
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
