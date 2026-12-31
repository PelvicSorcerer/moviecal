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
        case opened(WatchlistSummary)
        /// Several lists can vote, and nothing opened.
        case ask(among: [WatchlistSummary])
    }

    private struct Tonight {
        let spoken: String
        /// Only for a movie that is picked, or the best match.
        var line: SiriAnswer.Line?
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

    /// Goes to the vote's screen, which shows "Who's watching?" when none is open.
    func openVote(listID: String? = nil) async throws -> Opening {
        let account = watchlist.account
        let lists = try await listsToVoteOn(listID: listID)
        guard let list = lists.first else { throw listID == nil ? SiriError.noListToVoteOn : .nobodyToVoteWith }
        guard lists.count == 1 else { return .ask(among: lists) }
        guard watchlist.account == account else { throw SiriError.serverTrouble }
        navigator.openVote(on: list)
        return .opened(list)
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
        let found = try await read(lists, isNamed: listID != nil) { [apiClient, votes, now] list in
            async let pick = apiClient.fetchPick(on: list.id)
            async let vote = apiClient.fetchVote(on: list.id)
            let read = (pick: try await pick, vote: try await vote)
            let onePhone = votes.vote(on: list)?.onePhone
            return Self.tonight(
                on: list, pick: read.pick, vote: read.vote,
                onePhone: onePhone?.isOver(at: now()) == false ? onePhone : nil, at: now()
            )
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
            lines: told.compactMap(\.line), putsDetailsBelow: true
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
            return Tonight(
                spoken: "Tonight’s pick on \(list.spokenName) is \(pick.movie.title).\(again)",
                line: .init(title: pick.movie.title, detail: "Tonight’s pick · \(list.name)")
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
        guard let title = best?.movie.title else {
            return Tonight(
                spoken: "Everyone has voted on \(list.spokenName), but nothing suits everyone. You can try more movies in the app."
            )
        }
        return Tonight(
            spoken: "Everyone has voted on \(list.spokenName). The best match is \(title), but nobody has picked it yet.",
            line: .init(title: title, detail: "Best match · \(list.name)")
        )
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
