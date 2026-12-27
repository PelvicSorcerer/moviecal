import Foundation

/// A plan to see one movie with some of the circle, from
/// `/api/v1/friends/plans`. It has other people's names, so never log or save it.
struct MoviePlan: Decodable, Equatable, Identifiable {
    struct Person: Decodable, Equatable, Identifiable {
        enum Answer: String, Decodable {
            case none, times
            case notThisTime = "not_this_time"
        }

        /// The person's id in the circle.
        let id: String
        let name: String
        let isYou: Bool
        let answer: Answer
    }

    struct Time: Decodable, Equatable, Identifiable {
        let id: String
        let theaterName: String
        /// The theater's own clock, as `yyyy-MM-ddTHH:mm` with no offset.
        let startsAt: String
        let format: String?
        let markedBy: [String]

        var day: String { String(startsAt.prefix(10)) }
        var place: String { [theaterName, format].compactMap { $0 }.joined(separator: ", ") }
    }

    let id: String
    let movie: Movie
    /// Longest in the circle first.
    let people: [Person]
    /// Soonest first.
    let times: [Time]
    /// To show wherever the times are.
    let credits: [ShowtimesSource.Credit]

    var friends: [Person] { people.filter { !$0.isYou } }

    /// The row on the Friends tab. The person's own answer doesn't count.
    var answeredText: String {
        switch friends.count(where: { $0.answer != .none }) {
        case 0: "No answers yet"
        case 1: "1 friend has answered"
        case let count: "\(count) friends have answered"
        }
    }

    /// Who has answered, one sentence for each kind of answer.
    var answerSentences: [String] {
        func names(_ answer: Person.Answer) -> [String] {
            friends.filter { $0.answer == answer }.map(\.name)
        }
        let (marked, declined, waiting) = (names(.times), names(.notThisTime), names(.none))
        return [
            marked.isEmpty ? nil : "\(marked.inWords) marked times.",
            declined.isEmpty ? nil : "\(declined.inWords) said not this time.",
            waiting.isEmpty ? nil : "\(waiting.inWords) \(waiting.count == 1 ? "hasn’t" : "haven’t") answered yet.",
        ].compactMap { $0 }
    }
}

/// A time to offer: a showing from the showtimes search, or one typed in.
struct NewPlanTime: Encodable, Equatable, Identifiable {
    /// Lets the server find the showing again, and take its links from there.
    struct Showing: Encodable, Equatable {
        let source: String
        let id: String
        let zip: String
        /// The day that was searched. A showing after midnight starts the day after.
        let date: String
    }

    let theaterName: String
    let startsAt: String
    var format: String?
    var city: String?
    var showing: Showing?

    /// What makes two times the same one, as on the server.
    var id: String { [startsAt, theaterName, format ?? ""].joined(separator: "|") }

    /// The day it was chosen under.
    var day: String { showing?.date ?? String(startsAt.prefix(10)) }
    var place: String { [theaterName, format].compactMap { $0 }.joined(separator: ", ") }
}

struct NewPlanRequest: Encodable, Equatable {
    let id: String
    let tmdbId: Int
    let memberIds: [String]
    let timeZone: String
    let times: [NewPlanTime]
}

/// The refusals of a plan that need more than "try again".
enum PlanRefusal: String, Error {
    case timePast = "time_past"
    case memberNotFound = "member_not_found"
}

/// Reads and writes a theater's clock. Nothing is converted between time zones.
enum TheaterClock {
    /// `format` is a `DateFormatter` pattern, such as "EEEE, MMMM d". Takes a
    /// time or a whole day.
    static func text(_ value: String, _ format: String) -> String {
        let formatter = formatter(TimeZone(identifier: "UTC")!)
        guard let time = formatter.date(from: value.count == 10 ? "\(value)T00:00" : value) else { return value }
        formatter.dateFormat = format
        return formatter.string(from: time)
    }

    /// How this phone's clock writes a moment.
    static func write(_ date: Date, timeZone: TimeZone = .current) -> String {
        formatter(timeZone).string(from: date)
    }

    static func read(_ value: String) -> Date? { formatter(.current).date(from: value) }

    private static func formatter(_ timeZone: TimeZone) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return formatter
    }
}

extension [String] {
    /// "Sam, Priya, and Nina"
    var inWords: String { formatted(.list(type: .and).locale(Locale(identifier: "en_US"))) }
}
