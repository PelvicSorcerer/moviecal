import SwiftUI

/// The Settings row that picks the page the app opens on.
struct OpeningPagePicker: View {
    let setting: OpeningPageSetting

    /// Nil until they load. Until then only a list already chosen is offered.
    @State private var loadedLists: [WatchlistSummary]?

    /// A list by its ID alone, so a renamed one stays selected.
    private enum Choice: Hashable {
        case search, watchlists, list(String)
    }

    private var lists: [WatchlistSummary] {
        var lists = loadedLists ?? []
        if case .list(let chosen) = setting.page, !lists.contains(where: { $0.id == chosen.id }) {
            lists.append(chosen)
        }
        return lists
    }

    private var choice: Binding<Choice> {
        Binding {
            switch setting.page {
            case .search: .search
            case .watchlists: .watchlists
            case .list(let list): .list(list.id)
            }
        } set: { choice in
            switch choice {
            case .search: setting.choose(.search)
            case .watchlists: setting.choose(.watchlists)
            case .list(let id):
                if let list = lists.first(where: { $0.id == id }) { setting.choose(.list(list)) }
            }
        }
    }

    var body: some View {
        Picker("Open App To", selection: choice) {
            Text("Search").tag(Choice.search)
            Text("Watchlists").tag(Choice.watchlists)
            if !lists.isEmpty {
                Divider()
                ForEach(lists) { Text($0.shownName).tag(Choice.list($0.id)) }
            }
        }
        .accessibilityIdentifier("settings.openingPage")
        .task {
            if let lists = await setting.check() { loadedLists = lists }
        }
    }
}
