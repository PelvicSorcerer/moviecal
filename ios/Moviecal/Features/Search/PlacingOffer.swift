import SwiftUI

extension WatchlistDetail {
    /// The one order a new movie is placed in without asking which: the order the list opens
    /// on if this person can change it, otherwise their own if they have one.
    var placingOrder: ListOrderKind? {
        [openingSort.order, .own].compactMap(\.self).first { isArranged($0) && canChange($0) }
    }
}

/// "Place it" or "Leave it last", for a movie that was just added and waits below
/// the ones with a place. Ignoring it leaves the movie there.
struct PlacingOffer: Equatable {
    let item: WatchlistItem
    let detail: WatchlistDetail
    let order: ListOrderKind

    /// Nil when there is no order to place it in, or too little in it to ask about.
    init?(itemId: String, detail: WatchlistDetail) {
        guard let order = detail.placingOrder else { return nil }
        let rows = ListOrderRows(detail.items.shown(.toWatch), in: order)
        guard rows.placed.count >= 2, let item = rows.waiting.first(where: { $0.id == itemId }) else { return nil }
        self.item = item
        self.detail = detail
        self.order = order
    }

    var title: String { "Added “\(item.movie.title)”" }

    /// Says which order changes where there can be more than one.
    var explanation: String {
        guard detail.watchlist.kind == .shared else { return "It’s last for now. A few quick questions can place it." }
        return order == .own
            ? "It’s last for now. You can place it in My order, which only you see."
            : "It’s last for now. You can place it in the list order, the same for everyone."
    }
}

/// Sits below the results, so that the next search or movie is still in reach.
struct PlacingOfferBar: View {
    let offer: PlacingOffer
    let onPlace: () -> Void
    let onLeaveLast: () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let buttons = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: offer.title).font(.headline)
                Text(verbatim: offer.explanation).font(.subheadline).foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
            buttons {
                Button(action: onLeaveLast) { label("Leave It Last") }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("placing.leave-last")
                Button(action: onPlace) { label("Place It") }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("placing.place")
            }
            .font(.headline)
        }
        .placingCard()
    }

    private func label(_ text: String) -> some View {
        Text(text).frame(maxWidth: .infinity, minHeight: 32)
    }
}

/// Where the movie went, once it has a place.
struct PlacedNote: View {
    let text: String

    var body: some View {
        Label(text, systemImage: "checkmark.circle").font(.subheadline).placingCard()
    }
}

private extension View {
    func placingCard() -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(.regularMaterial, in: .rect(cornerRadius: 20))
            .shadow(color: .black.opacity(0.15), radius: 8, y: 2)
            .frame(maxWidth: 560)
            .padding(EdgeInsets(top: 4, leading: 12, bottom: 8, trailing: 12))
            // Larger, it would cover the results.
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }
}
