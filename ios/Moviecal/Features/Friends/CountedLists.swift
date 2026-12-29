import Foundation
import Observation

/// The person's shared lists, which of them count in one circle as movies they
/// want to see, and whether the Friends tab has asked them about that circle.
///
/// The phone keeps only that they answered, under their id in the circle, as
/// `SharedMovies` does. The lists are only in memory.
@Observable
@MainActor
final class CountedLists {
    private static let key = "friends-lists-answered"
    static let saveFailedMessage = "We couldn’t save that. Try again."

    enum Outcome {
        case finished
        /// The server says the person isn't in this circle.
        case notInCircle
        /// Another call is saving and takes this change along, or the person left.
        case nothingToDo
    }

    /// As the server last had them. Nil until loaded, and when that isn't known.
    private(set) var lists: [CountableList]?
    private(set) var loadFailed = false
    /// Why the last change didn't work.
    private(set) var errorMessage: String?
    private var hasAnswered = false
    /// Changes the server hasn't confirmed yet, by list.
    private var wanted: [CountableList.ID: Bool] = [:]
    /// The load that joining a circle starts.
    @ObservationIgnored private(set) var firstLoad: Task<Void, Never>?

    private let circle: FriendCircle.ID
    private let apiClient: APIClient
    private let defaults: UserDefaults
    @ObservationIgnored private var membership: String?
    @ObservationIgnored private var isSaving = false
    /// Answers that were asked for before a newer load or change are ignored.
    @ObservationIgnored private var latestLoad = 0
    /// Answers for someone who has since signed out or left are ignored.
    @ObservationIgnored private var visit = 0

    init(circle: FriendCircle.ID, apiClient: APIClient, defaults: UserDefaults) {
        self.circle = circle
        self.apiClient = apiClient
        self.defaults = defaults
    }

    /// Whether the Friends tab should ask which lists count.
    var shouldAsk: Bool {
        !hasAnswered && lists?.isEmpty == false && lists?.contains(where: isOn) == false
    }

    /// Whether it is known if there is anything to ask.
    var isSettled: Bool { lists != nil || loadFailed }

    var hasListsOff: Bool { lists?.contains { !isOn($0) } == true }

    /// What the list's switch shows.
    func isOn(_ list: CountableList) -> Bool { wanted[list.id] ?? list.counts }

    /// Takes the person's id in the circle, or nil once they aren't in it.
    func membershipChanged(to new: String?) {
        guard new != membership else { return }
        // They left, or joined again under another id.
        if let membership { save(answered.subtracting([membership])) }
        clear()
        membership = new
        if let new {
            hasAnswered = answered.contains(new)
            firstLoad = Task { await load() }
        }
    }

    /// For the next person. That this one answered stays, for when they return.
    func clear() {
        visit += 1
        latestLoad += 1
        firstLoad = nil
        membership = nil
        lists = nil
        loadFailed = false
        errorMessage = nil
        hasAnswered = false
        wanted = [:]
        isSaving = false
    }

    /// For every circle, after deleting the account. Others who use this phone are
    /// only asked again.
    static func forget(in defaults: UserDefaults) {
        defaults.removeObject(forKey: key)
    }

    /// The person chose, also when that is only My Watchlist.
    func answer() {
        guard let membership, !hasAnswered else { return }
        hasAnswered = true
        save(answered.union([membership]))
    }

    /// A failed load leaves no lists, because a switch could then be wrong.
    func load() async {
        // Saving ends with the server's own answer.
        guard membership != nil, !isSaving else { return }
        latestLoad += 1
        let load = latestLoad
        errorMessage = nil
        if lists == nil { loadFailed = false }
        do {
            let loaded = try await apiClient.fetchCountableLists(in: circle)
            guard load == latestLoad else { return }
            show(loaded)
        } catch {
            guard load == latestLoad, !Task.isCancelled else { return }
            lists = nil
            loadFailed = true
        }
    }

    /// Turns a list on or off. The switch moves at once, and goes back if that
    /// fails. Changes are sent one at a time, so the last tap wins.
    func set(_ counts: Bool, for id: CountableList.ID) async -> Outcome {
        guard lists?.contains(where: { $0.id == id }) == true else { return .nothingToDo }
        errorMessage = nil
        wanted[id] = counts
        guard !isSaving else { return .nothingToDo }
        isSaving = true
        latestLoad += 1
        let current = visit
        var outcome = Outcome.finished
        while let (id, counts) = wanted.first {
            do {
                try await apiClient.setListCounts(counts, for: id, in: circle)
                guard visit == current else { return .nothingToDo }
                if let index = lists?.firstIndex(where: { $0.id == id }) { lists?[index].counts = counts }
                answer()
                if wanted[id] == counts { wanted[id] = nil }
            } catch {
                guard visit == current else { return .nothingToDo }
                let fresh = try? await apiClient.fetchCountableLists(in: circle)
                guard visit == current else { return .nothingToDo }
                if case APIClientError.accessDenied = error { outcome = .notInCircle }
                failed(error, saving: counts, for: id, fresh: fresh)
            }
        }
        isSaving = false
        return outcome
    }

    private func failed(_ error: Error, saving counts: Bool, for id: CountableList.ID, fresh: [CountableList]?) {
        let name = lists?.first { $0.id == id }?.name
        if let fresh {
            show(fresh)
            // A change to a list that is gone can't be sent.
            wanted = wanted.filter { id, _ in fresh.contains { $0.id == id } }
            // It worked after all, with only the reply lost.
            if fresh.contains(where: { $0.id == id && $0.counts == counts }) {
                answer()
                if wanted[id] == counts { wanted[id] = nil }
                return
            }
        }
        wanted[id] = nil
        if let fresh, let name, !fresh.contains(where: { $0.id == id }) {
            errorMessage = "You’re no longer on \(name)."
        } else if error.needsSignIn {
            errorMessage = "Your session expired. Sign in again to continue."
        } else {
            errorMessage = Self.saveFailedMessage
        }
        if fresh == nil, error is ListChoiceUnconfirmed {
            // The server may have either, so no switch can be shown.
            lists = nil
            loadFailed = true
            wanted = [:]
        }
    }

    private func show(_ new: [CountableList]) {
        lists = new
        loadFailed = false
        // Chosen before, perhaps on another phone.
        if new.contains(where: \.counts) { answer() }
    }

    private var answered: Set<String> { Set(defaults.stringArray(forKey: Self.key) ?? []) }

    private func save(_ new: Set<String>) {
        defaults.set(new.sorted(), forKey: Self.key)
    }
}
