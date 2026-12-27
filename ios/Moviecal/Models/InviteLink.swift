import Foundation

/// The secret in an invite link. Anyone who has it can join the list or the friends circle, so it is
/// only ever held in memory and sent in a request body. Printing or dumping one
/// shows nothing.
struct InviteToken: Equatable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    /// What a link invites to, which its path shows.
    enum Kind {
        case list, circle
    }

    let value: String

    var description: String { "InviteToken(hidden)" }
    var debugDescription: String { description }
    var customMirror: Mirror { Mirror(self, children: [:]) }

    /// Finds the invite link in what someone pasted, which may be a whole
    /// message. Nil unless it is on one of the website's addresses. Nothing is
    /// opened or looked up.
    init?(pasted text: String, site: URL, for kind: Kind = .list) {
        let tokens = text.split(whereSeparator: \.isWhitespace).lazy.compactMap { Self.token(in: String($0), site: site, for: kind) }
        guard let token = tokens.first else { return nil }
        value = token
    }

    /// What a tapped link is meant to invite to, even one with a bad token. Nil
    /// if it isn't an invite.
    static func kind(of link: URL, site: URL) -> Kind? {
        guard let parts = URLComponents(url: link, resolvingAgainstBaseURL: false), isWebsite(parts, site: site)
        else { return nil }
        if parts.percentEncodedPath.hasPrefix("/watchlist/invite/") { return .list }
        if parts.percentEncodedPath.hasPrefix("/friends/join/") { return .circle }
        return nil
    }

    /// The website's address, and the one it had before.
    private static let websites = ["moviecal.pelvicsorcerer.com", "moviecal-nine.vercel.app"]

    private static func token(in word: String, site: URL, for kind: Kind) -> String? {
        guard
            // A link in a message often has punctuation around it.
            let link = URLComponents(string: word.trimmingCharacters(in: CharacterSet(charactersIn: "<>()[]\"'“”.,;:!?"))),
            link.user == nil, link.password == nil,
            isWebsite(link, site: site)
        else { return nil }
        // The server's own rule for a token (`INVITE_TOKEN_PATTERN`).
        let path = switch kind {
        case .list: /\/watchlist\/invite\/([A-Za-z0-9_\-]{16,128})\/?/
        case .circle: /\/friends\/join\/([A-Za-z0-9_\-]{16,128})\/?/
        }
        return link.percentEncodedPath.wholeMatch(of: path).map { String($0.1) }
    }

    private static func isWebsite(_ link: URLComponents, site: URL) -> Bool {
        let scheme = link.scheme?.lowercased()
        let host = link.host?.lowercased()
        if scheme == "https", link.port == nil || link.port == 443, let host, websites.contains(host) { return true }
        // The site this build talks to, such as a local server.
        return scheme == site.scheme?.lowercased() && host == site.host()?.lowercased() && link.port == site.port
    }
}

/// What a link's holder would join. It has no list ID, member or movie.
struct InvitePreview: Decodable, Equatable {
    struct List: Decodable, Equatable {
        let name: String
    }

    let watchlist: List
    let alreadyJoined: Bool
    let addsToCalendar: Bool
}

struct AcceptedInvite: Decodable, Equatable {
    struct List: Decodable, Equatable {
        let id: String
        let name: String
    }

    /// False when the person was already on the list.
    let joined: Bool
    let watchlist: List
}
