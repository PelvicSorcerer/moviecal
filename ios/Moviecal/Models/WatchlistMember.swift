import Foundation

/// One person on a shared list. Only the list's owner gets these from the
/// server. The email is another person's private data: show it to the owner
/// and nowhere else, and never log or save it.
struct WatchlistMember: Decodable, Equatable, Identifiable {
    let id: String
    let role: WatchlistSummary.Role
    let email: String?
    /// When they joined, or nil for an invitation nobody has accepted.
    let acceptedAt: String?

    var isOwner: Bool { role == .owner }

    /// Who can see and change the list now, which is who the website shows.
    var hasAccess: Bool { isOwner || acceptedAt != nil }

    /// The website's wording: "Joined Mar 31, 2026".
    func joinedText(in timeZone: TimeZone = .current) -> String {
        guard let acceptedAt else { return "Joined recently" }
        // Postgres sends microseconds, which the parser may not take.
        let wholeSeconds = acceptedAt.replacing(/\.\d+/, with: "")
        guard let date = ISO8601DateFormatter().date(from: wholeSeconds) else { return "Joined recently" }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "MMM d, yyyy"
        return "Joined \(formatter.string(from: date))"
    }
}
