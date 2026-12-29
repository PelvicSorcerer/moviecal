import Foundation
import Observation

/// Help Me Order: works out where movies without a place belong, two at a time.
/// Each one is saved as soon as it has a place, so the person can stop anytime.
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
        /// Every picked movie had its turn.
        case finished
        /// The person can no longer see the list.
        case unavailable
        /// The person can no longer change this order.
        case readOnly
    }

    static let mostPicked = 5

    private(set) var step: Step
    private(set) var order: ListOrderKind
    /// The list as last read, with the places given here.
    private(set) var detail: WatchlistDetail
    /// Item ids, first picked first, which is also the order they are asked about.
    private(set) var picked: [String] = []
    private(set) var placedIds: Set<String> = []
    /// Why a movie's questions start over.
    private(set) var notice: String?
    /// Saves and reads. It goes on after the person stops, so that a movie that
    /// got its place keeps it. Exposed to wait for.
    private(set) var task: Task<Void, Never>?

    /// Picked movies whose turn is still to come.
    private var queue: [String] = []
    /// The movie placed last, to go back into its questions.
    private var previous: PlacingQuestions?
    private var isStopped = false
    private let apiClient: APIClient
    private let earlierSaves: Task<Void, Never>?

    /// Asks whom the order is for when there is more than one to choose from.
    /// `earlierSaves` are the person's moves that aren't saved yet.
    init(
        detail: WatchlistDetail, orders: [ListOrderKind], apiClient: APIClient, earlierSaves: Task<Void, Never>? = nil
    ) {
        self.detail = detail
        order = orders.first ?? .list
        step = orders.count > 1 ? .whoFor : .picking
        self.apiClient = apiClient
        self.earlierSaves = earlierSaves
    }

    var rows: ListOrderRows { ListOrderRows(detail.items.shown(.toWatch), in: order) }

    /// Why it ended, for `readOnly`.
    var readOnlyExplanation: String {
        let kept = placedIds.isEmpty ? nil : "Movies you already placed keep their place."
        return [detail.isKeptByOwner(order) ? ListOrderText.keptByOwner : nil, kept]
            .compactMap(\.self).joined(separator: " ")
    }

    // MARK: - Choosing the movies

    func choose(_ order: ListOrderKind) {
        guard step == .whoFor, detail.canChange(order) else { return }
        self.order = order
        step = .picking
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
        run(showing: nil) { await self.askAboutNext() }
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
            run(showing: questions) { await self.place(questions) }
        }
    }

    /// One question back. From a movie's first question that is the last one about
    /// the movie before it, which keeps its place until the new answer.
    func goBack() {
        guard case .asking(var questions) = step else { return }
        if questions.answers.isEmpty {
            guard let previous else { return }
            queue.insert(questions.movie.id, at: 0)
            questions = previous
            self.previous = nil
        }
        questions.goBack()
        notice = nil
        step = .asking(questions)
    }

    func tryAgain() {
        guard case .notSaved(let questions) = step else { return }
        run(showing: questions) { await self.place(questions) }
    }

    /// A place that is being saved is kept. Nothing is asked or saved after it.
    func stop() {
        isStopped = true
    }

    // MARK: - Saving

    private func run(showing questions: PlacingQuestions?, _ work: @escaping () async -> Void) {
        step = .working(questions)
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
        step = .finished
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
        do {
            try await apiClient.changeOrder(change, in: order, ofWatchlist: detail.watchlist.id)
            detail.items = detail.items.applying(change, to: order)
            placedIds.insert(questions.movie.id)
            previous = questions.answers.isEmpty ? nil : questions
            await askAboutNext()
        } catch APIClientError.onlyOwnerCanChangeOrder {
            detail.keepOrderToOwner()
            step = .readOnly
        } catch APIClientError.notFound, APIClientError.accessDenied {
            await recover(questions, orderChanged: false)
        } catch APIClientError.unexpectedStatus(code: 409, _) {
            await recover(questions, orderChanged: true)
        } catch {
            step = .notSaved(questions)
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
