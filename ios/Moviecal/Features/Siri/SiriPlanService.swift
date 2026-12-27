import Foundation

/// The work behind Siri's questions about movie plans and the person's answer to
/// one. Plans are read from the server at that moment, and nothing here searches
/// for showtimes. The names are other people's, so never log, save or donate them.
///
/// Marking a time is no promise, and no wording here may sound like one.
@MainActor
final class SiriPlanService {
    /// How many rows fit under Apple's 400 points, with a credit below them.
    static let cardLimit = 4

    /// What was said about a time. All of it is optional.
    struct WantedTime {
        var movieTitle: String?
        var day: Date?
        /// Only its hour and minute count.
        var time: Date?
        /// A theater or a format, such as IMAX.
        var theater: String?
        /// One of the times an earlier question offered, which says it all.
        var choice: String?
    }

    enum Reply: Equatable {
        case answer(SiriAnswer)
        /// Several things fit, and nothing changed.
        case ask(String, among: [String])
    }

    fileprivate struct Candidate {
        let plan: MoviePlan
        let time: MoviePlan.Time

        var text: String { "\(time.whenText), \(time.place)" }
        var textWithMovie: String { "\(plan.name), \(text)" }
    }

    private let apiClient: APIClient
    private let watchlist: SiriWatchlistService
    private let friends: SiriFriendsService
    private let navigator: AppNavigator
    /// Lets the app show the plan as Siri last saw it.
    private let onPlan: (MoviePlan) -> Void

    init(
        apiClient: APIClient, watchlist: SiriWatchlistService, friends: SiriFriendsService, navigator: AppNavigator,
        onPlan: @escaping (MoviePlan) -> Void = { _ in }
    ) {
        self.apiClient = apiClient
        self.watchlist = watchlist
        self.friends = friends
        self.navigator = navigator
        self.onPlan = onPlan
    }

    // MARK: - When

    /// Without a title, the next one coming up. Several that fit a title each get
    /// an answer, so nothing is asked.
    func whenAreWeGoing(movieTitled title: String? = nil) async throws -> SiriAnswer {
        var found = try await self.plans(titled: title)
        var spoken: [String]
        if title.isBlank {
            func isSet(_ plan: MoviePlan) -> Bool { plan.picked?.isPast == false }
            found = found.filter(isSet) + found.filter { !isSet($0) }
            spoken = [found[0].spokenWhen]
            let more = found.count - 1
            if more > 0 { spoken.append("You have \(more) more \(more == 1 ? "plan" : "plans") in MovieCal.") }
        } else {
            spoken = found.prefix(Self.cardLimit).map(\.spokenWhen)
            let more = found.count - spoken.count
            if more > 0 { spoken.append("\(more) more could fit that title.") }
        }
        let shown = found.prefix(Self.cardLimit)
        return SiriAnswer(
            spoken: spoken.joined(separator: " "),
            heading: "Movie plans",
            lines: shown.map { .init(title: $0.name, detail: $0.shownWhen) },
            hidden: found.count - shown.count,
            putsDetailsBelow: true,
            credits: Self.credits(of: shown.filter { $0.picked != nil })
        )
    }

    // MARK: - Answering

    /// Marks one time and keeps the marks already made. `confirm` shows the
    /// question, and throws when the person says no or walks away.
    func mark(_ wanted: WantedTime, confirm: (SiriAnswer) async throws -> Void) async throws -> Reply {
        let account = watchlist.account
        let plans = try await self.plans(titled: wanted.movieTitle)
        let open = plans.filter(\.canAnswer)
        guard !open.isEmpty else { return .answer(Self.closed(plans)) }

        let all = open.flatMap { plan in plan.times.map { Candidate(plan: plan, time: $0) } }
        let fitting = all.filter(wanted.fits)
        guard !fitting.isEmpty else { return .answer(Self.noFit(for: wanted, in: open, all)) }
        let coming = fitting.filter { !$0.time.isPast }
        guard let found = coming.first else { throw SiriError.planTimePast }
        guard coming.count == 1 else { return .ask(Self.whichTime(coming), among: try Self.choices(from: coming)) }

        let (plan, time) = (found.plan, found.time)
        let which = "\(time.whenText) at \(time.place)"
        func answer(_ spoken: String) -> SiriAnswer {
            SiriAnswer(
                spoken: spoken, heading: "A time that works for you",
                lines: [.init(title: plan.name, detail: found.text)], putsDetailsBelow: true, credits: plan.credits
            )
        }
        guard !plan.isMarked(time) else {
            return .answer(answer("You already marked \(which) for \(plan.name). \(Self.noPromise)"))
        }
        let replacing = plan.you?.answer == .notThisTime ? " It replaces your Not This Time." : ""
        try await confirm(answer(
            "Mark \(which) as a time that works for you, for \(plan.name)? Friends in the plan will see it.\(replacing) "
                + Self.noPromise
        ))
        try await send(to: plan, as: account) { $0.answer(marking: time.id) }
        return .answer(answer("I marked \(which) for \(plan.name). \(Self.noPromise)"))
    }

    /// Answers Not This Time, which takes off every mark and says so first.
    func notThisTime(
        movieTitled title: String? = nil, confirm: (SiriAnswer) async throws -> Void
    ) async throws -> Reply {
        let account = watchlist.account
        let plans = try await self.plans(titled: title)
        let open = plans.filter(\.canAnswer)
        guard let plan = open.first else { return .answer(Self.closed(plans)) }
        let movies = open.reduce(into: [MoviePlan]()) { all, plan in
            if !all.contains(where: { $0.movie.tmdbId == plan.movie.tmdbId }) { all.append(plan) }
        }
        if movies.count > 1 { return .ask("Which movie?", among: movies.map(\.nameAndYear)) }
        // No words tell two plans for one movie apart, even if only one is open.
        guard plans.count(where: { $0.movie.tmdbId == plan.movie.tmdbId }) == 1 else { throw SiriError.plansLookAlike }

        guard plan.you?.answer != .notThisTime else {
            return .answer(Self.said("You already said not this time to \(plan.name). You can change your mind."))
        }
        let marks = plan.yourAnswer.timeIds.count
        let losing = switch marks {
        case 0: ""
        case 1: " It takes off the time you marked."
        case let count: " It takes off the \(count) times you marked."
        }
        try await confirm(Self.said(
            "Say not this time to \(plan.name)? Friends in the plan will see it.\(losing) You can change your mind later."
        ))
        try await send(to: plan, as: account) { now in
            // The question named what would go, so nothing else may.
            guard now.yourAnswer == plan.yourAnswer else { throw SiriError.planChanged }
            return PlanAnswer(notThisTime: true)
        }
        return .answer(Self.said("You said not this time to \(plan.name). You can change your mind in MovieCal."))
    }

    /// Builds the answer on the plan as it is after the person said yes, because
    /// each one replaces the last.
    private func send(
        to plan: MoviePlan, as account: UUID?, _ change: (MoviePlan) throws -> PlanAnswer
    ) async throws {
        guard watchlist.account == account else { throw SiriError.serverTrouble }
        let saved = try await friends.forOneAccount {
            let now = try await apiClient.fetchPlan(id: plan.id)
            guard now.pickedTimeId == nil else { throw SiriError.planTimePicked }
            guard now.canAnswer else { throw SiriError.planGone }
            let answer = try change(now)
            // Someone else may have signed in while the plan was being read.
            guard watchlist.account == account else { throw SiriError.serverTrouble }
            do {
                return try await apiClient.answerPlan(id: plan.id, answer)
            } catch APIClientError.accessDenied {
                throw SiriError.planGone
            } catch let error where !(error is PlanRefusal) && !error.needsSignIn {
                // It may have worked with only the reply lost.
                guard let after = try? await apiClient.fetchPlan(id: plan.id), after.yourAnswer == answer else { throw error }
                return after
            }
        }
        onPlan(saved)
    }

    // MARK: - Opening

    /// Goes to the plan, or to the Friends tab when several fit, and returns what
    /// to say.
    func open(movieTitled title: String? = nil) async throws -> String {
        let found = try await self.plans(titled: title)
        guard found.count == 1 else {
            navigator.openFriends()
            return title.isBlank ? "Here are your plans." : "More than one plan fits. Here are your plans."
        }
        onPlan(found[0])
        navigator.openFriends(plan: found[0].id)
        return "Opening the plan for \(found[0].name)."
    }

    var isSignedIn: Bool { (try? watchlist.requireSignedIn()) != nil }

    // MARK: - Finding

    /// The current plans a title could mean, or all without one. Never empty.
    private func plans(titled title: String?) async throws -> [MoviePlan] {
        let all = try await friends.forOneAccount { try await apiClient.fetchPlans() }
        guard !all.isEmpty else { throw SiriError.noPlans }
        guard let title, !title.isBlank else { return all }

        let wanted = SiriWatchlistService.comparable(title)
        // With the year, as in an answer to "Which movie?".
        let named = all.filter { SiriWatchlistService.comparable($0.nameAndYear) == wanted }
        if !named.isEmpty { return named }
        let similar = all.filter { SiriWatchlistService.isSimilar(title, $0.name) }
        guard !similar.isEmpty else { throw SiriError.noPlanForMovie }
        // Those with exactly this title leave out the ones that only resemble it.
        let exact = similar.filter { SiriWatchlistService.comparable($0.name) == wanted }
        return exact.isEmpty ? similar : exact
    }

    /// The movie is named only when the times are for different ones.
    private static func choices(from candidates: [Candidate]) throws -> [String] {
        let isOneMovie = Set(candidates.map(\.plan.movie.tmdbId)).count == 1
        let texts = candidates.map { isOneMovie ? $0.text : $0.textWithMovie }
        // The same time in two plans can't be told apart in words.
        guard Set(texts).count == texts.count else { throw SiriError.plansLookAlike }
        return Array(texts.prefix(SiriWatchlistService.matchLimit))
    }

    // MARK: - Words

    private static let noPromise = "It’s not a promise. You can change your mind, even after a time is picked."

    private static func said(_ spoken: String) -> SiriAnswer { SiriAnswer(spoken: spoken, heading: "Movie plans") }

    /// The system draws this list itself, so the credit goes in the question.
    private static func whichTime(_ candidates: [Candidate]) -> String {
        let limit = SiriWatchlistService.matchLimit
        let more = candidates.count > limit ? ["These are the first \(limit) of \(candidates.count). You can also say a day."] : []
        let credits = credits(of: candidates.map(\.plan)).map { "Some showtimes by \($0.name)." }
        return (["Which time?"] + more + credits).joined(separator: " ")
    }

    /// None of the plans takes an answer.
    private static func closed(_ plans: [MoviePlan]) -> SiriAnswer {
        let shown = plans.prefix(cardLimit)
        return SiriAnswer(
            spoken: shown.map { plan in
                plan.picked == nil
                    ? "You weren’t asked to the plan for \(plan.name), so you can’t answer it."
                    : "A time is already picked. \(plan.spokenWhen) You can join or drop out in MovieCal."
            }.joined(separator: " "),
            heading: "Movie plans",
            lines: shown.map { .init(title: $0.name, detail: $0.shownWhen) },
            hidden: plans.count - shown.count,
            putsDetailsBelow: true,
            credits: credits(of: shown.filter { $0.picked != nil })
        )
    }

    /// Lists the times there are, on the day that was said if it has any.
    private static func noFit(for wanted: WantedTime, in plans: [MoviePlan], _ all: [Candidate]) -> SiriAnswer {
        let coming = all.filter { !$0.time.isPast }
        let sameDay = coming.filter { $0.time.day == wanted.day.map { WatchlistArrangement.day($0) } }
        let times = sameDay.isEmpty ? coming : sameDay
        let isOnePlan = plans.count == 1
        var spoken = ["That time isn’t in \(isOnePlan ? "the plan for \(plans[0].name)" : "your plans"), so nothing changed."]
        if !times.isEmpty {
            let some = times.prefix(SiriAnswerService.spokenLimit).map { isOnePlan ? $0.text : $0.textWithMovie }
            spoken.append("\(times.count > some.count ? "Some times" : "The times") there: \(some.joined(separator: "; ")).")
        }
        let shown = times.prefix(cardLimit)
        return SiriAnswer(
            spoken: spoken.joined(separator: " "),
            heading: "Times in \(isOnePlan ? "the plan" : "your plans")",
            lines: shown.map { .init(title: $0.plan.name, detail: $0.text) },
            hidden: times.count - shown.count,
            putsDetailsBelow: true,
            credits: credits(of: shown.map(\.plan))
        )
    }

    private static func credits(of plans: some Sequence<MoviePlan>) -> [ShowtimesSource.Credit] {
        plans.flatMap(\.credits).reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
    }
}

private extension SiriPlanService.WantedTime {
    /// Said times are on the phone's clock and plan times on the theater's, and
    /// both are compared as written.
    func fits(_ candidate: SiriPlanService.Candidate) -> Bool {
        let time = candidate.time
        if let choice, !choice.isBlank {
            let wanted = SiriWatchlistService.comparable(choice)
            return [candidate.text, candidate.textWithMovie].contains { SiriWatchlistService.comparable($0) == wanted }
        }
        if let day, WatchlistArrangement.day(day) != time.day { return false }
        if let hour = self.time, TheaterClock.write(hour).suffix(5) != time.startsAt.suffix(5) { return false }
        if let theater, !theater.isBlank, !SiriWatchlistService.isSimilar(theater, time.place) { return false }
        return true
    }
}

private extension MoviePlan {
    var name: String { movie.title }

    var nameAndYear: String {
        guard let day = SiriAnswerService.releaseDay(movie.releaseDate) else { return name }
        return "\(name) (\(day.prefix(4)))"
    }

    /// The person's marks with one more.
    func answer(marking id: Time.ID) -> PlanAnswer {
        PlanAnswer(timeIds: times.filter { isMarked($0) || $0.id == id }.map(\.id))
    }

    private var goers: [String] { goingFirst.filter { $0.going == true }.map(\.shownName) }

    var spokenWhen: String {
        guard let picked else { return "No time is picked for \(name) yet. \(answeredText)." }
        let past = picked.isPast
        var sentences = ["\(name) \(past ? "was" : "is") set for \(picked.whenText) at \(picked.place)."]
        let isOne = goers.count == 1 && goers != ["You"]
        sentences.append(goers.isEmpty
            ? "Nobody \(past ? "was" : "is") going."
            : "\(goers.inWords) \(past ? isOne ? "was" : "were" : isOne ? "is" : "are") going.")
        if let you, you.going != true {
            sentences.append(you.answer == .none ? "You haven’t answered." : "You’re not going.")
        }
        return sentences.joined(separator: " ")
    }

    var shownWhen: String {
        guard let picked else { return answeredText }
        let when = "\(TheaterClock.text(picked.startsAt, "EEE, MMM d, h:mm a")), \(picked.place)"
        return goers.isEmpty ? when : "\(when) · Going: \(goers.joined(separator: ", "))"
    }
}

private extension String {
    var isBlank: Bool { allSatisfy(\.isWhitespace) }
}

private extension String? {
    var isBlank: Bool { self?.allSatisfy(\.isWhitespace) ?? true }
}
