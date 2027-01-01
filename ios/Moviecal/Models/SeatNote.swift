import Foundation

/// The rows a person likes in one auditorium. Matches "Best seats" in
/// `docs/api/v1-contract.md`.
struct SeatNote: Decodable, Hashable, Identifiable {
    let id: String
    /// Without the word "Auditorium", such as "11".
    let auditorium: String
    /// What the seats look like, to recognize the auditorium on a ticket site's seat map.
    let layout: String?
    let rows: String
    let bestRow: String?

    /// "Rows F, G (best F)"
    var rowsText: String {
        let named = namesRows ? rows : (rows.count < 3 ? "Row " : "Rows ") + rows
        return bestRow.map { "\(named) (best \($0))" } ?? named
    }

    /// "rows F, G", for the middle of a sentence.
    var spokenRows: String {
        namesRows ? rows.prefix(1).lowercased() + rows.dropFirst() : (rows.count < 3 ? "row " : "rows ") + rows
    }

    private var namesRows: Bool { rows.lowercased().hasPrefix("row") }
}

struct TheaterSeatNotes: Decodable, Hashable, Identifiable {
    /// As the showtimes answer gives it, such as "api-cinema-123".
    let id: String
    let name: String
    var notes: [SeatNote]
}

/// What the form holds. The server tidies it, and has the limits.
struct SeatNoteDraft: Equatable {
    var auditorium = ""
    var layout = ""
    var rows = ""
    var bestRow = ""

    init(auditorium: String = "") { self.auditorium = auditorium }

    init(_ note: SeatNote) {
        auditorium = note.auditorium
        layout = note.layout ?? ""
        rows = note.rows
        bestRow = note.bestRow ?? ""
    }

    /// The best row and the layout are optional.
    var isComplete: Bool {
        [auditorium, rows].allSatisfy { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    var fields: [String: String] {
        ["auditorium": auditorium, "layout": layout, "rows": rows, "bestRow": bestRow]
    }
}

/// The rules of `src/lib/seat-notes.ts`. Never guess an auditorium from a time, a
/// format or a layout.
enum Auditorium {
    /// "Auditorium 11" is "11". Empty when nothing else is left.
    static func tidy(_ value: String) -> String {
        value
            .replacingOccurrences(
                of: #"(^|[^\p{L}])auditorium(?!\p{L})"#, with: "$1 ", options: [.regularExpression, .caseInsensitive]
            )
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// What to call one on screen, without the word. Nil when it isn't known.
    static func name(_ value: String?) -> String? {
        value.map(tidy).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// Nothing is the same as an empty one.
    static func isSame(_ left: String, _ right: String) -> Bool {
        let auditorium = tidy(left).lowercased()
        return !auditorium.isEmpty && auditorium == tidy(right).lowercased()
    }
}
