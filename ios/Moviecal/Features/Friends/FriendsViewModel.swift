import Foundation
import Observation

/// The person's friends circle and what they can do with it
/// (`docs/api/v1-contract.md`, "Friends circles"). It lives above the sign-in
/// screen so that signing out clears it. Friends' names and the invite link are
/// only ever in memory.
@Observable
@MainActor
final class FriendsViewModel {
    enum State: Equatable {
        case loading
        case noCircle
        case inCircle(FriendCircle)
        case failed
    }

    enum Activity: Equatable {
        case makingLink
        case removing(String)
        case leaving
    }

    static let refreshFailedMessage = "We couldn’t check for changes. Try again."
    static let alreadyInCircleMessage = "You’re already in a circle. To start or join another, leave that one first."
    private static let goneMessage = "You’re no longer in this circle."
    static let deadLinkNote = " The link you had may no longer work."

    private(set) var state = State.loading
    private(set) var activity: Activity?
    /// The link made since the app opened. The server never shows one again.
    private(set) var invite: CircleInvite?
    /// Whether making a link could turn off one that was already sent.
    private(set) var mayHaveSentLink = true
    private(set) var notice: String?
    private(set) var errorMessage: String?

    /// The movies they all want to see.
    let shared: SharedMovies
    /// Which shared lists count for that.
    let lists: CountedLists
    let plans: MoviePlans

    enum PlanRead: Equatable {
        case reading(MoviePlan.ID)
        case failed(MoviePlan.ID)
    }

    /// How far the app is with a plan opened from its notification, which may
    /// have changed or gone since the app last loaded.
    private(set) var planRead: PlanRead?

    let apiClient: APIClient
    /// Answers that were asked for before a newer change are ignored.
    private var latestLoad = 0
    /// Answers for someone who has since signed out are ignored.
    private var visit = 0

    init(apiClient: APIClient, defaults: UserDefaults = .standard) {
        self.apiClient = apiClient
        shared = SharedMovies(apiClient: apiClient, defaults: defaults)
        lists = CountedLists(apiClient: apiClient, defaults: defaults)
        plans = MoviePlans(apiClient: apiClient, defaults: defaults)
    }

    var circle: FriendCircle? {
        if case .inCircle(let circle) = state { circle } else { nil }
    }

    /// Leaves nothing of the circle behind for the next person.
    func clear() {
        visit += 1
        latestLoad += 1
        state = .loading
        activity = nil
        notice = nil
        errorMessage = nil
        planRead = nil
        dropLink()
        shared.clear()
        lists.clear()
        plans.clear()
    }

    /// Loads the circle, then its plans, the movies its people have in common and
    /// the lists that count.
    func load() async {
        guard activity == nil else { return }
        if state == .failed { state = .loading }
        let known = shared.membership
        await refresh()
        if shared.membership == known {
            async let loadedPlans: Void = plans.load()
            async let loadedLists: Void = lists.load()
            await shared.load()
            await loadedPlans
            await loadedLists
        } else {
            await shared.firstLoad?.value
            await plans.firstLoad?.value
            await lists.firstLoad?.value
        }
        // Someone joined in between, so their name isn't known yet.
        let ids = Set(circle?.members.map(\.id) ?? [])
        if circle != nil, shared.movies?.contains(where: { !ids.isSuperset(of: $0.memberIds) }) == true {
            await refresh()
        }
    }

    /// Reads the circle and then this plan again, to show it as it is now.
    func read(plan id: MoviePlan.ID) async {
        let current = visit
        // One that is already on screen stays, with anything open over it.
        planRead = plans.isOnScreen(id) && plans.plan(id) != nil ? nil : .reading(id)
        await refresh()
        guard visit == current else { return }
        let isRead = await plans.read(id)
        // Not when another was opened meanwhile.
        guard visit == current, planRead == .reading(id) else { return }
        planRead = isRead ? nil : .failed(id)
    }

    /// For a notification that arrives while the app is open.
    func reloadPlans() async {
        if circle == nil { await load() } else { await plans.load() }
    }

    /// The plan being made for a movie. Offers to ask everyone else in the circle.
    func draft(for movie: Movie, wanting friends: [MovieFriend]) -> PlanDraft {
        plans.draft(for: movie, people: others ?? friends, wanting: Set(friends.map(\.id))) { [weak self] in
            await self?.refresh()
            return self?.others
        }
    }

    private var others: [MovieFriend]? {
        circle?.members.filter { !$0.isYou }.map { MovieFriend(id: $0.id, name: $0.name) }
    }

    /// Turns a shared list on or off, then shows the movies that go with it.
    func setCounts(_ counts: Bool, for id: CountableList.ID) async {
        guard lists.lists?.contains(where: { $0.id == id }) == true else { return }
        shared.listsWillChange()
        let outcome = await lists.set(counts, for: id)
        if outcome == .nothingToDo { return }
        if outcome == .notInCircle { await refresh() }
        await shared.listsChanged()
    }

    // MARK: - Starting, joining and names

    /// These return what went wrong, for the form to show, or nil when done.
    func start(name: String, memberName: String) async -> String? {
        let current = visit
        let problem = await change("We couldn’t start your circle. Try again.") {
            try await self.apiClient.startCircle(name: name, memberName: memberName)
        }
        if problem == nil, visit == current { mayHaveSentLink = false }
        return problem
    }

    func rename(_ name: String) async -> String? {
        guard let id = circle?.id else { return Self.goneMessage }
        return await change("We couldn’t rename the circle. Try again.") {
            try await self.apiClient.renameCircle(id, to: name)
        }
    }

    func changeOwnName(_ name: String) async -> String? {
        guard let id = circle?.id else { return Self.goneMessage }
        return await change("We couldn’t change your name. Try again.") {
            try await self.apiClient.changeOwnName(in: id, to: name)
        }
    }

    func token(pasted text: String) -> InviteToken? {
        InviteToken(pasted: text, site: apiClient.websiteURL, for: .circle)
    }

    func preview(_ token: InviteToken) async throws -> CirclePreview {
        try await apiClient.previewCircleInvite(token)
    }

    func join(_ token: InviteToken, memberName: String) async throws {
        let current = visit
        let joined = try await apiClient.joinCircle(token, memberName: memberName)
        guard visit == current else { return }
        show(joined)
        notice = "You’re in \(joined.name)."
    }

    // MARK: - The circle's own screen

    /// Makes a link, which turns off any earlier one.
    func makeLink() async {
        guard let id = circle?.id, let current = begin(.makingLink) else { return }
        defer { if visit == current { activity = nil } }
        let hadLink = invite != nil
        do {
            let new = try await apiClient.makeInvite(to: id)
            guard visit == current else { return }
            invite = new
            notice = hadLink ? "Your new invite link is ready. The old one no longer works." : "Your invite link is ready."
            mayHaveSentLink = true
        } catch {
            guard visit == current else { return }
            let message = await explain(error, "We couldn’t make an invite link. Try again.")
            guard visit == current else { return }
            fail(message, linkMayBeDead: hadLink && error.mayHaveWorked)
        }
    }

    /// Takes someone out. The server replaces the link too.
    func remove(_ member: FriendCircle.Member) async {
        guard !member.isYou, let id = circle?.id, let current = begin(.removing(member.id)) else { return }
        defer { if visit == current { activity = nil } }
        let hadLink = invite != nil
        do {
            let new = try await apiClient.remove(memberId: member.id, from: id)
            guard visit == current else { return }
            if var circle {
                circle.members.removeAll { $0.id == member.id }
                show(circle)
            }
            invite = new
            mayHaveSentLink = new != nil
            notice = "\(member.name) is no longer in the circle."
                + (new == nil ? "" : " There’s a new invite link, and the old one no longer works.")
        } catch {
            guard visit == current else { return }
            var linkMayBeDead = hadLink
            if case APIClientError.notFound = error { linkMayBeDead = false }
            // Tells someone who is gone after all from someone still there.
            await refresh()
            guard visit == current else { return }
            if let circle, !circle.members.contains(where: { $0.id == member.id }) {
                if linkMayBeDead { dropLink() }
                notice = "\(member.name) is no longer in the circle." + (linkMayBeDead ? Self.deadLinkNote : "")
            } else if circle != nil {
                let message = await explain(error, "We couldn’t remove \(member.name). Try again.")
                guard visit == current else { return }
                fail(message, linkMayBeDead: linkMayBeDead)
            }
        }
    }

    func leave() async {
        guard let left = circle, let current = begin(.leaving) else { return }
        defer { if visit == current { activity = nil } }
        do {
            try await apiClient.leaveCircle(left.id)
            guard visit == current else { return }
            show(nil)
            notice = "You left \(left.name)."
        } catch {
            guard visit == current else { return }
            // The person may have left, with only the reply lost.
            await refresh()
            guard visit == current else { return }
            if circle != nil {
                let message = await explain(error, "We couldn’t take you out of the circle. Try again.")
                guard visit == current else { return }
                fail(message, linkMayBeDead: false)
            }
        }
    }

    // MARK: - Private

    private func begin(_ new: Activity) -> Int? {
        guard activity == nil, circle != nil else { return nil }
        activity = new
        notice = nil
        errorMessage = nil
        return visit
    }

    /// Nothing to say when the circle is gone: the notice does.
    private func fail(_ message: String, linkMayBeDead: Bool) {
        guard circle != nil else { return }
        if linkMayBeDead { dropLink() }
        errorMessage = message + (linkMayBeDead ? Self.deadLinkNote : "")
    }

    private func change(_ failure: String, _ work: () async throws -> FriendCircle) async -> String? {
        let current = visit
        do {
            let changed = try await work()
            if visit == current { show(changed) }
            return nil
        } catch {
            return visit == current ? await explain(error, failure) : nil
        }
    }

    func explain(_ error: Error, _ fallback: String) async -> String {
        switch error {
        case CircleRefusal.alreadyInCircle:
            // Shows that circle, which may be new to this phone.
            await refresh()
            return Self.alreadyInCircleMessage
        case CircleRefusal.full:
            return "This circle is full. It can have 20 people."
        case APIClientError.accessDenied:
            await refresh()
            return circle == nil ? Self.goneMessage : "Only the person in charge can do this."
        case APIClientError.invalidRequest(let message):
            return message
        default:
            return error.needsSignIn ? "Your session expired. Sign in again to continue." : fallback
        }
    }

    /// Reads only the circle, not its movies and plans.
    func refresh() async {
        latestLoad += 1
        let load = latestLoad
        do {
            // Only the first one is shown until MOV-698.
            let fetched = try await apiClient.fetchCircles().first
            if load == latestLoad { show(fetched) }
        } catch {
            guard load == latestLoad, !Task.isCancelled else { return }
            if state == .loading {
                state = .failed
            } else {
                errorMessage = Self.refreshFailedMessage
            }
        }
    }

    private func show(_ new: FriendCircle?) {
        latestLoad += 1
        errorMessage = nil
        // Another circle, or this one joined again, has another link.
        if new?.isInCharge != true || new?.you?.id != circle?.you?.id { dropLink() }
        if let new {
            notice = nil
            state = .inCircle(new)
        } else {
            if let circle { notice = "You’re no longer in \(circle.name)." }
            state = .noCircle
        }
        shared.circleChanged(to: new?.you?.id)
        lists.circleChanged(to: new?.you?.id)
        plans.circleChanged(to: new?.you?.id)
    }

    private func dropLink() {
        invite = nil
        mayHaveSentLink = true
    }
}

private extension Error {
    /// Whether the server may have done it although no usable answer came back.
    var mayHaveWorked: Bool {
        switch self as any Error {
        case APIClientError.transportFailed, APIClientError.decodingFailed, APIClientError.unexpectedStatus: true
        default: false
        }
    }
}
