import Foundation

/// One of the person's friends circles, as the server shows it to them.
/// The names are other people's, so never log or save them.
struct FriendCircle: Decodable, Equatable, Identifiable {
    struct Member: Decodable, Equatable, Identifiable {
        /// Belongs to this circle only. Someone who joins again gets a new one.
        let id: String
        let name: String
        let isYou: Bool
    }

    let id: String
    var name: String
    let isInCharge: Bool
    /// Longest in the circle first, so the first one is in charge.
    var members: [Member]

    var you: Member? { members.first(where: \.isYou) }
}

/// What the holder of a link would join.
struct CirclePreview: Decodable, Equatable {
    struct Circle: Decodable, Equatable {
        let name: String
        let memberNames: [String]
    }

    let alreadyJoined: Bool
    let circle: Circle
}

/// A circle's invite link. Anyone who has it can join, so it is only ever held
/// in memory. Printing or dumping one shows nothing.
struct CircleInvite: Decodable, Equatable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    let inviteUrl: URL
    let expiresAt: String

    var description: String { "CircleInvite(hidden)" }
    var debugDescription: String { description }
    var customMirror: Mirror { Mirror(self, children: [:]) }

    var expiryText: String {
        let wholeSeconds = expiresAt.replacing(/\.\d+/, with: "")
        guard let date = ISO8601DateFormatter().date(from: wholeSeconds) else { return "It works for seven days." }
        return "It works until \(date.formatted(date: .long, time: .omitted))."
    }
}

/// The refusals that share a status code, by the `code` in the reply.
enum CircleRefusal: String, Error {
    case alreadyInCircle = "already_in_circle"
    case full = "circle_full"
}
