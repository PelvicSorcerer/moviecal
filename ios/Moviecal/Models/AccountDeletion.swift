import Foundation

/// What deleting the caller's account would do, from `GET /api/v1/account`.
/// It holds other people's email addresses, so never log or save it.
struct AccountDeletionPreview: Decodable, Equatable {
    let email: String?
    /// Whether to ask for Apple's approval, so the server can end Apple access.
    let usesApple: Bool
    let ownedSharedLists: [OwnedSharedList]
}

/// A shared list that passes to someone else, or goes, with its owner's account.
struct OwnedSharedList: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    /// `nil` means nobody else is on the list, so it is deleted.
    let nextOwnerEmail: String?

    init(id: String, name: String, nextOwnerEmail: String?) {
        self.id = id
        self.name = name
        self.nextOwnerEmail = nextOwnerEmail
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, nextOwnerEmail
    }

    /// A missing next owner is an error. Reading it as `nil` would wrongly say
    /// that the list is about to be deleted.
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        nextOwnerEmail = try container.decode(String?.self, forKey: .nextOwnerEmail)
    }

    /// For opening the list's own screen, which loads the rest itself.
    var summary: WatchlistSummary {
        WatchlistSummary(id: id, kind: .shared, name: name, ownerUserId: "", role: .owner, canEdit: true)
    }
}

/// What became of moviecal's access to the person's Apple Account.
enum AppleAccess: String, Decodable {
    case revoked
    /// It may remain, so say how to remove it.
    case manual
    /// The account had no Apple sign-in.
    case none
}

/// The request to delete went out, and no usable answer came back.
struct AccountDeletionUnconfirmed: Error {}
