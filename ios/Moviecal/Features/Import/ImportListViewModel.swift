import Foundation
import Observation

/// Turns a pasted movie list into list entries, in the website's steps (paste,
/// check, done; `import-client.tsx`). Nothing is written before `save()`.
@Observable
@MainActor
final class ImportListViewModel {
    static let maxLines = 200
    private static let parallelMatches = 4

    struct Row: Identifiable, Equatable {
        enum Status: Equatable {
            case matching, ready, failed
        }

        let id: Int
        /// The pasted line, as typed.
        let line: String
        /// What the server read as the title; the line itself until it answers.
        var title: String
        var status = Status.matching
        /// Set when the search for this line failed.
        var failureText: String?
        /// The movie that will be saved for this line.
        var movie: MovieSearchResult?
        var suggestions: [MovieSearchResult] = []
        var saveFailed = false
    }

    enum ListsState: Equatable {
        case loading
        case loaded([WatchlistSummary])
        case failed
    }

    struct SaveResult: Equatable {
        var added: Int
        var existing: Int
        var listName: String
        /// Set when too many movie lookups kept some from being saved.
        var tooManyLookupsText: String?
    }

    var text = "" {
        didSet {
            if text != oldValue { inputError = nil }
        }
    }
    var watchlistId = ""
    private(set) var listsState = ListsState.loading
    private(set) var inputError: String?
    /// Nil while still on the paste step.
    private(set) var rows: [Row]?
    /// How many movies the current save has worked through, or nil when not saving.
    private(set) var savingDone: Int?
    private(set) var savingTotal = 0
    private(set) var saveResult: SaveResult?
    /// The list as it was saved, when its new movies wait below ones that have a place.
    private(set) var orderedList: WatchlistDetail?
    /// Help Me Order, while it is open.
    private(set) var helper: HelpMeOrder?

    /// Exposed so tests can await matching.
    private(set) var matchTask: Task<Void, Never>?

    private let apiClient: APIClient
    private var run = 0

    init(apiClient: APIClient) {
        self.apiClient = apiClient
    }

    // MARK: - State

    /// Lists the person can add to.
    var lists: [WatchlistSummary] {
        if case .loaded(let lists) = listsState { return lists }
        return []
    }

    var listName: String {
        guard let list = lists.first(where: { $0.id == watchlistId }) else { return "" }
        return list.kind == .personal ? "My Watchlist" : list.name
    }

    var isSaving: Bool { savingDone != nil }
    var isMatching: Bool { rows?.contains { $0.status == .matching } ?? false }
    var needsCheck: [Row] { (rows ?? []).filter { $0.status != .matching && $0.movie == nil } }
    var matched: [Row] { (rows ?? []).filter { $0.movie != nil } }
    var hasFailedSearches: Bool { needsCheck.contains { $0.status == .failed } }
    var canSave: Bool { !isSaving && !isMatching && !matched.isEmpty && !watchlistId.isEmpty }
    /// Every line has been saved or removed, and something was saved.
    var isDone: Bool { rows?.isEmpty == true && saveResult != nil }
    /// Leaving now would lose what was pasted or checked.
    var hasUnsavedWork: Bool {
        guard let rows else { return !text.isEmpty }
        return !rows.isEmpty
    }

    /// Movies to save, in pasted order, each once.
    private var movieIdsToSave: [Int] {
        var seen: Set<Int> = []
        return matched.compactMap(\.movie?.tmdbId).filter { seen.insert($0).inserted }
    }

    var saveCount: Int { movieIdsToSave.count }

    var statusText: String {
        guard let rows, !rows.isEmpty else { return "" }
        if let savingDone {
            return "Saving \(savingDone) of \(Self.count(savingTotal, "movie")) to \(listName)…"
        }
        let matching = rows.filter { $0.status == .matching }.count
        if matching > 0 {
            return "Matching \(rows.count - matching) of \(Self.count(rows.count, "title"))…"
        }
        return needsCheck.isEmpty
            ? "Ready to save to \(listName)."
            : "\(needsCheck.count) still to check. Only matched movies are saved."
    }

    var saveResultText: String {
        guard let saveResult else { return "" }
        var text = "Added \(Self.count(saveResult.added, "movie")) to \(saveResult.listName)."
        if saveResult.existing > 0 { text += " \(saveResult.existing) already on the list." }
        if orderedList != nil {
            text += saveResult.added == 1
                ? " It’s at the bottom until you place it." : " They’re at the bottom until you place them."
        }
        if rows?.contains(where: \.saveFailed) == true {
            text += " Some could not be saved. \(saveResult.tooManyLookupsText ?? "Try saving again.")"
        }
        return text
    }

    static func count(_ total: Int, _ noun: String) -> String {
        "\(total) \(noun)\(total == 1 ? "" : "s")"
    }

    // MARK: - Lists

    func loadLists() async {
        listsState = .loading
        do {
            let editable = try await apiClient.fetchWatchlists().filter(\.canEdit)
            listsState = .loaded(editable)
            if !editable.contains(where: { $0.id == watchlistId }) {
                watchlistId = (editable.first { $0.kind == .personal } ?? editable.first)?.id ?? ""
            }
        } catch {
            listsState = .failed
        }
    }

    // MARK: - Paste

    /// The lines worth sending. Which part of a line is the title is for the
    /// server to decide; this only leaves out lines with nothing to read.
    static func lines(in text: String) -> [String] {
        text.split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { $0.contains { $0.isLetter || $0.isNumber } }
    }

    func findMatches() {
        let lines = Self.lines(in: text)
        guard !lines.isEmpty else {
            inputError = "Paste at least one movie title."
            return
        }
        guard lines.count <= Self.maxLines else {
            inputError = "That is \(lines.count) titles. Paste up to \(Self.maxLines) at a time."
            return
        }
        run += 1
        inputError = nil
        saveResult = nil
        rows = lines.enumerated().map { Row(id: $0.offset, line: $0.element, title: $0.element) }
        match(rows ?? [])
    }

    func startOver() {
        guard !isSaving else { return }
        run += 1
        matchTask?.cancel()
        // A finished or emptied list is not offered again.
        if rows?.isEmpty == true { text = "" }
        rows = nil
        saveResult = nil
        orderedList = nil
    }

    // MARK: - Matching

    func retryFailedSearches() {
        let failed = needsCheck.filter { $0.status == .failed }
        for row in failed {
            update(row.id) { $0.status = .matching }
        }
        match(failed)
    }

    private func match(_ targets: [Row]) {
        let currentRun = run
        let previous = matchTask
        matchTask = Task {
            await previous?.value
            await withTaskGroup(of: Void.self) { group in
                var queue = targets.makeIterator()
                for _ in 0..<Self.parallelMatches {
                    guard let row = queue.next() else { break }
                    group.addTask { await self.match(row, run: currentRun) }
                }
                while await group.next() != nil {
                    guard let row = queue.next() else { continue }
                    group.addTask { await self.match(row, run: currentRun) }
                }
            }
        }
    }

    private func match(_ row: Row, run currentRun: Int) async {
        guard run == currentRun else { return }
        let result: ImportMatch
        do {
            result = try await apiClient.matchMovie(line: row.line)
        } catch {
            guard run == currentRun else { return }
            update(row.id) {
                $0.status = .failed
                $0.failureText = error.tooManyLookupsText ?? "The search for this line failed."
            }
            return
        }
        guard run == currentRun else { return }
        guard let query = result.query else {
            // A line with no title, such as a lone rating.
            remove(row.id)
            if rows?.isEmpty == true {
                rows = nil
                inputError = "Paste at least one movie title."
            }
            return
        }
        update(row.id) {
            $0.status = .ready
            $0.title = query.title
            $0.suggestions = result.candidates
            $0.movie = result.candidates.first { $0.tmdbId == result.confidentId }
        }
    }

    // MARK: - Check

    func choose(_ movie: MovieSearchResult, forRow id: Int) {
        guard !isSaving else { return }
        update(id) {
            $0.movie = movie
            $0.status = .ready
            $0.saveFailed = false
        }
    }

    func remove(_ id: Int) {
        guard !isSaving else { return }
        rows?.removeAll { $0.id == id }
    }

    private func update(_ id: Int, _ change: (inout Row) -> Void) {
        guard let index = rows?.firstIndex(where: { $0.id == id }) else { return }
        change(&rows![index])
    }

    // MARK: - Save

    func save() async {
        guard canSave else { return }
        let ids = movieIdsToSave
        let listId = watchlistId
        let name = listName
        var saved: Set<Int> = []
        var added = 0
        var tooManyLookupsText: String?
        savingTotal = ids.count
        savingDone = 0
        saveResult = nil
        orderedList = nil

        // One at a time, last line first: lists show the newest addition on
        // top, so the saved list then reads in the pasted order. An arranged
        // list has its new movies at the bottom, oldest addition first.
        let list = try? await apiClient.fetchWatchlistDetail(id: listId)
        for tmdbId in list?.isArranged == true ? ids : ids.reversed() {
            do {
                if try await apiClient.importItem(tmdbId: tmdbId, toWatchlist: listId) { added += 1 }
                saved.insert(tmdbId)
            } catch {
                // Stays on the check step, so it can be saved again.
                tooManyLookupsText = error.tooManyLookupsText ?? tooManyLookupsText
            }
            savingDone = (savingDone ?? 0) + 1
        }

        if added > 0, list?.placingOrder != nil {
            orderedList = try? await apiClient.fetchWatchlistDetail(id: listId)
        }

        // Saved lines leave. Unsettled and failed ones stay to be finished.
        rows?.removeAll { row in row.movie.map { saved.contains($0.tmdbId) } ?? false }
        for row in matched {
            update(row.id) { $0.saveFailed = true }
        }
        saveResult = SaveResult(
            added: added, existing: saved.count - added, listName: name, tooManyLookupsText: tooManyLookupsText
        )
        savingDone = nil
    }

    // MARK: - Help Me Order

    /// Several movies at once never bring questions by themselves.
    func startHelping() {
        guard helper == nil, let orderedList, let order = orderedList.placingOrder else { return }
        helper = HelpMeOrder(detail: orderedList, orders: [order], apiClient: apiClient)
    }

    func finishHelping() {
        guard let helper else { return }
        self.helper = nil
        helper.stop()
        // Also when the person can no longer change that order, and has no other to place them in.
        orderedList = helper.placedIds.isEmpty && helper.detail.placingOrder != nil ? helper.detail : nil
    }
}
