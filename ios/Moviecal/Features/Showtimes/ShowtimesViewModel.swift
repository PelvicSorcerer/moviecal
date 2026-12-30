import CoreLocation
import Foundation
import Observation

/// Where and when one movie plays nearby. It starts from the home ZIP code, or the
/// last one searched. `search` is nil, and no showtimes are requested, until there
/// is a complete ZIP code.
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
    private(set) var isEditingZip = false
    private(set) var zipError: String?
    var zipDraft = "" {
        didSet { zipError = nil }
    }
    private(set) var homeZip: String?
    private(set) var isLocating = false
    private(set) var isSavingHome = false
    private(set) var homeError: String?
    /// Whether the server said there is no home ZIP code, so that offering to save
    /// one can't replace one unseen.
    private var hasNoHome = false

    /// The days already looked up here, by ZIP code and date.
    @ObservationIgnored private var answers: [String: ShowtimesResponse] = [:]
    private let apiClient: APIClient
    private let savedZip: SavedZipCode
    private let locate: @MainActor () async throws -> CLLocationCoordinate2D
    @ObservationIgnored private var hasBegun = false
    /// Goes up each time the screen opens again.
    @ObservationIgnored private var visit = 0
    /// Goes up when a location being read is no longer wanted.
    @ObservationIgnored private var locationRound = 0

    init(
        movie: Movie,
        apiClient: APIClient,
        savedZip: SavedZipCode = SavedZipCode(),
        today: String = WatchlistArrangement.day(),
        state: LoadState = .loading,
        locate: @escaping @MainActor () async throws -> CLLocationCoordinate2D = { try await CurrentLocation().read() }
    ) {
        self.state = state
        self.movie = movie
        self.today = today
        self.apiClient = apiClient
        self.savedZip = savedZip
        self.locate = locate
        date = movie.releaseDate.map { max($0, today) } ?? today
    }

    // MARK: - Where

    var isAtHome: Bool { homeZip != nil && search?.zip == homeZip }

    /// The one to offer going back to.
    var otherHomeZip: String? { isAtHome && !isEditingZip ? nil : homeZip }

    /// The one to offer saving as home.
    var zipToSaveAsHome: String? { hasNoHome ? search?.zip : nil }

    /// Asks the server for the home ZIP code and starts there, unless the person
    /// chose a place meanwhile.
    func begin() async {
        guard !hasBegun else { return }
        let visit = visit
        let answer: Result<String?, any Error>
        do {
            answer = .success(try await savedZip.refreshHome(with: apiClient))
        } catch {
            answer = .failure(error)
        }
        guard !hasBegun, visit == self.visit else { return }
        hasBegun = true
        switch answer {
        case .success(let zip):
            homeZip = zip
            hasNoHome = zip == nil
        case .failure:
            homeZip = savedZip.home
            hasNoHome = false
        }
        guard search == nil, !isEditingZip, !isLocating else { return }
        guard let zip = homeZip ?? savedZip.value else { return editZip() }
        let first = Search(zip: zip, date: date)
        search = first
        if let known = answers[key(first)] { state = .loaded(known) }
    }

    /// For a screen that opens again. Another place lasted only while it was open.
    func startOver() {
        stopLocating()
        visit += 1
        hasBegun = false
        isEditingZip = false
        homeError = nil
        search = nil
        state = .loading
    }

    func goHome() {
        if let homeZip { use(homeZip) }
    }

    /// Asks iOS for permission the first time. The location is used once, to find a
    /// ZIP code, and not kept.
    func useCurrentLocation() async {
        guard !isLocating else { return }
        isLocating = true
        zipError = nil
        let round = locationRound
        let signOuts = savedZip.signOuts
        let found: Result<String, any Error>
        do {
            found = .success(try await apiClient.fetchNearestZip(to: locate()))
        } catch {
            found = .failure(error)
        }
        guard round == locationRound, signOuts == savedZip.signOuts else { return }
        switch found {
        case .success(let zip):
            use(zip)
        case .failure(let error):
            editZip()
            zipError = error.zipCodeText(or: "We couldn’t find a ZIP code for your location. Try again, or enter one.")
        }
    }

    /// Keeps the ZIP code on screen as the home ZIP code.
    func saveAsHome() async {
        guard let zip = zipToSaveAsHome, !isSavingHome else { return }
        isSavingHome = true
        homeError = nil
        defer { isSavingHome = false }
        do {
            try await savedZip.saveHome(zip, with: apiClient)
            homeZip = zip
            hasNoHome = false
        } catch {
            homeError = error.zipCodeText(or: "We couldn’t save your home ZIP code. Try again.")
        }
    }

    private func use(_ zip: String) {
        stopLocating()
        homeError = nil
        isEditingZip = false
        // With a home ZIP code, the next visit starts from that again.
        if homeZip == nil { savedZip.save(zip) }
        start(Search(zip: zip, date: date, attempt: search?.attempt ?? 0))
    }

    private func stopLocating() {
        locationRound += 1
        isLocating = false
    }

    // MARK: - What to show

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
        stopLocating()
        zipDraft = search?.zip ?? ""
        isEditingZip = true
    }

    func submitZip() {
        let zip = zipDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard ShowtimesRules.isZipCode(zip) else {
            zipError = "Enter a five-digit ZIP code."
            return
        }
        use(zip)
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
        if search == nil, !isEditingZip { await begin() }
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
