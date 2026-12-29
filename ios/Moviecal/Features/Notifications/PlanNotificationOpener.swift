import Foundation

/// What the app takes from a notification. Anything could be in one, so that is
/// only IDs, and only when they are well-formed. The text stays out.
struct PlanNotice: Equatable {
    /// What the server sends about plans (`docs/api/v1-contract.md`).
    static let category = "movie-plan"

    let planId: MoviePlan.ID?
    /// Set when it's about tonight's vote instead.
    let vote: VoteNotice?

    init(_ payload: [AnyHashable: Any]) {
        func id(_ key: String) -> String? {
            (payload[key] as? String).flatMap(UUID.init(uuidString:))?.uuidString.lowercased()
        }
        planId = id("planId")
        vote = if planId == nil, let voteId = id("voteId"), let listId = id("watchlistId") {
            VoteNotice(voteId: voteId, listId: listId)
        } else {
            nil
        }
    }
}

/// Goes to the plan or the vote when its notification is tapped, and keeps the
/// app current when one arrives while it is open.
@MainActor
final class PlanNotificationOpener {
    private let friends: FriendsViewModel
    private let votes: TonightsVotes
    private let navigator: AppNavigator
    /// Whether a sheet or an alert is open.
    private let isCovered: () -> Bool
    /// The last account that this phone got notifications for.
    private let recipient: () -> UUID?

    private enum Session {
        /// The app has just started, perhaps from a tap.
        case unknown
        case signedOut
        case signedIn
    }

    private var session = Session.unknown
    private var account: UUID?
    /// A tap that started the app, until it's known whether anyone is signed in.
    /// One on a vote also waits for the same person to sign in again.
    private var waiting: PlanNotice?
    /// A tap that waits for a form to be closed.
    private(set) var opening: Task<Void, Never>?
    /// The newest reading of a plan, all plans or a vote.
    private(set) var lastRead: Task<Void, Never>?

    init(
        friends: FriendsViewModel, votes: TonightsVotes, navigator: AppNavigator,
        recipient: @escaping () -> UUID?, isCovered: @escaping () -> Bool
    ) {
        self.friends = friends
        self.votes = votes
        self.recipient = recipient
        self.navigator = navigator
        self.isCovered = isCovered
    }

    func accountChanged(to id: UUID?) {
        if id != account { opening?.cancel() }
        let wasSignedOut = session == .signedOut
        account = id
        session = id == nil ? .signedOut : .signedIn
        guard let id else {
            // Whoever signs in later may be someone else.
            if waiting?.vote == nil { waiting = nil }
            return
        }
        if let waiting, !wasSignedOut || recipient() == id { open(waiting) }
        waiting = nil
    }

    func tapped(_ notice: PlanNotice) {
        switch session {
        case .unknown: waiting = notice
        case .signedOut: if notice.vote != nil { waiting = notice }
        case .signedIn: open(notice)
        }
    }

    /// One arrived while the app is open. Returns whether to show it.
    func arrived(_ notice: PlanNotice) -> Bool {
        guard session == .signedIn else { return false }
        if let vote = notice.vote {
            lastRead = Task { [votes] in await votes.reload(vote.listId) }
            return !votes.isOnScreen(vote.listId)
        }
        lastRead = Task { [friends] in await friends.reloadPlans() }
        return notice.planId.map { !friends.plans.isOnScreen($0) } ?? true
    }

    /// Changing tabs under an open form would empty it, so what was tapped waits.
    private func open(_ notice: PlanNotice) {
        opening?.cancel()
        navigator.makeWayForInvite()
        guard isCovered() else { return show(notice) }
        opening = Task {
            while isCovered() {
                do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
            }
            if !Task.isCancelled { show(notice) }
        }
    }

    private func show(_ notice: PlanNotice) {
        if let vote = notice.vote { return navigator.openVote(from: vote) }
        navigator.openFriends(plan: notice.planId)
        lastRead = Task { [friends] in
            if let id = notice.planId { await friends.read(plan: id) } else { await friends.load() }
        }
    }
}
