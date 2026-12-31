import Foundation

/// Where the people voting are going to watch. It holds for the whole vote.
enum VoteArea: Equatable {
    case home
    /// Near one ZIP code, on the day of whoever started. Both are nil for someone who
    /// wasn't asked.
    case theater(zip: String?, day: String?)

    var zip: String? {
        if case .theater(let zip, _) = self { zip } else { nil }
    }

    var day: String? {
        if case .theater(_, let day) = self { day } else { nil }
    }

    /// "At a theater near 72712"
    var text: String {
        self == .home ? "At home" : "At a theater" + (zip.map { " near \($0)" } ?? "")
    }
}

/// One showing of a movie in a vote for a theater.
struct VoteShowing: Decodable, Equatable {
    /// The exact moment, which decides whether it has started.
    struct Moment: Decodable, Equatable {
        let date: Date

        init(_ date: Date) { self.date = date }

        init(from decoder: Decoder) throws {
            let container = try decoder.singleValueContainer()
            guard let date = ShowtimesRules.moment(try container.decode(String.self)) else {
                throw DecodingError.dataCorruptedError(in: container, debugDescription: "Not a moment")
            }
            self.date = date
        }
    }

    /// The theater's own clock, only to show.
    let startsAt: String
    let startsAtMoment: Moment
    let theaterName: String
    let city: String?
    let distanceMiles: Double?
    let format: String?
    let bookingUrl: String?

    private var asListed: TheaterShowtimes.Showing {
        .init(
            id: [startsAt, theaterName, format ?? "", bookingUrl ?? ""].joined(separator: "|"),
            startsAt: startsAt, format: format, bookingUrl: bookingUrl, soldOut: false
        )
    }

    func timeText(on day: String?) -> String { asListed.timeText(on: day ?? String(startsAt.prefix(10))) }

    /// "7:10 PM · Grand Cinema, 4 mi", or in words for VoiceOver.
    func text(on day: String?, inWords: Bool = false) -> String {
        let distance = distanceMiles.map { miles in
            let count = Int(miles.rounded())
            return "\(count < 1 ? "less than 1" : "\(count)") \(inWords ? count > 1 ? "miles away" : "mile away" : "mi")"
        }
        return timeText(on: day) + (inWords ? " at " : " · ")
            + [theaterName, distance].compactMap { $0 }.joined(separator: ", ")
    }

    /// Grouped the way the showtimes screen lists them, nearest theater first.
    static func theaters(_ showings: [VoteShowing]) -> [TheaterShowtimes] {
        Dictionary(grouping: showings) { [$0.theaterName, $0.city ?? ""] }.map { key, group in
            var seen: Set<String> = []
            return TheaterShowtimes(
                id: key.joined(separator: "|"), name: group[0].theaterName, city: group[0].city,
                distanceMiles: group[0].distanceMiles,
                showings: group.map(\.asListed).filter { seen.insert($0.id).inserted }
            )
        }
        .sorted { ($0.distanceMiles ?? .infinity, $0.id) < ($1.distanceMiles ?? .infinity, $1.id) }
    }
}

extension OfferedMovie {
    /// "Tonight 7:10 PM, 8:30 PM, 9:45 PM", at any theater.
    func timesText(on day: String?) -> String? {
        let times = (showings ?? []).map { $0.timeText(on: day) }
            .reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
        guard !times.isEmpty else { return nil }
        return "Tonight " + times.prefix(3).joined(separator: ", ") + (times.count > 3 ? " and later" : "")
    }
}

extension [OfferedMovie] {
    /// Takes away showings that have started, and movies with none left. Returns how
    /// many movies that were.
    mutating func leaveOutStarted(at now: Date) -> Int {
        let before = count
        for index in indices { self[index].showings?.removeAll { $0.startsAtMoment.date <= now } }
        removeAll { $0.showings?.isEmpty != false }
        return before - count
    }
}

/// Why no movies could be found for a theater. Nothing was started or added.
struct TheaterSearchRefusal: Error, Equatable {
    enum Reason: String {
        case unknownZip = "unknown_zip"
        case nothingPlaying = "nothing_playing"
        case tooManyLookups = "too_many_lookups"
        case limitReached = "showtimes_limit_reached"
        case busy = "showtimes_busy"
        case unavailable = "showtimes_unavailable"
    }

    let reason: Reason
    var resetsAt: String?

    /// `isMore` is for adding to a vote.
    func text(near zip: String, isMore: Bool) -> String {
        let reset = ShowtimesRules.resetText(resetsAt)
        switch reason {
        case .unknownZip: return "We don’t know ZIP code \(zip). Check it, or try another one nearby."
        case .nothingPlaying: return "Nothing \(isMore ? "else " : "")on this list plays tonight near \(zip)."
        case .tooManyLookups:
            return "You’ve searched theaters five times today, which is the most for one day. "
                + "You can search again \(reset ?? "tomorrow")."
        case .limitReached:
            return "This week’s showtimes searches are used up. They start again \(reset ?? "on Monday")."
        case .busy: return ShowtimesResponse.busyText
        case .unavailable: return "Showtimes can’t be checked right now. Try again later."
        }
    }
}
