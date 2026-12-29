import SwiftUI

/// How much of a list has a place.
struct OrderProgress: Equatable {
    let placed: Int
    let total: Int

    var text: String { "\(placed) of \(total) placed" }
}

extension OrderProgress {
    @MainActor
    init(_ helper: HelpMeOrder) {
        self.init(helper.rows)
    }

    init(_ rows: ListOrderRows) {
        self.init(placed: rows.placed.count, total: rows.placed.count + rows.waiting.count)
    }

    /// Which order it is and who sees it, on a shared list.
    @MainActor
    static func audience(_ helper: HelpMeOrder) -> String? {
        guard helper.detail.watchlist.kind == .shared else { return nil }
        return "\(helper.order.sort.label(for: .shared)) · \(helper.order.audience)"
    }
}

struct OrderProgressBar: View {
    let progress: OrderProgress
    /// VoiceOver starts here, so that it says how far the list is.
    var takesFocus = false

    @AccessibilityFocusState private var isFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(progress.text).font(.subheadline).foregroundStyle(.secondary)
            ProgressView(value: Double(progress.placed), total: Double(max(progress.total, 1)))
                .accessibilityHidden(true)
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityFocused($isFocused)
        .accessibilityIdentifier("order.progress")
        .onAppear { if takesFocus { isFocused = true } }
    }
}

/// Buttons that stay below what scrolls.
struct OrderBottomBar<Buttons: View>: View {
    @ViewBuilder let buttons: Buttons

    var body: some View {
        VStack(spacing: 8) { buttons }
            .font(.headline)
            .controlSize(.large)
            .buttonBorderShape(.capsule)
            // Larger, they would cover the movies.
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
            .frame(maxWidth: .infinity)
            .padding(EdgeInsets(top: 10, leading: 20, bottom: 12, trailing: 20))
            .background(.bar)
    }
}

/// The order so far, with what this round changed, and the way to the next round.
struct OrderRoundDoneView: View {
    let rows: ListOrderRows
    /// The movies this round placed or swapped.
    let changedIds: Set<String>
    let isCheck: Bool
    var audience: String?
    /// How many movies or pairs another round would have, if there is one.
    let nextRoundSize: Int?
    let onNextRound: () -> Void
    let onClose: () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                OrderProgressBar(progress: OrderProgress(rows), takesFocus: true)
                if !rows.placed.isEmpty {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(isCheck ? "The order now" : "The order so far")
                            .font(.headline)
                            .accessibilityAddTraits(.isHeader)
                        if let audience { secondary(audience) }
                        if isCheck, changedIds.isEmpty { secondary("Nothing changed.") }
                    }
                }
                ForEach(Array(rows.placed.enumerated()), id: \.element.id) { index, item in
                    row(item, number: index + 1)
                    Divider()
                }
                if !rows.waiting.isEmpty {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Not placed yet (\(rows.waiting.count))")
                            .font(.headline)
                            .accessibilityAddTraits(.isHeader)
                        secondary("They wait below and come up in later rounds.")
                    }
                }
            }
            .frame(maxWidth: 560)
            .padding()
            .frame(maxWidth: .infinity)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            OrderBottomBar {
                if let nextRoundText {
                    Button(action: onNextRound) { Text(nextRoundText).frame(maxWidth: .infinity) }
                        .buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("order.next-round")
                }
                Button("That’s Enough for Now", action: onClose)
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("order.enough")
            }
        }
    }

    private var nextRoundText: String? {
        guard let size = nextRoundSize else { return nil }
        guard rows.waiting.isEmpty else { return size == 1 ? "One More" : "Another \(size)" }
        guard isCheck else { return "Check the Order" }
        return size == 1 ? "Check One More Pair" : "Check \(size) More Pairs"
    }

    private func secondary(_ text: String) -> some View {
        Text(text).font(.subheadline).foregroundStyle(.secondary)
    }

    private func row(_ item: WatchlistItem, number: Int) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6)) : AnyLayout(HStackLayout(spacing: 12))
        return layout {
            Text("\(number)").monospacedDigit().foregroundStyle(.secondary).frame(minWidth: 26, alignment: .trailing)
            OrderPoster(movie: item.movie).frame(width: typeSize.isAccessibilitySize ? 80 : 44)
            Text(verbatim: item.movie.title).font(.body.weight(.medium))
            if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
            if changedIds.contains(item.id) {
                Text(isCheck ? "Swapped" : "New").font(.subheadline.bold()).foregroundStyle(Color.accentColor)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// "Still the right way round?", for two neighbours in the order.
struct OrderCheckView: View {
    let pair: OrderPair
    let listProgress: OrderProgress
    var audience: String?
    /// Such as "Pair 2 of 5".
    let progress: String
    /// VoiceOver then starts with how far the list is.
    var isFirst = false
    var notice: String?
    var isSaving = false
    /// Shows what a movie is about.
    let onAbout: (Movie) -> Void
    /// True to swap them.
    let onAnswer: (Bool) -> Void

    @Environment(\.dynamicTypeSize) private var typeSize
    @AccessibilityFocusState private var isOnQuestion: Bool

    var body: some View {
        let isLarge = typeSize.isAccessibilitySize
        let layout = isLarge
            ? AnyLayout(VStackLayout(spacing: 12)) : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        ScrollView {
            VStack(spacing: 16) {
                OrderProgressBar(progress: listProgress, takesFocus: isFirst)
                if let audience { Text(audience).font(.subheadline).foregroundStyle(.secondary) }
                if let notice { Text(notice).font(.subheadline).foregroundStyle(.secondary) }
                Text("Still the right way round?")
                    .font(.title2.bold())
                    .accessibilityLabel(
                        "Still the right way round? \(pair.upper.movie.title), then \(pair.lower.movie.title)"
                    )
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityFocused($isOnQuestion)
                layout {
                    card(pair.upper, number: pair.number, isLarge: isLarge)
                    card(pair.lower, number: pair.number + 1, isLarge: isLarge)
                }
                .fixedSize(horizontal: false, vertical: true)
                answer("Yes, Keep It", swapping: false).accessibilityIdentifier("order.keep")
                answer("Swap Them", swapping: true).accessibilityIdentifier("order.swap")
                Text(progress).font(.subheadline).foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: 560)
            .padding()
            .frame(maxWidth: .infinity)
            .disabled(isSaving)
            .overlay { if isSaving { ProgressView().controlSize(.large) } }
        }
        .onChange(of: pair.ids) { isOnQuestion = true }
    }

    private func card(_ item: WatchlistItem, number: Int, isLarge: Bool) -> some View {
        let place = NumberFormatter.localizedString(from: number as NSNumber, number: .ordinal)
        return VStack(spacing: 4) {
            OrderMovieCard(movie: item.movie, caption: "Now \(place)", isLarge: isLarge)
                .opacity(isSaving ? 0.4 : 1)
                .accessibilityElement(children: .combine)
            OrderAboutButton(movie: item.movie, onAbout: onAbout)
        }
    }

    private func answer(_ title: String, swapping: Bool) -> some View {
        Button(title) { onAnswer(swapping) }
            .font(.headline)
            .frame(minHeight: 44)
    }
}
