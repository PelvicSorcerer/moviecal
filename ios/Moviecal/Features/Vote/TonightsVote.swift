import Foundation
import Observation

/// Tonight's vote on each shared list. The list's screen and the vote's share
/// one, so an answer still being saved survives leaving the vote.
@Observable
@MainActor
final class TonightsVotes {
    /// Goes up with every `clear`. Screens open for the last person start again.
    private(set) var account = 0

    private let apiClient: APIClient
    private let now: () -> Date
    @ObservationIgnored private var votes: [WatchlistSummary.ID: TonightsVote] = [:]

    init(apiClient: APIClient, now: @escaping () -> Date = { .now }) {
        self.apiClient = apiClient
        self.now = now
    }

    /// Nil for My Watchlist, which has no vote.
    func vote(on list: WatchlistSummary) -> TonightsVote? {
        guard list.kind == .shared else { return nil }
        if let vote = votes[list.id] { return vote }
        let vote = TonightsVote(listId: list.id, apiClient: apiClient, now: now)
        votes[list.id] = vote
        return vote
    }

    /// Whether the person is looking at what notifications about that list's vote
    /// tell. The one they are passing this phone around for isn't it.
    func isOnScreen(_ listId: WatchlistSummary.ID) -> Bool {
        guard let vote = votes[listId] else { return false }
        return vote.isOnScreen && vote.onePhone?.isFinished != false
    }

    /// Reads a list's vote again, if a screen has used it.
    func reload(_ listId: WatchlistSummary.ID) async {
        await votes[listId]?.load()
    }

    /// For another account, or none: nothing one person answered may go out as the next.
    func clear() {
        votes.values.forEach { $0.stop() }
        votes = [:]
        account += 1
    }
}

/// Choosing a movie for tonight on one shared list: who is watching, the
/// person's own answers, the result and the pick.
@Observable
@MainActor
final class TonightsVote {
    enum Step: Equatable {
        case loading, failed, gone
        case name, setUp, notAsked
        case handOver(VotePerson)
        case movie(VoteBallot)
        case waiting
        case result(VoteResult)
        /// Every movie of a vote for a theater had its last showing start.
        case ranOut
    }

    private enum LoadState { case loading, loaded, failed, gone }

    private(set) var people: [VotePerson] = []
    private(set) var vote: Vote?
    private(set) var pick: VotePick?
    private(set) var onePhone: OnePhoneVote?
    /// Something the person should know, until they do the next thing.
    private(set) var message: String?
    /// The message is about a theater near which nothing on the list plays.
    private(set) var isNothingPlaying = false
    /// Something other than an answer is being sent.
    private(set) var isBusy = false
    /// The last try to save answers failed. It is tried again until it works.
    private(set) var cantSave = false

    /// Where Siri was asked to pick a movie for. The page that sets a vote up takes it and clears it.
    var placeAsked: PlaceToWatch?

    /// How many screens show it. A page that replaces another can appear first.
    @ObservationIgnored private var screens = 0
    var isOnScreen: Bool { screens > 0 }

    private var loadState = LoadState.loading
    /// Answers the server doesn't have yet, by TMDb id.
    private var unsaved: [Int: VoteAnswer] = [:]
    private var showing: Int?
    /// Sends them, one request at a time: with two at once, an older answer could
    /// be saved last. Exposed so tests can await it.
    @ObservationIgnored private(set) var saving: Task<Void, Never>?
    /// Counts reads and changes. What a read says only holds if nothing came after it.
    @ObservationIgnored private var latest = 0
    @ObservationIgnored private var isStopped = false

    private let listId: String
    /// Also for finding the ZIP code of a vote for a theater.
    let apiClient: APIClient
    private let retryDelay: Duration
    private let now: () -> Date

    init(
        listId: String, apiClient: APIClient, retryDelay: Duration = .seconds(3), now: @escaping () -> Date = { .now }
    ) {
        self.now = now
        self.listId = listId
        self.apiClient = apiClient
        self.retryDelay = retryDelay
    }

    var step: Step {
        if let onePhone {
            if onePhone.movies.isEmpty { return .ranOut }
            guard let person = onePhone.person else { return .result(onePhone.result) }
            return onePhone.isHandingOver ? .handOver(person) : .movie(onePhone.ballot)
        }
        switch loadState {
        case .loading: return .loading
        case .failed: return .failed
        case .gone: return .gone
        case .loaded: break
        }
        if let vote, !vote.youAreInIt { return .notAsked }
        if people.contains(where: { $0.isYou && $0.name == nil }) { return .name }
        guard let vote else { return .setUp }
        // Also with a result, which then says that nothing suits everyone.
        if vote.hasRunOut { return .ranOut }
        if let result = vote.result { return .result(result) }
        return ballot.current == nil ? .waiting : .movie(ballot)
    }

    /// The movies of the vote on screen.
    var movies: [OfferedMovie] { onePhone?.movies ?? vote?.movies ?? [] }

    /// Everyone in the vote on screen.
    var voters: [VotePerson] { onePhone?.people ?? vote?.people ?? [] }

    var area: VoteArea { onePhone?.area ?? vote?.area ?? .home }

    /// What the sources of the showings ask for.
    var credits: [ShowtimesSource.Credit] { onePhone?.credits ?? vote?.credits ?? [] }

    /// "1 movie left out: its last showing has started."
    var ranOutText: String? {
        let count = onePhone?.ranOut ?? vote?.ranOut ?? 0
        guard count > 0 else { return nil }
        return count == 1
            ? "1 movie left out: its last showing has started."
            : "\(count) movies left out: their last showings have started."
    }

    /// The next moment that changes what may be shown, or nil at home.
    var nextStart: Date? { movies.flatMap { $0.showings ?? [] }.map(\.startsAtMoment.date).min() }

    /// Whether others can change what is on screen.
    var isFollowing: Bool {
        guard onePhone == nil else { return false }
        switch step {
        case .waiting, .result, .notAsked, .ranOut: return true
        default: return false
        }
    }

    var canStartOver: Bool { onePhone != nil || vote?.youAreInIt == true }

    private var ballot: VoteBallot {
        let saved = (vote?.movies ?? []).compactMap { movie in movie.yourAnswer.map { (movie.id, $0) } }
        return VoteBallot(
            movies: vote?.movies ?? [],
            answers: Dictionary(saved, uniquingKeysWith: { $1 }).merging(unsaved) { $1 },
            showing: showing
        )
    }

    func appeared() { screens += 1 }

    func disappeared() { screens = max(0, screens - 1) }

    // MARK: - Reading

    /// The person tapped a notification to get to the open vote.
    /// `isAnother` means that the one it was about is over.
    func openedFromNotice(isAnother: Bool) {
        onePhone = nil
        message = isAnother ? Self.replacedText : nil
    }

    /// Waits for the next showing to start, and leaves it out. A screen of the vote
    /// runs this again for each `nextStart`.
    func waitForNextStart() async {
        guard let next = nextStart else { return }
        while nextStart == next {
            let wait = max(0.1, next.timeIntervalSince(now()))
            guard (try? await Task.sleep(for: .seconds(wait))) != nil else { return }
            leaveOutStarted()
        }
    }

    /// Takes movies out of the vote once their last showing has started.
    func leaveOutStarted() {
        let before = movies.count
        onePhone?.leaveOutStarted(at: now())
        vote?.leaveOutStarted(at: now())
        // The only one still to answer may be among them.
        if movies.count < before, needsFinish { save() }
    }

    func load() async {
        await read()
        // The app may have been closed before all of it was sent.
        if needsFinish || !unsaved.isEmpty { save() }
    }

    /// Reads the vote again every few seconds, until canceled.
    func follow(every interval: Duration = .seconds(5)) async {
        while (try? await Task.sleep(for: interval)) != nil { await load() }
    }

    /// A failed read keeps what is on screen.
    private func read() async {
        latest += 1
        let start = latest
        leaveOutStarted()
        if onePhone?.isOver(at: now()) == true {
            onePhone = nil
            message = Self.overText
        }
        do {
            async let people = apiClient.fetchVotePeople(on: listId)
            async let vote = apiClient.fetchVote(on: listId)
            async let pick = apiClient.fetchPick(on: listId)
            let new = try await (people: people, vote: vote, pick: pick)
            guard start == latest else { return }
            self.people = new.people
            self.pick = new.pick
            show(new.vote)
            // Someone else's newer vote. One still going around on this phone goes on.
            if new.vote != nil, onePhone?.isFinished == true {
                onePhone = nil
                message = Self.replacedText
            }
            loadState = .loaded
        } catch VoteRefusal.listNotFound {
            guard start == latest else { return }
            show(nil)
            message = nil
            onePhone = nil
            loadState = .gone
        } catch {
            guard start == latest, !Task.isCancelled else { return }
            if loadState != .loaded { loadState = .failed }
        }
    }

    private static let overText = "That vote is over."
    private static let replacedText = "That vote is over, and there’s a new one."

    private func show(_ new: Vote?) {
        if new?.id != vote?.id {
            if vote?.youAreInIt == true {
                message = new == nil ? Self.overText : Self.replacedText
            } else if new != nil, message == Self.overText {
                message = Self.replacedText
            }
            unsaved = [:]
            cantSave = false
            showing = nil
        }
        vote = new
        vote?.leaveOutStarted(at: now())
        // Someone was faster. It isn't for the vote after that one.
        if let vote, !vote.hasRunOut { placeAsked = nil }
    }

    // MARK: - Answering

    func takePhone() {
        onePhone?.takePhone()
    }

    func answer(_ answer: VoteAnswer) {
        message = nil
        guard onePhone == nil else {
            onePhone?.answer(answer)
            return
        }
        guard case .movie(let ballot) = step, let movie = ballot.current else { return }
        showing = nil
        // The same answer again needs no saving.
        guard ballot.answers[movie.id] != answer else { return }
        unsaved[movie.id] = answer
        save()
    }

    /// To the movie before, or from waiting to the last one.
    func goBack() {
        message = nil
        if onePhone != nil { onePhone?.goBack() } else { showing = ballot.previous?.id ?? showing }
    }

    /// The person has answered everything, and the server doesn't know that yet.
    private var needsFinish: Bool {
        guard let vote, vote.youAreInIt, !vote.hasFinished, !vote.hasRunOut else { return false }
        return vote.movies.allSatisfy { $0.yourAnswer != nil }
    }

    /// Sends nothing more, not even what is waiting to be saved.
    func stop() {
        isStopped = true
        saving?.cancel()
        unsaved = [:]
        latest += 1
    }

    private func save() {
        guard saving == nil, !isStopped else { return }
        saving = Task { [weak self] in
            while !Task.isCancelled, let wait = await self?.saveNext() {
                if wait > .zero { try? await Task.sleep(for: wait) }
            }
        }
    }

    /// Sends the answers so far, or that the person has finished. Returns how long
    /// to wait before the next, or nil when there is nothing left.
    private func saveNext() async -> Duration? {
        let sent = unsaved
        guard let vote, !sent.isEmpty || needsFinish else {
            saving = nil
            return nil
        }
        latest += 1
        do {
            let new = sent.isEmpty
                ? try await apiClient.finishVote(vote.id, on: listId)
                : try await apiClient.saveAnswers(sent, in: vote.id, on: listId)
            latest += 1
            guard self.vote?.id == vote.id else { return .zero }
            // An answer changed meanwhile goes next.
            unsaved = unsaved.filter { sent[$0.key] != $0.value }
            cantSave = false
            show(new)
            return .zero
        } catch let refusal as VoteRefusal where refusal != .tryAgain {
            latest += 1
            guard self.vote?.id == vote.id else { return .zero }
            let lostAnswer = !unsaved.isEmpty
            unsaved = [:]
            cantSave = false
            saving = nil
            await read()
            if lostAnswer {
                message = switch refusal {
                case .answersClosed: "Everyone had finished already, so your last change wasn’t saved."
                case .voteOver, .notInVote: "That vote is over, so your last answer wasn’t saved."
                default: "Your last answer wasn’t saved. Please answer again."
                }
            }
            return nil
        } catch {
            latest += 1
            guard self.vote?.id == vote.id else { return .zero }
            cantSave = true
            return retryDelay
        }
    }

    // MARK: - Everything else

    func setName(_ name: String) async {
        await change { people = try await apiClient.setVoteName(name, on: listId) }
    }

    /// `others` are who else is watching. `zip` is for a theater, and nil for home.
    func start(with others: [VotePerson], onOnePhone: Bool, near zip: String? = nil) async {
        let area = zip.map { VoteArea.theater(zip: $0, day: WatchlistArrangement.day(now())) } ?? .home
        await change(near: area) {
            let ids = others.map(\.id)
            if onOnePhone {
                let found = try await apiClient.fetchMoviesForOnePhone(with: ids, for: area, offered: [], on: listId)
                onePhone = OnePhoneVote(
                    people: people.filter(\.isYou) + others, movies: found.movies, startedAt: now(),
                    area: area, credits: found.credits
                )
            } else {
                let reply = try await apiClient.startVote(with: ids, for: area, on: listId)
                show(reply.vote)
                if reply.started { pick = nil } else { message = "A vote was already open. This is it." }
            }
        }
    }

    func addMore() async {
        await change(near: area, isMore: true) {
            if let current = onePhone {
                let found = try await apiClient.fetchMoviesForOnePhone(
                    with: current.people.filter { !$0.isYou }.map(\.id), for: current.area,
                    offered: current.offered, on: listId
                )
                onePhone?.add(found.movies, credits: found.credits)
            } else if let vote {
                // Someone else may have asked first, which leaves the same vote to go on with.
                show(try await apiClient.addMoreMovies(to: vote.id, on: listId))
                showing = nil
            }
        }
    }

    func choose(_ tmdbId: Int) async {
        leaveOutStarted()
        await change {
            guard area == .home || movies.contains(where: { $0.id == tmdbId }) else { throw VoteRefusal.movieRanOut }
            pick = try await apiClient.setPick(tmdbId, on: listId)
        }
    }

    /// Ends the vote for everyone in it, or the one on this phone.
    func startOver() async {
        guard onePhone == nil else {
            onePhone = nil
            message = nil
            return await load()
        }
        await change {
            if let vote { try await apiClient.endVote(vote.id, on: listId) }
            show(nil)
            message = nil
        }
    }

    /// The person is about to do something about it.
    func forgetMessage() {
        message = nil
        isNothingPlaying = false
    }

    private func change(near area: VoteArea = .home, isMore: Bool = false, _ work: () async throws -> Void) async {
        guard !isBusy, !isStopped else { return }
        isBusy = true
        defer { isBusy = false }
        forgetMessage()
        latest += 1
        do {
            try await work()
            latest += 1
        } catch let refusal as TheaterSearchRefusal {
            latest += 1
            message = refusal.text(near: area.zip ?? "", isMore: isMore)
            isNothingPlaying = refusal.reason == .nothingPlaying && !isMore
        } catch {
            latest += 1
            let refusal = error as? VoteRefusal
            if let refusal, refusal != .tryAgain, refusal != .noMovies { await read() }
            message = switch refusal {
            case .noMovies: isMore
                ? "There are no more movies on this list to vote on."
                : area == .home
                ? "There’s nothing here to vote on yet. A movie counts once it can be watched at home, "
                    + "if nobody who’s watching has seen it."
                : "There’s nothing here to vote on yet. A movie counts if nobody who’s watching has seen it."
            case .movieRanOut: "That movie’s last showing has started. Choose another one."
            case .memberNotFound: "Someone has left this list. Check who’s watching, then try again."
            case .movieNotFound: "That movie isn’t on the list any more."
            case .voteOver, .notInVote: "That vote is over."
            case .nameRequired: "Choose the name others see first, then try again."
            default: "That didn’t work. Check your connection, then try again."
            }
        }
    }
}
