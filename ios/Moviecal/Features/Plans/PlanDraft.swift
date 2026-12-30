import Foundation
import Observation

/// A plan being made: the times to offer, across days and theaters, and who to ask.
/// Or times being added to a plan that is already running.
@Observable
@MainActor
final class PlanDraft: Identifiable {
    static let daysShown = 14
    static let mostTimes = 50
    static let theaterNameLimit = 120

    let movie: Movie
    /// The one circle whose people can be asked.
    let circleId: FriendCircle.ID
    /// The device's date as `yyyy-MM-dd`.
    let today: String
    /// Nil when the movie has no showtimes to expect today, so nothing is looked up.
    let showtimes: ShowtimesViewModel?
    /// The friends who can be asked: that circle without the person.
    private(set) var people: [MovieFriend]
    /// The plan that gets the times, or nil when making one.
    private(set) var existing: MoviePlan?
    /// Those who want to see the movie.
    let wanting: Set<String>
    private(set) var asked: Set<String>
    /// Soonest first.
    private(set) var chosen: [NewPlanTime] = []
    private(set) var isAsking = false
    private(set) var errorMessage: String?
    /// Set once everyone was asked, or the times were added.
    private(set) var plan: MoviePlan?
    /// Whether the plan may have been made, with its reply lost.
    @ObservationIgnored private(set) var mayExist = false

    /// The plan's id. The server makes one plan for it, however often it's sent.
    let id = UUID().uuidString.lowercased()

    /// Empty when the person is no longer in the circle, and nil when that isn't known.
    @ObservationIgnored var refreshPeople: () async -> [MovieFriend]? = { nil }
    @ObservationIgnored var onAsked: (MoviePlan) -> Void = { _ in }
    private let apiClient: APIClient
    private let now: () -> Date

    init(
        movie: Movie, circleId: FriendCircle.ID, people: [MovieFriend], wanting: Set<String>,
        addingTo existing: MoviePlan? = nil, apiClient: APIClient, savedZip: SavedZipCode = SavedZipCode(),
        today: String = WatchlistArrangement.day(), now: @escaping () -> Date = { .now }
    ) {
        self.movie = movie
        self.circleId = circleId
        self.people = people
        self.wanting = wanting
        self.existing = existing
        self.apiClient = apiClient
        self.today = today
        self.now = now
        asked = wanting.intersection(people.map(\.id))
        showtimes = movie.mayHaveShowtimes(on: today)
            ? ShowtimesViewModel(movie: movie, apiClient: apiClient, savedZip: savedZip, today: today) : nil
    }

    // MARK: - Times

    /// The first day worth asking about: today, or when the movie comes out.
    var firstDay: String { max(movie.releaseDate ?? today, today) }

    var days: [String] {
        (0..<Self.daysShown).compactMap { WatchlistArrangement.day(firstDay, adding: $0) }
    }

    /// Why there are no showtimes to choose from, when nothing is looked up, or
    /// what still works when the weekly limit is why.
    var noShowtimesText: String? {
        if let showtimes {
            guard !showtimes.isEditingZip, case .loaded(let response) = showtimes.state, response.isEmptyFromLimit
            else { return nil }
            return "You can still type in a time to ask about."
        }
        // A movie with a date but no days for showtimes is only coming out at home.
        let isAhead = switch movie.theaterStatus ?? .unknown {
        case .upcoming: movie.showtimesDates != nil || movie.releaseDate == nil
        case .unknown: movie.showtimesDates.map { $0.from > today } ?? (movie.releaseDate == nil)
        case .playing, .left: false
        }
        return isAhead
            ? "Showtimes aren’t out yet. Type in a time to ask about."
            : "This movie doesn’t seem to be in theaters. Type in a time to ask about."
    }

    func count(on day: String) -> Int { chosen.count { $0.day == day } }

    func isChosen(_ time: NewPlanTime) -> Bool { chosen.contains { $0.id == time.id } }

    /// Whether the plan already has it.
    func isOffered(_ time: NewPlanTime) -> Bool { existing?.has(time) == true }

    func isPast(_ startsAt: String) -> Bool { startsAt <= TheaterClock.write(now()) }

    /// A showing on the day being looked at, as the time to offer.
    func time(for showing: TheaterShowtimes.Showing, at theater: TheaterShowtimes) -> NewPlanTime {
        var reference: NewPlanTime.Showing?
        if let search = showtimes?.search, case .loaded(let response) = showtimes?.state,
           let source = response.source(of: theater) {
            reference = .init(source: source, id: showing.id, zip: search.zip, date: search.date)
        }
        return NewPlanTime(
            theaterName: theater.name, startsAt: showing.startsAt, format: showing.format, city: theater.city,
            showing: reference
        )
    }

    func toggle(_ time: NewPlanTime) {
        if isChosen(time) { remove(time) } else { add(time) }
    }

    func remove(_ time: NewPlanTime) {
        errorMessage = nil
        chosen.removeAll { $0.id == time.id }
    }

    func add(theater: String, at date: Date) {
        add(NewPlanTime(
            theaterName: theater.trimmingCharacters(in: .whitespacesAndNewlines), startsAt: TheaterClock.write(date)
        ))
    }

    /// Seven in the evening on the day being looked at, or the next evening.
    var suggestedTime: Date {
        let day = showtimes?.date ?? firstDay
        let evening = "\(day)T19:00"
        let start = isPast(evening) ? "\(WatchlistArrangement.day(day, adding: 1) ?? day)T19:00" : evening
        return TheaterClock.read(start) ?? now()
    }

    private func add(_ time: NewPlanTime) {
        errorMessage = nil
        guard !isChosen(time) else { return }
        guard !isOffered(time) else {
            errorMessage = "That time is already in the plan."
            return
        }
        guard chosen.count + (existing?.times.count ?? 0) < Self.mostTimes else {
            errorMessage = Self.tooManyText
            return
        }
        chosen = (chosen + [time]).sorted { $0.id < $1.id }
    }

    private static let tooManyText = "You can ask about \(mostTimes) times at most."

    // MARK: - People

    var askedPeople: [MovieFriend] { people.filter { asked.contains($0.id) } }

    var askingText: String {
        let names = askedPeople.map(\.name)
        if names.isEmpty { return "Nobody to ask yet" }
        return names.count > 2 && names.count == people.count ? "Asking all \(names.count)" : "Asking \(names.inWords)"
    }

    func setAsked(_ person: MovieFriend, _ isAsked: Bool) {
        errorMessage = nil
        if isAsked { asked.insert(person.id) } else { asked.remove(person.id) }
    }

    /// Keeps the choices that still hold.
    func reopen(people: [MovieFriend]) {
        errorMessage = nil
        dropPastTimes()
        showtimes?.startOver()
        update(people)
    }

    /// Keeps the choices the plan doesn't have by now.
    func reopen(addingTo plan: MoviePlan) {
        errorMessage = nil
        dropPastTimes()
        showtimes?.startOver()
        update(plan)
    }

    private func update(_ plan: MoviePlan) {
        existing = plan
        chosen.removeAll(where: plan.has)
    }

    private func update(_ people: [MovieFriend]) {
        self.people = people
        asked.formIntersection(people.map(\.id))
    }

    private func dropPastTimes() {
        chosen.removeAll { isPast($0.startsAt) }
    }

    // MARK: - Asking

    var canAsk: Bool { !isAsking && isComplete }
    private var isComplete: Bool { !chosen.isEmpty && (existing != nil || !asked.isEmpty) }

    var askTitle: String {
        chosen.isEmpty ? "Choose a Time"
            : "\(existing == nil ? "Ask About" : "Add") \(chosen.count) \(chosen.count == 1 ? "Time" : "Times")"
    }

    /// Starts the plan, or adds the times. If that fails, the choices stay for another try.
    func ask() async {
        guard canAsk else { return }
        isAsking = true
        errorMessage = nil
        defer { isAsking = false }
        guard let made = await existing == nil ? start() : addTimes() else { return }
        plan = made
        onAsked(made)
    }

    private func start() async -> MoviePlan? {
        var problem: any Error = CancellationError()
        // A second round only when the plan exists without some of the times.
        for round in 0..<2 {
            do {
                return try await apiClient.startPlan(NewPlanRequest(
                    id: id, tmdbId: movie.tmdbId, memberIds: askedPeople.map(\.id),
                    timeZone: TimeZone.current.identifier, times: chosen
                ))
            } catch {
                problem = error
            }
            if case .timePast? = problem as? PlanRefusal { dropPastTimes() }
            // An earlier try may have made the plan, with only its reply lost. A
            // refusal says nothing about that.
            if !(problem is PlanRefusal) { mayExist = true }
            guard !problem.needsSignIn, let made = try? await apiClient.fetchPlan(id: id) else { break }
            let offered = Set(made.times.map { "\($0.startsAt)|\($0.place)" })
            let isWhole = chosen.allSatisfy { offered.contains("\($0.startsAt)|\($0.place)") }
            if isWhole || round == 1 || !isComplete { return made }
        }
        errorMessage = await explain(problem)
        return nil
    }

    private func addTimes() async -> MoviePlan? {
        guard let existing else { return nil }
        do {
            return try await apiClient.addPlanTimes(id: existing.id, chosen, timeZone: TimeZone.current.identifier)
        } catch {
            // They may have been added, with only the reply lost.
            if !(error is PlanRefusal), !error.needsSignIn, let now = try? await apiClient.fetchPlan(id: existing.id) {
                if chosen.allSatisfy(now.has) { return now }
                update(now)
            }
            errorMessage = switch error {
            case PlanRefusal.timePast:
                "A time you chose has already started, so we took it out. Check the rest and try again."
            case PlanRefusal.tooManyTimes: Self.tooManyText
            case PlanRefusal.planNotFound: "This plan isn’t available anymore. It may have been cancelled."
            case PlanRefusal.planOver: "This plan is over, so it can’t get more times."
            default:
                error.needsSignIn
                    ? "Your session expired. Sign in again to continue."
                    : "We couldn’t add the times. Your choices are still here, so try again."
            }
            if case PlanRefusal.timePast = error { dropPastTimes() }
            return nil
        }
    }

    private func explain(_ error: any Error) async -> String {
        switch error {
        case PlanRefusal.timePast:
            return "A time you chose has already started, so we took it out. Check the rest and ask again."
        case PlanRefusal.memberNotFound:
            if let people = await refreshPeople() { update(people) }
            if people.isEmpty { return "There’s nobody left to ask in this circle." }
            return "Someone you’re asking is no longer in your circle. Check who you’re asking and try again."
        case APIClientError.accessDenied:
            return "You’re no longer in a circle, so there’s nobody to ask."
        default:
            if error.needsSignIn { return "Your session expired. Sign in again to continue." }
            return error.tooManyLookupsText.map { "We couldn’t ask your friends. Your choices are still here. \($0)" }
                ?? "We couldn’t ask your friends. Your choices are still here, so try again."
        }
    }

    // MARK: - Telling the group chat

    /// Reads well on its own, to someone who hasn't opened the app.
    var message: String {
        "Want to see \(movie.title) together? I picked some times to choose from. Open Friends in MovieCal to see them."
    }
}
