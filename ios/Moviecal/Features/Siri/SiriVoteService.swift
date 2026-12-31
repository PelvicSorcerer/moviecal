import Foundation

/// The work behind Siri's two actions for tonight's vote on a shared list. It only
/// reads: starting a vote notifies people, and answers are private, so both stay in
/// the app. No wording here may tell an answer, who gave it or who is still to
/// answer, or a result before the server gives one.
@MainActor
final class SiriVoteService {
    /// How many lists one answer covers.
    static let listLimit = 3

    enum Opening: Equatable {
        case opened(WatchlistSummary, spoken: String)
        /// Several lists can vote, and nothing opened.
        case ask(among: [WatchlistSummary])
    }

    private struct Tonight {
        let spoken: String
        /// Only for a movie that is picked, or the best match.
        var line: SiriAnswer.Line?
        /// Whose showing `line` has.
        var credits: [ShowtimesSource.Credit] = []
    }

    /// The vote's own words for where a movie is watched.
    private struct Whereabouts {
        /// As in "to watch at home".
        let text: String
        /// Only at a theater.
        var next: String?
        var nextOnCard: String?
        var credits: [ShowtimesSource.Credit] = []

        /// `movie` is nil for someone who wasn't asked, and so can't see its showings.
        init(_ movie: OfferedMovie?, in area: VoteArea, credits: [ShowtimesSource.Credit]) {
            guard area != .home else {
                text = "to watch at home"
                return
            }
            text = "to see at a theater"
            guard let showing = movie?.showings?.first else { return }
            next = " The next showing is \(showing.text(on: area.day, inWords: true))."
            nextOnCard = "Next: \(showing.text(on: area.day))"
            self.credits = credits
        }
    }

    private let apiClient: APIClient
    private let watchlist: SiriWatchlistService
    private let navigator: AppNavigator
    /// Knows a vote where people pass this phone around, which the server doesn't.
    private let votes: TonightsVotes
    private let now: () -> Date

    init(
        apiClient: APIClient, watchlist: SiriWatchlistService, navigator: AppNavigator, votes: TonightsVotes,
        now: @escaping () -> Date = { .now }
    ) {
        self.apiClient = apiClient
        self.watchlist = watchlist
        self.navigator = navigator
        self.votes = votes
        self.now = now
    }

    var isSignedIn: Bool { (try? watchlist.requireSignedIn()) != nil }

    // MARK: - Opening the vote

    /// Goes to the vote's screen, which shows "Who's watching?" when none is open. There,
    /// `place` is only chosen beforehand: the person confirms the ZIP code and starts.
    func openVote(listID: String? = nil, place: PlaceToWatch? = nil) async throws -> Opening {
        let account = watchlist.account
        let lists = try await listsToVoteOn(listID: listID)
        guard let list = lists.first else { throw listID == nil ? SiriError.noListToVoteOn : .nobodyToVoteWith }
        guard lists.count == 1 else { return .ask(among: lists) }
        let open = place == nil ? nil : try await placeOfOpenVote(on: list)
        guard watchlist.account == account else { throw SiriError.serverTrouble }
        votes.vote(on: list)?.placeAsked = open == nil ? place : nil
        navigator.openVote(on: list)
        guard let place else { return .opened(list, spoken: "Here’s Pick for Tonight for \(list.spokenName).") }
        if let open, open != place {
            return .opened(list, spoken: "There’s already a vote on \(list.spokenName), and it’s for "
                + (open == .home ? "watching at home." : "going to a theater."))
        }
        return .opened(list, spoken: "Here’s Pick for Tonight for \(list.spokenName), "
            + (place == .home ? "at home." : "at a theater."))
    }

    /// Of the vote its screen is going to show. Nil without one, or when every movie in it ran out.
    private func placeOfOpenVote(on list: WatchlistSummary) async throws -> PlaceToWatch? {
        var vote = try await read([list], isNamed: true) { [apiClient] in try await apiClient.fetchVote(on: $0.id) }.first
        vote?.leaveOutStarted(at: now())
        var onePhone = self.onePhone(on: list)
        onePhone?.leaveOutStarted(at: now())
        // As on the screen, one still going around on this phone comes before any other.
        if let onePhone, vote == nil || !onePhone.isFinished {
            return onePhone.movies.isEmpty ? nil : PlaceToWatch(onePhone.area)
        }
        return vote.flatMap { $0.hasRunOut ? nil : PlaceToWatch($0.area) }
    }

    private func onePhone(on list: WatchlistSummary) -> OnePhoneVote? {
        votes.vote(on: list)?.onePhone.flatMap { $0.isOver(at: now()) ? nil : $0 }
    }

    /// The shared lists with someone else on them, or only the one asked for.
    func listsToVoteOn(listID: String? = nil) async throws -> [WatchlistSummary] {
        try await read(sharedLists(listID: listID), isNamed: listID != nil) { [apiClient] list in
            try await apiClient.fetchVotePeople(on: list.id).count > 1 ? list : nil
        }
    }

    // MARK: - What was picked

    /// Nothing changes, so this never asks which list. Without one, it covers every
    /// shared list that has something for tonight.
    func whatWasPicked(listID: String? = nil) async throws -> SiriAnswer {
        let account = watchlist.account
        let lists = try await sharedLists(listID: listID)
        guard !lists.isEmpty else { throw SiriError.noListToVoteOn }
        let found = try await read(lists, isNamed: listID != nil) { [self] list in
            async let pick = apiClient.fetchPick(on: list.id)
            async let vote = apiClient.fetchVote(on: list.id)
            let read = (pick: try await pick, vote: try await vote)
            return Self.tonight(on: list, pick: read.pick, vote: read.vote, onePhone: onePhone(on: list), at: now())
        }
        guard watchlist.account == account else { throw SiriError.serverTrouble }

        let told = found.prefix(Self.listLimit)
        var spoken = told.map(\.spoken)
        if spoken.isEmpty {
            spoken = [lists.count == 1
                ? "Nothing is picked for tonight on \(lists[0].spokenName) yet."
                : "Nothing is picked for tonight on your shared MovieCal lists yet."]
        }
        let more = found.count - told.count
        if more > 0 { spoken.append("There’s something for tonight on \(more) more \(more == 1 ? "list" : "lists").") }
        return SiriAnswer(
            spoken: spoken.joined(separator: " "), heading: "For tonight",
            lines: told.compactMap(\.line), putsDetailsBelow: true,
            credits: told.flatMap(\.credits).reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
        )
    }

    /// Nil when nobody has picked or voted.
    private static func tonight(
        on list: WatchlistSummary, pick: VotePick?, vote: Vote?, onePhone: OnePhoneVote?, at now: Date
    ) -> Tonight? {
        // As on the vote's own screen, a movie is out once its last showing has started.
        var (vote, onePhone) = (vote, onePhone)
        vote?.leaveOutStarted(at: now)
        onePhone?.leaveOutStarted(at: now)
        let hasRunOut = vote?.hasRunOut ?? (onePhone?.movies.isEmpty == true)
        let open = vote.flatMap { $0.result == nil && !hasRunOut ? $0 : nil }
        if let pick {
            let again = open.map { " The vote is open again, and \(stillToAnswer($0))" } ?? ""
            let title = pick.movie.title
            if pickHasRunOut(pick, vote: vote, onePhone: onePhone) {
                return Tonight(
                    spoken: "\(title) was picked on \(list.spokenName) to see at a theater, "
                        + "but it has no more showings tonight.\(again)"
                )
            }
            let whereabouts = Self.whereabouts(of: pick, vote: vote, onePhone: onePhone)
            return Tonight(
                spoken: "Tonight’s pick on \(list.spokenName) is \(title)"
                    + (whereabouts.map { ", \($0.text)." } ?? ".") + (whereabouts?.next ?? "") + again,
                line: line(title, "Tonight’s pick · \(list.name)", whereabouts),
                credits: whereabouts?.credits ?? []
            )
        }
        if hasRunOut {
            return Tonight(
                spoken: "The last showing of every movie in the vote on \(list.spokenName) has started. "
                    + "You can start another vote in the app."
            )
        }
        if let open { return Tonight(spoken: "The vote on \(list.spokenName) is open, and \(stillToAnswer(open))") }
        if vote == nil, let onePhone, !onePhone.isFinished {
            return Tonight(spoken: "You’re still voting on this phone for \(list.spokenName).")
        }
        guard let result = vote?.result ?? onePhone?.result else { return nil }
        let movies = vote?.movies ?? onePhone?.movies ?? []
        let best = result.suitable.lazy.compactMap { total in movies.first { $0.id == total.tmdbId } }.first
        guard let best else {
            return Tonight(
                spoken: "Everyone has voted on \(list.spokenName), but nothing suits everyone. You can try more movies in the app."
            )
        }
        let whereabouts = Whereabouts(
            best, in: vote?.area ?? onePhone?.area ?? .home, credits: vote?.credits ?? onePhone?.credits ?? []
        )
        return Tonight(
            spoken: "Everyone has voted on \(list.spokenName). The best match \(whereabouts.text) is "
                + "\(best.movie.title), but nobody has picked it yet.\(whereabouts.next ?? "")",
            line: line(best.movie.title, "Best match · \(list.name)", whereabouts),
            credits: whereabouts.credits
        )
    }

    private static func line(_ title: String, _ detail: String, _ whereabouts: Whereabouts?) -> SiriAnswer.Line {
        .init(title: title, details: [detail, whereabouts?.nextOnCard].compactMap { $0 })
    }

    /// Whether the pick was in the vote for a theater, and left it because its last showing started.
    private static func pickHasRunOut(_ pick: VotePick, vote: Vote?, onePhone: OnePhoneVote?) -> Bool {
        let id = pick.movie.tmdbId
        if let vote {
            // The server doesn't say which movies ran out, only how many.
            return vote.youAreInIt && vote.area != .home && (vote.ranOut ?? 0) > 0 && !vote.movies.contains { $0.id == id }
        }
        guard let onePhone, onePhone.area != .home else { return false }
        return onePhone.offered.contains(id) && !onePhone.movies.contains { $0.id == id }
    }

    /// A pick doesn't say what it's for, so this goes by the vote it came from. Nil when
    /// that isn't known, as once the vote has ended.
    private static func whereabouts(of pick: VotePick, vote: Vote?, onePhone: OnePhoneVote?) -> Whereabouts? {
        func offered(_ movies: [OfferedMovie]) -> OfferedMovie? { movies.first { $0.id == pick.movie.tmdbId } }
        if let vote {
            let movie = offered(vote.movies)
            // Starting a vote ends the last pick. Someone who wasn't asked gets no movies.
            guard movie != nil || !vote.youAreInIt else { return nil }
            return Whereabouts(movie, in: vote.area, credits: vote.credits ?? [])
        }
        guard let onePhone, onePhone.isFinished, let movie = offered(onePhone.movies) else { return nil }
        return Whereabouts(movie, in: onePhone.area, credits: onePhone.credits)
    }

    /// Ends a sentence. How many, never who.
    private static func stillToAnswer(_ vote: Vote) -> String {
        let count = vote.unfinished.count
        guard vote.youAreInIt else {
            // Only those who were asked see the result.
            let left = count == 0 ? "everyone has answered" : people(count)
            return "\(left). You weren’t asked this time."
        }
        guard !vote.hasFinished else { return "\(people(count))." }
        return count == 1 ? "only you still have to answer." : "\(people(count)), including you."
    }

    private static func people(_ count: Int) -> String {
        count == 1 ? "1 person still has to answer" : "\(count) people still have to answer"
    }

    // MARK: - Reading

    /// Voting is for shared lists only.
    private func sharedLists(listID: String?) async throws -> [WatchlistSummary] {
        try watchlist.requireSignedIn()
        let lists: [WatchlistSummary]
        do {
            lists = try await apiClient.fetchWatchlists()
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
        guard let listID else { return lists.filter { $0.kind == .shared } }
        guard let list = lists.first(where: { $0.id == listID }) else { throw SiriError.listUnavailable }
        guard list.kind == .shared else { throw SiriError.voteNeedsSharedList }
        return [list]
    }

    /// Reads all the lists at once and keeps their order. One that is lost
    /// meanwhile is left out, unless the person named it.
    private func read<Found>(
        _ lists: [WatchlistSummary], isNamed: Bool, _ find: @escaping @MainActor (WatchlistSummary) async throws -> Found?
    ) async throws -> [Found] {
        do {
            return try await withThrowingTaskGroup(of: (Int, Found?).self) { group in
                for (index, list) in lists.enumerated() {
                    group.addTask { @MainActor in
                        do {
                            return (index, try await find(list))
                        } catch VoteRefusal.listNotFound where !isNamed {
                            return (index, nil)
                        }
                    }
                }
                var found: [Int: Found] = [:]
                for try await (index, one) in group { found[index] = one }
                return lists.indices.compactMap { found[$0] }
            }
        } catch VoteRefusal.listNotFound {
            throw SiriError.listUnavailable
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }
}
