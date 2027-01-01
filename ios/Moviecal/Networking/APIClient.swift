import CoreLocation
import Foundation

/// Typed client over the `/api/v1` surface documented in
/// `docs/api/v1-contract.md`. Every request carries a bearer token obtained
/// from `tokenProvider`; the client never reads or sends cookies and never
/// logs the token or a response containing it.
public final class APIClient {
    private let environment: APIEnvironment
    private let tokenProvider: AuthTokenProviding
    private let session: URLSession
    /// Has no cache, for replies that must never be saved on the phone.
    private let uncachedSession: URLSession
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder
    /// Called after a request that changed the person's lists or what is on them.
    var onListsChanged: (() -> Void)?

    public init(
        environment: APIEnvironment,
        tokenProvider: AuthTokenProviding,
        session: URLSession = .shared
    ) {
        self.environment = environment
        self.tokenProvider = tokenProvider
        self.session = session
        let uncached = session.configuration
        uncached.urlCache = nil
        self.uncachedSession = URLSession(configuration: uncached)
        self.decoder = JSONDecoder()
        self.encoder = JSONEncoder()
    }

    deinit {
        uncachedSession.finishTasksAndInvalidate()
    }

    // MARK: - Watchlist

    public func fetchWatchlist() async throws -> [WatchlistItem] {
        let request = try await makeRequest(path: "/api/v1/watchlist", method: "GET")
        let body: WatchlistListResponseBody = try await send(request)
        return body.items
    }

    public func addWatchlistItem(tmdbId: Int) async throws -> WatchlistItem {
        var request = try await makeRequest(path: "/api/v1/watchlist", method: "POST")
        request.httpBody = try encoder.encode(AddWatchlistItemRequestBody(tmdbId: tmdbId))
        let body: WatchlistItemResponseBody = try await send(request)
        return body.item
    }

    public func removeWatchlistItem(watchlistItemId: String) async throws {
        var request = try await makeRequest(path: "/api/v1/watchlist", method: "DELETE")
        request.httpBody = try encoder.encode(RemoveWatchlistItemRequestBody(watchlistItemId: watchlistItemId))
        try await sendExpectingNoContent(request)
    }

    // MARK: - Personal and shared lists

    private static let maxListPages = 20

    /// Where the website behind this API lives, for its public pages.
    var websiteURL: URL { environment.baseURL }

    /// Every list the caller may read, following `nextCursor` to the end.
    public func fetchWatchlists() async throws -> [WatchlistSummary] {
        var lists: [WatchlistSummary] = []
        var cursor: String?
        for _ in 0..<Self.maxListPages {
            let request = try await makeRequest(
                path: "/api/v1/watchlists",
                method: "GET",
                queryItems: cursor.map { [URLQueryItem(name: "cursor", value: $0)] }
            )
            let body: WatchlistsResponseBody = try await send(request)
            lists.append(contentsOf: body.watchlists)
            guard let next = body.page.nextCursor else { return lists }
            cursor = next
        }
        return lists
    }

    /// The counts and coming releases of every list the caller may read, by
    /// list id.
    func fetchWatchlistOverviews() async throws -> [String: WatchlistOverview] {
        let request = try await makeRequest(path: "/api/v1/watchlists/summaries", method: "GET")
        let body: WatchlistOverviewsResponseBody = try await send(request)
        return body.summaries
    }

    /// One list and all of its items. A `404` means the list is gone or the
    /// caller lost access; callers should treat it as such.
    public func fetchWatchlistDetail(id: String) async throws -> WatchlistDetail {
        var summary: WatchlistSummary?
        var canChangeOrder = false
        var onlyOwnerCanChangeOrder = false
        var canChangeOwnOrder = false
        var everyonesOrder: EveryonesOrder?
        var items: [WatchlistItem] = []
        var cursor: String?
        var seenCursors: Set<String> = []
        repeat {
            let request = try await makeRequest(
                path: "/api/v1/watchlists/\(id)",
                method: "GET",
                queryItems: cursor.map { [URLQueryItem(name: "cursor", value: $0)] }
            )
            let body: WatchlistDetailResponseBody = try await send(request)
            summary = body.watchlist
            canChangeOrder = body.listOrder?.canChange ?? false
            onlyOwnerCanChangeOrder = body.listOrder?.onlyOwnerCanChange ?? false
            canChangeOwnOrder = body.ownOrder?.canChange ?? false
            everyonesOrder = body.everyonesOrder
            items.append(contentsOf: body.items)
            cursor = body.page.nextCursor
            // A repeated cursor would otherwise page forever.
        } while cursor.map { seenCursors.insert($0).inserted } ?? false
        guard let summary else {
            throw APIClientError.decodingFailed(message: "Missing watchlist.")
        }
        return WatchlistDetail(
            watchlist: summary, items: items, canChangeOrder: canChangeOrder,
            onlyOwnerCanChangeOrder: onlyOwnerCanChangeOrder, canChangeOwnOrder: canChangeOwnOrder, everyonesOrder: everyonesOrder
        )
    }

    /// Which of the caller's lists each movie is on: TMDb ID, then list ID,
    /// then the ID of the item on that list.
    func fetchSavedMovies() async throws -> [Int: [String: String]] {
        let request = try await makeRequest(path: "/api/v1/movies/saved", method: "GET")
        let body: SavedMoviesResponseBody = try await send(request)
        return body.savedMovies.reduce(into: [:]) { saved, entry in
            guard let tmdbId = Int(entry.key) else { return }
            saved[tmdbId] = entry.value
        }
    }

    /// Adds a movie to a list the caller owns or edits. A movie already on it
    /// comes back with its existing item, so retrying is safe.
    func addItem(tmdbId: Int, toWatchlist watchlistId: String) async throws -> WatchlistItem {
        var request = try await makeRequest(path: "/api/v1/watchlists/\(watchlistId)/items", method: "POST")
        request.httpBody = try encoder.encode(AddWatchlistItemRequestBody(tmdbId: tmdbId))
        let body: WatchlistItemResponseBody = try await send(request)
        return body.item
    }

    /// Removes one item from a list the caller owns or edits. A `404` means
    /// the item is already gone, or the list is no longer the caller's.
    func removeItem(_ itemId: String, fromWatchlist watchlistId: String) async throws {
        let request = try await makeRequest(
            path: "/api/v1/watchlists/\(watchlistId)/items/\(itemId)",
            method: "DELETE"
        )
        try await sendExpectingNoContent(request)
    }

    /// Marks an item's movie watched or not watched, for the caller alone.
    /// Read access to the list is enough. Returns when the movie was watched,
    /// or nil once it is not.
    func setWatched(_ watched: Bool, itemId: String, inWatchlist watchlistId: String) async throws -> String? {
        let request = try await makeRequest(
            path: "/api/v1/watchlists/\(watchlistId)/items/\(itemId)/watched",
            method: watched ? "PUT" : "DELETE"
        )
        let body: WatchedResponseBody = try await send(request)
        return body.watchedAt
    }

    /// Changes the list's own order, for everyone on it, or this person's. Safe to repeat. Send one
    /// person's changes one at a time, in order. A `409` means the movie to go
    /// after has no place any more. Throws `onlyOwnerCanChangeOrder` when the
    /// list's owner chose that.
    func changeOrder(
        _ change: ListOrderChange, in order: ListOrderKind = .list, ofWatchlist watchlistId: String
    ) async throws {
        let list = "/api/v1/watchlists/\(watchlistId)"
        let own = order == .own ? "own-" : ""
        var request: URLRequest
        switch change {
        case .place(let itemId, let after, let roughly):
            request = try await makeRequest(path: "\(list)/items/\(itemId)/\(own)place", method: "PUT")
            request.httpBody = try encoder.encode(PlaceRequestBody(afterItemId: after, roughly: roughly))
        case .unplace(let itemId):
            request = try await makeRequest(path: "\(list)/items/\(itemId)/\(own)place", method: "DELETE")
        case .placeLast(let itemIds):
            request = try await makeRequest(path: "\(list)/\(own)order", method: "POST")
            request.httpBody = try encoder.encode(["itemIds": itemIds])
        case .clear:
            request = try await makeRequest(path: "\(list)/\(own)order", method: "DELETE")
        }
        try await sendExpectingNoContent(request)
    }

    /// Chooses who can change a shared list's own order: only its owner, who is the
    /// one person who may choose, or everyone who can edit it. Safe to repeat.
    func setOnlyOwnerCanChangeOrder(_ onlyOwner: Bool, ofWatchlist watchlistId: String) async throws {
        var request = try await makeRequest(path: "/api/v1/watchlists/\(watchlistId)/order", method: "PATCH")
        request.httpBody = try encoder.encode(["onlyOwnerCanChange": onlyOwner])
        // The person waits for this one.
        request.timeoutInterval = 15
        try await sendExpectingNoContent(request)
    }

    /// Creates a shared list owned by the caller. Not idempotent, so callers
    /// must not blindly retry after an unknown outcome; reload the lists first.
    public func createSharedWatchlist(name: String) async throws -> WatchlistSummary {
        var request = try await makeRequest(path: "/api/v1/watchlists", method: "POST")
        request.httpBody = try encoder.encode(WatchlistNameRequestBody(name: name))
        let body: WatchlistSummaryResponseBody = try await send(request)
        return body.watchlist
    }

    /// Renames a shared list (owner or accepted editor). Idempotent. A `404`
    /// means the list is gone or the caller lost access.
    public func renameSharedWatchlist(id: String, name: String) async throws -> WatchlistSummary {
        var request = try await makeRequest(path: "/api/v1/watchlists/\(id)", method: "PATCH")
        request.httpBody = try encoder.encode(WatchlistNameRequestBody(name: name))
        let body: WatchlistSummaryResponseBody = try await send(request)
        return body.watchlist
    }

    /// Permanently deletes a shared list the caller owns, for everyone on it.
    /// A `404` means the list is already gone; a `403` means the caller does
    /// not own it, and nothing was changed.
    func deleteSharedWatchlist(id: String) async throws {
        try await sendExpectingNoContent(makeRequest(path: "/api/v1/watchlists/\(id)", method: "DELETE"))
    }

    // MARK: - Joining a list

    /// What the caller would join. Changes nothing. A `404` covers every link
    /// that can't be used.
    func previewInvite(_ token: InviteToken) async throws -> InvitePreview {
        var request = try await makeRequest(path: "/api/v1/invites/preview", method: "POST")
        request.httpBody = try encoder.encode(["token": token.value])
        return try await send(request)
    }

    /// Joins the caller to the list as an editor. Safe to repeat.
    func acceptInvite(_ token: InviteToken) async throws -> AcceptedInvite {
        var request = try await makeRequest(path: "/api/v1/invites/accept", method: "POST")
        request.httpBody = try encoder.encode(["token": token.value])
        return try await send(request)
    }

    // MARK: - Invite links

    /// Makes the list's one invite link, turning off any earlier one. The
    /// server returns the link only in this reply. Anyone who has it can join
    /// the list, so never log or save it.
    func createInviteLink(watchlistId: String) async throws -> URL {
        let request = try await makeRequest(path: "/api/v1/watchlists/\(watchlistId)/invite", method: "POST")
        let body: InviteLinkResponseBody = try await send(request)
        return body.inviteUrl
    }

    /// Turns the list's invite link off. Succeeds when there was none.
    func revokeInviteLink(watchlistId: String) async throws {
        try await sendExpectingNoContent(
            makeRequest(path: "/api/v1/watchlists/\(watchlistId)/invite", method: "DELETE")
        )
    }

    // MARK: - List members

    /// Everyone on a shared list the caller owns, with their emails. Never
    /// log or save them. A `403` or `404` means the caller doesn't own it.
    func fetchMembers(watchlistId: String) async throws -> [WatchlistMember] {
        let request = try await makeRequest(path: "/api/v1/watchlists/\(watchlistId)/members", method: "GET")
        let body: MembersResponseBody = try await send(request, savingReply: false)
        return body.members
    }

    /// Takes an editor off a shared list the caller owns. A `404` means they
    /// were already gone, or the list is.
    func removeMember(_ membershipId: String, fromWatchlist watchlistId: String) async throws {
        try await sendExpectingNoContent(
            makeRequest(path: "/api/v1/watchlists/\(watchlistId)/members/\(membershipId)", method: "DELETE")
        )
    }

    /// Takes the caller off a shared list they edit. The owner gets a `403`.
    func leaveSharedWatchlist(id: String) async throws {
        try await sendExpectingNoContent(
            makeRequest(path: "/api/v1/watchlists/\(id)/membership", method: "DELETE")
        )
    }

    // MARK: - Friends circles

    // Every reply here has friends' names or a link in it, so none is saved.

    /// The caller's circles, the one they joined first at the top.
    func fetchCircles() async throws -> [FriendCircle] {
        let request = try await makeRequest(path: "/api/v1/friends/circles", method: "GET")
        let body: CirclesResponseBody = try await send(request, savingReply: false)
        return body.circles
    }

    /// Starts a circle with the caller in charge, beside any others. Doing it again
    /// starts another.
    func startCircle(name: String, memberName: String) async throws -> FriendCircle {
        try await sendForCircle(
            path: "/api/v1/friends/circles", method: "POST", body: ["name": name, "memberName": memberName]
        )
    }

    /// Only the person in charge may. Anyone else gets a `403`.
    func renameCircle(_ id: FriendCircle.ID, to name: String) async throws -> FriendCircle {
        try await sendForCircle(path: "/api/v1/friends/circles/\(id)", method: "PATCH", body: ["name": name])
    }

    /// Changes the caller's name in this circle only.
    func changeOwnName(in id: FriendCircle.ID, to name: String) async throws -> FriendCircle {
        try await sendForCircle(path: "/api/v1/friends/circles/\(id)/me", method: "PATCH", body: ["name": name])
    }

    /// Safe to repeat, also when no longer in it.
    func leaveCircle(_ id: FriendCircle.ID) async throws {
        try await sendExpectingNoContent(makeRequest(path: "/api/v1/friends/circles/\(id)/me", method: "DELETE"))
    }

    /// Makes the circle's one link, turning off any earlier one. Never log it.
    func makeInvite(to id: FriendCircle.ID) async throws -> CircleInvite {
        try await send(makeRequest(path: "/api/v1/friends/circles/\(id)/invite", method: "POST"), savingReply: false)
    }

    /// What the caller would join. Changes nothing. A `404` covers every link
    /// that can't be used.
    func previewCircleInvite(_ token: InviteToken) async throws -> CirclePreview {
        var request = try await makeRequest(path: "/api/v1/friends/preview", method: "POST")
        request.httpBody = try encoder.encode(["token": token.value])
        return try await send(request, savingReply: false)
    }

    /// Joins beside any other circles. Safe to repeat.
    func joinCircle(_ token: InviteToken, memberName: String) async throws -> FriendCircle {
        try await sendForCircle(
            path: "/api/v1/friends/circles/join", method: "POST", body: ["token": token.value, "memberName": memberName]
        )
    }

    /// Takes someone out and replaces the link. Returns the new link, or nil
    /// when there was none to replace.
    func remove(memberId: String, from id: FriendCircle.ID) async throws -> CircleInvite? {
        let request = try await makeRequest(path: "/api/v1/friends/circles/\(id)/members/\(memberId)", method: "DELETE")
        let body: RemovedFriendResponseBody = try await send(request, savingReply: false)
        return body.invite
    }

    /// The movies the caller and someone in any of their circles both want to see,
    /// each once. Empty when they are in no circle.
    func fetchMoviesInCommon() async throws -> [MovieInCommon] {
        let request = try await makeRequest(path: "/api/v1/friends/movies-by-circle", method: "GET")
        let body: MoviesInCommonResponseBody = try await send(request, savingReply: false)
        return body.movies
    }

    /// The caller's shared lists, by name, with what counts in this circle. Someone
    /// who isn't in it gets a `403`.
    func fetchCountableLists(in id: FriendCircle.ID) async throws -> [CountableList] {
        let request = try await makeRequest(path: "/api/v1/friends/circles/\(id)/lists", method: "GET")
        let body: CountableListsResponseBody = try await send(request, savingReply: false)
        return body.lists
    }

    /// For this circle only. Safe to repeat. Throws `ListChoiceUnconfirmed` when the
    /// server may or may not have saved it.
    func setListCounts(_ counts: Bool, for id: CountableList.ID, in circle: FriendCircle.ID) async throws {
        var request = try await makeRequest(path: "/api/v1/friends/circles/\(circle)/lists/\(id)", method: "PUT")
        request.httpBody = try encoder.encode(["counts": counts])
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch let error as URLError where Self.neverSent.contains(error.code) {
            throw APIClientError.transportFailed(message: error.localizedDescription)
        } catch {
            throw ListChoiceUnconfirmed()
        }
        // 503 is the server's own word that nothing changed.
        if let status = (response as? HTTPURLResponse)?.statusCode, status >= 500, status != 503 {
            throw ListChoiceUnconfirmed()
        }
        try validate(response: response, data: data)
    }

    // MARK: - Movie plans

    /// The caller's current plans, the one coming up first at the top.
    func fetchPlans() async throws -> [MoviePlan] {
        let body: PlansResponseBody = try await send(
            makeRequest(path: "/api/v1/friends/plans", method: "GET"), savingReply: false
        )
        return body.plans
    }

    func fetchPlan(id: String) async throws -> MoviePlan {
        let request = try await makeRequest(path: "/api/v1/friends/plans/\(id)", method: "GET")
        let body: PlanResponseBody = try await send(request, savingReply: false)
        return body.plan
    }

    /// Safe to repeat with the same id.
    @discardableResult
    func startPlan(_ plan: NewPlanRequest) async throws -> MoviePlan {
        var request = try await makeRequest(path: "/api/v1/friends/plans", method: "POST")
        request.httpBody = try encoder.encode(plan)
        let body: PlanResponseBody = try await send(request, savingReply: false)
        return body.plan
    }

    /// Offers more times, also after one is picked. Safe to repeat.
    func addPlanTimes(id: String, _ times: [NewPlanTime], timeZone: String) async throws -> MoviePlan {
        var request = try await makeRequest(path: "/api/v1/friends/plans/\(id)/times", method: "POST")
        request.httpBody = try encoder.encode(PlanTimesRequestBody(timeZone: timeZone, times: times))
        let body: PlanResponseBody = try await send(request, savingReply: false)
        return body.plan
    }

    /// Replaces the caller's whole answer. Only before a time is picked.
    func answerPlan(id: String, _ answer: PlanAnswer) async throws -> MoviePlan {
        try await changePlan(id, "answer", answer)
    }

    /// Picks or changes the time. Only for who manages the plan.
    func pickPlanTime(planId: String, timeId: String) async throws -> MoviePlan {
        try await changePlan(planId, "pick", ["timeId": timeId])
    }

    /// Joins or drops out. `timeId` is the picked time the person saw.
    func setGoing(_ going: Bool, planId: String, timeId: String) async throws -> MoviePlan {
        try await changePlan(planId, "going", PlanGoingRequestBody(timeId: timeId, going: going))
    }

    /// Cancels the plan for everyone. Only for who manages it.
    func cancelPlan(id: String) async throws {
        try await sendExpectingNoContent(makeRequest(path: "/api/v1/friends/plans/\(id)", method: "DELETE"))
    }

    private func changePlan(_ id: String, _ part: String, _ body: some Encodable) async throws -> MoviePlan {
        var request = try await makeRequest(path: "/api/v1/friends/plans/\(id)/\(part)", method: "PUT")
        request.httpBody = try encoder.encode(body)
        let reply: PlanResponseBody = try await send(request, savingReply: false)
        return reply.plan
    }

    private func sendForCircle(
        path: String, method: String, body: [String: String]
    ) async throws -> FriendCircle {
        var request = try await makeRequest(path: path, method: method)
        request.httpBody = try encoder.encode(body)
        let reply: CircleResponseBody = try await send(request, savingReply: false)
        return reply.circle
    }

    // MARK: - Tonight's vote

    // Every reply here has people's names or answers in it, so none is saved.

    /// Everyone who can be asked to a vote on a shared list.
    func fetchVotePeople(on listId: String) async throws -> [VotePerson] {
        let body: VotePeopleResponseBody = try await sendForVote("GET", listId, "people")
        return body.people
    }

    /// Sets the caller's own name on this list, which the others see.
    func setVoteName(_ name: String, on listId: String) async throws -> [VotePerson] {
        let body: VotePeopleResponseBody = try await sendForVote("PUT", listId, "people/me", ["name": name])
        return body.people
    }

    /// Nil when none is open.
    func fetchVote(on listId: String) async throws -> Vote? {
        let body: VoteResponseBody = try await sendForVote("GET", listId, "vote")
        return body.vote
    }

    /// Looking up a whole evening at every theater nearby can take a minute.
    private static let theaterSearchTimeout: TimeInterval = 90

    /// Starts a vote, or returns the one that was open already, wherever that is for.
    func startVote(
        with memberIds: [String], for area: VoteArea = .home, on listId: String
    ) async throws -> (started: Bool, vote: Vote) {
        let body: StartedVoteResponseBody = try await sendForVote(
            "POST", listId, "vote", NewVoteRequestBody(memberIds: memberIds, area: area),
            timeout: Self.theaterSearchTimeout
        )
        return (body.started, body.vote)
    }

    /// Send one person's answers one request after another, never two at once.
    func saveAnswers(_ answers: [Int: VoteAnswer], in voteId: Vote.ID, on listId: String) async throws -> Vote? {
        let named = Dictionary(uniqueKeysWithValues: answers.map { (String($0.key), $0.value) })
        let body: VoteResponseBody = try await sendForVote("PUT", listId, "vote/\(voteId)/answers", ["answers": named])
        return body.vote
    }

    func finishVote(_ voteId: Vote.ID, on listId: String) async throws -> Vote? {
        let body: VoteResponseBody = try await sendForVote("PUT", listId, "vote/\(voteId)/finish")
        return body.vote
    }

    /// Offers more movies once everyone has finished, and otherwise changes nothing.
    func addMoreMovies(to voteId: Vote.ID, on listId: String) async throws -> Vote? {
        let body: VoteResponseBody = try await sendForVote(
            "POST", listId, "vote/\(voteId)/more", timeout: Self.theaterSearchTimeout
        )
        return body.vote
    }

    /// Ends the vote for everyone and deletes the answers.
    func endVote(_ voteId: Vote.ID, on listId: String) async throws {
        try await sendExpectingNoContent(
            makeRequest(path: "/api/v1/watchlists/\(listId)/vote/\(voteId)", method: "DELETE")
        )
    }

    /// The next movies for people who pass one phone around. `offered` has the ones shown so far.
    func fetchMoviesForOnePhone(
        with memberIds: [String], for area: VoteArea = .home, offered: [Int], on listId: String
    ) async throws -> (movies: [OfferedMovie], credits: [ShowtimesSource.Credit]) {
        let body: OnePhoneVoteResponseBody = try await sendForVote(
            "POST", listId, "one-phone-vote", NewVoteRequestBody(memberIds: memberIds, offered: offered, area: area),
            timeout: Self.theaterSearchTimeout
        )
        return (body.movies, body.credits ?? [])
    }

    /// What people on the list are watching tonight.
    func fetchPick(on listId: String) async throws -> VotePick? {
        let body: PickResponseBody = try await sendForVote("GET", listId, "pick")
        return body.pick
    }

    func setPick(_ tmdbId: Int, on listId: String) async throws -> VotePick? {
        let body: PickResponseBody = try await sendForVote("PUT", listId, "pick", ["tmdbId": tmdbId])
        return body.pick
    }

    private func sendForVote<Reply: Decodable>(
        _ method: String, _ listId: String, _ part: String, _ body: (some Encodable)? = String?.none,
        timeout: TimeInterval? = nil
    ) async throws -> Reply {
        var request = try await makeRequest(path: "/api/v1/watchlists/\(listId)/\(part)", method: method)
        if let body { request.httpBody = try encoder.encode(body) }
        if let timeout { request.timeoutInterval = timeout }
        return try await send(request, savingReply: false)
    }

    private static func isAboutVote(_ path: String) -> Bool {
        path.contains(/\/watchlists\/[^\/]+\/(people|vote|one-phone-vote|pick)(\/|$)/)
    }

    // MARK: - Movie search

    public func searchMovies(query: String) async throws -> [MovieSearchResult] {
        let request = try await makeRequest(
            path: "/api/v1/movies/search",
            method: "GET",
            queryItems: [URLQueryItem(name: "q", value: query)]
        )
        let body: MovieSearchResponseBody = try await send(request)
        return body.results
    }

    /// One movie's details, the caller's lists that have it, their mark, and the
    /// friends who want to see it. Not saved, because of the friends' names.
    func fetchMovieDetails(tmdbId: Int) async throws -> MovieDetailsResponse {
        try await send(makeRequest(path: "/api/v1/movies/\(tmdbId)", method: "GET"), savingReply: false)
    }

    // MARK: - Showtimes

    /// When a movie plays near a ZIP code on one day (`yyyy-MM-dd`). One of the
    /// sources has a small weekly limit, so ask only for what's on screen.
    func fetchShowtimes(tmdbId: Int, zip: String, date: String) async throws -> ShowtimesResponse {
        let request = try await makeRequest(
            path: "/api/v1/showtimes",
            method: "GET",
            queryItems: [
                URLQueryItem(name: "tmdb_id", value: String(tmdbId)),
                URLQueryItem(name: "zip", value: zip),
                URLQueryItem(name: "date", value: date),
            ]
        )
        // Not saved, because the address holds the ZIP code.
        return try await send(request, savingReply: false)
    }

    // MARK: - Home ZIP code

    /// The ZIP code the caller saved as home, or nil.
    func fetchHomeZip() async throws -> String? {
        var request = try await makeRequest(path: "/api/v1/home-zip", method: "GET")
        // Showtimes wait for it, and can do without.
        request.timeoutInterval = 10
        let body: HomeZipResponseBody = try await send(request, savingReply: false)
        return body.zip
    }

    /// Only for a ZIP code the person chose to save. Throws `unexpectedStatus` with
    /// the code 422, and words to show, for one the server doesn't know.
    func saveHomeZip(_ zip: String) async throws -> String? {
        var request = try await makeRequest(path: "/api/v1/home-zip", method: "PUT")
        request.httpBody = try encoder.encode(["zip": zip])
        let body: HomeZipResponseBody = try await send(request, savingReply: false)
        return body.zip
    }

    func removeHomeZip() async throws {
        try await sendExpectingNoContent(makeRequest(path: "/api/v1/home-zip", method: "DELETE"))
    }

    /// The ZIP code closest to a place, which is sent only to about a kilometer and
    /// never in the address. Throws like `saveHomeZip` when there is none nearby.
    func fetchNearestZip(to place: CLLocationCoordinate2D) async throws -> String {
        var request = try await makeRequest(path: "/api/v1/nearest-zip", method: "POST")
        func rounded(_ degrees: Double) -> Double { (degrees * 100).rounded() / 100 }
        request.httpBody = try encoder.encode([
            "latitude": rounded(place.latitude), "longitude": rounded(place.longitude),
        ])
        let body: NearestZipResponseBody = try await send(request, savingReply: false)
        return body.zip
    }

    // MARK: - Best seats

    // Private notes, so no reply is saved.

    /// All of the caller's notes, by theater.
    func fetchSeatNotes() async throws -> [TheaterSeatNotes] {
        var request = try await makeRequest(path: "/api/v1/seat-notes", method: "GET")
        request.timeoutInterval = 15
        let body: SeatNotesResponseBody = try await send(request, savingReply: false)
        return body.theaters
    }

    /// Throws `unexpectedStatus` with the code 409, and words to show, when there is a
    /// note for that auditorium already, or too many notes.
    func addSeatNote(_ draft: SeatNoteDraft, theaterId: String, theaterName: String) async throws -> SeatNote {
        let theater = ["theaterId": theaterId, "theaterName": theaterName]
        return try await sendSeatNote(path: "/api/v1/seat-notes", method: "POST", body: draft.fields.merging(theater) { $1 })
    }

    func changeSeatNote(_ id: SeatNote.ID, to draft: SeatNoteDraft) async throws -> SeatNote {
        try await sendSeatNote(path: "/api/v1/seat-notes/\(id)", method: "PUT", body: draft.fields)
    }

    /// Succeeds when it was already gone.
    func deleteSeatNote(_ id: SeatNote.ID) async throws {
        try await sendExpectingNoContent(makeRequest(path: "/api/v1/seat-notes/\(id)", method: "DELETE"))
    }

    private func sendSeatNote(path: String, method: String, body: [String: String]) async throws -> SeatNote {
        var request = try await makeRequest(path: path, method: method)
        request.httpBody = try encoder.encode(body)
        let reply: SeatNoteResponseBody = try await send(request, savingReply: false)
        return reply.note
    }

    // MARK: - List import

    /// The server's limit on `line`.
    private static let maxImportLineLength = 500

    /// Suggestions for one line of a pasted movie list. The line goes as typed;
    /// the server reads it.
    func matchMovie(line: String) async throws -> ImportMatch {
        let request = try await makeRequest(
            path: "/api/v1/movies/match",
            method: "GET",
            queryItems: [URLQueryItem(name: "line", value: String(line.prefix(Self.maxImportLineLength)))]
        )
        return try await send(request.encodingPlusInQuery())
    }

    /// Adds a movie to one list the caller owns or edits. False means the
    /// movie was already on it.
    func importItem(tmdbId: Int, toWatchlist watchlistId: String) async throws -> Bool {
        var request = try await makeRequest(path: "/api/v1/watchlists/\(watchlistId)/items", method: "POST")
        request.httpBody = try encoder.encode(AddWatchlistItemRequestBody(tmdbId: tmdbId))
        let body: AddedItemResponseBody = try await send(request)
        return body.created
    }

    // MARK: - Calendar token

    public func fetchCalendarSubscriptionURL() async throws -> URL {
        let request = try await makeRequest(path: "/api/v1/calendar-token", method: "GET")
        let body: CalendarSubscriptionResponse = try await send(request)
        return body.subscriptionUrl
    }

    public func rotateCalendarSubscriptionURL() async throws -> URL {
        let request = try await makeRequest(path: "/api/v1/calendar-token", method: "POST")
        let body: CalendarSubscriptionResponse = try await send(request)
        return body.subscriptionUrl
    }

    // MARK: - New account

    /// Whether nobody has chosen to keep the caller's account yet.
    func isNewAccount() async throws -> Bool {
        let request = try await makeRequest(path: "/api/v1/new-account", method: "GET")
        let body: NewAccountResponseBody = try await send(request)
        return body.isNew
    }

    func keepNewAccount() async throws {
        try await sendExpectingNoContent(makeRequest(path: "/api/v1/new-account", method: "POST"))
    }

    /// Removes the unused account `accessToken` belongs to, so its Apple
    /// sign-in can be connected to the caller's account.
    func discardNewAccount(accessToken: String) async throws {
        var request = try await makeRequest(path: "/api/v1/new-account", method: "DELETE")
        request.httpBody = try encoder.encode(["newAccountToken": accessToken])
        try await sendExpectingNoContent(request)
    }

    // MARK: - Notifications

    /// This phone gets the caller's notifications, and nobody else's. Safe to
    /// repeat. `token` is Apple's, in hexadecimal; never log or save it.
    func registerPushDevice(token: String) async throws {
        try await sendPushDevice("PUT", token)
    }

    /// The phone no longer gets them. Changes nothing if it is someone else's.
    func forgetPushDevice(token: String) async throws {
        try await sendPushDevice("DELETE", token)
    }

    private func sendPushDevice(_ method: String, _ token: String) async throws {
        var request = try await makeRequest(path: "/api/v1/push-device", method: method)
        request.httpBody = try encoder.encode(["token": token])
        // Later changes wait for this one.
        request.timeoutInterval = 15
        try await sendExpectingNoContent(request)
    }

    // MARK: - Deleting the account

    /// What deleting the caller's account would do. Changes nothing.
    func fetchAccountDeletionPreview() async throws -> AccountDeletionPreview {
        try await send(makeRequest(path: "/api/v1/account", method: "GET"))
    }

    /// The connection failed before anything could be sent.
    private static let neverSent: Set<URLError.Code> = [
        .notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff,
        .cannotFindHost, .dnsLookupFailed, .cannotConnectToHost,
    ]

    /// Permanently deletes the caller's account. `appleAuthorizationCode` is the
    /// one-time code from Apple's sheet; never log or save it. Throws
    /// `AccountDeletionUnconfirmed` when the account may or may not be gone.
    func deleteAccount(appleAuthorizationCode: String?) async throws -> AppleAccess {
        var request = try await makeRequest(path: "/api/v1/account", method: "DELETE")
        if let appleAuthorizationCode {
            request.httpBody = try encoder.encode(["appleAuthorizationCode": appleAuthorizationCode])
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch let error as URLError where Self.neverSent.contains(error.code) {
            throw APIClientError.transportFailed(message: error.localizedDescription)
        } catch {
            throw AccountDeletionUnconfirmed()
        }

        // Such as a gateway that stopped waiting for the server.
        if let status = (response as? HTTPURLResponse)?.statusCode, status > 500 {
            throw AccountDeletionUnconfirmed()
        }
        try validate(response: response, data: data)

        guard let body = try? decoder.decode(DeletedAccountResponseBody.self, from: data) else {
            throw AccountDeletionUnconfirmed()
        }
        return body.appleAccess
    }

    // MARK: - Request building

    private func makeRequest(
        path: String,
        method: String,
        queryItems: [URLQueryItem]? = nil
    ) async throws -> URLRequest {
        guard var components = URLComponents(
            url: environment.baseURL.appendingPathComponent(path),
            resolvingAgainstBaseURL: false
        ) else {
            throw APIClientError.invalidRequest(message: "Unable to build request URL for \(path).")
        }
        components.queryItems = queryItems

        guard let url = components.url else {
            throw APIClientError.invalidRequest(message: "Unable to build request URL for \(path).")
        }

        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        let token = try await tokenProvider.currentAccessToken()
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

        if ["POST", "PUT", "PATCH", "DELETE"].contains(method) {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }

        return request
    }

    // MARK: - Sending

    private func send<T: Decodable>(_ request: URLRequest, savingReply: Bool = true) async throws -> T {
        let (data, response) = try await performRequest(request, on: savingReply ? session : uncachedSession)
        try validate(response: response, data: data)
        do {
            return try decoder.decode(T.self, from: data)
        } catch {
            throw APIClientError.decodingFailed(message: String(describing: error))
        }
    }

    private func sendExpectingNoContent(_ request: URLRequest) async throws {
        let (data, response) = try await performRequest(request, on: session)
        try validate(response: response, data: data)
    }

    private func performRequest(_ request: URLRequest, on session: URLSession) async throws -> (Data, URLResponse) {
        do {
            let reply = try await session.data(for: request)
            if Self.changesLists(request, reply.1) { onListsChanged?() }
            return reply
        } catch {
            throw APIClientError.transportFailed(message: error.localizedDescription)
        }
    }

    /// Marking a movie watched, making an invite link, changing an order of a list and
    /// voting change neither.
    static func changesLists(_ request: URLRequest, _ response: URLResponse) -> Bool {
        guard let path = request.url?.path, request.httpMethod != "GET",
              let status = (response as? HTTPURLResponse)?.statusCode, 200..<300 ~= status
        else { return false }
        let others = ["/watched", "/invite", "/place", "/order", "/own-place", "/own-order"]
        if others.contains(where: path.hasSuffix) { return false }
        if path.contains("/members/") || isAboutVote(path) { return false }
        return path.contains("/v1/watchlist") || path.hasSuffix("/invites/accept")
    }

    private func validate(response: URLResponse, data: Data) throws {
        guard let httpResponse = response as? HTTPURLResponse else {
            throw APIClientError.transportFailed(message: "Received a non-HTTP response.")
        }

        switch httpResponse.statusCode {
        case 200, 201, 204:
            return
        case 401:
            throw APIClientError.authenticationExpired
        default:
            let body = try? decoder.decode(APIErrorBody.self, from: data)
            if let refusal = body?.code.flatMap(CircleRefusal.init) { throw refusal }
            if response.url?.path.contains("/friends/plans") == true,
               let refusal = body?.code.flatMap(PlanRefusal.init) { throw refusal }
            if let path = response.url?.path, Self.isAboutVote(path) {
                if let refusal = body?.code.flatMap(VoteRefusal.init) { throw refusal }
                if let reason = body?.code.flatMap(TheaterSearchRefusal.Reason.init) {
                    throw TheaterSearchRefusal(reason: reason, resetsAt: body?.resetsAt)
                }
            }
            if httpResponse.statusCode == 403, body?.code == "only_owner_can_change" {
                throw APIClientError.onlyOwnerCanChangeOrder
            }
            if httpResponse.statusCode == 503, body?.code == "rate_limited" { throw APIClientError.rateLimited }
            throw mapErrorStatus(httpResponse.statusCode, message: body?.error)
        }
    }

    private func mapErrorStatus(_ statusCode: Int, message: String?) -> APIClientError {
        switch statusCode {
        case 400:
            return .invalidRequest(message: message ?? "Invalid request.")
        case 403:
            return .accessDenied(message: message ?? "Access denied.")
        case 404:
            return .notFound(message: message ?? "Not found.")
        case 500:
            return .serverError(message: message ?? "Server error.")
        case 503:
            return .serviceUnavailable(message: message ?? "Service unavailable.")
        default:
            return .unexpectedStatus(code: statusCode, message: message)
        }
    }
}

// MARK: - Request/response envelopes

private struct PlaceRequestBody: Encodable {
    let afterItemId: String?
    let roughly: Bool

    private enum CodingKeys: CodingKey {
        case afterItemId, roughly
    }

    func encode(to encoder: any Encoder) throws {
        var body = encoder.container(keyedBy: CodingKeys.self)
        // The server needs the null that means the top.
        try body.encode(afterItemId, forKey: .afterItemId)
        if roughly { try body.encode(true, forKey: .roughly) }
    }
}

private struct AddWatchlistItemRequestBody: Encodable {
    let tmdbId: Int
}

private struct AddedItemResponseBody: Decodable {
    let created: Bool
}

private struct RemoveWatchlistItemRequestBody: Encodable {
    let watchlistItemId: String
}

private struct HomeZipResponseBody: Decodable {
    let zip: String?
}

private struct SeatNotesResponseBody: Decodable {
    let theaters: [TheaterSeatNotes]
}

private struct SeatNoteResponseBody: Decodable {
    let note: SeatNote
}

private struct NearestZipResponseBody: Decodable {
    let zip: String
}

private struct WatchlistNameRequestBody: Encodable {
    let name: String
}

private struct WatchlistSummaryResponseBody: Decodable {
    let watchlist: WatchlistSummary
}

private struct InviteLinkResponseBody: Decodable {
    let inviteUrl: URL
}

private struct MembersResponseBody: Decodable {
    let members: [WatchlistMember]
}

private struct CirclesResponseBody: Decodable {
    let circles: [FriendCircle]
}

private struct CircleResponseBody: Decodable {
    let circle: FriendCircle
}

private struct RemovedFriendResponseBody: Decodable {
    let invite: CircleInvite?
}

private struct MoviesInCommonResponseBody: Decodable {
    let movies: [MovieInCommon]
}

private struct CountableListsResponseBody: Decodable {
    let lists: [CountableList]
}

private struct PlanTimesRequestBody: Encodable {
    let timeZone: String
    let times: [NewPlanTime]
}

private struct PlanGoingRequestBody: Encodable {
    let timeId: String
    let going: Bool
}

private struct PlansResponseBody: Decodable {
    let plans: [MoviePlan]
}

private struct PlanResponseBody: Decodable {
    let plan: MoviePlan
}

private struct VotePeopleResponseBody: Decodable {
    let people: [VotePerson]
}

private struct VoteResponseBody: Decodable {
    let vote: Vote?
}

private struct StartedVoteResponseBody: Decodable {
    let started: Bool
    let vote: Vote
}

private struct NewVoteRequestBody: Encodable {
    let memberIds: [String]
    /// Only for one phone.
    var offered: [Int]?
    private var place = "home"
    private var zip: String?
    private var date: String?

    init(memberIds: [String], offered: [Int]? = nil, area: VoteArea) {
        self.memberIds = memberIds
        self.offered = offered
        if case .theater(let zip, let day) = area { (place, self.zip, date) = ("theater", zip, day) }
    }
}

private struct OnePhoneVoteResponseBody: Decodable {
    let movies: [OfferedMovie]
    let credits: [ShowtimesSource.Credit]?
}

private struct PickResponseBody: Decodable {
    let pick: VotePick?
}

private struct WatchedResponseBody: Decodable {
    let watchedAt: String?
}

private struct NewAccountResponseBody: Decodable {
    let isNew: Bool
}

private struct DeletedAccountResponseBody: Decodable {
    let appleAccess: AppleAccess
}

private struct WatchlistListResponseBody: Decodable {
    let items: [WatchlistItem]
}

private struct WatchlistsResponseBody: Decodable {
    let watchlists: [WatchlistSummary]
    let page: WatchlistPage
}

private struct WatchlistOverviewsResponseBody: Decodable {
    let summaries: [String: WatchlistOverview]
}

private struct WatchlistDetailResponseBody: Decodable {
    struct ListOrder: Decodable {
        let canChange: Bool
        /// Only in `listOrder`, and missing from a reply saved before owners had the choice.
        let onlyOwnerCanChange: Bool?
    }

    let watchlist: WatchlistSummary
    /// These three are missing from a reply saved on the phone before lists had them.
    let listOrder: ListOrder?
    let ownOrder: ListOrder?
    let everyonesOrder: EveryonesOrder?
    let items: [WatchlistItem]
    let page: WatchlistPage
}

private struct WatchlistItemResponseBody: Decodable {
    let item: WatchlistItem
}

private struct SavedMoviesResponseBody: Decodable {
    let savedMovies: [String: [String: String]]
}

private struct MovieSearchResponseBody: Decodable {
    let results: [MovieSearchResult]
}

private extension URLRequest {
    /// `URLComponents` leaves `+` as it is, which the server reads as a space.
    func encodingPlusInQuery() -> URLRequest {
        guard let url, var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return self }
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        var request = self
        request.url = components.url
        return request
    }
}
