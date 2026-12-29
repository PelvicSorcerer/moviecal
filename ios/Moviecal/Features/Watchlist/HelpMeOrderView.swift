import SwiftUI

/// The steps of Help Me Order, in a sheet over the list. Also the questions about one
/// movie that was just added.
struct HelpMeOrderView: View {
    let helper: HelpMeOrder

    /// The movie the person is reading about, on top of its question.
    @State private var aboutMovie: Movie?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(closeLabel) { dismiss() }.accessibilityIdentifier("order.close")
                    }
                    if helper.canGoBack {
                        ToolbarItem(placement: .primaryAction) {
                            Button("Previous Question", systemImage: "arrow.uturn.backward", action: helper.goBack)
                                .accessibilityIdentifier("order.back")
                        }
                    }
                }
                .navigationDestination(item: $aboutMovie) { OrderMovieInfoView(info: helper.info(about: $0)) }
        }
        .onChange(of: helper.step) { _, step in
            if step == .finished { dismiss() }
        }
        .onChange(of: helper.notice) { _, notice in
            if let notice { AccessibilityNotification.Announcement(notice).post() }
        }
    }

    private var title: String {
        if let movie = helper.quickMovie?.movie { return "Place \(movie.title)" }
        guard helper.step == .roundDone else { return helper.isCheck ? "Check the Order" : "Help Me Order" }
        return helper.isCheck ? "Check Done" : "Round Done"
    }

    private var closeLabel: String {
        switch helper.step {
        case .whoFor, .picking: helper.hasSaved ? "Done" : "Cancel"
        case .asking, .working, .notSaved: helper.quickMovie == nil ? "Stop" : "Cancel"
        case .checking, .savingCheck, .checkNotSaved: "Stop"
        case .roundDone: "Done"
        case .finished, .unavailable, .readOnly: "Close"
        }
    }

    @ViewBuilder private var content: some View {
        switch helper.step {
        case .whoFor:
            OrderAudienceChoices(onlyOwnerCanChange: helper.detail.onlyOwnerCanChangeOrder) { helper.choose($0) }
        case .picking: OrderPickingView(helper: helper)
        case .asking(let questions): question(questions, isWorking: false)
        case .working(let questions?): question(questions, isWorking: true)
        case .working(nil), .finished: ProgressView()
        case .notSaved(let questions):
            ContentUnavailableView {
                Label("Couldn’t Save the Place", systemImage: "exclamationmark.triangle")
            } description: {
                Text(helper.quickMovie == nil
                    ? "The new place of \(questions.movie.movie.title) isn’t saved yet. Movies you placed before it are."
                    : "\(questions.movie.movie.title) is on the list, and last for now.")
            } actions: {
                Button("Try Again", action: helper.tryAgain).buttonStyle(.borderedProminent)
            }
        case .roundDone:
            OrderRoundDoneView(
                rows: helper.rows, changedIds: helper.roundIds, isCheck: helper.isCheck,
                audience: OrderProgress.audience(helper), nextRoundSize: helper.nextRoundSize,
                onNextRound: helper.startNextRound, onClose: { dismiss() }
            )
        // One view for both, so that VoiceOver stays where it is while an answer is saved.
        case .checking(let pair), .savingCheck(let pair): check(pair, isSaving: helper.step == .savingCheck(pair))
        case .checkNotSaved(let pair, _):
            ContentUnavailableView {
                Label("Couldn’t Save Your Answer", systemImage: "exclamationmark.triangle")
            } description: {
                Text("Your answer about \(pair.upper.movie.title) and \(pair.lower.movie.title) isn’t fully saved yet.")
            } actions: {
                Button("Try Again", action: helper.tryAgain).buttonStyle(.borderedProminent)
            }
        case .unavailable:
            ContentUnavailableView(
                "Watchlist Unavailable", systemImage: "lock",
                description: Text("This watchlist was removed or you no longer have access.")
            )
        case .readOnly:
            ContentUnavailableView(
                "You Can’t Change This Order", systemImage: "lock",
                description: Text(helper.readOnlyExplanation)
            )
        }
    }

    private func check(_ pair: OrderPair, isSaving: Bool) -> some View {
        OrderCheckView(
            pair: pair, listProgress: OrderProgress(helper), audience: OrderProgress.audience(helper),
            progress: "Pair \(helper.pairNumber) of \(helper.pairCount)",
            isFirst: helper.pairNumber == 1, notice: helper.notice, isSaving: isSaving,
            onAbout: { aboutMovie = $0 }, onAnswer: { helper.answerCheck(swapping: $0) }
        )
    }

    private func question(_ questions: PlacingQuestions, isWorking: Bool) -> some View {
        let isRound = helper.quickMovie == nil
        // It stays while an answer is saved, so that nothing moves.
        let onSkip: (() -> Void)? = isRound && (isWorking || helper.canSkip) ? { helper.skip() } : nil
        return OrderQuestionView(
            questions: questions, listProgress: isRound ? OrderProgress(helper) : nil,
            progress: progress(questions, isWorking: isWorking), notice: helper.notice, isWorking: isWorking,
            offersCloseEnough: !isRound, onSkip: onSkip, onAbout: { aboutMovie = $0 },
            onAnswer: helper.answer
        )
    }

    private func progress(_ questions: PlacingQuestions, isWorking: Bool) -> String? {
        guard helper.quickMovie != nil else {
            return helper.picked.count > 1 ? "Movie \(helper.number) of \(helper.picked.count) in this round" : nil
        }
        // While the last answer is being saved, its question is still on screen.
        return "Question \(questions.answers.count + (isWorking ? 0 : 1)) of \(questions.mostQuestions)"
    }
}

/// Step 1: a grid of the movies without a place.
private struct OrderPickingView: View {
    let helper: HelpMeOrder

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let rows = helper.rows
        if rows.waiting.isEmpty {
            ContentUnavailableView(
                rows.placed.isEmpty ? "No Movies to Order" : "Every Movie Has a Place",
                systemImage: rows.placed.isEmpty ? "bookmark" : "checkmark",
                description: Text(rows.placed.isEmpty
                    ? "Movies you still have to watch appear here."
                    : "Choose Arrange on the list to move them.")
            )
        } else {
            ScrollView {
                VStack(spacing: 16) {
                    OrderProgressBar(progress: OrderProgress(helper), takesFocus: true)
                    heading
                    LazyVGrid(columns: columns, spacing: 18) {
                        ForEach(helper.choices) { item in
                            OrderPickButton(
                                movie: item.movie, isPicked: helper.picked.contains(item.id),
                                canPick: helper.canPickMore
                            ) { helper.toggle(item.id) }
                        }
                    }
                }
                .padding()
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { startButton }
        }
    }

    private var columns: [GridItem] {
        typeSize.isAccessibilitySize
            ? [GridItem(.flexible())]
            : [GridItem(.adaptive(minimum: 100, maximum: 160), spacing: 16, alignment: .top)]
    }

    private var heading: some View {
        VStack(spacing: 4) {
            Text("Pick up to \(HelpMeOrder.mostPicked) movies")
                .font(.title3.bold())
                .accessibilityAddTraits(.isHeader)
            Text("Start with these, or tap to swap any. We’ll ask which you’d rather watch, two at a time.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            if let audience = OrderProgress.audience(helper) {
                Text(audience)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
    }

    private var startButton: some View {
        let count = helper.picked.count
        return OrderBottomBar {
            Button(action: helper.start) {
                Text(count == 0 ? "Start" : count == 1 ? "Start with This One" : "Start with These \(count)")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .disabled(count == 0)
            .accessibilityIdentifier("order.start")
        }
    }
}

/// Picked is a thick outline and the word. A circle would look like the one that
/// marks a movie as watched.
private struct OrderPickButton: View {
    let movie: Movie
    let isPicked: Bool
    let canPick: Bool
    let action: () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: action) {
            VStack(spacing: 8) {
                OrderPoster(movie: movie)
                    .overlay(alignment: .bottom) {
                        if isPicked {
                            Text("Picked")
                                .font(.subheadline.bold())
                                .lineLimit(1)
                                .minimumScaleFactor(0.5)
                                .foregroundStyle(.white)
                                .padding(6)
                                .frame(maxWidth: .infinity)
                                .background(Color.accentColor)
                        }
                    }
                    .clipShape(.rect(cornerRadius: 10))
                    .overlay {
                        if isPicked {
                            RoundedRectangle(cornerRadius: 14).inset(by: -4).stroke(Color.accentColor, lineWidth: 4)
                        }
                    }
                    .frame(maxWidth: typeSize.isAccessibilitySize ? 160 : .infinity)
                Text(verbatim: movie.title)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Color.primary)
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
            .contentShape(.rect)
            .opacity(isPicked || canPick ? 1 : 0.4)
        }
        .buttonStyle(.plain)
        .disabled(!isPicked && !canPick)
        .accessibilityLabel(movie.title)
        .accessibilityValue(isPicked ? "Picked" : "Not picked")
        .accessibilityIdentifier("order.pick-\(movie.tmdbId)")
    }
}
