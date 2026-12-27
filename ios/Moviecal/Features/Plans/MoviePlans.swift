import Foundation
import Observation

/// The plans the person is part of. Only in memory, and only while in one circle.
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
}
