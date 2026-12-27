import Foundation

/// What the app takes from a notification. Anything could be in one, so that is
/// only the plan's ID, and only when it is well-formed. The text stays out.
struct PlanNotice: Equatable {
    /// The one category the server sends (`docs/api/v1-contract.md`).
    static let category = "movie-plan"

    let planId: MoviePlan.ID?

    init(_ payload: [AnyHashable: Any]) {
        planId = (payload["planId"] as? String).flatMap(UUID.init(uuidString:))?.uuidString.lowercased()
    }
}

/// Goes to the plan when its notification is tapped, and keeps the app's plans
/// current when one arrives while the app is open.
@MainActor
final class PlanNotificationOpener {
    private let friends: FriendsViewModel
    private let navigator: AppNavigator
    /// Whether a sheet or an alert is open.
    private let isCovered: () -> Bool

    private enum Session {
        /// The app has just started, perhaps from a tap.
        case unknown
        case signedOut
        case signedIn
    }

    private var session = Session.unknown
    private var account: UUID?
    /// A tap that started the app, until it's known whether anyone is signed in.
    private var waiting: PlanNotice?
    /// A tap that waits for a form to be closed.
    private(set) var opening: Task<Void, Never>?
    /// The newest reading of a plan or all plans.
    private(set) var lastRead: Task<Void, Never>?

    init(friends: FriendsViewModel, navigator: AppNavigator, isCovered: @escaping () -> Bool) {
        self.friends = friends
        self.navigator = navigator
        self.isCovered = isCovered
    }

    func accountChanged(to id: UUID?) {
        if id != account { opening?.cancel() }
        account = id
        session = id == nil ? .signedOut : .signedIn
        // Whoever signs in later may be someone else.
        if id != nil, let waiting { open(waiting) }
        waiting = nil
    }

    func tapped(_ notice: PlanNotice) {
        switch session {
        case .unknown: waiting = notice
        case .signedOut: break
        case .signedIn: open(notice)
        }
    }

    /// One arrived while the app is open. Returns whether to show it.
    func arrived(_ notice: PlanNotice) -> Bool {
        guard session == .signedIn else { return false }
        lastRead = Task { [friends] in await friends.reloadPlans() }
        return notice.planId.map { !friends.plans.isOnScreen($0) } ?? true
    }

    /// Changing tabs under an open form would empty it, so the plan waits.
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
        navigator.openFriends(plan: notice.planId)
        lastRead = Task { [friends] in
            if let id = notice.planId { await friends.read(plan: id) } else { await friends.load() }
        }
    }
}
