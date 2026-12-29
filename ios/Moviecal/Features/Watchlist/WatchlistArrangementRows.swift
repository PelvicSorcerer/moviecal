import SwiftUI

/// What the sort menu offers above the sorts by date and title.
struct OrderMenuContents: Equatable {
    enum Order: Hashable {
        /// Shows an order. The note is the smaller line below its name.
        case show(WatchlistSort, note: String?)
        /// Starts the one that doesn't exist yet, in its place.
        case make(ListOrderKind)
    }

    struct Action: Equatable {
        let title: String
        /// Nil asks who the order is for.
        let order: ListOrderKind?
    }

    let orders: [Order]
    /// Nil for someone who can't change any order.
    let arrange: Action?
    /// Nil when there is nothing to help with either.
    let help: Action?

    init(_ detail: WatchlistDetail, showing sort: WatchlistSort) {
        let kind = detail.watchlist.kind
        orders = ListOrderKind.allCases.compactMap { order in
            if order == detail.missingOrder { return .make(order) }
            guard detail.offeredSorts.contains(order.sort) else { return nil }
            return .show(order.sort, note: kind == .shared ? Self.note(on: order, detail) : nil)
        }

        let changeable = detail.changeableOrders
        if let shown = sort.order, detail.canChange(shown) {
            arrange = Action(title: "Arrange", order: shown)
            help = detail.canHelp(with: shown) ? Action(title: "Help Me Order", order: shown) : nil
        } else if changeable.count > 1 {
            arrange = Action(title: "Arrange…", order: nil)
            help = changeable.contains(where: detail.canHelp) ? Action(title: "Help Me Order…", order: nil) : nil
        } else if let only = changeable.first {
            arrange = Action(title: "Arrange \(Self.name(of: only, kind))", order: only)
            help = detail.canHelp(with: only) ? Action(title: "Help Me Order", order: only) : nil
        } else {
            arrange = nil
            help = nil
        }
    }

    /// As the actions on an order write it.
    static func name(of order: ListOrderKind, _ kind: WatchlistSummary.Kind) -> String {
        order == .own ? "My Order" : kind == .shared ? "List Order" : "Custom Order"
    }

    private static func note(on order: ListOrderKind, _ detail: WatchlistDetail) -> String {
        if order == .everyones, let everyones = detail.everyonesOrder { return everyones.summary }
        return detail.isKeptByOwner(order) ? "Only the owner can change it" : order.audience
    }
}

/// The one line under the switch: the sort menu, and Pick for Tonight while nothing
/// is picked and no vote is open.
struct ListControlsRow: View {
    let arrangement: WatchlistArrangement
    let detail: WatchlistDetail
    /// False when every movie is watched, so there is nothing to sort.
    let showsSort: Bool
    let onArrangeList: (ListOrderKind) -> Void
    /// Asks who the new order is for.
    let onNewOrder: () -> Void
    /// Help Me Order, for this order or, with nil, for one the person chooses.
    let onHelp: (ListOrderKind?) -> Void
    let onChange: (WatchlistArrangement) -> Void
    /// Opens the vote, or nil where Pick for Tonight isn't offered here.
    let onTonight: (() -> Void)?

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let stacks = dynamicTypeSize.isAccessibilitySize
        let layout = stacks
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 8))
        layout {
            if showsSort {
                // Takes the width it needs first, and Pick for Tonight fits in the rest.
                menu.layoutPriority(1)
            }
            if let onTonight {
                TonightButton(action: onTonight)
                    .frame(maxWidth: .infinity, alignment: stacks ? .leading : .trailing)
            }
        }
        // Each control responds on its own, not the whole row.
        .buttonStyle(.borderless)
        .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
    }

    private var menu: some View {
        let kind = detail.watchlist.kind
        let contents = OrderMenuContents(detail, showing: arrangement.sort)
        return Menu {
            Section {
                ForEach(contents.orders, id: \.self) { order in
                    switch order {
                    case .show(let sort, let note):
                        choice(sort, note: note)
                    case .make(let order):
                        Button("Make \(OrderMenuContents.name(of: order, kind))") { onArrangeList(order) }
                            .accessibilityIdentifier("make-order-button")
                    }
                }
            }
            Section {
                if let arrange = contents.arrange {
                    Button(arrange.title, systemImage: "line.3.horizontal") {
                        if let order = arrange.order { onArrangeList(order) } else { onNewOrder() }
                    }
                    .accessibilityIdentifier("arrange-list-button")
                }
                if let help = contents.help {
                    Button(help.title, systemImage: "rectangle.split.2x1") { onHelp(help.order) }
                        .accessibilityIdentifier("help-me-order-button")
                }
            }
            Section {
                ForEach(detail.offeredSorts.filter { $0.order == nil }, id: \.self) { choice($0) }
            }
            Section {
                Menu("Show: \(arrangement.filter.label)") {
                    Picker("Filter movies", selection: filter) {
                        ForEach(WatchlistFilter.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.inline)
                }
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "arrow.up.arrow.down")
                Text(summary).multilineTextAlignment(.leading)
                Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
            }
            .font(.subheadline)
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .accessibilityLabel("Sort and filter")
        .accessibilityValue(summary)
        .accessibilityIdentifier("sort-and-filter-menu")
    }

    /// A toggle, because a menu shows its second text as a line below the first.
    private func choice(_ sort: WatchlistSort, note: String? = nil) -> some View {
        Toggle(isOn: Binding(get: { arrangement.sort == sort }, set: { _ in show(sort) })) {
            Text(sort.label(for: detail.watchlist.kind))
            if let note { Text(note) }
        }
    }

    private func show(_ sort: WatchlistSort) {
        onChange(WatchlistArrangement(sort: sort, filter: arrangement.filter))
    }

    private var summary: String {
        let sort = arrangement.sort.label(for: detail.watchlist.kind)
        return arrangement.filter == .all ? sort : "\(sort) · \(arrangement.filter.label)"
    }

    private var filter: Binding<WatchlistFilter> {
        Binding(
            get: { arrangement.filter },
            set: { onChange(WatchlistArrangement(sort: arrangement.sort, filter: $0)) }
        )
    }
}

/// Below the last movie while a filter is on.
struct FilterNote: View {
    var body: some View {
        Text("A movie counts as released from its release date. Movies with no release date only show under All.")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .listRowSeparator(.hidden)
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
