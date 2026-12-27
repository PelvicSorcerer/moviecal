import Foundation

/// What one row of the Watchlists tab says about a list, for the caller.
/// Matches `GET /api/v1/watchlists/summaries` in `docs/api/v1-contract.md`.
struct WatchlistOverview: Decodable, Equatable {
    struct Release: Decodable, Equatable {
        let releaseDate: String
        let title: String
    }

    let movieCount: Int
    let toWatchCount: Int
    /// Ascending by date, starting the day before the server's UTC date.
    let upcomingReleases: [Release]

    /// The website's wording (`watchlist-page-client.tsx`).
    var countText: String {
        if movieCount == 0 { return "No movies yet" }
        if toWatchCount == 0 { return "Everything watched" }
        return "\(toWatchCount) to watch"
    }

    /// The first release on or after `today` (`yyyy-MM-dd`), if any.
    func nextRelease(today: String) -> Release? {
        upcomingReleases.first { $0.releaseDate >= today }
    }

    func nextReleaseText(today: String) -> String? {
        guard let next = nextRelease(today: today) else { return nil }
        return "Next out: \(next.title), \(Movie.formattedReleaseDate(next.releaseDate))"
    }

    /// `date` as `yyyy-MM-dd` on the phone's own calendar day.
    static func day(of date: Date = Date(), in timeZone: TimeZone = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }
}
