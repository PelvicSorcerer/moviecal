import Foundation
import Observation

/// The person's friends circles and what they can do with each
/// (`docs/api/v1-contract.md`, "Friends circles"). It lives above the sign-in
/// screen so that signing out clears it. Friends' names and the invite links are
/// only ever in memory.
@Observable
@MainActor
final class FriendsViewModel {
    enum State: Equatable {
        case loading
        case noCircle
        /// Never empty. The one joined first is at the top.
        case inCircles([FriendCircle])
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

    /// What the app knows of a circle's invite link.
    struct Link: Equatable {
        /// The one made since the app opened. The server never shows one again.
        var invite: CircleInvite?
        /// Whether making one could turn off another that was already sent.
        var mayHaveBeenSent = true
    }

    /// Something to say, about one circle or, with none, for every screen.
    private struct Message {
        let text: String
        var circle: FriendCircle.ID?
    }

    private(set) var state = State.loading
    private var activities: [FriendCircle.ID: Activity] = [:]
    private var links: [FriendCircle.ID: Link] = [:]
    private var latestNotice: Message?
    private var latestError: Message?

    /// The movies in common in all circles.
    let shared: SharedMovies
    /// Which shared lists count for that, in each circle.
    private(set) var lists: [FriendCircle.ID: CountedLists] = [:]
    /// The plans in all circles.
    let plans: MoviePlans

    enum PlanRead: Equatable {
        case reading(MoviePlan.ID)
        case failed(MoviePlan.ID)
    }

    /// How far the app is with a plan opened from its notification, which may
    /// have changed or gone since the app last loaded.
    private(set) var planRead: PlanRead?

    let apiClient: APIClient
    private let defaults: UserDefaults
    /// Counts the reads of all circles, to keep an older answer from replacing a newer one.
    private var latestRead = 0
    private var shownRead = 0
    /// Counts the changes shown. An answer that was asked for before one is out of date.
    private var changes = 0
    /// Answers for someone who has since signed out are ignored.
    private var visit = 0

    init(apiClient: APIClient, defaults: UserDefaults = .standard) {
        self.apiClient = apiClient
        self.defaults = defaults
        shared = SharedMovies(apiClient: apiClient, defaults: defaults)
        plans = MoviePlans(apiClient: apiClient, defaults: defaults)
    }

    var circles: [FriendCircle] {
        if case .inCircles(let circles) = state { circles } else { [] }
    }

    /// The first circle, which starting and joining go by.
    var circle: FriendCircle? { circles.first }

    func circle(_ id: FriendCircle.ID) -> FriendCircle? { circles.first { $0.id == id } }

    /// Only then do plans and movies say which circle they are with.
    var isInSeveral: Bool { circles.count > 1 }

    func activity(in id: FriendCircle.ID) -> Activity? { activities[id] }

    func link(to id: FriendCircle.ID) -> Link { links[id] ?? Link() }

    /// For the tab. With several circles it says which one it is about.
    var notice: String? { text(latestNotice) }
    var errorMessage: String? { text(latestError) }

    /// For a circle's own screen, which says nothing about another circle that is still there.
    func notice(in id: FriendCircle.ID) -> String? { text(latestNotice, in: id) }
    func errorMessage(in id: FriendCircle.ID) -> String? { text(latestError, in: id) }

    private func text(_ message: Message?) -> String? {
        guard let message, let id = message.circle, isInSeveral, let circle = circle(id) else { return message?.text }
        return "\(circle.name): \(message.text)"
    }

    private func text(_ message: Message?, in id: FriendCircle.ID) -> String? {
        message?.circle == nil || message?.circle == id ? message?.text : nil
    }

    // MARK: - Lists that count

    /// Where to ask which lists count, one circle at a time and in their order.
    var circleToAskAboutLists: FriendCircle? {
        for circle in circles {
            // One that comes later has to wait until this is known.
            guard let lists = lists[circle.id], lists.isSettled else { return nil }
            if lists.shouldAsk { return circle }
        }
        return nil
    }

    /// Whether it is known that no circle has anything to ask.
    var hasAskedAboutLists: Bool {
        circles.allSatisfy { lists[$0.id]?.isSettled == true } && circleToAskAboutLists == nil
    }

    /// Where more lists could count, and the person has already been asked.
    var circlesWithListsOff: Set<FriendCircle.ID> {
        Set(lists.filter { $1.hasListsOff && !$1.shouldAsk }.keys)
    }

    /// After deleting the account.
    func forget() {
        shared.forget()
        CountedLists.forget(in: defaults)
        plans.forget()
    }

    /// Leaves nothing of the circles behind for the next person.
    func clear() {
        visit += 1
        state = .loading
        activities = [:]
        links = [:]
        latestNotice = nil
        latestError = nil
        planRead = nil
        shared.clear()
        lists.values.forEach { $0.clear() }
        lists = [:]
        plans.clear()
    }

    /// Loads the circles, then the plans, the movies in common and the lists that
    /// count.
    func load() async {
        guard activities.isEmpty else { return }
        if state == .failed { state = .loading }
        let (moviesLoad, plansLoad) = (shared.firstLoad, plans.firstLoad)
        let listsLoads = lists.mapValues(\.firstLoad)
        await refresh()
        async let loadedPlans: Void = loadPlans(unlessBegunSince: plansLoad)
        async let loadedLists: Void = loadLists(unlessBegunSince: listsLoads)
        if shared.firstLoad == moviesLoad { await shared.load() } else { await shared.firstLoad?.value }
        await loadedLists
        await loadedPlans
        // Someone joined in between, so their name isn't known yet.
        let ids = Set(circles.flatMap(\.members).map(\.id))
        let named = shared.movies?.flatMap(\.circles).flatMap(\.memberIds) ?? []
        if !circles.isEmpty, !ids.isSuperset(of: named) { await refresh(keepingNotice: true) }
    }

    private func loadLists(unlessBegunSince known: [FriendCircle.ID: Task<Void, Never>?]) async {
        await withTaskGroup(of: Void.self) { group in
            for (id, lists) in lists {
                group.addTask {
                    if let before = known[id], await lists.firstLoad == before {
                        await lists.load()
                    } else {
                        await lists.firstLoad?.value
                    }
                }
            }
        }
    }

    /// Joining a circle has already begun a load.
    private func loadPlans(unlessBegunSince known: Task<Void, Never>?) async {
        if plans.firstLoad == known { await plans.load() } else { await plans.firstLoad?.value }
    }

    /// Reads the circles and then this plan again, to show it as it is now.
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
        guard circle != nil, await plans.load() else { return await load() }
    }

    /// The plan being made for a movie. Offers to ask everyone else in this circle,
    /// and nobody from another.
    func draft(for movie: Movie, with circle: MovieCircle) -> PlanDraft {
        let (id, friends) = (circle.id, circle.friends)
        return plans.draft(
            for: movie, in: id, people: others(in: id) ?? friends, wanting: Set(friends.map(\.id))
        ) { [weak self] in
            await self?.refresh()
            guard let self, !circles.isEmpty else { return nil }
            return others(in: id) ?? []
        }
    }

    private func others(in id: FriendCircle.ID) -> [MovieFriend]? {
        circle(id)?.members.filter { !$0.isYou }.map { MovieFriend(id: $0.id, name: $0.name) }
    }

    /// Turns a shared list on or off in one circle, then shows the movies that go
    /// with it.
    func setCounts(_ counts: Bool, for id: CountableList.ID, in circle: FriendCircle.ID) async {
        guard let lists = lists[circle], lists.lists?.contains(where: { $0.id == id }) == true else { return }
        shared.listsWillChange(in: circle)
        let outcome = await lists.set(counts, for: id)
        if outcome == .nothingToDo { return }
        if outcome == .notInCircle { await refresh() }
        await shared.listsChanged(in: circle)
    }

    // MARK: - Starting, joining and names

    /// These return what went wrong, for the form to show, or nil when done.
    func start(name: String, memberName: String) async -> String? {
        await change("We couldn’t start your circle. Try again.") {
            let started = try await self.apiClient.startCircle(name: name, memberName: memberName)
            return (started, Link(mayHaveBeenSent: false))
        }
    }

    func rename(_ id: FriendCircle.ID, to name: String) async -> String? {
        await change("We couldn’t rename the circle. Try again.", in: id) {
            (try await self.apiClient.renameCircle(id, to: name), nil)
        }
    }

    func changeOwnName(in id: FriendCircle.ID, to name: String) async -> String? {
        await change("We couldn’t change your name. Try again.", in: id) {
            (try await self.apiClient.changeOwnName(in: id, to: name), nil)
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
        changed(joined, isNew: true)
        latestNotice = Message(text: "You’re in \(joined.name).")
    }

    // MARK: - A circle's own screen

    /// Makes a link, which turns off any earlier one to this circle.
    func makeLink(to id: FriendCircle.ID) async {
        guard let current = begin(.makingLink, in: id) else { return }
        defer { if visit == current { activities[id] = nil } }
        let hadLink = link(to: id).invite != nil
        do {
            let new = try await apiClient.makeInvite(to: id)
            guard visit == current, circle(id) != nil else { return }
            links[id] = Link(invite: new)
            say(hadLink ? "Your new invite link is ready. The old one no longer works." : "Your invite link is ready.", in: id)
        } catch {
            guard visit == current else { return }
            let message = await explain(error, "We couldn’t make an invite link. Try again.", in: id)
            guard visit == current else { return }
            fail(message, in: id, linkMayBeDead: hadLink && error.mayHaveWorked)
        }
    }

    /// Takes someone out. The server replaces the link too.
    func remove(_ member: FriendCircle.Member, from id: FriendCircle.ID) async {
        guard !member.isYou, let current = begin(.removing(member.id), in: id) else { return }
        defer { if visit == current { activities[id] = nil } }
        let hadLink = link(to: id).invite != nil
        do {
            let new = try await apiClient.remove(memberId: member.id, from: id)
            guard visit == current, var circle = circle(id) else { return }
            circle.members.removeAll { $0.id == member.id }
            changed(circle)
            links[id] = Link(invite: new, mayHaveBeenSent: new != nil)
            say("\(member.name) is no longer in the circle."
                + (new == nil ? "" : " There’s a new invite link, and the old one no longer works."), in: id)
        } catch {
            guard visit == current else { return }
            var linkMayBeDead = hadLink
            if case APIClientError.notFound = error { linkMayBeDead = false }
            // Tells someone who is gone after all from someone still there.
            await refresh()
            guard visit == current, let circle = circle(id) else { return }
            if !circle.members.contains(where: { $0.id == member.id }) {
                if linkMayBeDead { links[id] = nil }
                say("\(member.name) is no longer in the circle." + (linkMayBeDead ? Self.deadLinkNote : ""), in: id)
            } else {
                let message = await explain(error, "We couldn’t remove \(member.name). Try again.", in: id)
                guard visit == current else { return }
                fail(message, in: id, linkMayBeDead: linkMayBeDead)
            }
        }
    }

    /// Leaves this circle and stays in the others.
    func leave(_ id: FriendCircle.ID) async {
        guard let name = circle(id)?.name, let current = begin(.leaving, in: id) else { return }
        defer { if visit == current { activities[id] = nil } }
        do {
            try await apiClient.leaveCircle(id)
            guard visit == current else { return }
            changes += 1
            show(circles.filter { $0.id != id })
            latestNotice = Message(text: "You left \(name).")
        } catch {
            guard visit == current else { return }
            // The person may have left, with only the reply lost.
            await refresh()
            guard visit == current, circle(id) != nil else { return }
            let message = await explain(error, "We couldn’t take you out of the circle. Try again.", in: id)
            guard visit == current else { return }
            fail(message, in: id, linkMayBeDead: false)
        }
    }

    // MARK: - Private

    private func begin(_ new: Activity, in id: FriendCircle.ID) -> Int? {
        guard activities[id] == nil, circle(id) != nil else { return nil }
        activities[id] = new
        latestNotice = nil
        latestError = nil
        return visit
    }

    private func say(_ notice: String, in id: FriendCircle.ID) {
        latestNotice = Message(text: notice, circle: id)
    }

    /// Nothing to say when the circle is gone: the notice does.
    private func fail(_ message: String, in id: FriendCircle.ID, linkMayBeDead: Bool) {
        guard circle(id) != nil else { return }
        if linkMayBeDead { links[id] = nil }
        latestError = Message(text: message + (linkMayBeDead ? Self.deadLinkNote : ""), circle: id)
    }

    /// Without an id, for a circle that is new to the person.
    private func change(
        _ failure: String, in id: FriendCircle.ID? = nil, _ work: () async throws -> (FriendCircle, Link?)
    ) async -> String? {
        let current = visit
        do {
            let (circle, link) = try await work()
            guard visit == current else { return nil }
            changed(circle, isNew: id == nil)
            if let link { links[circle.id] = link }
            return nil
        } catch {
            return visit == current ? await explain(error, failure, in: id) : nil
        }
    }

    func explain(_ error: Error, _ fallback: String, in id: FriendCircle.ID? = nil) async -> String {
        switch error {
        case CircleRefusal.alreadyInCircle:
            // Shows that circle, which may be new to this phone.
            await refresh()
            return Self.alreadyInCircleMessage
        case CircleRefusal.full:
            return "This circle is full. It can have 20 people."
        case APIClientError.accessDenied:
            await refresh()
            let isGone = id.map { circle($0) == nil } ?? circles.isEmpty
            return isGone ? Self.goneMessage : "Only the person in charge can do this."
        case APIClientError.invalidRequest(let message):
            return message
        default:
            return error.needsSignIn ? "Your session expired. Sign in again to continue." : fallback
        }
    }

    /// Reads only the circles, not their movies and plans. Once it returns, what
    /// is shown is at least as new as the call, unless reading failed.
    func refresh(keepingNotice: Bool = false) async {
        let current = visit
        while true {
            latestRead += 1
            let read = latestRead
            let known = changes
            do {
                let fetched = try await apiClient.fetchCircles()
                guard visit == current else { return }
                // Something changed meanwhile, maybe after the server read this.
                if changes != known { continue }
                if read > shownRead {
                    shownRead = read
                    show(fetched, keepingNotice: keepingNotice)
                }
            } catch {
                guard visit == current, read > shownRead, !Task.isCancelled else { return }
                if state == .loading {
                    state = .failed
                } else {
                    latestError = Message(text: Self.refreshFailedMessage)
                }
            }
            return
        }
    }

    /// Shows the server's answer about one circle, and leaves the others alone.
    private func changed(_ circle: FriendCircle, isNew: Bool = false) {
        changes += 1
        var all = circles
        if let index = all.firstIndex(where: { $0.id == circle.id }) {
            all[index] = circle
        } else if isNew {
            // The one joined last comes last.
            all.append(circle)
        } else {
            // The person left it meanwhile.
            return
        }
        show(all)
    }

    private func show(_ new: [FriendCircle], keepingNotice: Bool = false) {
        latestError = nil
        let gone = circles.filter { old in !new.contains { $0.id == old.id } }
        for old in circles {
            let now = new.first { $0.id == old.id }
            // This one joined again has another link.
            if now?.isInCharge != true || now?.you?.id != old.you?.id { links[old.id] = nil }
        }
        if !gone.isEmpty {
            latestNotice = Message(text: "You’re no longer in \(gone.map(\.name).formatted(.list(type: .and))).")
        } else if !new.isEmpty, !keepingNotice {
            latestNotice = nil
        }
        state = new.isEmpty ? .noCircle : .inCircles(new)
        let memberships = new.reduce(into: [:]) { $0[$1.id] = $1.you?.id }
        shared.circlesChanged(to: memberships)
        plans.circlesChanged(to: memberships)
        for (id, left) in lists where memberships[id] == nil {
            left.membershipChanged(to: nil)
            lists[id] = nil
        }
        for (id, membership) in memberships {
            let its = lists[id] ?? CountedLists(circle: id, apiClient: apiClient, defaults: defaults)
            its.membershipChanged(to: membership)
            if lists[id] == nil { lists[id] = its }
        }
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
