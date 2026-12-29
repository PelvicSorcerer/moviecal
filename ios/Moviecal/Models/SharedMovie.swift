import Foundation

/// A movie the person and friends in one circle all want to see. For the first
/// circle, from `GET /api/v1/friends/movies`.
struct SharedMovie: Decodable, Equatable {
    let movie: Movie
    /// The friends' ids in the circle, without the person's own.
    let memberIds: [String]
    /// Whether every friend named counts a shared list with this movie that the
    /// person counts too, so it's no news to them. Older servers don't say.
    var alreadyKnown: Bool?

    var isNews: Bool { alreadyKnown != true }
}

/// A movie the person and friends in any of their circles want to see, from
/// `GET /api/v1/friends/movies-by-circle`.
struct MovieInCommon: Decodable, Equatable {
    struct Circle: Decodable, Equatable {
        let circleId: FriendCircle.ID
        let memberIds: [String]
        let alreadyKnown: Bool
    }

    let movie: Movie
    /// Where a friend wants to see it, the circle joined first at the top.
    let circles: [Circle]

    /// What one circle has to do with it, which says nothing about another.
    func shared(in id: FriendCircle.ID) -> SharedMovie? {
        circles.first { $0.circleId == id }.map {
            SharedMovie(movie: movie, memberIds: $0.memberIds, alreadyKnown: $0.alreadyKnown)
        }
    }

    /// Whether any are left out because everyone in one of these circles knows.
    /// Movies loaded earlier may still name a circle the person has left.
    static func haveKnown(_ movies: [MovieInCommon], in circles: [FriendCircle]) -> Bool {
        circles.contains { circle in movies.contains { $0.shared(in: circle.id)?.alreadyKnown == true } }
    }
}

/// Someone who wants to see a movie too, as the movie page shows them. The name
/// is another person's, so never log or save it.
struct MovieFriend: Decodable, Equatable {
    let id: String
    let name: String
}

/// One of the person's circles in which someone wants to see a movie too.
struct MovieCircle: Decodable, Equatable, Identifiable {
    let id: FriendCircle.ID
    let name: String
    let friends: [MovieFriend]
}

/// One movie as the Friends tab shows it, with everyone who wants to see it.
struct MovieInCommonRow: Equatable, Identifiable {
    struct Line: Equatable, Identifiable {
        let circle: FriendCircle
        let row: SharedMovieRow

        var id: FriendCircle.ID { circle.id }

        /// "Sam and Ben", without the person. One friend is always named.
        var names: String {
            let friends = row.people.filter { !$0.isYou }.map(\.name)
            return row.isEveryone && friends.count > 1 ? "Everyone" : SharedMovieRow.list(friends)
        }
    }

    /// Never empty. The circle joined first is at the top.
    let lines: [Line]
    /// Whether the person is in several circles, so that each line names its own.
    let namesCircles: Bool

    var first: SharedMovieRow { lines[0].row }
    var movie: Movie { first.movie }
    var id: Int { movie.tmdbId }

    /// The whole row, with the circles named only for someone in several.
    var spoken: String {
        guard namesCircles else { return first.spoken }
        let who = lines.map { "\($0.circle.name): \($0.names)" }.joined(separator: ". ")
        return "\(first.spokenTitle). \(who)"
    }

    /// Each movie once, in the order `SharedMovieRow` has. A circle where everyone
    /// already knows about a movie is left out, and so is a movie with no circle left.
    static func rows(
        for movies: [MovieInCommon], in circles: [FriendCircle], new: Set<Int> = [],
        today: String = WatchlistArrangement.day()
    ) -> [MovieInCommonRow] {
        let lines = circles.flatMap { circle in
            let news = movies.compactMap { $0.shared(in: circle.id) }.filter(\.isNews)
            return SharedMovieRow.rows(for: news, in: circle, new: new, today: today).map { Line(circle: circle, row: $0) }
        }
        let order = MovieOrder(today: today)
        return Dictionary(grouping: lines, by: \.row.id).values
            .map { MovieInCommonRow(lines: $0, namesCircles: circles.count > 1) }
            .sorted { order.isFirst($0.movie, before: $1.movie) }
    }
}

/// Movies in theaters, then coming ones by date, then the rest, newest first.
private struct MovieOrder {
    let today: String
    let cutoff: String

    init(today: String) {
        self.today = today
        cutoff = WatchlistArrangement.day(today, adding: -WatchlistArrangement.theatricalRunDays) ?? today
    }

    func isInTheaters(_ movie: Movie) -> Bool { place(movie).group == 0 }

    func isFirst(_ left: Movie, before right: Movie) -> Bool {
        let (a, b) = (place(left), place(right))
        if a.group != b.group { return a.group < b.group }
        if a.date != b.date { return a.group == 1 ? a.date < b.date : a.date > b.date }
        if left.title != right.title { return left.title < right.title }
        return left.tmdbId < right.tmdbId
    }

    /// The group a movie belongs to, and its date.
    private func place(_ movie: Movie) -> (group: Int, date: String) {
        guard let date = movie.releaseDate, !date.isEmpty else { return (3, "") }
        if date > today { return (1, date) }
        return (date >= cutoff && movie.mayHaveShowtimes(on: today) ? 0 : 2, date)
    }
}

/// One movie as one circle has it.
struct SharedMovieRow: Equatable, Identifiable {
    let movie: Movie
    /// The person first, then their friends as the circle has them.
    let people: [FriendCircle.Member]
    let isEveryone: Bool
    let isInTheaters: Bool
    var isNew = false

    var id: Int { movie.tmdbId }

    var names: String {
        isEveryone ? "Everyone" : people.map { $0.isYou ? "You" : $0.name }.joined(separator: ", ")
    }

    var date: String { isInTheaters ? "In theaters now" : movie.formattedReleaseDate }

    /// The whole row as one sentence.
    var spoken: String {
        let who = isEveryone
            ? "everyone wants"
            : "\(Self.list(people.map { $0.isYou ? "you" : $0.name })) want"
        return "\(spokenTitle), \(who) to see it"
    }

    fileprivate var spokenTitle: String {
        "\(isNew ? "New: " : "")\(movie.title), \(isInTheaters ? "in theaters now" : movie.formattedReleaseDate)"
    }

    fileprivate static func list(_ names: [String]) -> String {
        names.formatted(.list(type: .and).locale(Locale(identifier: "en_US")))
    }

    /// In the order of `MovieOrder`. Someone who is no longer in the circle is left out, and so is a movie
    /// that only they shared.
    static func rows(
        for shared: [SharedMovie], in circle: FriendCircle, new: Set<Int> = [], today: String = WatchlistArrangement.day()
    ) -> [SharedMovieRow] {
        let order = MovieOrder(today: today)
        let friends = circle.members.filter { !$0.isYou }

        return shared.compactMap { entry in
            let sharing = friends.filter { entry.memberIds.contains($0.id) }
            guard !sharing.isEmpty else { return nil }
            return SharedMovieRow(
                movie: entry.movie,
                people: circle.members.filter(\.isYou) + sharing,
                isEveryone: sharing.count == friends.count,
                isInTheaters: order.isInTheaters(entry.movie),
                isNew: new.contains(entry.movie.tmdbId)
            )
        }
        .sorted { order.isFirst($0.movie, before: $1.movie) }
    }
}
