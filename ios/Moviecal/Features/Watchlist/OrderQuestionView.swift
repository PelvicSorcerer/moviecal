import SwiftUI

/// "Which would you rather watch?", for the movie being placed and one that has
/// a place. It knows nothing of the screen around it.
struct OrderQuestionView: View {
    let questions: PlacingQuestions
    /// Such as "Movie 3 of 5".
    var progress: String?
    var notice: String?
    /// The answer that gave the movie its place is being saved.
    var isWorking = false
    /// Whether the person can stop with the answers so far.
    var offersCloseEnough = false
    let onAnswer: (PlacingQuestions.Answer) -> Void

    @Environment(\.dynamicTypeSize) private var typeSize
    @AccessibilityFocusState private var isOnQuestion: Bool

    /// While the last answer is being saved, the question it answered.
    private var asked: PlacingQuestions {
        var asked = questions
        if asked.other == nil { asked.goBack() }
        return asked
    }

    var body: some View {
        if let other = asked.other {
            ScrollView { page(asked.movie.movie, other.movie) }
                .onChange(of: [questions.movie.id, other.id], initial: true) { isOnQuestion = true }
        } else {
            ProgressView()
        }
    }

    private func page(_ movie: Movie, _ other: Movie) -> some View {
        let isLarge = typeSize.isAccessibilitySize
        let layout = isLarge
            ? AnyLayout(VStackLayout(spacing: 12)) : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        return VStack(spacing: 16) {
            if let notice {
                Text(notice).font(.subheadline).foregroundStyle(.secondary)
            }
            Text("Which would you rather watch?")
                .font(.title2.bold())
                .accessibilityLabel("Which would you rather watch, \(movie.title) or \(other.title)?")
                .accessibilityAddTraits(.isHeader)
                .accessibilityFocused($isOnQuestion)
            layout {
                card(movie, .movie, isLarge: isLarge)
                card(other, .other, isLarge: isLarge)
            }
            .fixedSize(horizontal: false, vertical: true)
            Button("I Can’t Choose") { onAnswer(.cantChoose) }
                .font(.headline)
                .frame(minHeight: 44)
                .accessibilityHint("Puts \(movie.title) right after \(other.title)")
                .accessibilityIdentifier("order.cant-choose")
            if offersCloseEnough {
                Button("That’s Close Enough") { onAnswer(.closeEnough) }
                    .font(.headline)
                    .frame(minHeight: 44)
                    .accessibilityHint("Places \(movie.title) with the answers so far")
                    .accessibilityIdentifier("order.close-enough")
            }
            if let progress {
                Text(progress).font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: 560)
        .padding()
        .frame(maxWidth: .infinity)
        .disabled(isWorking)
        .overlay { if isWorking { ProgressView().controlSize(.large) } }
    }

    private func card(_ movie: Movie, _ answer: PlacingQuestions.Answer, isLarge: Bool) -> some View {
        Button { onAnswer(answer) } label: {
            VStack(spacing: 10) {
                OrderPoster(movie: movie)
                    .frame(maxWidth: isLarge ? 120 : .infinity)
                Text(verbatim: movie.title)
                    .font(.headline)
                    .foregroundStyle(Color.primary)
                    .frame(maxWidth: .infinity)
            }
            .padding(12)
            .frame(maxHeight: .infinity, alignment: .top)
            .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 16))
        }
        .buttonStyle(.plain)
        .opacity(isWorking ? 0.4 : 1)
        .accessibilityLabel(movie.title)
        .accessibilityIdentifier("order.\(answer.rawValue)")
    }
}

/// A poster as wide as it can be.
struct OrderPoster: View {
    let movie: Movie

    var body: some View {
        Color.clear
            .aspectRatio(2 / 3, contentMode: .fit)
            .overlay { MoviePagePicture(url: movie.largePosterURL) { MoviePageSymbol(name: "film") } }
            .clipShape(.rect(cornerRadius: 10))
            .accessibilityHidden(true)
    }
}
