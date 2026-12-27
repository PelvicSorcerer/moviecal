import SwiftUI

/// Suggestions for one pasted line, with a search for when none is right.
struct ImportMoviePickerView: View {
    let row: ImportListViewModel.Row
    let apiClient: APIClient
    let onPick: (MovieSearchResult) -> Void

    /// How many search results to offer, as on the website.
    private static let maxResults = 10

    @Environment(\.dismiss) private var dismiss
    @State private var query: String
    @State private var found: [MovieSearchResult]?
    @State private var isSearching = false
    @State private var message: String?
    @State private var searchTask: Task<Void, Never>?

    init(row: ImportListViewModel.Row, apiClient: APIClient, onPick: @escaping (MovieSearchResult) -> Void) {
        self.row = row
        self.apiClient = apiClient
        self.onPick = onPick
        _query = State(initialValue: row.title)
    }

    var body: some View {
        NavigationStack {
            List {
                Section("From your list") {
                    Text(row.line)
                }
                Section {
                    TextField("Search for another movie", text: $query)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .onSubmit(search)
                    Button(isSearching ? "Searching…" : "Search", action: search)
                        .disabled(isSearching || query.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                Section {
                    if let message {
                        Text(message)
                            .foregroundStyle(.secondary)
                    } else if options.isEmpty {
                        Text("No suggestions. Try another search.")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(options) { movie in
                        Button {
                            onPick(movie)
                            dismiss()
                        } label: {
                            ImportMovieSummary(movie: movie) {
                                if let overview = movie.overview, !overview.isEmpty {
                                    Text(overview)
                                        .font(.footnote)
                                        .lineLimit(3)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Chooses this movie")
                    }
                }
            }
            .navigationTitle("Choose Movie")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        .onDisappear { searchTask?.cancel() }
    }

    private var options: [MovieSearchResult] {
        found ?? row.suggestions.filter { $0.tmdbId != row.movie?.tmdbId }
    }

    private func search() {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isSearching else { return }
        isSearching = true
        message = nil
        searchTask = Task {
            do {
                let results = try await apiClient.searchMovies(query: trimmed)
                found = Array(results.prefix(Self.maxResults))
                message = results.isEmpty ? "No movies matched that search." : nil
            } catch {
                message = error.tooManyLookupsText ?? "Movie search is unavailable right now. Try again."
            }
            isSearching = false
            if !Task.isCancelled {
                AccessibilityNotification.Announcement(
                    message ?? ImportListViewModel.count(found?.count ?? 0, "result")
                ).post()
            }
        }
    }
}
