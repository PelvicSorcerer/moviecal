import Foundation

/// When a movie plays near a ZIP code on one day. Matches
/// `GET /api/v1/showtimes` in `docs/api/v1-contract.md`.
struct ShowtimesResponse: Decodable, Equatable {
    /// How far from the ZIP code a theater still counts as nearby.
    let radiusMiles: Double
    let sources: [ShowtimesSource]
}

struct ShowtimesSource: Decodable, Equatable {
    enum Status: String, Decodable {
        case ok
        case unknownArea = "unknown-area"
        case limitReached = "limit-reached"
        /// Too many searches at once. It answers again within minutes.
        case busy
        case unavailable

        /// A status this version doesn't know counts as no answer.
        init(from decoder: Decoder) throws {
            let value = try decoder.singleValueContainer().decode(String.self)
            self = Status(rawValue: value) ?? .unavailable
        }
    }

    struct Credit: Decodable, Equatable {
        let name: String
        let url: String

        var link: URL? { webLink(url) }
    }

    /// As in "AMC times aren't available right now."
    let name: String
    /// The source's terms ask for this wherever its times are shown.
    let credit: Credit?
    let status: Status
    var isPartial: Bool?
    /// It found no nearby theater, but the movie may still be playing at one. Never
    /// say then that there are no showtimes.
    var isUncertain: Bool?
    let theaters: [TheaterShowtimes]
    /// With no nearby theater, the closest one the source knew of.
    var nearestFarther: TheaterShowtimes?
    /// The source's id, to refer to one of its showings.
    var source: String?
    /// When a source that reached its limit can be searched again, in UTC.
    var resetsAt: String?

    /// Whether it says nothing about there being showtimes.
    var hasNoAnswer: Bool { [.unavailable, .busy, .limitReached].contains(status) }
}

struct TheaterShowtimes: Decodable, Equatable, Identifiable {
    struct Showing: Decodable, Equatable, Identifiable {
        let id: String
        /// The theater's own clock, as `yyyy-MM-ddTHH:mm` with no offset.
        let startsAt: String
        let format: String?
        /// Nil when the showing can't be booked online.
        let bookingUrl: String?
        let soldOut: Bool
        /// In the source's words, such as "Auditorium 11" or "11". Nil when it doesn't say.
        var auditorium: String?

        var bookingLink: URL? { webLink(bookingUrl) }

        /// "7:05 PM", with the date added for a showing after midnight.
        func timeText(on day: String) -> String {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            // The time is already local to the theater, so UTC only keeps it as it is.
            formatter.timeZone = TimeZone(identifier: "UTC")
            formatter.dateFormat = "yyyy-MM-dd'T'HH:mm"
            guard let time = formatter.date(from: startsAt) else { return startsAt }
            formatter.dateFormat = startsAt.hasPrefix(day) ? "h:mm a" : "h:mm a, MMM d"
            return formatter.string(from: time)
        }
    }

    let id: String
    let name: String
    let city: String?
    let distanceMiles: Double?
    /// The theater's own ticket page, for showings without a booking page.
    var ticketsUrl: String?
    let showings: [Showing]

    /// Offered only when a showing that isn't sold out has no page of its own.
    var ticketsLink: URL? {
        showings.contains { $0.bookingLink == nil && !$0.soldOut } ? webLink(ticketsUrl) : nil
    }

    /// "Collierville · 4.1 miles away"
    var placeText: String {
        let distance = distanceMiles.map { String(format: "%.1f miles away", $0) }
        return [city, distance].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

/// What the screen shows for an answer, following the website's
/// `src/app/watchlist/showtimes-panel.tsx`.
extension ShowtimesResponse {
    /// Nearest first, from every source.
    var nearbyTheaters: [TheaterShowtimes] {
        sources.flatMap(\.theaters).sorted(by: Self.isNearer)
    }

    /// The nearby theaters or, only when no source has one, the nearest farther one.
    var shownTheaters: [TheaterShowtimes] {
        let nearby = nearbyTheaters
        return nearby.isEmpty ? fartherSource?.nearestFarther.map { [$0] } ?? [] : nearby
    }

    /// The credit of each source whose times are shown.
    var credits: [ShowtimesSource.Credit] {
        let shown = nearbyTheaters.isEmpty
            ? [fartherSource].compactMap { $0 }
            : sources.filter { !$0.theaters.isEmpty }
        return shown.compactMap(\.credit)
    }

    /// The id of the source that listed a theater.
    func source(of theater: TheaterShowtimes) -> String? {
        sources.first { $0.theaters.contains(theater) || $0.nearestFarther == theater }?.source
    }

    var isPartial: Bool { sources.contains { $0.isPartial == true } }

    var canRetry: Bool { has(.unavailable) || has(.busy) }

    static let busyText = "Too many people are looking up showtimes right now. Wait a few minutes, then try again."

    /// Says which times are missing from the ones shown.
    var missingText: String? {
        names(of: .unavailable).map { "\($0) times aren’t available right now." }
    }

    /// Set when some sources are busy and the summary doesn't say so.
    var busyText: String? {
        guard has(.ok) else { return nil }
        return names(of: .busy).map { "\($0) times aren’t available right now. \(Self.busyText)" }
    }

    /// Set when some sources have used up their searches and the summary doesn't say so.
    var limitText: String? {
        guard !isOnlyLimited else { return nil }
        return names(of: .limitReached).map {
            "\($0) searches are used up for this week. They start again \(resetText ?? "on Monday")."
        }
    }

    /// Whether the weekly limit is why there is nothing to show.
    var isEmptyFromLimit: Bool { shownTheaters.isEmpty && has(.limitReached) }

    /// Whether the weekly limit is all there is to say. A source that reached it
    /// knew the ZIP code, so it counts for more than another that doesn't.
    private var isOnlyLimited: Bool {
        has(.limitReached) && sources.allSatisfy { $0.status == .limitReached || $0.status == .unknownArea }
    }

    /// "on Sunday, January 3, at 6:00 PM", on the phone's own clock.
    private var resetText: String? {
        ShowtimesRules.resetText(sources.first { $0.status == .limitReached }?.resetsAt)
    }

    func summary(zip: String) -> String {
        let count = nearbyTheaters.count
        if count > 0 { return "Showtimes at \(count) \(count == 1 ? "theater" : "theaters")." }
        if isOnlyLimited {
            guard let resetText else {
                return "This week’s showtimes searches are used up. They start again on Monday."
            }
            return "All of this week’s showtimes searches are used up. They start again \(resetText). "
                + "Until then, check the theater’s own website."
        }
        // One that is busy could still know a ZIP code that another doesn't.
        if has(.busy), sources.allSatisfy({ $0.hasNoAnswer || $0.status == .unknownArea }) {
            return Self.busyText
        }
        if sources.allSatisfy(\.hasNoAnswer) {
            return "Showtimes aren’t available right now. Try again in a few minutes."
        }
        if sources.contains(where: { $0.isUncertain == true }) {
            return "We couldn’t check every theater near \(zip), so this movie may still be playing nearby. "
                + "Check the theater’s own website."
                + (fartherSource == nil ? "" : " This is the nearest theater we found with this movie.")
        }
        if fartherSource != nil {
            return "No showtimes found within \(radiusMiles.formatted()) miles of \(zip) on this day. "
                + "This is the nearest theater we found with this movie."
        }
        guard has(.ok) else { return "We couldn’t find ZIP code \(zip). Check it and try again." }
        return has(.busy) || has(.limitReached)
            ? "The theaters we could check near \(zip) have no showtimes on this day."
            : "No showtimes found near \(zip) on this day."
    }

    private func has(_ status: ShowtimesSource.Status) -> Bool { sources.contains { $0.status == status } }

    private var fartherSource: ShowtimesSource? {
        sources
            .filter { $0.nearestFarther != nil }
            .min { Self.isNearer($0.nearestFarther!, $1.nearestFarther!) }
    }

    private func names(of status: ShowtimesSource.Status) -> String? {
        let names = sources.filter { $0.status == status }.map(\.name)
        return names.isEmpty ? nil : names.joined(separator: " and ")
    }

    private static func isNearer(_ left: TheaterShowtimes, _ right: TheaterShowtimes) -> Bool {
        (left.distanceMiles ?? .infinity) < (right.distanceMiles ?? .infinity)
    }
}

/// The first and last day a movie may have showtimes, both `yyyy-MM-dd`. The
/// server works them out (`src/lib/showtimes/dates.ts`).
public struct ShowtimesDates: Codable, Hashable, Sendable {
    public let from: String
    public let until: String

    func contains(_ day: String) -> Bool { from <= day && day <= until }
}

/// Whether a movie is in US theaters, from the showtimes the server last found.
public enum TheaterStatus: String, Codable, Hashable, Sendable {
    /// It has showtimes ahead. Tickets may be on sale before it is out.
    case playing
    /// It isn't out, and nothing is on sale.
    case upcoming
    /// It is out, and no showtimes were found.
    case left
    /// It is out, and the server couldn't check.
    case unknown

    /// A value this version doesn't know counts as `unknown`.
    public init(from decoder: any Decoder) throws {
        self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
    }
}

/// Whether a movie plays within 30 miles of the person's home ZIP code, from the
/// server's last check there.
public struct NearHome: Codable, Hashable, Sendable {
    public enum Status: String, Codable, Hashable, Sendable {
        case yes
        /// Not found on the one day that was read. It is playing elsewhere in the US.
        case no
        /// There is no home ZIP code, or no usable check. `TheaterStatus` alone decides.
        case unknown

        /// A value this version doesn't know counts as `unknown`.
        public init(from decoder: any Decoder) throws {
            self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
        }
    }

    public let status: Status
    /// The day of the check in UTC, `yyyy-MM-dd`. Nil while it is `unknown`.
    public let checkedOn: String?
}

/// What the server says about a movie's time in theaters.
protocol TheaterRun {
    var releaseDate: String? { get }
    var showtimesDates: ShowtimesDates? { get }
    var theaterStatus: TheaterStatus? { get }
    var nearHome: NearHome? { get }
}

extension Movie: TheaterRun {}
extension MovieDetails: TheaterRun {}

extension TheaterRun {
    /// Whether it may have showtimes anywhere in the US. The server looks up any
    /// movie it is asked about, and one source has a small weekly limit.
    func mayHaveShowtimes(on today: String) -> Bool {
        switch theaterStatus ?? .unknown {
        case .playing: true
        case .upcoming, .left: false
        case .unknown: showtimesDates?.contains(today) == true
        }
    }

    /// Whether a list offers showtimes. The page of a movie left out here still
    /// leads to them.
    func offersShowtimesOnLists(on today: String) -> Bool {
        mayHaveShowtimes(on: today) && nearHome?.status != .no
    }

    /// Whether it is out and has showtimes. Tickets on sale early don't count.
    func isInTheaters(on today: String) -> Bool {
        guard theaterStatus == .playing, let releaseDate, !releaseDate.isEmpty else { return false }
        return releaseDate <= today
    }

    /// Never true while showtimes are offered.
    var hasLeftTheaters: Bool { theaterStatus == .left }
}

enum ShowtimesRules {
    static func isZipCode(_ value: String) -> Bool {
        value.wholeMatch(of: /[0-9]{5}/) != nil
    }

    /// A moment as the server sends it, in UTC.
    static func moment(_ text: String) -> Date? {
        (try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(text, strategy: .iso8601))
    }

    /// "on Sunday, January 3, at 6:00 PM", on the phone's own clock.
    static func resetText(_ resetsAt: String?) -> String? {
        guard let moment = resetsAt.flatMap(moment) else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "'on' EEEE, MMMM d, 'at' h:mm a"
        return formatter.string(from: moment)
    }
}

func webLink(_ string: String?) -> URL? {
    guard let string, let url = URL(string: string), ["https", "http"].contains(url.scheme?.lowercased())
    else { return nil }
    return url
}
