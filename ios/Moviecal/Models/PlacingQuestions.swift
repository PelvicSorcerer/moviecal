import Foundation

/// The questions that find one movie's place among the ones already placed: each
/// asks which of two the person would rather watch, starting in the middle and
/// halving. The website asks the same ones, so both are tested with
/// `ios/MoviecalTests/Watchlist/PlacingQuestionsExamples.json`.
struct PlacingQuestions: Equatable {
    enum Answer: String, Decodable {
        /// The movie being placed.
        case movie
        /// The one that has a place.
        case other
        case cantChoose
        /// Goes with the answers so far, in the middle of what is left.
        case closeEnough
    }

    static let mostForOneMovie = 3

    let movie: WatchlistItem
    /// The placed movies the person can see, first one first, without `movie`.
    let placed: [WatchlistItem]
    private(set) var answers: [Answer] = []

    init(movie: WatchlistItem, placed: [WatchlistItem]) {
        self.movie = movie
        self.placed = placed.filter { $0.id != movie.id }
    }

    /// How many questions it can take from the start.
    var mostQuestions: Int {
        // Each one halves the places left, and there is one more place than movies.
        min(Self.mostForOneMovie, Int.bitWidth - placed.count.leadingZeroBitCount)
    }

    /// What to ask about next, or nil once the movie has a place.
    var other: WatchlistItem? {
        if case .asking(let index) = progress { placed[index] } else { nil }
    }

    /// Puts the movie in its place, or nil while there is something to ask.
    var change: ListOrderChange? {
        guard case .settled(let index, let roughly) = progress else { return nil }
        return .place(movie.id, after: index == 0 ? nil : placed[index - 1].id, roughly: roughly)
    }

    mutating func answer(_ answer: Answer) {
        if other != nil { answers.append(answer) }
    }

    mutating func goBack() {
        _ = answers.popLast()
    }

    private enum Progress {
        case asking(Int)
        /// With this many movies above it.
        case settled(Int, roughly: Bool)
    }

    private var progress: Progress {
        /// How many movies can still be above it.
        var fewest = 0, most = placed.count
        for answer in answers {
            let middle = (fewest + most) / 2
            switch answer {
            case .movie: most = middle
            case .other: fewest = middle + 1
            case .cantChoose: return .settled(middle + 1, roughly: true)
            case .closeEnough: return .settled(middle, roughly: true)
            }
        }
        if fewest == most { return .settled(fewest, roughly: false) }
        let middle = (fewest + most) / 2
        return answers.count == Self.mostForOneMovie ? .settled(middle, roughly: true) : .asking(middle)
    }
}
