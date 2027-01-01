import Foundation

/// The work behind Siri's question about the person's best seats. It only reads, and
/// looks up no showtimes. The theaters give away roughly where the person lives, so
/// never log, save or donate anything from here.
@MainActor
final class SiriSeatService {
    /// How many auditoriums fit under Apple's 400 points.
    static let cardLimit = 12
    /// How many fit with what their seats look like.
    static let layoutLimit = 5
    /// How many theaters are said out loud.
    static let spokenLimit = 3

    enum Reply: Equatable {
        case answer(SiriAnswer)
        /// Several theaters fit. These are their names, all different.
        case ask(among: [String])
    }

    private let apiClient: APIClient
    private let watchlist: SiriWatchlistService

    init(apiClient: APIClient, watchlist: SiriWatchlistService) {
        self.apiClient = apiClient
        self.watchlist = watchlist
    }

    /// The names of the theaters with notes, each once.
    func theaterNames() async throws -> [String] {
        Self.names(of: try await theaters())
    }

    func bestSeats(at theaterName: String? = nil, auditorium: String? = nil) async throws -> Reply {
        let all = try await theaters()
        guard !all.isEmpty else { throw SiriError.noSeatNotes }
        let fitting = Self.theaters(named: theaterName, in: all)
        guard let theater = fitting.first else {
            return .answer(Self.said("I couldn’t find best seats for that theater. You’ve saved them for \(Self.spokenNames(of: all))."))
        }
        guard fitting.count == 1 else {
            let names = Self.names(of: fitting)
            // An answer in words couldn't tell these apart.
            guard names.count > 1 else { throw SiriError.theatersShareName }
            return .ask(among: names)
        }

        guard let auditorium = Auditorium.name(auditorium) else {
            return .answer(theater.notes.count == 1
                ? Self.answer(about: theater.notes[0], at: theater)
                : Self.answer("You’ve saved best seats for \(theater.notes.count) auditoriums at \(theater.name).", theater))
        }
        if let note = theater.notes.first(where: { Auditorium.isSame($0.auditorium, auditorium) }) {
            return .answer(Self.answer(about: note, at: theater))
        }
        return .answer(Self.answer("You haven’t saved best seats for auditorium \(auditorium) at \(theater.name).", theater))
    }

    // MARK: - Finding the theater

    private func theaters() async throws -> [TheaterSeatNotes] {
        try watchlist.requireSignedIn()
        let account = watchlist.account
        let theaters: [TheaterSeatNotes]
        do {
            theaters = try await apiClient.fetchSeatNotes()
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
        // Someone else may have signed in while they were being read.
        guard watchlist.account == account else { throw SiriError.serverTrouble }
        return theaters.filter { !$0.notes.isEmpty }
    }

    /// The theaters a spoken name could mean, or all without one.
    private static func theaters(named spoken: String?, in all: [TheaterSeatNotes]) -> [TheaterSeatNotes] {
        let filler: Set = ["the", "at", "my", "movie", "movies", "theater", "theaters", "theatre", "theatres", "cinema", "cinemas"]
        let said = SiriWatchlistService.words(spoken ?? "")
        let telling = said.subtracting(filler)
        // To the letter first, as in an answer to "Which theater?".
        let ways: [(TheaterSeatNotes) -> Bool] = [
            { $0.name == spoken },
            { SiriWatchlistService.comparable($0.name) == SiriWatchlistService.comparable(spoken ?? "") },
            { telling.isSubset(of: SiriWatchlistService.words($0.name)) },
            // "Rogers Town" sounds the same as "Rogers Towne".
            { theater in
                let words = SiriWatchlistService.words(theater.name)
                return telling.allSatisfy { word in words.contains { soundsLike(word, $0) } }
            },
        ]
        return ways.lazy.map { all.filter($0) }.first { !$0.isEmpty } ?? []
    }

    private static func soundsLike(_ left: String, _ right: String) -> Bool {
        left == right || (min(left.count, right.count) >= 4 && (left.hasPrefix(right) || right.hasPrefix(left)))
    }

    private static func names(of theaters: [TheaterSeatNotes]) -> [String] {
        theaters.map(\.name).reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
    }

    // MARK: - Wording

    private static func answer(about note: SeatNote, at theater: TheaterSeatNotes) -> SiriAnswer {
        var spoken = "Your best seats in auditorium \(note.auditorium) at \(theater.name) are in \(note.spokenRows)."
        if let best = note.bestRow, best.lowercased() != note.rows.lowercased() { spoken += " The best one is \(best)." }
        return answer(spoken, TheaterSeatNotes(id: theater.id, name: theater.name, notes: [note]))
    }

    /// Shows the auditoriums. Those with a layout come first when it fits, since that is
    /// how to recognize one.
    private static func answer(_ spoken: String, _ theater: TheaterSeatNotes) -> SiriAnswer {
        let showsLayouts = theater.notes.count <= layoutLimit
        let notes = showsLayouts
            ? theater.notes.filter { $0.layout != nil } + theater.notes.filter { $0.layout == nil }
            : Array(theater.notes.prefix(cardLimit))
        return SiriAnswer(
            spoken: spoken,
            heading: theater.name,
            lines: notes.map { note in
                .init(
                    title: "Auditorium \(note.auditorium) · \(note.rowsText)",
                    details: showsLayouts ? [note.layout].compactMap { $0 } : []
                )
            },
            hidden: theater.notes.count - notes.count,
            putsDetailsBelow: true
        )
    }

    private static func said(_ spoken: String) -> SiriAnswer { SiriAnswer(spoken: spoken, heading: "Best seats") }

    private static func spokenNames(of theaters: [TheaterSeatNotes]) -> String {
        let names = names(of: theaters)
        var told = Array(names.prefix(spokenLimit))
        if names.count > told.count { told.append("\(names.count - told.count) more") }
        return told.formatted(.list(type: .and).locale(Locale(identifier: "en_US")))
    }
}
