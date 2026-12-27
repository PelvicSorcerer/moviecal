import Foundation
import Observation

/// What the Watchlists page offers someone new: a welcome until they have a movie
/// or a second list, then a tip about the calendar. Each ends for good, and this
/// device remembers that for every account that used it.
@Observable
@MainActor
final class FirstSteps {
    enum Step: String, Codable {
        case welcome, calendarTip
        /// Never offered here. Ends when the calendar link goes to a calendar app.
        case calendarSetUp
    }

    enum Action {
        case findMovie, joinList, importList, setUpCalendar, closeTip
    }

    /// How long after signing up the calendar tip can show.
    static let newAccountPeriod: TimeInterval = 30 * 24 * 60 * 60

    private static let key = "first-steps-ended"

    /// The account signed in now, or the last one to sign out.
    private(set) var account: UUID?
    private var createdAt = Date.distantPast
    /// The steps that have ended, by account.
    private var ended: [String: Set<Step>]

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        ended = defaults.data(forKey: Self.key)
            .flatMap { try? JSONDecoder().decode([String: Set<Step>].self, from: $0) } ?? [:]
    }

    /// Signing out keeps the account, so that `forget()` still knows a deleted one.
    func accountChanged(to id: UUID?, createdAt: Date?) {
        guard let id, let createdAt, id != account else { return }
        account = id
        self.createdAt = createdAt
    }

    /// What to show with these lists, if anything. A list whose counts are missing,
    /// as when they couldn't be loaded, never counts as empty.
    func step(
        for lists: [WatchlistSummary],
        overviews: [String: WatchlistOverview],
        today: String = WatchlistOverview.day(),
        now: Date = Date()
    ) -> Step? {
        guard let account else { return nil }
        let ended = ended[account.uuidString] ?? []
        if !ended.contains(.welcome), lists.count == 1, lists[0].kind == .personal,
           overviews[lists[0].id]?.movieCount == 0 {
            return .welcome
        }
        if !ended.contains(.calendarTip), now.timeIntervalSince(createdAt) < Self.newAccountPeriod,
           lists.contains(where: { overviews[$0.id]?.nextRelease(today: today) != nil }) {
            return .calendarTip
        }
        return nil
    }

    /// Ends the welcome once there is a movie or a second list, however it got
    /// there. `asker` is the account the load was for, which may be gone by now.
    func loaded(_ lists: [WatchlistSummary], overviews: [String: WatchlistOverview], for asker: UUID?) {
        guard asker == account else { return }
        if lists.count > 1 || overviews.values.contains(where: { $0.movieCount > 0 }) {
            end(.welcome)
        }
    }

    /// As far as this device knows: nothing tells the app that a calendar subscribed.
    var hasCalendar: Bool { account.map { ended[$0.uuidString]?.contains(.calendarSetUp) == true } ?? false }

    func end(_ step: Step) {
        guard let account, ended[account.uuidString]?.contains(step) != true else { return }
        ended[account.uuidString, default: []].insert(step)
        save()
    }

    /// Leaves nothing behind of a deleted account.
    func forget() {
        guard let account else { return }
        ended[account.uuidString] = nil
        self.account = nil
        save()
    }

    private func save() {
        defaults.set(try? JSONEncoder().encode(ended), forKey: Self.key)
    }
}
