import AppIntents

/// A list the person can open, as Siri and Shortcuts know it. It carries only the
/// name and whether it's shared: no members and no calendar link.
struct WatchlistEntity: AppEntity {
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
}

/// Tells Siri which lists other people may see too.
@available(iOS 27.0, *)
extension WatchlistEntity: OwnershipProvidingEntity {
    var ownership: EntityOwnership { isShared ? .shared : [] }
}

/// Siri AI finds a list through `allEntities()`, and older Siri by the name said.
/// The lists aren't put in Spotlight, where one could outlive the person's access.
struct WatchlistEntityQuery: EnumerableEntityQuery, EntityStringQuery {
    @Dependency private var answers: SiriAnswerService

    @MainActor
    func allEntities() async throws -> [WatchlistEntity] {
        try await answers.lists().map(WatchlistEntity.init)
    }

    @MainActor
    func suggestedEntities() async throws -> [WatchlistEntity] {
        try await allEntities()
    }

    @MainActor
    func entities(matching string: String) async throws -> [WatchlistEntity] {
        SiriListService.lists(named: string, in: try await answers.lists()).map(WatchlistEntity.init)
    }

    @MainActor
    func entities(for identifiers: [String]) async throws -> [WatchlistEntity] {
        try await allEntities().filter { identifiers.contains($0.id) }
    }
}
