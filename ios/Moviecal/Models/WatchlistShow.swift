import Foundation

/// Which of a list's movies are on screen, as on the website
/// (`src/lib/watchlist-view.ts`).
enum WatchlistShow: CaseIterable {
    case toWatch
    case watched

    var label: String {
        switch self {
        case .toWatch: "To watch"
        case .watched: "Watched"
        }
    }
}

/// A mark made in the view on screen. Its row stays there, as a confirmation,
/// until the view changes.
struct WatchedChange: Equatable {
    let watched: Bool
    /// Keeps the row's place in Watched after the mark is gone.
    let watchedAt: String
}

extension Array where Element == WatchlistItem {
    /// The rows of one view, following `src/app/watchlist/use-watched-movies.ts`:
    /// To watch keeps the list's order, and Watched has the most recently
    /// watched first. A row in `recent` stays in the view it was changed in.
    func shown(_ show: WatchlistShow, recent: [String: WatchedChange] = [:]) -> [WatchlistItem] {
        switch show {
        case .toWatch:
            return filter { $0.watchedAt == nil || recent[$0.id]?.watched == true }
        case .watched:
            // The server writes every date in one UTC format, so text order is
            // date order.
            func date(_ item: WatchlistItem) -> String {
                item.watchedAt ?? recent[item.id]?.watchedAt ?? ""
            }
            return filter { $0.watchedAt != nil || recent[$0.id]?.watched == false }
                .sorted { date($0) > date($1) }
        }
    }

    func count(of show: WatchlistShow) -> Int {
        filter { ($0.watchedAt != nil) == (show == .watched) }.count
    }
}
