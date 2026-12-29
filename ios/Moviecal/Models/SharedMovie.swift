import Foundation

/// A movie the person and friends in their circle all want to see, from
/// `GET /api/v1/friends/movies`.
struct SharedMovie: Decodable, Equatable {
    let movie: Movie
    /// The friends' ids in the circle, without the person's own.
    let memberIds: [String]
    /// Whether every friend named counts a shared list with this movie that the
    /// person counts too, so it's no news to them. Older servers don't say.
    var alreadyKnown: Bool?

    var isNews: Bool { alreadyKnown != true }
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

/// One movie as the Friends tab shows it.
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
            : "\(people.map { $0.isYou ? "you" : $0.name }.formatted(.list(type: .and).locale(Locale(identifier: "en_US")))) want"
        let when = isInTheaters ? "in theaters now" : movie.formattedReleaseDate
        return "\(isNew ? "New: " : "")\(movie.title), \(when), \(who) to see it"
    }

    /// Movies in theaters, then coming ones by date, then the rest, newest first.
    /// Someone who is no longer in the circle is left out, and so is a movie
    /// that only they shared.
    static func rows(
        for shared: [SharedMovie], in circle: FriendCircle, new: Set<Int> = [], today: String = WatchlistArrangement.day()
    ) -> [SharedMovieRow] {
        let cutoff = WatchlistArrangement.day(today, adding: -WatchlistArrangement.theatricalRunDays) ?? today
        let friends = circle.members.filter { !$0.isYou }

        /// The group a movie belongs to, and its date.
        func place(_ movie: Movie) -> (group: Int, date: String) {
            guard let date = movie.releaseDate, !date.isEmpty else { return (3, "") }
            if date > today { return (1, date) }
            return (date >= cutoff && movie.mayHaveShowtimes(on: today) ? 0 : 2, date)
        }

        return shared.compactMap { entry in
            let sharing = friends.filter { entry.memberIds.contains($0.id) }
            guard !sharing.isEmpty else { return nil }
            return SharedMovieRow(
                movie: entry.movie,
                people: circle.members.filter(\.isYou) + sharing,
                isEveryone: sharing.count == friends.count,
                isInTheaters: place(entry.movie).group == 0,
                isNew: new.contains(entry.movie.tmdbId)
            )
        }
        .sorted { left, right in
            let (a, b) = (place(left.movie), place(right.movie))
            if a.group != b.group { return a.group < b.group }
            if a.date != b.date { return a.group == 1 ? a.date < b.date : a.date > b.date }
            return left.movie.title < right.movie.title
        }
    }
}
