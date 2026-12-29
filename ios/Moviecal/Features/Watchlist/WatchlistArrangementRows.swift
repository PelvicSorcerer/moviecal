import SwiftUI

/// The list row that opens the sort and filter choices, and shows the current ones.
struct WatchlistArrangementMenu: View {
    let arrangement: WatchlistArrangement
    let detail: WatchlistDetail
    let onArrangeList: (ListOrderKind) -> Void
    let onNewOrder: () -> Void
    /// Help Me Order, for this order or, with nil, for one the person chooses.
    let onHelp: (ListOrderKind?) -> Void
    let onChange: (WatchlistArrangement) -> Void

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var kind: WatchlistSummary.Kind { detail.watchlist.kind }

    /// The order on screen, when this person may change it.
    private var changeableOrder: ListOrderKind? {
        arrangement.sort.order.flatMap { detail.canChange($0) ? $0 : nil }
    }

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
        VStack(alignment: .leading, spacing: 4) {
            layout {
                menu
                if let changeableOrder {
                    Group {
                        if detail.canHelp(with: changeableOrder) {
                            Button("Help Me Order") { onHelp(changeableOrder) }
                                .accessibilityIdentifier("help-me-order-button")
                        }
                        Button("Arrange") { onArrangeList(changeableOrder) }
                            .accessibilityIdentifier("arrange-list-button")
                    }
                    .font(.subheadline.weight(.semibold))
                    .frame(minHeight: 44)
                    .disabled(arrangement.filter != .all)
                }
            }

            if kind == .shared, let order = arrangement.sort.order {
                audienceLine(order)
            }

            if arrangement.filter != .all {
                Text("A movie counts as released from its release date. Movies with no release date only show under All.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                if changeableOrder != nil {
                    Text("Choose All to move movies.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
        // Only the control itself responds, not the whole row.
        .buttonStyle(.borderless)
    }

    /// Says whose order is on screen, with the way to the other one that people
    /// compare it with, so that nobody has to find it in the menu.
    private func audienceLine(_ order: ListOrderKind) -> some View {
        let text = Text(audience(of: order))
            .foregroundStyle(.secondary)
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                text
                Spacer(minLength: 0)
                otherOrderButton(order)
            }
            VStack(alignment: .leading, spacing: 4) {
                text
                otherOrderButton(order)
            }
        }
        .font(.footnote)
    }

    private func audience(of order: ListOrderKind) -> String {
        if order == .everyones { return detail.everyonesOrder?.summary ?? "" }
        return detail.isKeptByOwner(order)
            ? "\(order.audience). Only the list’s owner can change it." : order.audience
    }

    @ViewBuilder
    private func otherOrderButton(_ order: ListOrderKind) -> some View {
        if order == .list, detail.isArranged(.own) {
            otherOrderButton("Show My Order") { show(.own) }
        } else if order == .list, detail.canChangeOwnOrder {
            otherOrderButton("Make My Order") { onArrangeList(.own) }
        } else if order == .own, detail.isArranged(.list) {
            otherOrderButton("Show List Order") { show(.custom) }
        }
    }

    private func otherOrderButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .frame(minHeight: 44)
            .accessibilityIdentifier("other-order-button")
    }

    private var menu: some View {
        Menu {
            Section {
                ForEach(detail.offeredSorts.filter { $0.order != nil }, id: \.self, content: choice)
                if detail.offersNewOrder {
                    let asks = detail.changeableOrders.count > 1
                    Button(asks ? "Arrange This List…" : "Make My Order", action: onNewOrder)
                        .accessibilityIdentifier("new-order-button")
                }
                if changeableOrder == nil, !detail.changeableOrders.isEmpty {
                    Button(detail.changeableOrders.count > 1 ? "Help Me Order…" : "Help Me Order") { onHelp(nil) }
                        .accessibilityIdentifier("help-me-order-menu-button")
                }
            }
            Section {
                ForEach(detail.offeredSorts.filter { $0.order == nil }, id: \.self, content: choice)
            }
            Picker("Filter movies", selection: filter) {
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

    /// A toggle, because a menu shows its second text as a line below the first.
    private func choice(_ sort: WatchlistSort) -> some View {
        Toggle(isOn: Binding(get: { arrangement.sort == sort }, set: { _ in show(sort) })) {
            Text(sort.label(for: kind))
            if kind == .shared, let order = sort.order { Text(order.audience) }
        }
    }

    private func show(_ sort: WatchlistSort) {
        onChange(WatchlistArrangement(sort: sort, filter: arrangement.filter))
    }

    private var summary: String {
        arrangement.filter == .all
            ? arrangement.sort.label(for: kind)
            : "\(arrangement.sort.label(for: kind)) · \(arrangement.filter.label)"
    }

    private var filter: Binding<WatchlistFilter> {
        Binding(
            get: { arrangement.filter },
            set: { onChange(WatchlistArrangement(sort: arrangement.sort, filter: $0)) }
        )
    }
}

/// Asked before a new order is started on a shared list, so that nobody
/// changes everyone's order by mistake.
struct OrderAudienceView: View {
    var onlyOwnerCanChange = false
    let onChoose: (ListOrderKind) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        NavigationStack {
            OrderAudienceChoices(onlyOwnerCanChange: onlyOwnerCanChange, onChoose: onChoose)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { dismiss() }
                    }
                }
        }
        // At half height the largest text would hide the second answer.
        .presentationDetents(dynamicTypeSize.isAccessibilitySize ? [.large] : [.medium, .large])
    }
}

/// The question alone, which Help Me Order asks too.
struct OrderAudienceChoices: View {
    /// Then the person asked is the owner, since nobody else has this choice to make.
    let onlyOwnerCanChange: Bool
    let onChoose: (ListOrderKind) -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                Text("Who is this order for?")
                    .font(.title3.bold())
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.bottom, 4)
                choice(
                    .list, "Everyone on the list",
                    onlyOwnerCanChange
                        ? "You all see it, and only you can change it." : "You all see it, and anyone can change it."
                )
                choice(.own, "Just me", "Only you see it. It counts toward everyone’s order.")
            }
            .padding([.horizontal, .bottom])
        }
    }

    private func choice(_ order: ListOrderKind, _ title: String, _ detail: String) -> some View {
        OrderChoiceButton(title: title, detail: detail) { onChoose(order) }
            .accessibilityIdentifier(order == .own ? "order-for-me-button" : "order-for-everyone-button")
    }
}

/// One answer to a question about a shared list's orders.
struct OrderChoiceButton: View {
    let title: String
    let detail: String
    var isChosen = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.headline)
                    Text(detail).font(.subheadline).foregroundStyle(Color.secondary)
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                if isChosen { Image(systemName: "checkmark").font(.headline).accessibilityHidden(true) }
            }
            .padding()
            .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 14))
        }
        .accessibilityAddTraits(isChosen ? .isSelected : [])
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
