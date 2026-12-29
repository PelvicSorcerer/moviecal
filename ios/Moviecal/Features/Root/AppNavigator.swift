import Observation
import SwiftUI

/// Where the signed-in app is, so that Siri's actions can move it. It may be set
/// before the tabs exist, as when an action starts the app, and they then open
/// there. To make another screen reachable, add its place here.
@Observable
@MainActor
final class AppNavigator {
    enum Tab {
        case search, watchlist, friends
    }

    var tab = Tab.watchlist
    /// The movie pages open on the Search tab.
    var searchPath: [MovieOpening] = []
    /// What to put in the search field. The Search tab takes it and clears it.
    var searchTerm: String?
    /// The list open on the Watchlists tab, and what was opened from it.
    var watchlistPath = NavigationPath()
    /// The list to open Help Me Order on, once its screen has loaded. The screen clears it.
    var listToOrder: WatchlistSummary.ID?
    /// The plan to show on the Friends tab, which takes it and clears it.
    var planToOpen: MoviePlan.ID?
    /// The same for a circle's own screen.
    var circleToOpen: FriendCircle.ID?
    /// The vote of a tapped notification is over, so its list opened instead.
    var isShowingVoteOver = false
    /// Whether Settings is open, over whichever tab is showing.
    var isShowingSettings = false
    /// Whether Settings has to stay when something is opened behind it, as while
    /// an account is being deleted: the person needs to see how that ends.
    @ObservationIgnored var keepsSettingsOpen: () -> Bool = { false }
    /// Counts the requests to open something, so that a sheet can get out of the way.
    private(set) var arrivals = 0
    /// Counts the tapped invites and notifications, for the sheets that `arrivals` doesn't close.
    private(set) var invites = 0
    /// Counts the requests to open the Friends tab, which then goes back to its
    /// first page. A tapped invite leaves that tab's page alone.
    private(set) var friendsOpenings = 0
    /// Counts the taps on Search that ask for its search field and the keyboard.
    private(set) var searchFieldRequests = 0
    /// Whether something was opened since the last person signed in.
    @ObservationIgnored private var hasArrived = false

    /// Opens the app's first page, unless an action already opened something.
    func start(on page: OpeningPage) {
        guard !hasArrived else { return }
        switch page {
        case .search:
            tab = .search
        case .watchlists:
            tab = .watchlist
        case .friends:
            tab = .friends
        case .list(let list):
            watchlistPath = NavigationPath([list])
            tab = .watchlist
        }
    }

    /// The person tapped a tab. As in Apple's apps, tapping Search again goes to
    /// its search field. From a movie's page, iOS uses that tap to go back.
    func tap(_ tapped: Tab) {
        if tapped == .search, tab == .search, searchPath.isEmpty { searchFieldRequests += 1 }
        tab = tapped
    }

    /// Goes back to all lists from one that is gone, if it's still what is open.
    func leave(_ list: WatchlistSummary) {
        if watchlistPath == NavigationPath([list]) { watchlistPath = NavigationPath() }
    }

    /// Opens the movie's page on the Search tab, in place of any page there. The
    /// page loads its lists and watched mark itself.
    func open(_ movie: MovieSearchResult) {
        searchPath = [MovieOpening(movie: movie.movie)]
        tab = .search
        arrive()
    }

    func search(for term: String) {
        searchPath = []
        searchTerm = term
        tab = .search
        arrive()
    }

    /// Without a list, shows them all. A list's own screen says so if it's gone.
    func open(_ list: WatchlistSummary?) {
        watchlistPath = NavigationPath(list.map { [$0] } ?? [])
        tab = .watchlist
        arrive()
    }

    /// Opens the list, and Help Me Order over it.
    func openHelpMeOrder(on list: WatchlistSummary) {
        open(list)
        listToOrder = list.id
    }

    /// Opens tonight's vote on a shared list, with the list behind it. The vote's
    /// screen reads whether one is open, and says so if the list is gone. My
    /// Watchlist has no vote, so it opens nothing.
    func openVote(on list: WatchlistSummary) {
        guard list.kind == .shared else { return }
        var path = NavigationPath([list])
        path.append(VoteOpening(list: list))
        watchlistPath = path
        tab = .watchlist
        arrive()
    }

    /// For a tapped notification: a page that finds the vote, and then opens it.
    func openVote(from notice: VoteNotice) {
        watchlistPath = NavigationPath([VoteNoticeOpening(notice: notice, number: arrivals)])
        tab = .watchlist
        arrive()
    }

    /// Goes to the plan or the circle, or to the tab's first page.
    func openFriends(plan: MoviePlan.ID? = nil, circle: FriendCircle.ID? = nil) {
        planToOpen = plan
        circleToOpen = circle
        friendsOpenings += 1
        tab = .friends
        arrive()
    }

    /// Closes what would cover an invite, or a plan from a notification, which
    /// shows once nothing else is open. A form with something in it stays.
    func makeWayForInvite() {
        invites += 1
        closeSheets()
    }

    private func arrive() {
        hasArrived = true
        listToOrder = nil
        closeSheets()
    }

    private func closeSheets() {
        arrivals += 1
        if !keepsSettingsOpen() { isShowingSettings = false }
    }

    /// The next person to sign in starts fresh.
    func reset() {
        hasArrived = false
        isShowingSettings = false
        isShowingVoteOver = false
        tab = .watchlist
        searchPath = []
        searchTerm = nil
        listToOrder = nil
        planToOpen = nil
        circleToOpen = nil
        watchlistPath = NavigationPath()
    }
}

extension View {
    /// Closes this sheet when something is opened behind it. Leave it off a sheet
    /// where closing would lose what the person typed.
    func closesWhenNavigating() -> some View {
        modifier(ClosesWhenNavigating())
    }

    /// For a sheet where people type: closes it when an invite or a notification is tapped, unless
    /// that would lose something. Then it says that the invite is waiting.
    func makesWayForInvite(hasUnsavedWork: Bool) -> some View {
        modifier(MakesWayForInvite(hasUnsavedWork: hasUnsavedWork))
    }
}

private struct ClosesWhenNavigating: ViewModifier {
    @Environment(AppNavigator.self) private var navigator: AppNavigator?
    @Environment(\.dismiss) private var dismiss

    func body(content: Content) -> some View {
        content.onChange(of: navigator?.arrivals) { dismiss() }
    }
}

private struct MakesWayForInvite: ViewModifier {
    static let message = "Your invite is waiting. It opens when you close this."

    let hasUnsavedWork: Bool

    @Environment(AppNavigator.self) private var navigator: AppNavigator?
    @Environment(JoinListViewModel.self) private var joinList: JoinListViewModel?
    @Environment(\.dismiss) private var dismiss

    func body(content: Content) -> some View {
        content
            .onChange(of: navigator?.invites) {
                if !hasUnsavedWork { dismiss() }
            }
            // Not an alert, which can't open over a sheet that this one opened.
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if joinList?.isWaitingToShow == true, hasUnsavedWork {
                    Label(Self.message, systemImage: "person.2")
                        .font(.subheadline)
                        .frame(maxWidth: .infinity)
                        .padding()
                        .background(.bar)
                        .accessibilityIdentifier("invite-waiting")
                        .onAppear { AccessibilityNotification.Announcement(Self.message).post() }
                }
            }
    }
}
