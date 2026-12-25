import SwiftUI

/// The list row that opens the sort and filter choices, and shows the current ones.
struct WatchlistArrangementMenu: View {
    let arrangement: WatchlistArrangement
    let onChange: (WatchlistArrangement) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Menu {
                Picker("Sort movies", selection: binding(\.sort)) {
                    ForEach(WatchlistSort.allCases, id: \.self) { Text($0.label).tag($0) }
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

            if arrangement.filter != .all {
                Text("A movie counts as released from its release date. Movies with no release date only show under All.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        // Only the control itself responds, not the whole row.
        .buttonStyle(.borderless)
    }

    private var summary: String {
        arrangement.filter == .all
            ? arrangement.sort.label
            : "\(arrangement.sort.label) · \(arrangement.filter.label)"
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

/// Says that "soonest first" left movies out, and offers the order that has them.
struct LeftTheatersNotice: View {
    let count: Int
    let onShowLatest: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(
                (count == 1 ? "1 movie is left out because it has" : "\(count) movies are left out because they have")
                    + " probably left theaters (released more than \(WatchlistArrangement.theatricalRunDays) days ago)."
            )
            .foregroundStyle(.secondary)
            Button("Show latest first", action: onShowLatest)
                .frame(minHeight: 44)
        }
        .font(.subheadline)
        .buttonStyle(.borderless)
    }
}

/// In place of the rows when sorting and filtering leave none.
struct ArrangementEmptyRow: View {
    let countLeftTheaters: Int
    let onShowLatest: () -> Void
    let onClearFilter: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label(
                countLeftTheaters > 0 ? "These Movies Have Probably Left Theaters" : "No Movies Match This Filter",
                systemImage: countLeftTheaters > 0 ? "film" : "line.3.horizontal.decrease.circle"
            )
        } description: {
            Text(
                countLeftTheaters > 0
                    ? "Soonest first leaves out movies released more than \(WatchlistArrangement.theatricalRunDays) days ago. Latest first includes them."
                    : "Choose All to see every movie you still have to watch."
            )
        } actions: {
            if countLeftTheaters > 0 {
                Button("Show latest first", action: onShowLatest)
            } else {
                Button("Clear filter", action: onClearFilter)
            }
        }
        .buttonStyle(.borderless)
        .listRowSeparator(.hidden)
    }
}
