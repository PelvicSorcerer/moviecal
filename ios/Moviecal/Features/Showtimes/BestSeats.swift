import Foundation
import Observation

/// The person's own notes about where to sit, for every theater. Kept only in
/// memory, and only until sign-out. The website shares them.
@Observable
@MainActor
final class BestSeats {
    private(set) var theaters: [TheaterSeatNotes] = []
    /// Whether the server said what they are. Nothing is added before, because it
    /// could be there already.
    private(set) var isLoaded = false
    private(set) var loadError: String?

    private let apiClient: APIClient
    @ObservationIgnored private var account: UUID?
    /// Goes up with each change, so that an older answer can't undo one.
    @ObservationIgnored private var changes = 0

    init(apiClient: APIClient) {
        self.apiClient = apiClient
    }

    func accountChanged(to id: UUID?) {
        guard id != account else { return }
        account = id
        theaters = []
        isLoaded = false
        loadError = nil
    }

    func load() async {
        let asked = account
        let before = changes
        loadError = nil
        do {
            let answer = try await apiClient.fetchSeatNotes()
            guard asked == account, before == changes else { return }
            theaters = answer
            isLoaded = true
            loadError = nil
        } catch {
            guard asked == account, before == changes, !Task.isCancelled else { return }
            loadError = error.seatNoteText(
                or: isLoaded ? "We couldn’t check your best seats for changes." : "We couldn’t load your best seats."
            )
        }
    }

    // MARK: - Finding one

    /// Those with a layout first, since that is how to recognize an auditorium.
    func notes(at theaterId: String) -> [SeatNote] {
        let notes = theaters.first { $0.id == theaterId }?.notes ?? []
        return notes.filter { $0.layout != nil } + notes.filter { $0.layout == nil }
    }

    /// Only for the same auditorium of the same theater.
    func note(for auditorium: String?, at theaterId: String) -> SeatNote? {
        guard let auditorium else { return nil }
        return theaters.first { $0.id == theaterId }?.notes.first { Auditorium.isSame($0.auditorium, auditorium) }
    }

    /// What the person's notes say about a movie plan's time.
    enum ForPlan: Equatable {
        case rows(SeatNote)
        /// The auditorium isn't known, so these are all they have for the theater.
        case choices(TheaterSeatNotes)
    }

    /// A plan has only the theater's name. Two theaters with one name can't be told
    /// apart, so then there is nothing.
    func forPlan(_ time: MoviePlan.Time) -> ForPlan? {
        let named = theaters.filter { $0.name.lowercased() == time.theaterName.lowercased() && !$0.notes.isEmpty }
        guard named.count == 1, let theater = named.first else { return nil }
        guard let auditorium = Auditorium.name(time.auditorium) else { return .choices(theater) }
        return note(for: auditorium, at: theater.id).map(ForPlan.rows)
    }

    /// The auditoriums among these that have no note, each once.
    func withoutNote(_ auditoriums: [String], at theaterId: String) -> [String] {
        var found: [String] = []
        for auditorium in auditoriums.map(Auditorium.tidy) where !auditorium.isEmpty {
            if note(for: auditorium, at: theaterId) == nil, !found.contains(where: { Auditorium.isSame($0, auditorium) }) {
                found.append(auditorium)
            }
        }
        return found.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    }

    // MARK: - Changing them

    /// Adds a note, or replaces the one with this id. Returns what went wrong.
    func save(_ draft: SeatNoteDraft, replacing id: SeatNote.ID?, at theaterId: String, named name: String) async -> String? {
        await change(orSay: "We couldn’t save your best seats. Try again.") {
            let note = if let id {
                try await apiClient.changeSeatNote(id, to: draft)
            } else {
                try await apiClient.addSeatNote(draft, theaterId: theaterId, theaterName: name)
            }
            return { self.put(note, at: theaterId, named: name) }
        }
    }

    /// Returns what went wrong.
    func delete(_ note: SeatNote) async -> String? {
        await change(orSay: "We couldn’t delete these best seats. Try again.") {
            try await apiClient.deleteSeatNote(note.id)
            return { self.drop(note.id) }
        }
    }

    private func change(orSay text: String, _ request: () async throws -> () -> Void) async -> String? {
        let asked = account
        do {
            let apply = try await request()
            guard asked == account else { return nil }
            changes += 1
            apply()
            return nil
        } catch {
            guard asked == account else { return nil }
            // Something else changed them, such as the website or a try whose answer got lost.
            if error.isAboutOtherSeatNotes { await load() }
            return error.seatNoteText(or: text)
        }
    }

    private func put(_ note: SeatNote, at theaterId: String, named name: String) {
        var theater = theaters.first { $0.id == theaterId } ?? TheaterSeatNotes(id: theaterId, name: name, notes: [])
        theater.notes.removeAll { $0.id == note.id }
        theater.notes.append(note)
        theater.notes.sort { $0.auditorium.localizedStandardCompare($1.auditorium) == .orderedAscending }
        theaters.removeAll { $0.id == theaterId }
        theaters.append(theater)
        theaters.sort { ($0.name, $0.id) < ($1.name, $1.id) }
    }

    private func drop(_ id: SeatNote.ID) {
        for index in theaters.indices { theaters[index].notes.removeAll { $0.id == id } }
        theaters.removeAll(where: \.notes.isEmpty)
    }
}

private extension Error {
    var isAboutOtherSeatNotes: Bool {
        switch self as any Error {
        case APIClientError.unexpectedStatus(409, _), APIClientError.notFound: true
        default: false
        }
    }

    /// The server's own words when it refused a note.
    func seatNoteText(or text: String) -> String {
        switch self as any Error {
        case APIClientError.unexpectedStatus(409, let message?), APIClientError.invalidRequest(let message),
             APIClientError.notFound(let message):
            message
        default:
            needsSignIn ? "Your session expired. Sign in again to continue." : text
        }
    }
}
