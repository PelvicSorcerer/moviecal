import Foundation
import Observation

/// The page the app opens on.
enum OpeningPage: Codable, Equatable {
    case search
    case watchlists
    case friends
    /// The whole summary, so the list can open before the server answers.
    case list(WatchlistSummary)
}

/// The person's choice of opening page, and what puts the app there. The choice
/// stays on this device and counts only for the account that made it.
@Observable
@MainActor
final class OpeningPageSetting {
    private struct Saved: Codable {
        let account: UUID
        let page: OpeningPage
    }

    private static let key = "opening-page"

    private(set) var page = OpeningPage.watchlists

    private let navigator: AppNavigator
    private let apiClient: APIClient
    private let defaults: UserDefaults
    @ObservationIgnored private var account: UUID?

    init(navigator: AppNavigator, apiClient: APIClient, defaults: UserDefaults = .standard) {
        self.navigator = navigator
        self.apiClient = apiClient
        self.defaults = defaults
    }

    /// Goes to the opening page at launch and after signing in. Call it before the
    /// tabs show, so that no other page flashes by.
    func accountChanged(to id: UUID?) {
        guard id != account else { return }
        if account != nil { navigator.reset() }
        account = id
        page = .watchlists
        guard let id else { return }
        if let saved = defaults.data(forKey: Self.key).flatMap({ try? JSONDecoder().decode(Saved.self, from: $0) }),
           saved.account == id {
            page = saved.page
        }
        navigator.start(on: page)
        if case .list = page { Task { await check() } }
    }

    func choose(_ page: OpeningPage) {
        guard let account else { return }
        self.page = page
        defaults.set(try? JSONEncoder().encode(Saved(account: account, page: page)), forKey: Self.key)
    }

    /// Leaves nothing behind of a deleted account.
    func forget() {
        page = .watchlists
        defaults.removeObject(forKey: Self.key)
    }

    /// Looks up the person's lists, and falls back to all of them when the chosen
    /// one is gone. Nil, with nothing changed, when the lists can't be loaded.
    @discardableResult
    func check() async -> [WatchlistSummary]? {
        let asked = account
        guard let lists = try? await apiClient.fetchWatchlists(), asked == account else { return nil }
        if case .list(let chosen) = page {
            if let current = lists.first(where: { $0.id == chosen.id }) {
                if current != chosen { choose(.list(current)) }
            } else {
                choose(.watchlists)
                navigator.leave(chosen)
            }
        }
        return lists
    }
}
