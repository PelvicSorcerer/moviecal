import SwiftUI

/// The "Import a List" sheet, opened from the Watchlists tab.
struct ImportListView: View {
    @State private var viewModel: ImportListViewModel
    @State private var isConfirmingClose = false
    @Environment(\.dismiss) private var dismiss
    private let apiClient: APIClient

    init(apiClient: APIClient) {
        self.apiClient = apiClient
        _viewModel = State(initialValue: ImportListViewModel(apiClient: apiClient))
    }

    var body: some View {
        NavigationStack {
            ImportListContentView(viewModel: viewModel, apiClient: apiClient, onDone: { dismiss() })
                .navigationTitle("Import a List")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close") {
                            if viewModel.hasUnsavedWork {
                                isConfirmingClose = true
                            } else {
                                dismiss()
                            }
                        }
                        .disabled(viewModel.isSaving)
                        .confirmationDialog(
                            "Discard this import?",
                            isPresented: $isConfirmingClose,
                            titleVisibility: .visible
                        ) {
                            Button("Discard", role: .destructive) {
                                viewModel.startOver()
                                dismiss()
                            }
                        }
                    }
                }
        }
        .interactiveDismissDisabled(viewModel.isSaving || viewModel.hasUnsavedWork)
        .makesWayForInvite(hasUnsavedWork: viewModel.isSaving || viewModel.hasUnsavedWork)
        .task { await viewModel.loadLists() }
    }
}

struct ImportListContentView: View {
    @Bindable var viewModel: ImportListViewModel
    let apiClient: APIClient
    let onDone: () -> Void

    @State private var picking: ImportListViewModel.Row?

    var body: some View {
        Group {
            switch viewModel.listsState {
            case .loading:
                ProgressView()
            case .failed:
                ContentUnavailableView {
                    Label("Couldn't Load Watchlists", systemImage: "exclamationmark.triangle")
                } actions: {
                    Button("Retry") {
                        Task { await viewModel.loadLists() }
                    }
                }
            case .loaded(let lists) where lists.isEmpty:
                ContentUnavailableView(
                    "No Lists to Add To",
                    systemImage: "bookmark",
                    description: Text("You can't add movies to any of your watchlists.")
                )
            case .loaded:
                if viewModel.isDone {
                    done
                } else if viewModel.rows == nil {
                    paste
                } else {
                    check
                }
            }
        }
        .onChange(of: viewModel.inputError) { _, error in
            if let error { AccessibilityNotification.Announcement(error).post() }
        }
        .onChange(of: viewModel.isMatching) { _, isMatching in
            if !isMatching { AccessibilityNotification.Announcement(viewModel.statusText).post() }
        }
        .onChange(of: viewModel.saveResult) { _, result in
            if result != nil { AccessibilityNotification.Announcement(viewModel.saveResultText).post() }
        }
        .sheet(item: $picking) { row in
            ImportMoviePickerView(row: row, apiClient: apiClient) { movie in
                viewModel.choose(movie, forRow: row.id)
            }
        }
    }

    private var listPicker: some View {
        Picker("Save to", selection: $viewModel.watchlistId) {
            ForEach(viewModel.lists) { list in
                Text(list.kind == .personal ? "My Watchlist" : list.name).tag(list.id)
            }
        }
        .disabled(viewModel.isSaving)
    }

    private var paste: some View {
        Form {
            Section {
                listPicker
            }
            Section {
                TextEditor(text: $viewModel.text)
                    .frame(minHeight: 220)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .accessibilityLabel("Movie titles")
                    .accessibilityIdentifier("import-titles")
            } header: {
                Text("Movie titles")
            } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    Text("One title per line. Adding the year helps tell remakes apart.")
                    if let error = viewModel.inputError {
                        Label(error, systemImage: "exclamationmark.circle")
                            .foregroundStyle(.red)
                    }
                }
            }
            Section {
                Button("Find Matches") { viewModel.findMatches() }
            }
        }
    }

    private var check: some View {
        List {
            if viewModel.saveResult != nil {
                Section {
                    Text(viewModel.saveResultText)
                }
            }
            Section {
                listPicker
                Button("Start Over") { viewModel.startOver() }
                    .disabled(viewModel.isSaving)
            }
            if !viewModel.statusText.isEmpty {
                Section {
                    Text(viewModel.statusText)
                        .foregroundStyle(.secondary)
                }
            }
            if !viewModel.needsCheck.isEmpty {
                Section {
                    ForEach(viewModel.needsCheck) { row in
                        ImportCheckRow(
                            row: row,
                            onChoose: { picking = row },
                            onRemove: { viewModel.remove(row.id) }
                        )
                    }
                    if viewModel.hasFailedSearches {
                        Button("Retry Failed Searches") { viewModel.retryFailedSearches() }
                    }
                } header: {
                    Text("Check these (\(viewModel.needsCheck.count))")
                } footer: {
                    Text("Choose the right movie, or these will not be saved.")
                }
            }
            if !viewModel.matched.isEmpty {
                Section("Matched (\(viewModel.matched.count))") {
                    ForEach(viewModel.matched) { row in
                        ImportMatchedRow(
                            row: row,
                            isSaving: viewModel.isSaving,
                            onChange: { picking = row },
                            onRemove: { viewModel.remove(row.id) }
                        )
                    }
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            if viewModel.rows?.isEmpty == false {
                Button {
                    Task { await viewModel.save() }
                } label: {
                    Text(viewModel.isSaving
                        ? "Saving…"
                        : "Save \(ImportListViewModel.count(viewModel.saveCount, "movie"))")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .disabled(!viewModel.canSave)
                .padding()
                .background(.bar)
            }
        }
    }

    private var done: some View {
        ContentUnavailableView {
            Label("Import Saved", systemImage: "checkmark.circle")
        } description: {
            Text(viewModel.saveResultText)
        } actions: {
            Button("Done", action: onDone)
                .buttonStyle(.borderedProminent)
            if viewModel.orderedList != nil {
                Button("Help Me Order", action: viewModel.startHelping)
                    .accessibilityIdentifier("import-help-order")
            }
            Button("Import Another List") { viewModel.startOver() }
        }
        .sheet(item: Binding(
            get: { viewModel.helper },
            set: { if $0 == nil { viewModel.finishHelping() } }
        )) { helper in
            HelpMeOrderView(helper: helper).closesWhenNavigating()
        }
    }
}

private struct ImportCheckRow: View {
    let row: ImportListViewModel.Row
    let onChoose: () -> Void
    let onRemove: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(row.line)
                .font(.headline)
            if row.status == .failed, let text = row.failureText {
                Text(text)
                    .font(.subheadline)
                    .foregroundStyle(.red)
            }
            ImportRowButtons {
                Button("Choose Movie", action: onChoose)
                    .accessibilityLabel("Choose a movie for \(row.line)")
                Button("Remove", role: .destructive, action: onRemove)
                    .accessibilityLabel("Remove \(row.line)")
            }
        }
    }
}

private struct ImportMatchedRow: View {
    let row: ImportListViewModel.Row
    let isSaving: Bool
    let onChange: () -> Void
    let onRemove: () -> Void

    var body: some View {
        if let movie = row.movie {
            VStack(alignment: .leading, spacing: 4) {
                ImportMovieSummary(movie: movie) {
                    Text("From your list: \(row.line)")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    if row.saveFailed {
                        Text("Not saved yet.")
                            .font(.footnote.bold())
                            .foregroundStyle(.red)
                    }
                }
                ImportRowButtons {
                    Button("Change", action: onChange)
                        .accessibilityLabel("Change \(movie.title)")
                    Button("Remove", role: .destructive, action: onRemove)
                        .accessibilityLabel("Remove \(movie.title)")
                }
                .disabled(isSaving)
            }
        }
    }
}

/// Side by side, or stacked at accessibility text sizes.
private struct ImportRowButtons<Content: View>: View {
    @ViewBuilder let content: Content
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(spacing: 24))
        layout {
            content
                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
        }
        .font(.subheadline)
        // Only the control itself responds, not the whole row.
        .buttonStyle(.borderless)
    }
}

/// Poster, title and release date, with room for more lines under them. At
/// accessibility text sizes the poster goes, so the text keeps the full width.
struct ImportMovieSummary<Detail: View>: View {
    let movie: MovieSearchResult
    @ViewBuilder let detail: Detail
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            if !dynamicTypeSize.isAccessibilitySize {
                AsyncImage(url: posterURL) { phase in
                    if let image = phase.image {
                        image.resizable().aspectRatio(contentMode: .fill)
                    } else {
                        Image(systemName: "film")
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(Color(.secondarySystemFill))
                    }
                }
                .frame(width: 40, height: 60)
                .clipShape(RoundedRectangle(cornerRadius: 4))
                .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(movie.title)
                    .font(.headline)
                Text(Movie.formattedReleaseDate(movie.releaseDate))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                detail
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    private var posterURL: URL? {
        guard let posterPath = movie.posterPath, !posterPath.isEmpty else { return nil }
        return URL(string: "https://image.tmdb.org/t/p/w200\(posterPath)")
    }
}
