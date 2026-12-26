import Foundation
import Observation

/// The people on a shared list, for its owner: loads them and takes editors
/// off (`docs/api/v1-contract.md`, "Shared member management").
///
/// Emails are kept only here, in memory, while the members screen is open.
/// `APIClient` keeps the reply they arrive in out of the network cache.
@Observable
@MainActor
final class ListMembersViewModel {
    enum LoadState: Equatable {
        case loading
        case loaded([WatchlistMember])
        case failed(String)
        /// The list is gone, or this person no longer owns it.
        case unavailable
    }

    private(set) var state = LoadState.loading
    /// The member being removed. One at a time.
    private(set) var removingId: String?
    private(set) var notice: String?
    private(set) var errorMessage: String?

    let watchlistId: String
    let listName: String
    private let apiClient: APIClient
    private var latestLoad = 0
    /// Someone whose removal failed. The next loaded list settles whether they
    /// are gone after all.
    private var unsettledRemoval: WatchlistMember?

    init(watchlistId: String, listName: String, apiClient: APIClient) {
        self.watchlistId = watchlistId
        self.listName = listName
        self.apiClient = apiClient
    }

    func load() async {
        guard state != .unavailable else { return }
        if case .failed = state { state = .loading }
        await fetch(keepingMembersOnFailure: false)
    }

    /// Takes an editor off the list. If the request fails, a reload tells
    /// someone who is gone after all (removed elsewhere, or the reply was
    /// lost) from someone who is still there and can be tried again. Without a
    /// loaded list to go by, the removal counts as failed until one arrives.
    func remove(_ member: WatchlistMember) async {
        guard removingId == nil, !member.isOwner, isListed(member) else { return }
        notice = nil
        errorMessage = nil
        unsettledRemoval = nil
        removingId = member.id
        defer { removingId = nil }

        do {
            try await apiClient.removeMember(member.id, fromWatchlist: watchlistId)
            // Discards any load still running, which may include them.
            latestLoad += 1
            if case .loaded(let members) = state {
                state = .loaded(members.filter { $0.id != member.id })
            } else if state != .unavailable {
                // A refresh failed meanwhile, or its retry was just discarded.
                await fetch(keepingMembersOnFailure: false)
            }
            if state == .unavailable { return }
            reportRemoved(member)
        } catch {
            unsettledRemoval = member
            await fetch(keepingMembersOnFailure: true)
            if state == .unavailable { return }
            settleRemoval()
            // Already gone, or already reported by the reload.
            guard notice == nil else { return }
            let message = "We couldn’t remove \(name(of: member)). Try again."
            errorMessage = message
            // The list, which shows `errorMessage`, isn't on screen.
            if case .failed(let loadMessage) = state {
                state = .failed("\(message) \(loadMessage)")
            }
        }
    }

    private func reportRemoved(_ member: WatchlistMember) {
        errorMessage = nil
        notice = "Removed \(name(of: member)) from \(listName)."
    }

    /// Reports a failed removal as done if the loaded list no longer has the
    /// person.
    private func settleRemoval() {
        guard let member = unsettledRemoval, case .loaded = state, !isListed(member) else { return }
        unsettledRemoval = nil
        reportRemoved(member)
    }

    private func name(of member: WatchlistMember) -> String {
        member.email ?? "this member"
    }

    private func isListed(_ member: WatchlistMember) -> Bool {
        guard case .loaded(let members) = state else { return false }
        return members.contains { $0.id == member.id }
    }

    private func fetch(keepingMembersOnFailure: Bool) async {
        latestLoad += 1
        let load = latestLoad
        do {
            let members = try await apiClient.fetchMembers(watchlistId: watchlistId)
            guard load == latestLoad else { return }
            state = .loaded(members.filter(\.hasAccess))
            settleRemoval()
        } catch APIClientError.notFound, APIClientError.accessDenied {
            guard load == latestLoad else { return }
            notice = nil
            errorMessage = nil
            state = .unavailable
        } catch {
            guard load == latestLoad, !Task.isCancelled else { return }
            if keepingMembersOnFailure, case .loaded = state { return }
            state = .failed("Unable to load the people on this list. Please try again.")
        }
    }
}
