import AppIntents

/// What a spoken list name turned out to mean, when adding or removing a movie.
enum SpokenListMatch: Equatable {
    /// The person's own watchlist, which is meant when no list is named.
    case personal
    case shared(WatchlistSummary)
    /// The names of the lists it could be, all different.
    case unclear([String])
}

/// Choosing the list to change. A name that fits nothing is an error, so a movie
/// never ends up on, or comes off, a list the person didn't mean.
extension SiriListService {
    func target(named spoken: String?) async throws -> SpokenListMatch {
        try watchlist.requireSignedIn()
        guard let spoken, !spoken.allSatisfy(\.isWhitespace) else { return .personal }
        let matches = Self.lists(named: spoken, in: try await currentLists())
        guard !matches.isEmpty else { throw SiriError.noSuchList }
        let editable = matches.filter(\.canEdit)
        guard let first = editable.first else { throw SiriError.listReadOnly }
        if editable.count == 1 { return first.kind == .personal ? .personal : .shared(first) }
        let names = editable.map(\.shownName)
        // An answer in words couldn't tell these apart.
        guard Set(names).count == names.count else { throw SiriError.listsShareName }
        return .unclear(names)
    }

    /// The shared list chosen in Shortcuts, or `nil` for the person's own.
    func target(id: String?) async throws -> WatchlistSummary? {
        try watchlist.requireSignedIn()
        guard let id else { return nil }
        guard let list = try await currentLists().first(where: { $0.id == id }) else {
            throw SiriError.listUnavailable
        }
        guard list.canEdit else { throw SiriError.listReadOnly }
        return list.kind == .personal ? nil : list
    }

    /// The lists the person can change, their own first.
    func editableLists(named spoken: String? = nil) async throws -> [WatchlistSummary] {
        try watchlist.requireSignedIn()
        var lists = try await currentLists()
        if let spoken { lists = Self.lists(named: spoken, in: lists) }
        lists = lists.filter(\.canEdit)
        return lists.filter { $0.kind == .personal } + lists.filter { $0.kind != .personal }
    }

    private func currentLists() async throws -> [WatchlistSummary] {
        do {
            return try await apiClient.fetchWatchlists()
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }
}

/// Offers only the lists the person can change.
struct EditableWatchlistQuery: EntityStringQuery {
    @Dependency private var lists: SiriListService

    @MainActor
    func suggestedEntities() async throws -> [WatchlistEntity] {
        try await lists.editableLists().map(WatchlistEntity.init)
    }

    @MainActor
    func entities(matching string: String) async throws -> [WatchlistEntity] {
        try await lists.editableLists(named: string).map(WatchlistEntity.init)
    }

    /// Throws for a list that is gone. Left out, a saved shortcut could run as if
    /// no list had been chosen, and change the person's own watchlist instead.
    @MainActor
    func entities(for identifiers: [String]) async throws -> [WatchlistEntity] {
        let found = try await lists.editableLists().filter { identifiers.contains($0.id) }
        guard found.count == Set(identifiers).count else { throw SiriError.listUnavailable }
        return found.map(WatchlistEntity.init)
    }
}

extension WatchlistSummary? {
    /// How Siri names the list being changed. `nil` is the person's own.
    var siriName: String { self?.spokenName ?? "your MovieCal watchlist" }
}
