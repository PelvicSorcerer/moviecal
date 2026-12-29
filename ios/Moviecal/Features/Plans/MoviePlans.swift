import Foundation
import Observation

/// The plans the person is part of, in all their circles, and the ones they have
/// begun but not asked about yet. Only in memory, and only while in the circle
/// that each is with.
@Observable
@MainActor
final class MoviePlans {
    /// The one coming up first at the top. Nil until loaded.
    private(set) var plans: [MoviePlan]?
    private(set) var loadFailed = false
    /// The newest load that joining a circle started.
    @ObservationIgnored private(set) var firstLoad: Task<Void, Never>?

    private let apiClient: APIClient
    /// What the person has seen of each plan.
    private var looks: PlanLooks
    /// The person's id in each of their circles. Someone who joins one again has
    /// another, so an answer from before then is told apart.
    @ObservationIgnored private var memberships: [FriendCircle.ID: String] = [:]

    private struct DraftKey: Hashable {
        let circle: FriendCircle.ID
        let tmdbId: Int
    }

    /// Closing the screen keeps the choices, and the plan's id, so that asking
    /// again after a lost reply makes no second plan.
    @ObservationIgnored private var drafts: [DraftKey: PlanDraft] = [:]
    /// Answers that were asked for before a newer load are ignored.
    @ObservationIgnored private var latestLoad = 0

    enum Activity {
        /// More taps can follow, and are sent next.
        case answering
        case changing
    }

    /// What is being sent, by plan.
    private(set) var activity: [MoviePlan.ID: Activity] = [:]
    /// Why the last change to a plan didn't work.
    private(set) var problems: [MoviePlan.ID: String] = [:]
    @ObservationIgnored private var nextAnswer: [MoviePlan.ID: PlanAnswer] = [:]
    /// When each plan last changed here, so that an older load doesn't undo it.
    @ObservationIgnored private var changed: [MoviePlan.ID: Int] = [:]
    @ObservationIgnored private var changes = 0
    /// Answers for someone who has since signed out are ignored.
    @ObservationIgnored private var visit = 0

    /// Times being added, by plan. Kept like the drafts.
    @ObservationIgnored private var additions: [MoviePlan.ID: PlanDraft] = [:]

    /// The plans on screen. One that is being replaced can still be in here.
    @ObservationIgnored private var onScreen: [MoviePlan.ID] = []
    /// The person has the plan in front of them, however they got there.
    @ObservationIgnored var onOpened: (MoviePlan.ID) -> Void = { _ in }

    init(apiClient: APIClient, defaults: UserDefaults = .standard) {
        self.apiClient = apiClient
        looks = PlanLooks(defaults: defaults)
    }

    /// Takes the person's id in each circle they are in now.
    func circlesChanged(to new: [FriendCircle.ID: String]) {
        let old = memberships
        guard new != old else { return }
        // They left, or joined again under another id.
        let left = old.filter { new[$0.key] != $0.value }
        left.values.forEach { looks.save(nil, for: $0) }
        guard !new.isEmpty else { return clear() }
        memberships = new
        left.keys.forEach(drop)
        if new.contains(where: { old[$0.key] != $0.value }) { firstLoad = Task { _ = await load() } }
    }

    /// Leaves nothing of one circle behind, also when something is being sent.
    private func drop(_ circle: FriendCircle.ID) {
        for id in (plans ?? []).filter({ $0.circle.id == circle }).map(\.id) {
            activity[id] = nil
            problems[id] = nil
            nextAnswer[id] = nil
            changed[id] = nil
        }
        plans?.removeAll { $0.circle.id == circle }
        drafts = drafts.filter { $0.key.circle != circle }
        additions = additions.filter { $0.value.circleId != circle }
    }

    func clear() {
        visit += 1
        latestLoad += 1
        firstLoad = nil
        memberships = [:]
        plans = nil
        loadFailed = false
        drafts = [:]
        additions = [:]
        activity = [:]
        problems = [:]
        nextAnswer = [:]
        changed = [:]
    }

    /// A failed reload keeps the plans already shown. Returns false when there is a
    /// plan with a circle that isn't known here yet, which is left out.
    @discardableResult
    func load() async -> Bool {
        guard !memberships.isEmpty else { return true }
        latestLoad += 1
        let load = latestLoad
        let start = changes
        do {
            let loaded = try await apiClient.fetchPlans()
            guard load == latestLoad else { return true }
            // The person may have left a circle meanwhile.
            let known = loaded.filter { memberships[$0.circle.id] != nil }
            plans = merge(known, askedAt: start)
            loadFailed = false
            memberships.values.forEach { looks.keepOnly(known.map(\.id), for: $0) }
            return known.count == loaded.count
        } catch {
            guard load == latestLoad, !Task.isCancelled else { return true }
            loadFailed = true
            return true
        }
    }

    /// Reads one plan again, and takes it out when it's gone. Returns false when
    /// that didn't work.
    func read(_ id: MoviePlan.ID) async -> Bool {
        guard !memberships.isEmpty else { return true }
        let (current, start, before) = (visit, changes, memberships)
        let now: MoviePlan?
        do {
            now = try await apiClient.fetchPlan(id: id)
        } catch PlanRefusal.planNotFound {
            now = nil
        } catch {
            return visit != current
        }
        if let circle = (now ?? plan(id))?.circle.id {
            // Gone if they left meanwhile, and otherwise not known here yet.
            guard let membership = memberships[circle] else { return before[circle] != nil }
            // They left and joined again meanwhile.
            guard membership == before[circle] else { return true }
        }
        // A change made here in the meantime is newer.
        guard visit == current, activity[id] == nil, changed[id, default: 0] <= start else { return true }
        show(now, for: id)
        return true
    }

    /// Keeps the plans that changed here since the load was asked for.
    private func merge(_ loaded: [MoviePlan], askedAt start: Int) -> [MoviePlan] {
        let kept = Set(activity.keys).union(changed.filter { $0.value > start }.keys)
        let missing = (plans ?? []).filter { mine in kept.contains(mine.id) && !loaded.contains { $0.id == mine.id } }
        return missing + loaded.compactMap { kept.contains($0.id) ? plan($0.id) : $0 }
    }

    func plan(_ id: MoviePlan.ID) -> MoviePlan? {
        plans?.first { $0.id == id }
    }

    func plan(for movie: Movie, in circle: FriendCircle.ID) -> MoviePlan? {
        plans?.first { $0.movie.tmdbId == movie.tmdbId && $0.circle.id == circle }
    }

    /// The plan being made for a movie with one circle, with what was chosen
    /// before, or a new one.
    func draft(
        for movie: Movie, in circle: FriendCircle.ID, people: [MovieFriend], wanting: Set<String>, savedZip: SavedZipCode = SavedZipCode(),
        today: String = WatchlistArrangement.day(), refreshPeople: @escaping () async -> [MovieFriend]?
    ) -> PlanDraft {
        let key = DraftKey(circle: circle, tmdbId: movie.tmdbId)
        // Yesterday's showtimes are of no use, but a plan that may exist keeps its id.
        if let draft = drafts[key], draft.today == today || draft.mayExist {
            draft.reopen(people: people)
            return draft
        }
        let draft = PlanDraft(
            movie: movie, circleId: circle, people: people, wanting: wanting, apiClient: apiClient, savedZip: savedZip,
            today: today
        )
        draft.refreshPeople = refreshPeople
        draft.onAsked = { [weak self, weak draft] plan in
            guard let self, let draft, self.drafts[key] === draft else { return }
            self.drafts[key] = nil
            self.show(plan, for: plan.id)
            self.looked(at: plan.id)
        }
        drafts[key] = draft
        return draft
    }

    /// Times being added to a plan, with what was chosen before.
    func draft(
        addingTo plan: MoviePlan, savedZip: SavedZipCode = SavedZipCode(), today: String = WatchlistArrangement.day()
    ) -> PlanDraft {
        if let draft = additions[plan.id], draft.today == today {
            draft.reopen(addingTo: plan)
            return draft
        }
        let draft = PlanDraft(
            movie: plan.movie, circleId: plan.circle.id, people: [], wanting: [], addingTo: plan, apiClient: apiClient,
            savedZip: savedZip, today: today
        )
        draft.onAsked = { [weak self, weak draft] plan in
            guard let self, let draft, self.additions[plan.id] === draft else { return }
            self.additions[plan.id] = nil
            self.show(plan, for: plan.id)
        }
        additions[plan.id] = draft
        return draft
    }

    /// A plan Siri just read or changed, so the app doesn't show an older one.
    func received(_ plan: MoviePlan) {
        // Not one read for someone else.
        guard let membership = memberships[plan.circle.id], plan.you.map({ $0.id == membership }) ?? true, activity[plan.id] == nil else { return }
        problems[plan.id] = nil
        show(plan, for: plan.id)
    }

    // MARK: - What's new

    /// Whether the Friends tab gets a dot.
    var hasNews: Bool { plans?.contains { news(of: $0) != nil } == true }

    /// Nil once the person opened the plan as it is now, and when it is over.
    func news(of plan: MoviePlan) -> PlanNews? {
        plan.isOver ? nil : memberships[plan.circle.id].flatMap { looks.news(of: plan, for: $0) }
    }

    func isOnScreen(_ id: MoviePlan.ID) -> Bool { onScreen.contains(id) }

    func appeared(_ id: MoviePlan.ID) { onScreen.append(id) }

    func disappeared(_ id: MoviePlan.ID) {
        if let index = onScreen.firstIndex(of: id) { onScreen.remove(at: index) }
    }

    /// The person has the plan on screen.
    func looked(at id: MoviePlan.ID) {
        guard let plan = plan(id), let membership = memberships[plan.circle.id] else { return }
        looks.save(plan, for: membership)
    }

    /// After deleting the account. Others who use this phone lose only marks.
    func forget() { looks.forget() }

    // MARK: - Answering and picking

    /// Shows the answer at once. A tap while another is being sent goes next.
    func answer(_ id: MoviePlan.ID, _ answer: PlanAnswer) async {
        guard let known = plan(id), known.canAnswer, activity[id] != .changing else { return }
        problems[id] = nil
        nextAnswer[id] = answer
        show(known.answered(answer), for: id)
        guard activity[id] == nil else { return }
        var sent = answer
        await change(known, .answering, isDone: { $0.yourAnswer == sent }) {
            while true {
                sent = self.nextAnswer.removeValue(forKey: id) ?? sent
                do {
                    let reply = try await self.apiClient.answerPlan(id: id, sent)
                    if self.nextAnswer[id] == nil { return reply }
                } catch {
                    // Each answer is whole, so a newer one makes up for this.
                    if self.nextAnswer[id] == nil { throw error }
                }
            }
        }
    }

    /// Whether the time is picked now.
    func pick(_ timeId: MoviePlan.Time.ID, in id: MoviePlan.ID) async -> Bool {
        guard let known = plan(id), known.canPick, activity[id] == nil else { return false }
        return await change(known, .changing, isDone: { $0.pickedTimeId == timeId }) {
            try await self.apiClient.pickPlanTime(planId: id, timeId: timeId)
        }
    }

    /// Joins or drops out of the picked time. Shown at once.
    func setGoing(_ going: Bool, in id: MoviePlan.ID) async {
        guard let known = plan(id), let timeId = known.pickedTimeId, activity[id] == nil,
              going ? known.canJoin : known.canDropOut
        else { return }
        show(known.withYou(going: going), for: id)
        await change(known, .changing, isDone: { $0.pickedTimeId == timeId && $0.you?.going == going }) {
            try await self.apiClient.setGoing(going, planId: id, timeId: timeId)
        }
    }

    /// Whether the plan is gone now.
    func cancel(_ id: MoviePlan.ID) async -> Bool {
        guard let known = plan(id), known.canManage, activity[id] == nil else { return false }
        _ = await change(known, .changing, isDone: { _ in false }) {
            try await self.apiClient.cancelPlan(id: id)
            return nil
        }
        return plan(id) == nil
    }

    func forgetProblem(_ id: MoviePlan.ID) {
        problems[id] = nil
    }

    /// Sends a change to a plan, last confirmed as `known`. No reply means that
    /// the plan is gone.
    @discardableResult
    private func change(
        _ known: MoviePlan, _ kind: Activity, isDone: (MoviePlan) -> Bool, send: () async throws -> MoviePlan?
    ) async -> Bool {
        let (id, current, membership) = (known.id, visit, memberships[known.circle.id])
        /// Not once they signed out or left the circle.
        var isCurrent: Bool { visit == current && memberships[known.circle.id] == membership }
        activity[id] = kind
        problems[id] = nil
        do {
            let reply = try await send()
            guard isCurrent else { return false }
            activity[id] = nil
            show(reply, for: id)
            return true
        } catch {
            guard isCurrent else { return false }
            activity[id] = .changing
            var now: MoviePlan? = known
            if case PlanRefusal.planNotFound = error {
                now = nil
            } else if !error.needsSignIn {
                // It may have worked with only the reply lost, or the plan changed meanwhile.
                do {
                    now = try await apiClient.fetchPlan(id: id)
                } catch PlanRefusal.planNotFound {
                    now = nil
                } catch {}
                guard isCurrent else { return false }
            }
            activity[id] = nil
            show(now, for: id)
            guard let now else { return false }
            if isDone(now) { return true }
            problems[id] = Self.explain(error)
            return false
        }
    }

    /// Puts a plan in the list, or takes it out.
    private func show(_ plan: MoviePlan?, for id: MoviePlan.ID) {
        changes += 1
        changed[id] = changes
        var all = plans ?? []
        if let index = all.firstIndex(where: { $0.id == id }) {
            if let plan { all[index] = plan } else { all.remove(at: index) }
        } else if let plan {
            all.insert(plan, at: 0)
        }
        plans = all
    }

    private static func explain(_ error: any Error) -> String {
        switch error {
        case PlanRefusal.timePicked: "A time was picked in the meantime. Here it is."
        case PlanRefusal.pickedTimeChanged: "The time was changed in the meantime. This is the new one."
        case PlanRefusal.timePast: "That time has already started."
        case PlanRefusal.planOver: "This plan is over, so it can’t be changed."
        case APIClientError.accessDenied: "You can’t change this plan anymore."
        default:
            error.needsSignIn
                ? "Your session expired. Sign in again to continue." : "We couldn’t save that. Try again."
        }
    }
}
