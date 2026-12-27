import CryptoKit
import Foundation

/// Why a plan is worth a look, as the Friends tab says it.
enum PlanNews: String {
    /// Never opened here.
    case new = "New"
    case updated = "Updated"
}

/// What each plan looked like when the person last opened it. The phone keeps
/// only a fingerprint, under the person's id in the circle, so no names and no
/// answers.
struct PlanLooks {
    private static let key = "friends-plans-seen"

    private let defaults: UserDefaults
    /// Fingerprints by membership, then by plan.
    private var seen: [String: [String: String]]

    init(defaults: UserDefaults) {
        self.defaults = defaults
        seen = defaults.dictionary(forKey: Self.key) as? [String: [String: String]] ?? [:]
    }

    func news(of plan: MoviePlan, for membership: String) -> PlanNews? {
        guard let last = seen[membership]?[plan.id] else { return .new }
        return last == Self.fingerprint(plan) ? nil : .updated
    }

    /// Without a plan, forgets the whole membership.
    mutating func save(_ plan: MoviePlan?, for membership: String) {
        if let plan {
            let new = Self.fingerprint(plan)
            guard seen[membership]?[plan.id] != new else { return }
            seen[membership, default: [:]][plan.id] = new
        } else {
            seen[membership] = nil
        }
        defaults.set(seen, forKey: Self.key)
    }

    mutating func keepOnly(_ ids: [MoviePlan.ID], for membership: String) {
        guard let kept = seen[membership]?.filter({ ids.contains($0.key) }), kept != seen[membership] else { return }
        seen[membership] = kept
        defaults.set(seen, forKey: Self.key)
    }

    mutating func forget() {
        seen = [:]
        defaults.removeObject(forKey: Self.key)
    }

    /// What friends did and which time is picked. The person's own answer is no news.
    private static func fingerprint(_ plan: MoviePlan) -> String {
        let you = plan.you?.id
        let people = plan.friends.map { "\($0.id) \($0.answer) \($0.going.map(String.init) ?? "-")" }.sorted()
        let times = plan.times.map { "\($0.id) \($0.markedBy.filter { $0 != you }.sorted())" }.sorted()
        let text = (people + times + [plan.pickedTimeId ?? "-"]).joined(separator: "\n")
        return SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}
