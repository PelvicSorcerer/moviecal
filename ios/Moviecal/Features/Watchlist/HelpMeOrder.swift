import Foundation
import Observation

/// Help Me Order: works out where movies without a place belong, two at a time.
/// Each one is saved as soon as it has a place, so the person can stop anytime. It goes
/// in rounds of five movies. Once every movie has a place, a round checks five pairs.
@Observable
@MainActor
final class HelpMeOrder: Identifiable {
    enum Step: Equatable {
        /// "Who is this order for?"
        case whoFor
        case picking
        case asking(PlacingQuestions)
        /// Saving a place or reading the list. The last question, if any, stays on screen.
        case working(PlacingQuestions?)
        case notSaved(PlacingQuestions)
        /// Every picked movie, or every pair, had its turn.
        case roundDone
        /// "Still the right way round?"
        case checking(OrderPair)
        case savingCheck(OrderPair)
        /// With the changes that are left to save.
        case checkNotSaved(OrderPair, [ListOrderChange])
        /// The one movie it was here for had its turn.
        case finished
        /// The person can no longer see the list.
        case unavailable
        /// The person can no longer change this order.
        case readOnly
    }

    static let mostPicked = OrderRound.size

    private(set) var step: Step
    private(set) var order: ListOrderKind
    /// The list as last read, with the places given here.
    private(set) var detail: WatchlistDetail
    /// Item ids, first picked first, which is also the order they are asked about.
    private(set) var picked: [String] = []
    private(set) var placedIds: Set<String> = []
    /// Movies the person skipped. They aren't suggested again.
    private(set) var skippedIds: Set<String>
    /// The movies placed or swapped in this round.
    private(set) var roundIds: Set<String> = []
    /// Whether this round checks pairs.
    private(set) var isCheck = false
    /// Whether anything was saved here, in any round.
    private(set) var hasSaved = false
    /// Why a movie's questions start over.
    private(set) var notice: String?
    /// Saves and reads. It goes on after the person stops, so that a movie that
    /// got its place keeps it. Exposed to wait for.
    private(set) var task: Task<Void, Never>?

    /// The movie, when it is here to place one that was just added.
    private(set) var quickMovie: WatchlistItem?

    /// This round's suggestions, which the grid shows first.
    private var suggestedIds: [String] = []
    /// The pairs that were checked here.
    private var checkedPairs: Set<Set<String>> = []
    /// In this check: how many pairs it has, and how many are done.
    private(set) var pairCount = 0
    private var pairsDone = 0
    /// Picked movies whose turn is still to come.
    private var queue: [String] = []
    /// The questions of the movie before, as they are when going back to them.
    private var previous: PlacingQuestions?
    private var isStopped = false
    private let apiClient: APIClient
    private let earlierSaves: Task<Void, Never>?
    private let shuffle: ([WatchlistItem]) -> [WatchlistItem]

    /// Asks whom the order is for when there is more than one to choose from.
    /// `earlierSaves` are the person's moves that aren't saved yet.
    /// `shuffle` is what makes one round's suggestions differ from the next.
    init(
        detail: WatchlistDetail, orders: [ListOrderKind], apiClient: APIClient,
        earlierSaves: Task<Void, Never>? = nil, skippedIds: Set<String> = [],
        shuffle: @escaping ([WatchlistItem]) -> [WatchlistItem] = { $0.shuffled() }
    ) {
        self.detail = detail
        order = orders.first ?? .list
        step = orders.count > 1 ? .whoFor : .picking
        self.apiClient = apiClient
        self.earlierSaves = earlierSaves
        self.skippedIds = skippedIds
        self.shuffle = shuffle
        if step == .picking { startRound() }
    }

    /// Goes straight to the questions about one movie.
    convenience init(placing movie: WatchlistItem, in order: ListOrderKind, of detail: WatchlistDetail, apiClient: APIClient) {
        self.init(detail: detail, orders: [order], apiClient: apiClient)
        quickMovie = movie
        picked = [movie.id]
        start()
    }

    var rows: ListOrderRows { ListOrderRows(detail.items.shown(.toWatch), in: order) }

    /// Why it ended, for `readOnly`.
    var readOnlyExplanation: String {
        let outcome = quickMovie != nil ? "The movie is on the list, and last for now."
            : hasSaved ? "Movies you already placed keep their place." : nil
        return [detail.isKeptByOwner(order) ? ListOrderText.keptByOwner : nil, outcome]
            .compactMap(\.self).joined(separator: " ")
    }

    /// Where the movie that was just added went, or nil if it has no place.
    var quickPlaceText: String? {
        guard let quickMovie, placedIds.contains(quickMovie.id),
              let index = rows.placed.firstIndex(where: { $0.id == quickMovie.id }) else { return nil }
        let title = quickMovie.movie.title
        return index == 0 ? "“\(title)” is now first." : "“\(title)” is now after “\(rows.placed[index - 1].movie.title)”."
    }

    // MARK: - Rounds

    /// Suggests five movies without a place or, when every movie has one, starts a check.
    private func startRound() {
        let rows = rows
        roundIds = []
        previous = nil
        notice = nil
        let pairs = OrderPair.all(in: rows.placed, except: checkedPairs)
        isCheck = rows.waiting.isEmpty && !pairs.isEmpty
        if isCheck {
            pairCount = min(OrderRound.size, pairs.count)
            pairsDone = 0
            askAboutNextPair()
        } else {
            let shuffled = shuffle(rows.waiting.filter { !skippedIds.contains($0.id) })
            suggestedIds = OrderRound.suggestions(from: shuffled, today: WatchlistArrangement.day()).map(\.id)
            picked = suggestedIds
            step = .picking
        }
    }

    /// How many movies or pairs another round would have, or nil when there is none.
    var nextRoundSize: Int? {
        let rows = rows
        let left = rows.waiting.isEmpty
            ? OrderPair.all(in: rows.placed, except: checkedPairs).count
            : rows.waiting.filter { !skippedIds.contains($0.id) }.count
        return left == 0 ? nil : min(OrderRound.size, left)
    }

    func startNextRound() {
        if step == .roundDone, nextRoundSize != nil { startRound() }
    }

    // MARK: - Choosing the movies

    /// The movies to pick from, the suggested ones first.
    var choices: [WatchlistItem] {
        let waiting = rows.waiting
        return suggestedIds.compactMap { id in waiting.first { $0.id == id } }
            + waiting.filter { !suggestedIds.contains($0.id) }
    }

    func choose(_ order: ListOrderKind) {
        guard step == .whoFor, detail.canChange(order) else { return }
        self.order = order
        startRound()
    }

    var canPickMore: Bool { picked.count < Self.mostPicked }

    func toggle(_ id: String) {
        guard step == .picking else { return }
        if picked.contains(id) {
            picked.removeAll { $0 == id }
        } else if canPickMore {
            picked.append(id)
        }
    }

    func start() {
        guard step == .picking, !picked.isEmpty else { return }
        queue = picked
        run(.working(nil)) { await self.askAboutNext() }
    }

    // MARK: - Answering

    /// Which of the picked movies is being asked about, from 1.
    var number: Int { max(1, picked.count - queue.count) }

    var canGoBack: Bool {
        guard case .asking(let questions) = step else { return false }
        return !questions.answers.isEmpty || previous != nil
    }

    func answer(_ answer: PlacingQuestions.Answer) {
        guard case .asking(var questions) = step else { return }
        questions.answer(answer)
        notice = nil
        if questions.change == nil {
            step = .asking(questions)
        } else {
            run(.working(questions)) { await self.place(questions) }
        }
    }

    /// A movie that got its place and was gone back to has nothing to skip.
    var canSkip: Bool {
        guard quickMovie == nil, case .asking(let questions) = step else { return false }
        return !placedIds.contains(questions.movie.id)
    }

    /// Leaves the movie without a place and goes on.
    func skip() {
        guard canSkip, case .asking(let questions) = step else { return }
        skippedIds.insert(questions.movie.id)
        previous = questions
        notice = nil
        run(.working(questions)) { await self.askAboutNext() }
    }

    /// One question back. From a movie's first question that is the last one about
    /// the movie before it, which keeps the place it got until the new answer.
    func goBack() {
        guard case .asking(var questions) = step else { return }
        if questions.answers.isEmpty {
            guard let previous else { return }
            queue.insert(questions.movie.id, at: 0)
            skippedIds.remove(previous.movie.id)
            questions = previous
            self.previous = nil
        } else {
            questions.goBack()
        }
        notice = nil
        step = .asking(questions)
    }

    func tryAgain() {
        switch step {
        case .notSaved(let questions): run(.working(questions)) { await self.place(questions) }
        case .checkNotSaved(let pair, let changes): run(.savingCheck(pair)) { await self.save(changes, for: pair) }
        default: break
        }
    }

    /// A place that is being saved is kept. Nothing is asked or saved after it.
    func stop() {
        isStopped = true
    }

    /// Reading it changes nothing here.
    func info(about movie: Movie) -> OrderMovieInfo {
        OrderMovieInfo(movie: movie, apiClient: apiClient)
    }

    // MARK: - Checking pairs

    /// Which pair is being asked about, from 1.
    var pairNumber: Int { min(pairsDone + 1, pairCount) }

    func answerCheck(swapping: Bool) {
        guard case .checking(let pair) = step else { return }
        notice = nil
        let changes = pair.changes(swapping: swapping, in: detail.items, order: order)
        run(.savingCheck(pair)) {
            if let earlierSaves = self.earlierSaves {
                await earlierSaves.value
                // The list doesn't wait for this answer then.
                guard !self.isStopped else { return }
            }
            await self.save(changes, for: pair)
        }
    }

    private func askAboutNextPair() {
        let pair = OrderPair.next(in: rows.placed, order: order, except: checkedPairs)
        step = pair.flatMap { pairsDone < pairCount ? .checking($0) : nil } ?? .roundDone
    }

    /// Both changes are needed, so the second is saved even after the person stops.
    private func save(_ changes: [ListOrderChange], for pair: OrderPair) async {
        for (index, change) in changes.enumerated() {
            switch await save(change) {
            case .saved: break
            case .ended: return
            case .failed: return step = .checkNotSaved(pair, Array(changes[index...]))
            case .refused(let orderChanged):
                let isFresh = await refresh()
                if hasEnded { return }
                let areBothThere = pair.ids.isSubset(of: rows.placed.map(\.id))
                guard isFresh, orderChanged || !areBothThere else {
                    return step = .checkNotSaved(pair, Array(changes[index...]))
                }
                notice = "The order changed in the meantime."
                return askAboutNextPair()
            }
        }
        if rows.placed.first(where: { pair.ids.contains($0.id) })?.id == pair.lower.id {
            roundIds.formUnion(pair.ids)
        }
        checkedPairs.insert(pair.ids)
        pairsDone += 1
        guard !isStopped else { return }
        _ = await refresh()
        if !hasEnded { askAboutNextPair() }
    }

    // MARK: - Saving

    private func run(_ step: Step, _ work: @escaping () async -> Void) {
        self.step = step
        task = Task { await work() }
    }

    /// Starts from the latest order, which others may have changed. Movies that are
    /// gone, watched or placed by now are passed over.
    private func askAboutNext() async {
        await earlierSaves?.value
        guard !isStopped else { return }
        _ = await refresh()
        guard !hasEnded else { return }
        while !queue.isEmpty {
            let id = queue.removeFirst()
            if rows.waiting.contains(where: { $0.id == id }), let questions = questions(for: id) {
                return await ask(questions)
            }
        }
        step = quickMovie == nil ? .roundDone : .finished
    }

    private func questions(for id: String) -> PlacingQuestions? {
        let rows = rows
        return (rows.waiting + rows.placed).first { $0.id == id }
            .map { PlacingQuestions(movie: $0, placed: rows.placed) }
    }

    /// The first movie of an order has its place without a question.
    private func ask(_ questions: PlacingQuestions) async {
        guard !isStopped else { return }
        if questions.change == nil { step = .asking(questions) } else { await place(questions) }
    }

    private func place(_ questions: PlacingQuestions) async {
        guard let change = questions.change else { return }
        switch await save(change) {
        case .saved:
            placedIds.insert(questions.movie.id)
            roundIds.insert(questions.movie.id)
            previous = questions.answers.isEmpty ? nil : questions
            previous?.goBack()
            await askAboutNext()
        case .ended: break
        case .refused(let orderChanged): await recover(questions, orderChanged: orderChanged)
        case .failed: step = .notSaved(questions)
        }
    }

    private enum SaveResult {
        case saved
        /// The person can no longer change this order.
        case ended
        case refused(orderChanged: Bool)
        case failed
    }

    private func save(_ change: ListOrderChange) async -> SaveResult {
        do {
            try await apiClient.changeOrder(change, in: order, ofWatchlist: detail.watchlist.id)
            detail.items = detail.items.applying(change, to: order)
            hasSaved = true
            return .saved
        } catch APIClientError.onlyOwnerCanChangeOrder {
            detail.keepOrderToOwner()
            step = .readOnly
            return .ended
        } catch APIClientError.notFound, APIClientError.accessDenied {
            return .refused(orderChanged: false)
        } catch APIClientError.unexpectedStatus(code: 409, _) {
            return .refused(orderChanged: true)
        } catch {
            return .failed
        }
    }

    /// Reads the list again to learn what the refusal was about.
    private func recover(_ refused: PlacingQuestions, orderChanged: Bool) async {
        let isFresh = await refresh()
        if hasEnded { return }
        guard isFresh else { return step = .notSaved(refused) }
        guard let questions = questions(for: refused.movie.id) else { return await askAboutNext() }
        guard orderChanged else { return step = .notSaved(refused) }
        notice = "The order changed in the meantime, so we’re asking about \(refused.movie.movie.title) again."
        await ask(questions)
    }

    private var hasEnded: Bool { step == .unavailable || step == .readOnly }

    /// False when the list couldn't be read, which then stays as it was.
    private func refresh() async -> Bool {
        do {
            detail = try await apiClient.fetchWatchlistDetail(id: detail.watchlist.id)
            if !detail.canChange(order) { step = .readOnly }
            return true
        } catch APIClientError.notFound, APIClientError.accessDenied {
            step = .unavailable
            return true
        } catch {
            return false
        }
    }
}
