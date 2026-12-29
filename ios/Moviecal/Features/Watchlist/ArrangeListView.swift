import SwiftUI

/// Putting a list in order with the system's own reordering. The movies nobody
/// has placed wait at the end, and dragging one up places it.
struct ArrangeListView: View {
    let rows: ListOrderRows
    /// False while no movie on the list has a place, also none that is hidden here.
    let isArranged: Bool
    /// Names the order on a shared list, which can have more than one.
    var kind = WatchlistSummary.Kind.personal
    let onChange: (ListOrderChange) -> Void
    let onPlaceAll: () -> Void
    var onHelp: () -> Void = {}
    /// A drop that changes nothing, shown for a moment so the row can slide back.
    /// Without it the list leaves the row where it was dropped.
    @State private var droppedInVain: (source: IndexSet, destination: Int)?

    /// One `ForEach` holds both groups, because a row can't be dragged from one
    /// into another. The title moves too: iOS refuses a drop onto the spot of a
    /// row that can't, so no movie could be dropped right above it.
    private enum Row: Identifiable {
        case movie(WatchlistItem)
        case notPlacedTitle

        var id: String {
            switch self {
            case .movie(let item): item.id
            case .notPlacedTitle: "not-placed-title"
            }
        }
    }

    private var allRows: [Row] {
        var all = rows.placed.map(Row.movie)
            + (rows.waiting.isEmpty ? [] : [.notPlacedTitle])
            + rows.waiting.map(Row.movie)
        if let droppedInVain, droppedInVain.source.allSatisfy(all.indices.contains),
           droppedInVain.destination <= all.count {
            all.move(fromOffsets: droppedInVain.source, toOffset: droppedInVain.destination)
        }
        return all
    }

    var body: some View {
        List {
            Section {
                movieRows
            } header: {
                if kind == .shared {
                    VStack(alignment: .leading) {
                        Text(rows.order.sort.label(for: kind)).font(.headline)
                        Text(rows.order.audience).font(.subheadline)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .listStyle(.plain)
        .environment(\.editMode, .constant(.active))
    }

    private var movieRows: some View {
        ForEach(allRows) { row in
            switch row {
            case .movie(let item):
                MovieRow(movie: item.movie) {} control: {}
                    .accessibilityElement(children: .combine)
                    .movesInListOrder(item, rows: rows, onChange: onChange)
            case .notPlacedTitle:
                notPlacedTitle
            }
        }
        .onMove { source, destination in
            guard let row = source.first else { return }
            let changes = rows.changes(movingRow: row, to: destination)
            changes.forEach(onChange)
            if changes.isEmpty {
                droppedInVain = (source, destination)
                Task { withAnimation { droppedInVain = nil } }
            }
        }
    }

    /// Until a movie is placed, this holds the hint too. iOS takes a drop only
    /// over one of the rows that move, so "here" has to be on one.
    private var notPlacedTitle: some View {
        VStack(alignment: .leading, spacing: 12) {
            if rows.placed.isEmpty {
                VStack(spacing: 4) {
                    Text("Drag a movie up here to place it")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    if !isArranged {
                        Button("Start with All, Soonest First", action: onPlaceAll)
                            .font(.subheadline)
                            .frame(minHeight: 44)
                            .accessibilityIdentifier("place-all-button")
                    }
                    Button("Help Me Order", action: onHelp)
                        .font(.subheadline)
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("help-me-order-button")
                }
                .buttonStyle(.borderless)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
            }
            Text("Not placed yet")
                .font(.headline)
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.isHeader)
        }
    }
}

/// The moves a movie offers, for its menu and for VoiceOver.
struct ListOrderMoveButtons: View {
    let item: WatchlistItem
    let rows: ListOrderRows
    let onChange: (ListOrderChange) -> Void

    var body: some View {
        ForEach(rows.moves(for: item), id: \.self) { move in
            Button {
                withAnimation { onChange(rows.change(move, item)) }
            } label: {
                Label(move.label, systemImage: move.symbol)
            }
        }
    }
}

extension View {
    /// Holding the row, or VoiceOver's actions on it, moves the movie.
    func movesInListOrder(
        _ item: WatchlistItem, rows: ListOrderRows, onChange: @escaping (ListOrderChange) -> Void
    ) -> some View {
        let buttons = ListOrderMoveButtons(item: item, rows: rows, onChange: onChange)
        return contextMenu { buttons }.accessibilityActions { buttons }
    }

    /// The question before clearing an order, which `clearing` still names while the
    /// question closes, and what to say when a
    /// change to it wasn't saved.
    func listOrderAlerts(
        kind: WatchlistSummary.Kind, isClearing: Binding<Bool>, clearing: ListOrderKind,
        viewModel: WatchlistDetailViewModel
    ) -> some View {
        alert(
            ListOrderText.clearQuestion(kind, clearing), isPresented: isClearing
        ) {
            Button("Clear", role: .destructive) { viewModel.changeOrder(.clear, in: clearing) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(ListOrderText.clearConsequences(kind, clearing))
        }
        .alert(
            "Couldn’t Save the Order",
            isPresented: Binding(
                get: { viewModel.orderErrorMessage != nil },
                set: { if !$0 { viewModel.dismissOrderError() } }
            ),
            actions: { Button("OK", role: .cancel) {} },
            message: { Text(viewModel.orderErrorMessage ?? "") }
        )
    }
}

enum ListOrderText {
    /// To someone else on the list, once its owner chose "Only me".
    static let keptByOwner =
        "Only the list’s owner can change the list order now. You can still make an order of your own."

    static func clear(_ kind: WatchlistSummary.Kind, _ order: ListOrderKind = .list) -> String {
        if order == .own { return "Clear My Order" }
        return kind == .shared ? "Clear List Order" : "Clear Custom Order"
    }

    static func clearQuestion(_ kind: WatchlistSummary.Kind, _ order: ListOrderKind = .list) -> String {
        "\(clear(kind, order))?"
    }

    static func clearConsequences(_ kind: WatchlistSummary.Kind, _ order: ListOrderKind = .list) -> String {
        if order == .own {
            return "This clears only the order you made for yourself. The list order stays. "
                + "No movie is removed. This cannot be undone."
        }
        return kind == .shared
            ? "This clears the list order for everyone on the list. Orders people made for themselves stay. "
                + "No movie is removed. This cannot be undone."
            : "The list opens on soonest first again. No movie is removed. This cannot be undone."
    }
}
