import Foundation
import Observation

/// The plans the person is part of, and the ones they have begun but not asked
/// about yet. Only in memory, and only while in one circle.
@Observable
@MainActor
final class MoviePlans {
    /// The one coming up first at the top. Nil until loaded.
    private(set) var plans: [MoviePlan]?
    private(set) var loadFailed = false
    /// The load that joining a circle starts.
    @ObservationIgnored private(set) var firstLoad: Task<Void, Never>?

    private let apiClient: APIClient
    /// What the person has seen of each plan.
    private var looks: PlanLooks
    /// The person's id in their circle, or nil in no circle.
    @ObservationIgnored private var membership: String?
    /// By TMDb id. Closing the screen keeps the choices, and the plan's id, so
    /// that asking again after a lost reply makes no second plan.
    @ObservationIgnored private var drafts: [Int: PlanDraft] = [:]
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

    func circleChanged(to new: String?) {
        guard new != membership else { return }
        // They left, or joined again under another id.
        if let membership { looks.save(nil, for: membership) }
        clear()
        membership = new
        if new != nil { firstLoad = Task { await load() } }
    }

    func clear() {
        visit += 1
        latestLoad += 1
        firstLoad = nil
        membership = nil
        plans = nil
        loadFailed = false
        drafts = [:]
        additions = [:]
        activity = [:]
        problems = [:]
        nextAnswer = [:]
        changed = [:]
    }

    /// A failed reload keeps the plans already shown.
    func load() async {
        guard membership != nil else { return }
        latestLoad += 1
        let load = latestLoad
        let start = changes
        do {
            let loaded = try await apiClient.fetchPlans()
            guard load == latestLoad else { return }
            plans = merge(loaded, askedAt: start)
            loadFailed = false
            if let membership { looks.keepOnly(loaded.map(\.id), for: membership) }
        } catch {
            guard load == latestLoad, !Task.isCancelled else { return }
            loadFailed = true
        }
    }

    /// Reads one plan again, and takes it out when it's gone. Returns false when
    /// that didn't work.
    func read(_ id: MoviePlan.ID) async -> Bool {
        guard membership != nil else { return true }
        let (current, start) = (visit, changes)
        let now: MoviePlan?
        do {
            now = try await apiClient.fetchPlan(id: id)
        } catch PlanRefusal.planNotFound {
            now = nil
        } catch {
            return visit != current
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

    func plan(for movie: Movie) -> MoviePlan? {
        plans?.first { $0.movie.tmdbId == movie.tmdbId }
    }

    /// The plan being made for a movie, with what was chosen before, or a new one.
    func draft(
        for movie: Movie, people: [MovieFriend], wanting: Set<String>, savedZip: SavedZipCode = SavedZipCode(),
        today: String = WatchlistArrangement.day(), refreshPeople: @escaping () async -> [MovieFriend]?
    ) -> PlanDraft {
        // Yesterday's showtimes are of no use, but a plan that may exist keeps its id.
        if let draft = drafts[movie.tmdbId], draft.today == today || draft.mayExist {
            draft.reopen(people: people)
            return draft
        }
        let draft = PlanDraft(
            movie: movie, people: people, wanting: wanting, apiClient: apiClient, savedZip: savedZip, today: today
        )
        draft.refreshPeople = refreshPeople
        draft.onAsked = { [weak self, weak draft] plan in
            guard let self, let draft, self.drafts[movie.tmdbId] === draft else { return }
            self.drafts[movie.tmdbId] = nil
            self.show(plan, for: plan.id)
            self.looked(at: plan.id)
        }
        drafts[movie.tmdbId] = draft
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
            movie: plan.movie, people: [], wanting: [], addingTo: plan, apiClient: apiClient, savedZip: savedZip,
            today: today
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
        guard let membership, plan.you.map({ $0.id == membership }) ?? true, activity[plan.id] == nil else { return }
        problems[plan.id] = nil
        show(plan, for: plan.id)
    }

    // MARK: - What's new

    /// Whether the Friends tab gets a dot.
    var hasNews: Bool { plans?.contains { news(of: $0) != nil } == true }

    /// Nil once the person opened the plan as it is now, and when it is over.
    func news(of plan: MoviePlan) -> PlanNews? {
        plan.isOver ? nil : membership.flatMap { looks.news(of: plan, for: $0) }
    }

    func isOnScreen(_ id: MoviePlan.ID) -> Bool { onScreen.contains(id) }

    func appeared(_ id: MoviePlan.ID) { onScreen.append(id) }

    func disappeared(_ id: MoviePlan.ID) {
        if let index = onScreen.firstIndex(of: id) { onScreen.remove(at: index) }
    }

    /// The person has the plan on screen.
    func looked(at id: MoviePlan.ID) {
        guard let membership, let plan = plan(id) else { return }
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
        let (id, current) = (known.id, visit)
        activity[id] = kind
        problems[id] = nil
        do {
            let reply = try await send()
            guard visit == current else { return false }
            activity[id] = nil
            show(reply, for: id)
            return true
        } catch {
            guard visit == current else { return false }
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
                guard visit == current else { return false }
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
