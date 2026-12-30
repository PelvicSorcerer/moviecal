import Foundation
import Observation

/// What a list or Search already knows about a movie, so its page has
/// something to show at once.
struct MovieOpening: Hashable {
    /// The person's own mark. Search doesn't know it.
    enum Watched: Hashable {
        case unknown
        case known(at: String?)
    }

    let movie: Movie
    /// Nil when not known yet.
    var placements: [MoviePlacement]?
    var watched = Watched.unknown
}

/// One movie's page: loads its details from `GET /api/v1/movies/{tmdbId}`,
/// changes its lists and marks it watched.
@Observable
@MainActor
final class MoviePageViewModel {
    /// The one button that leads.
    enum MainAction: Equatable {
        case showtimes
        case addToList
        case rateOnLetterboxd
    }

    /// For a movie that plays in the US, but wasn't found near the person's home.
    struct NotNearHome: Equatable {
        let zip: String
        /// "Dec 29, 2026" or "today".
        let checked: String
    }

    private(set) var details: MovieDetails?
    /// The lists the person can change. Nil until loaded.
    private(set) var editableLists: [WatchlistSummary]?
    private(set) var placements: [MoviePlacement]?
    private(set) var watched: MovieOpening.Watched
    /// The friends who want to see it too, by circle.
    private(set) var friendCircles: [MovieCircle] = []
    /// The details or the lists are missing because they couldn't be loaded.
    private(set) var loadFailed = false
    /// Why, when it was too many movie lookups.
    private(set) var tooManyLookupsText: String?
    private(set) var savingListIds: Set<String> = []
    private(set) var isSavingWatched = false
    private(set) var errorMessage: String?

    /// The home ZIP code, as last known here.
    private var homeZip: String?
    private let known: Movie
    private let today: String
    private let apiClient: APIClient
    private let siriDonations: SiriAddDonations
    private let savedZip: SavedZipCode
    /// Lets the screen behind the page catch up with a change.
    private let onChange: () async -> Void
    private var latestLoad = 0

    init(
        opening: MovieOpening,
        apiClient: APIClient,
        siriDonations: SiriAddDonations = SiriAddDonations(),
        savedZip: SavedZipCode = SavedZipCode(),
        today: String = WatchlistArrangement.day(),
        onChange: @escaping () async -> Void = {}
    ) {
        known = opening.movie
        placements = opening.placements
        watched = opening.watched
        self.apiClient = apiClient
        self.siriDonations = siriDonations
        self.savedZip = savedZip
        homeZip = savedZip.home
        self.today = today
        self.onChange = onChange
    }

    /// The freshest facts, falling back to what the row already had.
    var movie: Movie { known.updated(with: details) }

    var isLoading: Bool { !loadFailed && (details == nil || editableLists == nil) }

    var isOnAList: Bool { placements?.isEmpty == false }

    var listIds: Set<String> { Set((placements ?? []).map(\.watchlistId)) }

    /// Nil while it isn't known which one fits, or when none does.
    var mainAction: MainAction? {
        guard let placements else { return nil }
        let leadsToShowtimes = offersShowtimes && notNearHome == nil
        if placements.isEmpty {
            if leadsToShowtimes { return .showtimes }
            // Search doesn't say whether it has showtimes, so the button waits.
            return details == nil && !loadFailed ? nil : .addToList
        }
        guard case .known(let watchedAt) = watched else { return nil }
        if watchedAt != nil { return .rateOnLetterboxd }
        return leadsToShowtimes ? .showtimes : nil
    }

    /// Then the page says so, and offers to look anyway. Without the ZIP code to
    /// name, it is as when nothing is known.
    var notNearHome: NotNearHome? {
        guard offersShowtimes, let nearHome = movie.nearHome, nearHome.status == .no,
              let day = nearHome.checkedOn, let homeZip
        else { return nil }
        // The day in UTC can be ahead of the person's.
        return NotNearHome(zip: homeZip, checked: day < today ? Movie.formattedReleaseDate(day) : "today")
    }

    /// Not for a movie the person has watched, or before that is known.
    private var offersShowtimes: Bool {
        guard let placements, movie.mayHaveShowtimes(on: today) else { return false }
        return placements.isEmpty || watched == .known(at: nil)
    }

    /// A failed reload keeps what is already on the page.
    func load() async {
        latestLoad += 1
        let load = latestLoad
        loadFailed = false
        async let fetchedDetails = apiClient.fetchMovieDetails(tmdbId: known.tmdbId)
        async let fetchedLists = try? apiClient.fetchWatchlists()
        var limitText: String?
        let response: MovieDetailsResponse?
        do {
            response = try await fetchedDetails
        } catch {
            response = nil
            limitText = error.tooManyLookupsText
        }
        let lists = await fetchedLists
        guard load == latestLoad, !Task.isCancelled else { return }

        tooManyLookupsText = limitText
        if let lists { editableLists = lists.filter(\.canEdit) }
        if let response {
            details = response.movie
            // A change being saved reloads when it is done.
            if savingListIds.isEmpty && !isSavingWatched {
                placements = response.lists
                watched = .known(at: response.watchedAt)
                friendCircles = response.friendCircles ?? []
            }
        }
        loadFailed = details == nil || editableLists == nil

        // It may have changed on the website.
        if movie.nearHome?.status == .no {
            let zip = (try? await savedZip.refreshHome(with: apiClient)) ?? savedZip.home
            if load == latestLoad, !Task.isCancelled { homeZip = zip }
        }
    }

    /// Adds the movie to `list` or takes it off, changing no other list.
    /// Returns what to announce, or nil if it failed.
    @discardableResult
    func setOnList(_ list: WatchlistSummary, onList: Bool) async -> String? {
        guard !savingListIds.contains(list.id) else { return nil }
        let itemId = placements?.first { $0.watchlistId == list.id }?.itemId
        guard onList || itemId != nil else { return nil }

        errorMessage = nil
        savingListIds.insert(list.id)
        var saved = true
        var mayBeLost = false
        var advice = "Try again."
        do {
            if let itemId, !onList {
                do {
                    try await apiClient.removeItem(itemId, fromWatchlist: list.id)
                } catch APIClientError.notFound {
                    // Either someone else removed it or the list is gone.
                    mayBeLost = true
                }
                placements?.removeAll { $0.watchlistId == list.id }
                // The server gives no mark for a movie on none of the lists.
                if !isOnAList { watched = .known(at: nil) }
                if list.kind == .personal {
                    friendCircles = []
                    siriDonations.removed(tmdbId: known.tmdbId)
                }
            } else {
                let item = try await apiClient.addItem(tmdbId: known.tmdbId, toWatchlist: list.id)
                placements = (placements ?? []).filter { $0.watchlistId != list.id }
                    + [MoviePlacement(watchlistId: list.id, name: list.name, itemId: item.id)]
                // Siri's action adds only to the person's own list.
                if list.kind == .personal {
                    siriDonations.added(tmdbId: known.tmdbId, title: item.movie.title)
                }
            }
        } catch APIClientError.notFound, APIClientError.accessDenied {
            saved = false
            mayBeLost = true
        } catch {
            saved = false
            advice = error.tooManyLookupsText ?? advice
        }
        savingListIds.remove(list.id)

        await catchUp(changed: saved)
        if mayBeLost, let editableLists, !editableLists.contains(where: { $0.id == list.id }) {
            errorMessage = "\(list.name) is no longer available to you."
            return nil
        }
        guard saved else {
            errorMessage = onList
                ? "Couldn't add to \(list.name). \(advice)"
                : "Couldn't remove from \(list.name). Try again."
            return nil
        }
        return onList ? "Added to \(list.name)." : "Removed from \(list.name)."
    }

    /// Shows the mark at once, then asks the server to keep it. If that fails
    /// the old mark comes back and `errorMessage` says so.
    func setWatched(_ isWatched: Bool) async {
        // The mark is the person's own, so any list with the movie will do.
        guard let placement = placements?.first, !isSavingWatched else { return }
        errorMessage = nil
        isSavingWatched = true
        let previous = watched
        watched = .known(at: isWatched ? Date.now.ISO8601Format() : nil)
        var saved = true
        do {
            watched = .known(at: try await apiClient.setWatched(
                isWatched, itemId: placement.itemId, inWatchlist: placement.watchlistId
            ))
            // Friends show only on a movie the person still wants to see.
            if isWatched { friendCircles = [] }
        } catch {
            saved = false
            watched = previous
            errorMessage = "Unable to save that for \"\(movie.title)\". Please try again."
        }
        isSavingWatched = false
        await catchUp(changed: saved)
    }

    func dismissError() {
        errorMessage = nil
    }

    /// Matches this page, and after a change the screen behind it, to the server.
    private func catchUp(changed: Bool) async {
        async let page: Void = load()
        if changed { await onChange() }
        await page
    }
}
