import SwiftUI

/// The list row that opens the sort and filter choices, and shows the current ones.
struct WatchlistArrangementMenu: View {
    let arrangement: WatchlistArrangement
    var kind = WatchlistSummary.Kind.personal
    /// Whether the list has an order of its own to choose.
    var offersListOrder = false
    let onChange: (WatchlistArrangement) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            menu

            if arrangement.filter != .all {
                Text("A movie counts as released from its release date. Movies with no release date only show under All.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        // Only the control itself responds, not the whole row.
        .buttonStyle(.borderless)
    }

    private var menu: some View {
        Menu {
            Picker("Sort movies", selection: binding(\.sort)) {
                ForEach(WatchlistSort.allCases.filter { $0 != .custom || offersListOrder }, id: \.self) {
                    Text($0.label(for: kind)).tag($0)
                }
            }
            Picker("Filter movies", selection: binding(\.filter)) {
                ForEach(WatchlistFilter.allCases, id: \.self) { Text($0.label).tag($0) }
            }
        } label: {
            Label(summary, systemImage: "arrow.up.arrow.down")
                .font(.subheadline)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .multilineTextAlignment(.leading)
        }
        .pickerStyle(.inline)
        .accessibilityLabel("Sort and filter")
        .accessibilityValue(summary)
        .accessibilityIdentifier("sort-and-filter-menu")
    }

    private var summary: String {
        arrangement.filter == .all
            ? arrangement.sort.label(for: kind)
            : "\(arrangement.sort.label(for: kind)) · \(arrangement.filter.label)"
    }

    private func binding<Value>(_ keyPath: WritableKeyPath<WatchlistArrangement, Value>) -> Binding<Value> {
        Binding(
            get: { arrangement[keyPath: keyPath] },
            set: { value in
                var changed = arrangement
                changed[keyPath: keyPath] = value
                onChange(changed)
            }
        )
    }
}

/// In place of the rows when the filter leaves none.
struct ArrangementEmptyRow: View {
    let onClearFilter: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label("No Movies Match This Filter", systemImage: "line.3.horizontal.decrease.circle")
        } description: {
            Text("Choose All to see every movie you still have to watch.")
        } actions: {
            Button("Clear filter", action: onClearFilter)
        }
        .buttonStyle(.borderless)
        .listRowSeparator(.hidden)
    }
}
