import Foundation

/// Someone who can be asked to tonight's vote on a shared list. The id is their
/// membership's, and there is no email. See `docs/api/v1-contract.md`.
struct VotePerson: Decodable, Equatable, Identifiable {
    let id: String
    /// Nil until they choose one for this list.
    let name: String?
    let isYou: Bool
    /// Only in a vote.
    var finished: Bool?

    var hasFinished: Bool { finished == true }
}

extension [VotePerson] {
    /// "Ana, Sam and 2 other people", for those who have no name yet.
    var names: String {
        let named = compactMap(\.name)
        let others = count - named.count
        return (named + (others == 0 ? [] : [others == 1 ? "one other person" : "\(others) other people"])).inWords
    }
}

enum VoteAnswer: String, Codable, CaseIterable {
    case yes, fine, no

    var label: String {
        switch self {
        case .yes: "Yes, Tonight"
        case .fine: "I’d Be Fine with It"
        case .no: "Not Tonight"
        }
    }
}

struct OfferedMovie: Decodable, Equatable, Identifiable {
    /// Where the movie is in an order people made for the list.
    struct Place: Decodable, Equatable {
        let order: String
        let position: Int

        var text: String {
            let formatter = NumberFormatter()
            formatter.locale = Locale(identifier: "en_US")
            formatter.numberStyle = .ordinal
            let ordinal = formatter.string(from: position as NSNumber) ?? "\(position)"
            return "\(ordinal) in \(order == "everyone" ? "Everyone’s order" : "the List order")"
        }
    }

    let movie: Movie
    let runtimeMinutes: Int?
    let genres: [String]
    let place: Place?
    /// The caller's own. Always nil in a vote on one phone.
    var yourAnswer: VoteAnswer?
    /// Still to come, soonest first. Only in a vote for a theater.
    var showings: [VoteShowing]?

    var id: Int { movie.tmdbId }
}

/// What everyone's answers came to, without who said what. Best first.
struct VoteResult: Decodable, Equatable {
    struct Total: Decodable, Equatable {
        let tmdbId: Int
        let yes: Int
        let fine: Int
        let no: Int

        /// For a movie nobody turned down.
        var text: String {
            let isPair = yes + fine == 2
            if fine == 0 { return isPair ? "You both said yes" : "Everyone said yes" }
            if yes == 0 { return isPair ? "You’re both fine with it" : "Everyone’s fine with it" }
            return isPair ? "One yes, one fine with it" : "\(yes) yes, \(fine) fine with it"
        }
    }

    let nothingSuitsEveryone: Bool
    let movies: [Total]

    var suitable: [Total] { movies.filter { $0.no == 0 } }

    func only(_ offered: [OfferedMovie]) -> VoteResult {
        let left = movies.filter { total in offered.contains { $0.id == total.tmdbId } }
        return VoteResult(nothingSuitsEveryone: left.allSatisfy { $0.no > 0 }, movies: left)
    }
}

/// Tonight's vote as one person may see it.
struct Vote: Decodable, Equatable, Identifiable {
    let id: String
    let youAreInIt: Bool
    var people: [VotePerson]
    /// In the order offered. Empty for someone who wasn't asked.
    var movies: [OfferedMovie]
    /// Nil until everyone has finished.
    var result: VoteResult?
    /// `home` or `theater`. The rest is only for the people asked to one for a theater.
    var place: String?
    var zip: String?
    var date: String?
    var ranOut: Int?
    var credits: [ShowtimesSource.Credit]?

    var area: VoteArea { place == "theater" ? .theater(zip: zip, day: date) : .home }

    mutating func leaveOutStarted(at now: Date) {
        guard area != .home else { return }
        let gone = movies.leaveOutStarted(at: now)
        guard gone > 0 else { return }
        ranOut = (ranOut ?? 0) + gone
        result = result?.only(movies)
    }

    /// Every movie had its last showing start. Someone who wasn't asked can't tell.
    var hasRunOut: Bool { youAreInIt && area != .home && movies.isEmpty }

    var hasFinished: Bool { people.contains { $0.isYou && $0.hasFinished } }
    var unfinished: [VotePerson] { people.filter { !$0.hasFinished } }
}

/// What people on the list are watching tonight.
struct VotePick: Decodable, Equatable {
    let movie: Movie
    /// Nil once that person has left the list.
    let pickedBy: VotePerson.ID?
}

/// Refusals of everything about a vote, by the `code` in the reply.
enum VoteRefusal: String, Error {
    case invalidInput = "invalid_input"
    case listNotFound = "list_not_found"
    case memberNotFound = "member_not_found"
    case movieNotFound = "movie_not_found"
    case noMovies = "no_movies"
    case tryAgain = "try_again"
    case notInVote = "not_in_vote"
    case nameRequired = "name_required"
    case voteOver = "vote_over"
    case answersClosed = "answers_closed"
    case answersMissing = "answers_missing"
    case movieRanOut = "movie_ran_out"
}

/// One person going through the movies.
struct VoteBallot: Equatable {
    let movies: [OfferedMovie]
    let answers: [Int: VoteAnswer]
    /// The movie the person went back to.
    var showing: Int?

    /// Otherwise the first without an answer. Nil when all have one.
    var index: Int? {
        movies.firstIndex { $0.id == showing } ?? movies.firstIndex { answers[$0.id] == nil }
    }

    var current: OfferedMovie? { index.map { movies[$0] } }

    /// The movie before this one, or the last when all are answered.
    var previous: OfferedMovie? {
        let index = index ?? movies.count
        return index > 0 ? movies[index - 1] : nil
    }
}

/// A vote where people pass one phone around. Its answers are only ever here.
struct OnePhoneVote: Equatable {
    let people: [VotePerson]
    let startedAt: Date
    let area: VoteArea
    private(set) var movies: [OfferedMovie]
    /// Every movie shown so far, also those that ran out.
    private(set) var offered: [OfferedMovie.ID]
    private(set) var ranOut = 0
    private(set) var credits: [ShowtimesSource.Credit]
    private var answers: [[Int: VoteAnswer]]
    private var turn = 0
    private var showing: Int?
    /// The next person has yet to say that they have the phone.
    private(set) var isHandingOver = true

    init(
        people: [VotePerson], movies: [OfferedMovie], startedAt: Date = .now,
        area: VoteArea = .home, credits: [ShowtimesSource.Credit] = []
    ) {
        self.people = people
        self.startedAt = startedAt
        self.area = area
        self.movies = movies
        self.credits = credits
        offered = movies.map(\.id)
        answers = people.map { _ in [:] }
    }

    var isFinished: Bool { person == nil || movies.isEmpty }

    /// Like any vote, it's only for tonight.
    func isOver(at now: Date) -> Bool { now.timeIntervalSince(startedAt) >= 12 * 60 * 60 }

    /// Nil when everyone has answered.
    var person: VotePerson? { people.indices.contains(turn) ? people[turn] : nil }

    var ballot: VoteBallot {
        VoteBallot(movies: movies, answers: person == nil ? [:] : answers[turn], showing: showing)
    }

    mutating func takePhone() { isHandingOver = false }

    mutating func goBack() { showing = ballot.previous?.id ?? showing }

    mutating func answer(_ answer: VoteAnswer) {
        guard person != nil, !isHandingOver, let movie = ballot.current else { return }
        answers[turn][movie.id] = answer
        showing = nil
        endTurnIfDone()
    }

    private mutating func endTurnIfDone() {
        while person != nil, ballot.current == nil, !movies.isEmpty {
            turn += 1
            isHandingOver = person != nil
        }
    }

    mutating func leaveOutStarted(at now: Date) {
        guard area != .home else { return }
        let gone = movies.leaveOutStarted(at: now)
        ranOut += gone
        if gone > 0 { endTurnIfDone() }
    }

    /// Everyone goes through these too. Earlier answers stay.
    mutating func add(_ more: [OfferedMovie], credits new: [ShowtimesSource.Credit] = []) {
        movies += more
        offered += more.map(\.id)
        credits += new.filter { !credits.contains($0) }
        turn = 0
        isHandingOver = true
    }

    /// Ranked by the server's rule: nobody turned it down, then the most yes,
    /// then the order offered.
    var result: VoteResult {
        let totals = movies.map { movie in
            let given = answers.compactMap { $0[movie.id] }
            func count(_ answer: VoteAnswer) -> Int { given.filter { $0 == answer }.count }
            return VoteResult.Total(tmdbId: movie.id, yes: count(.yes), fine: count(.fine), no: count(.no))
        }
        let ranked = totals.enumerated().sorted { left, right in
            let (a, b) = (left.element, right.element)
            return (a.no > 0 ? 1 : 0, -a.yes, left.offset) < (b.no > 0 ? 1 : 0, -b.yes, right.offset)
        }
        return VoteResult(nothingSuitsEveryone: totals.allSatisfy { $0.no > 0 }, movies: ranked.map(\.element))
    }
}
