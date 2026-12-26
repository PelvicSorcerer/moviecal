import AppIntents
import CoreSpotlight

/// A list the person can open, as Siri and Shortcuts know it. It carries only the
/// name and whether it's shared: no members and no calendar link.
struct WatchlistEntity: IndexedEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Movie Watchlist"
    static let defaultQuery = WatchlistEntityQuery()

    let id: String
    let isShared: Bool

    @Property(title: "Name")
    var name: String

    init(_ list: WatchlistSummary) {
        id = list.id
        isShared = list.kind == .shared
        name = list.shownName
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: isShared ? "Shared list" : "Your own list")
    }

    var attributeSet: CSSearchableItemAttributeSet {
        let attributes = defaultAttributeSet
        attributes.title = name
        attributes.displayName = name
        attributes.contentDescription = isShared ? "Shared MovieCal list" : "Your own MovieCal list"
        return attributes
    }
}

/// Tells Siri which lists other people may see too.
@available(iOS 27.0, *)
extension WatchlistEntity: OwnershipProvidingEntity {
    var ownership: EntityOwnership { isShared ? .shared : [] }
}

/// Siri AI finds a list in Spotlight, and older Siri by the name said. Apple says
/// not to add `EnumerableEntityQuery` to something that is indexed.
struct WatchlistEntityQuery: EntityStringQuery {
    @Dependency private var answers: SiriAnswerService
    @Dependency private var library: SiriLibrary

    @MainActor
    func suggestedEntities() async throws -> [WatchlistEntity] {
        try await answers.lists().map(WatchlistEntity.init)
    }

    @MainActor
    func entities(matching string: String) async throws -> [WatchlistEntity] {
        SiriListService.lists(named: string, in: try await answers.lists()).map(WatchlistEntity.init)
    }

    @MainActor
    func entities(for identifiers: [String]) async throws -> [WatchlistEntity] {
        let known = identifiers.compactMap(library.list(id:))
        if known.count == identifiers.count { return known.map(WatchlistEntity.init) }
        return try await answers.lists().filter { identifiers.contains($0.id) }.map(WatchlistEntity.init)
    }
}

@available(iOS 27.0, *)
extension WatchlistEntityQuery: IndexedEntityQuery {
    @MainActor
    func reindexEntities(for identifiers: [String], indexDescription: CSSearchableIndexDescription) async throws {
        await library.reindex(movieIDs: [], listIDs: Set(identifiers))
    }

    @MainActor
    func reindexAllEntities(indexDescription: CSSearchableIndexDescription) async throws {
        await library.reindex(movieIDs: [])
    }
}
