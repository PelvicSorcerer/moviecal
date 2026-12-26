import SwiftUI

/// The sheet with one movie's showtimes near a ZIP code.
struct ShowtimesView: View {
    @State private var viewModel: ShowtimesViewModel
    @Environment(\.dismiss) private var dismiss

    init(viewModel: ShowtimesViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        NavigationStack {
            ShowtimesContentView(viewModel: viewModel)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                    }
                }
        }
        .task(id: viewModel.search) {
            guard viewModel.search != nil else { return }
            await viewModel.load()
            if !Task.isCancelled {
                AccessibilityNotification.Announcement(viewModel.statusText).post()
            }
        }
    }
}

/// The sheet's content, apart from the loading so it can be snapshot-tested.
struct ShowtimesContentView: View {
    let viewModel: ShowtimesViewModel

    var body: some View {
        Form {
            if viewModel.isEditingZip {
                ShowtimesZipSection(viewModel: viewModel)
            } else {
                searchSection
                results
            }
        }
        .navigationTitle("Showtimes")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var searchSection: some View {
        Section {
            DatePicker("Date", selection: selectedDay, in: firstDay..., displayedComponents: .date)
            Button("Change ZIP (\(viewModel.search?.zip ?? ""))") { viewModel.editZip() }
                .accessibilityLabel("Change ZIP code")
                .accessibilityValue(Text(viewModel.search?.zip ?? "").speechSpellsOutCharacters())
        } header: {
            Text(viewModel.movie.title)
                .textCase(nil)
        }
    }

    @ViewBuilder
    private var results: some View {
        switch viewModel.state {
        case .loading:
            Section {
                HStack(spacing: 12) {
                    ProgressView()
                    Text(viewModel.statusText)
                }
                .accessibilityElement(children: .combine)
            }
        case .failed:
            Section {
                Text(viewModel.statusText)
                retryButton
            }
        case .loaded(let response):
            loaded(response)
        }
    }

    @ViewBuilder
    private func loaded(_ response: ShowtimesResponse) -> some View {
        let theaters = response.shownTheaters
        if response.nearbyTheaters.isEmpty {
            Section { Text(viewModel.statusText) }
        }
        ForEach(theaters) { theater in
            Section {
                TheaterShowtimesView(theater: theater, date: viewModel.date, movieTitle: viewModel.movie.title)
            }
        }
        Section {
            if !theaters.isEmpty {
                if let missing = response.missingText { Text(missing) }
                if response.isPartial {
                    Text("There are too many showings nearby to list them all, so some theaters are missing.")
                }
                Text("Times can change. Check with the theater before you go.")
                ForEach(response.credits, id: \.name) { credit in
                    if let link = credit.link {
                        Link("Some showtimes by \(credit.name)", destination: link)
                            .accessibilityHint("Opens in your browser")
                    } else {
                        Text("Some showtimes by \(credit.name)")
                    }
                }
            }
            if let limit = response.limitText { Text(limit) }
            if response.canRetry { retryButton }
        }
        .font(.subheadline)
    }

    private var retryButton: some View {
        Button("Try Again") { viewModel.retry() }
    }

    private var firstDay: Date {
        Calendar.current.startOfDay(for: Self.noon(viewModel.today))
    }

    private var selectedDay: Binding<Date> {
        Binding(
            get: { Self.noon(viewModel.date) },
            set: { viewModel.changeDate(WatchlistArrangement.day($0)) }
        )
    }

    /// Midday on a `yyyy-MM-dd` day here, which exists on every day of the year.
    private static func noon(_ day: String) -> Date {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return .now }
        return Calendar(identifier: .gregorian)
            .date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12)) ?? .now
    }
}

private struct ShowtimesZipSection: View {
    @Bindable var viewModel: ShowtimesViewModel
    @FocusState private var isFocused: Bool

    var body: some View {
        Section {
            TextField("ZIP code", text: $viewModel.zipDraft)
                .keyboardType(.numberPad)
                .textContentType(.postalCode)
                .focused($isFocused)
                .accessibilityIdentifier("showtimes-zip-field")
            Button("Find Theaters") {
                viewModel.submitZip()
                if let error = viewModel.zipError {
                    AccessibilityNotification.Announcement(error).post()
                }
            }
        } header: {
            Text(viewModel.movie.title)
                .textCase(nil)
        } footer: {
            if let error = viewModel.zipError {
                Text(error)
                    .foregroundStyle(.red)
            } else {
                Text("Enter your ZIP code to find theaters. It’s saved on this device until you sign out.")
            }
        }
        .onAppear { isFocused = true }
    }
}

private struct TheaterShowtimesView: View {
    let theater: TheaterShowtimes
    let date: String
    let movieTitle: String

    /// Wide enough for "10:30 PM" at any text size.
    @ScaledMetric(relativeTo: .subheadline) private var showingWidth = 96

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(theater.name)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                if !theater.placeText.isEmpty {
                    Text(theater.placeText)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
            LazyVGrid(
                columns: [GridItem(.adaptive(minimum: showingWidth), alignment: .topLeading)],
                alignment: .leading,
                spacing: 12
            ) {
                ForEach(theater.showings) { showing($0) }
            }
            if let link = theater.ticketsLink {
                Link("Get tickets", destination: link)
                    .frame(minHeight: 44)
                    .accessibilityLabel("Get tickets at \(theater.name)")
                    .accessibilityHint("Opens in your browser")
            }
        }
        // Each link responds by itself, not the whole row.
        .buttonStyle(.borderless)
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func showing(_ showing: TheaterShowtimes.Showing) -> some View {
        let time = showing.timeText(on: date)
        let label = [time, showing.format].compactMap { $0 }.joined(separator: ", ")
        if let link = showing.bookingLink {
            Link(destination: link) {
                chip(time, format: showing.format)
                    .background(Color.accentColor.opacity(0.15), in: .rect(cornerRadius: 8))
            }
            .accessibilityLabel(label)
            .accessibilityHint("Books \(movieTitle) at \(theater.name) in your browser")
        } else {
            chip(showing.soldOut ? "\(time) · Sold out" : time, format: showing.format)
                .foregroundStyle(.secondary)
                .background(Color(.secondarySystemFill), in: .rect(cornerRadius: 8))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(showing.soldOut ? "\(label), sold out" : label)
        }
    }

    private func chip(_ time: String, format: String?) -> some View {
        VStack(spacing: 2) {
            Text(time)
                .font(.subheadline)
            if let format {
                Text(format)
                    .font(.caption)
            }
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, minHeight: 44)
    }
}
