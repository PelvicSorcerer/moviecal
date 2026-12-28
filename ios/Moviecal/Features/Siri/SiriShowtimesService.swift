import Foundation

/// One movie's showtimes near the saved ZIP code on one day, as Siri says and
/// shows them.
struct SiriShowtimes: Equatable {
    let title: String
    /// `yyyy-MM-dd`
    let day: String
    let today: String
    let zip: String
    let response: ShowtimesResponse

    var dayText: String {
        day == today ? "today" : "on \(Movie.formattedReleaseDate(day))"
    }

    /// The whole answer, for someone who can't see the card.
    var spoken: String {
        var sentences: [String] = []
        let theaters = response.nearbyTheaters
        if theaters.count == 1 {
            sentences.append("\(title) is playing \(dayText) at \(Self.place(theaters[0]))\(times(at: theaters[0])).")
        } else if let nearest = theaters.first {
            sentences.append("\(title) is playing \(dayText) at \(theaters.count) theaters near \(zip).")
            sentences.append("The nearest is \(Self.place(nearest))\(times(at: nearest)).")
        } else {
            sentences.append(response.summary(zip: zip))
            if let farther = response.shownTheaters.first {
                sentences.append("It’s \(Self.place(farther))\(times(at: farther)).")
            }
        }
        if response.isPartial { sentences.append("Some theaters are missing.") }
        sentences += [response.missingText, response.busyText, response.limitText].compactMap { $0 }
        return sentences.joined(separator: " ")
    }

    /// The times that still have seats, each once.
    func openTimes(at theater: TheaterShowtimes) -> [String] {
        var seen: Set<String> = []
        return theater.showings
            .filter { !$0.soldOut }
            .sorted { $0.startsAt < $1.startsAt }
            .map { $0.timeText(on: day) }
            .filter { seen.insert($0).inserted }
    }

    private func times(at theater: TheaterShowtimes) -> String {
        let times = openTimes(at: theater)
        return times.isEmpty ? ", but it’s sold out" : ", at \(times.formatted(.list(type: .and)))"
    }

    private static func place(_ theater: TheaterShowtimes) -> String {
        guard let miles = theater.distanceMiles else { return theater.name }
        return "\(theater.name), \(String(format: "%.1f", miles)) miles away"
    }
}

/// The work behind Siri's showtimes action. It follows the app's own rules for
/// which movies to look up, because one source has a small weekly limit.
@MainActor
final class SiriShowtimesService {
    private let apiClient: APIClient
    private let watchlist: SiriWatchlistService
    private let savedZip: SavedZipCode
    private let today: () -> String
    /// The latest answers by TMDb ID, so that redrawing a card asks for nothing.
    private(set) var answers: [Int: SiriShowtimes] = [:]
    private(set) var choiceOutcomes: [Int: MovieChoiceOutcome] = [:]
    /// The days movies may have showtimes, by TMDb ID, as read on one day.
    private var checked: [Int: (day: String, dates: ShowtimesDates?)] = [:]

    init(
        apiClient: APIClient,
        watchlist: SiriWatchlistService,
        savedZip: SavedZipCode = SavedZipCode(),
        today: @escaping () -> String = { WatchlistArrangement.day() }
    ) {
        self.apiClient = apiClient
        self.watchlist = watchlist
        self.savedZip = savedZip
        self.today = today
    }

    /// Returns the saved ZIP code. Without one there's no point in asking which movie.
    @discardableResult
    func requireReady() throws -> String {
        try watchlist.requireSignedIn()
        guard let zip = savedZip.value else { throw SiriError.noZipCode }
        return zip
    }

    /// The movies a spoken title could mean, among those that may be in theaters.
    func movies(titled title: String, year: Int?) async throws -> SpokenTitleMatch {
        SiriWatchlistService.match(for: title, year: year, in: try await movies(matching: title))
    }

    /// The movie a typed or spoken title means, asking as `SiriWatchlistService.movie(for:choose:)` does.
    func movie(
        titled title: String,
        choose: ([MovieEntity]) async throws -> MovieEntity
    ) async throws -> MovieEntity {
        try await watchlist.movie(for: movies(titled: title, year: nil), choose: choose)
    }

    /// Every search result is checked, because older movies with similar titles can
    /// come before the one in theaters.
    func movies(matching title: String) async throws -> [MovieSearchResult] {
        try requireReady()
        let day = today()
        let found = try await watchlist.movies(matching: title, limit: nil)
            .filter { Self.isWorthChecking($0.releaseDate, today: day) }
        let ids = try await idsWithShowtimes(among: found.map(\.tmdbId), today: day)
        let playing = found.filter { ids.contains($0.tmdbId) }
        guard !playing.isEmpty else { throw SiriError.notInTheaters }
        return playing
    }

    /// Search results don't carry the days, so each movie's details are read. The
    /// days are never far from the release, so a movie more than a year away from
    /// its own isn't worth a request.
    private static func isWorthChecking(_ releaseDate: String?, today: String) -> Bool {
        guard let releaseDate,
              let earliest = WatchlistArrangement.day(today, adding: -365),
              let latest = WatchlistArrangement.day(today, adding: 365)
        else { return false }
        return earliest <= releaseDate && releaseDate <= latest
    }

    /// Fails if any movie can't be checked, because leaving one out could make
    /// another with the same title look like the one that is meant.
    private func idsWithShowtimes(among ids: [Int], today: String) async throws -> Set<Int> {
        try await withThrowingTaskGroup(of: Int?.self) { group in
            for id in Set(ids) {
                group.addTask { @MainActor in try await self.hasShowtimes(tmdbId: id, today: today) ? id : nil }
            }
            return try await group.reduce(into: []) { found, id in
                if let id { found.insert(id) }
            }
        }
    }

    private func hasShowtimes(tmdbId: Int, today: String) async throws -> Bool {
        if let known = checked[tmdbId], known.day == today { return known.dates?.contains(today) == true }
        do {
            let dates = try await apiClient.fetchMovieDetails(tmdbId: tmdbId).movie.showtimesDates
            checked[tmdbId] = (today, dates)
            return dates?.contains(today) == true
        } catch APIClientError.notFound {
            return false
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }

    /// Looks up one day, or the first day the app's own screen would show.
    func showtimes(for movie: MovieEntity, on date: Date?) async throws -> SiriShowtimes {
        let zip = try requireReady()
        let today = today()
        let releaseDay = movie.releaseDate.map { WatchlistArrangement.day($0) }
        let day = date.map { WatchlistArrangement.day($0) } ?? max(releaseDay ?? today, today)
        guard day >= today else { throw SiriError.pastDay }
        // A saved shortcut comes here without a search.
        guard try await hasShowtimes(tmdbId: movie.id, today: today) else { throw SiriError.notInTheaters }

        do {
            let response = try await apiClient.fetchShowtimes(tmdbId: movie.id, zip: zip, date: day)
            let answer = SiriShowtimes(title: movie.title, day: day, today: today, zip: zip, response: response)
            answers[movie.id] = answer
            return answer
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }

    func choices(from matches: [MovieSearchResult]) async -> [MovieEntity] {
        choiceOutcomes = [:]
        return await watchlist.withPosters(Array(matches.prefix(SiriWatchlistService.choiceLimit)))
    }

    /// Looks up a movie tapped in the list and keeps the outcome for redrawing it.
    func choose(tmdbId: Int, on date: Date?) async {
        do {
            guard let movie = watchlist.movies(ids: [tmdbId]).first else { throw SiriError.noMatch }
            // One movie at a time, so the card that replaces the list is this one's.
            choiceOutcomes = [:]
            _ = try await showtimes(for: MovieEntity(movie), on: date)
            choiceOutcomes = [tmdbId: .done]
        } catch {
            choiceOutcomes = [tmdbId: .failed(error as? SiriError ?? .serverTrouble)]
        }
    }

    /// The answer to show in place of a list once a movie in it was tapped.
    func chosenAnswer(among ids: [Int]) -> SiriShowtimes? {
        ids.first { choiceOutcomes[$0] == .done }.flatMap { answers[$0] }
    }
}
