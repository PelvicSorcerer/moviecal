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
    /// The person's id in their circle, or nil in no circle.
    @ObservationIgnored private var membership: String?
    /// By TMDb id. Closing the screen keeps the choices, and the plan's id, so
    /// that asking again after a lost reply makes no second plan.
    @ObservationIgnored private var drafts: [Int: PlanDraft] = [:]
    /// Answers that were asked for before a newer load are ignored.
    @ObservationIgnored private var latestLoad = 0

    init(apiClient: APIClient) {
        self.apiClient = apiClient
    }

    func circleChanged(to new: String?) {
        guard new != membership else { return }
        clear()
        membership = new
        if new != nil { firstLoad = Task { await load() } }
    }

    func clear() {
        latestLoad += 1
        firstLoad = nil
        membership = nil
        plans = nil
        loadFailed = false
        drafts = [:]
    }

    /// A failed reload keeps the plans already shown.
    func load() async {
        guard membership != nil else { return }
        latestLoad += 1
        let load = latestLoad
        do {
            let loaded = try await apiClient.fetchPlans()
            guard load == latestLoad else { return }
            plans = loaded
            loadFailed = false
        } catch {
            guard load == latestLoad, !Task.isCancelled else { return }
            loadFailed = true
        }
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
            // A load from before this wouldn't have it.
            self.latestLoad += 1
            self.plans = [plan] + (self.plans ?? []).filter { $0.id != plan.id }
        }
        drafts[movie.tmdbId] = draft
        return draft
    }
}
