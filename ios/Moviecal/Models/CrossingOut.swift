import Foundation

/// People settling a vote by crossing its best movies out in turns on one phone,
/// until one is left. Nothing here is sent or kept.
struct CrossingOut: Equatable {
    struct Entry: Equatable, Identifiable {
        let offered: OfferedMovie
        let total: VoteResult.Total

        var id: Int { offered.id }
    }

    let people: [VotePerson]
    /// The best matches, best first: one more than there are people, so that
    /// everyone crosses out one, or as many as there are.
    private(set) var entries: [Entry]
    /// In the order they were crossed out.
    private(set) var crossedOut: [Entry.ID] = []
    /// Who starts, as an index into `people`.
    private var first: Int

    /// Nil when there is nothing to choose between. Going last is an advantage, so
    /// who starts is random. Tests can say who.
    init?(people: [VotePerson], movies: [OfferedMovie], result: VoteResult, first: Int? = nil) {
        let entries = result.suitable.compactMap { total in
            movies.first { $0.id == total.tmdbId }.map { Entry(offered: $0, total: total) }
        }
        guard !people.isEmpty, entries.count > 1 else { return nil }
        self.people = people
        self.entries = Array(entries.prefix(people.count + 1))
        self.first = first ?? Int.random(in: people.indices)
    }

    var left: [Entry] { entries.filter { !isCrossedOut($0.id) } }

    /// The movie it came to. Nil until only one is left.
    var last: Entry? { left.count == 1 ? left.first : nil }

    /// Nil once one movie is left.
    var person: VotePerson? { last == nil ? people[(first + crossedOut.count) % people.count] : nil }

    func isCrossedOut(_ id: Entry.ID) -> Bool { crossedOut.contains(id) }

    mutating func crossOut(_ id: Entry.ID) {
        guard last == nil, left.contains(where: { $0.id == id }) else { return }
        crossedOut.append(id)
    }

    /// Leaves out movies that are no longer in the vote. It stays the same person's turn.
    mutating func keep(only movies: [OfferedMovie]) {
        entries.removeAll { entry in !movies.contains { $0.id == entry.id } }
        let before = crossedOut.count
        crossedOut.removeAll { id in !entries.contains { $0.id == id } }
        first += before - crossedOut.count
    }

    /// Brings the last one back, and it is that person's turn again.
    mutating func undo() { _ = crossedOut.popLast() }

    var title: String {
        if let last { return last.offered.movie.title }
        return "\(person?.name ?? "Next Person"), Cross One Out"
    }

    var detail: String { last == nil ? "\(left.count) movies left" : "This is the one left." }

    /// What VoiceOver says after each change.
    var announcement: String {
        if let last { return "\(last.offered.movie.title) is the one left." }
        return "\(person?.name ?? "Next person"), cross one out. Left: \(left.map(\.offered.movie.title).inWords)."
    }
}
