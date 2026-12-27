import Foundation
import Observation

/// Where and when one movie plays nearby. `search` is nil, and nothing is
/// requested, until there is a complete ZIP code.
@Observable
@MainActor
final class ShowtimesViewModel {
    struct Search: Equatable {
        var zip: String
        var date: String
        var attempt = 0
    }

    enum LoadState: Equatable {
        case loading
        case failed
        /// Too many movie lookups at once.
        case busy
        case loaded(ShowtimesResponse)
    }

    let movie: Movie
    /// The device's date as `yyyy-MM-dd`, the first day that can be chosen.
    let today: String
    private(set) var state: LoadState
    private(set) var search: Search?
    /// `yyyy-MM-dd`
    private(set) var date: String
    private(set) var isEditingZip: Bool
    private(set) var zipError: String?
    var zipDraft: String {
        didSet { zipError = nil }
    }

    /// The days already looked up here, by ZIP code and date.
    @ObservationIgnored private var answers: [String: ShowtimesResponse] = [:]
    private let apiClient: APIClient
    private let savedZip: SavedZipCode

    init(
        movie: Movie,
        apiClient: APIClient,
        savedZip: SavedZipCode = SavedZipCode(),
        today: String = WatchlistArrangement.day(),
        state: LoadState = .loading
    ) {
        self.state = state
        self.movie = movie
        self.today = today
        self.apiClient = apiClient
        self.savedZip = savedZip
        let firstDay = movie.releaseDate.map { max($0, today) } ?? today
        let zip = savedZip.value
        date = firstDay
        zipDraft = zip ?? ""
        isEditingZip = zip == nil
        search = zip.map { Search(zip: $0, date: firstDay) }
    }

    /// What to tell the person, whether or not theaters are listed too.
    var statusText: String {
        switch state {
        case .loading: "Looking for showtimes…"
        case .failed: "We couldn’t get showtimes. Try again."
        case .busy: ShowtimesResponse.busyText
        case .loaded(let response): response.summary(zip: search?.zip ?? "")
        }
    }

    func editZip() {
        zipDraft = search?.zip ?? ""
        isEditingZip = true
    }

    func submitZip() {
        let zip = zipDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard ShowtimesRules.isZipCode(zip) else {
            zipError = "Enter a five-digit ZIP code."
            return
        }
        savedZip.save(zip)
        isEditingZip = false
        start(Search(zip: zip, date: date, attempt: search?.attempt ?? 0))
    }

    func changeDate(_ date: String) {
        self.date = date
        guard var next = search else { return }
        next.date = date
        start(next)
    }

    func retry() {
        guard var next = search else { return }
        answers[key(next)] = nil
        next.attempt += 1
        start(next)
    }

    /// Runs the current search. The screen starts it whenever `search` changes,
    /// which cancels the one before. Asks nothing when the answer is known.
    func load() async {
        guard let search, state == .loading else { return }
        let result: LoadState
        do {
            let response = try await apiClient.fetchShowtimes(
                tmdbId: movie.tmdbId,
                zip: search.zip,
                date: search.date
            )
            result = .loaded(response)
            answers[key(search)] = response
        } catch APIClientError.rateLimited {
            result = .busy
        } catch {
            result = .failed
        }
        guard !Task.isCancelled, search == self.search else { return }
        state = result
    }

    /// The same search again keeps its answer.
    private func start(_ next: Search) {
        guard next != search else { return }
        search = next
        state = answers[key(next)].map(LoadState.loaded) ?? .loading
    }

    private func key(_ search: Search) -> String { "\(search.zip) \(search.date)" }
}
