import SwiftUI

/// The sheet with one movie's showtimes near a ZIP code.
struct ShowtimesView: View {
    @State private var viewModel: ShowtimesViewModel
    @Environment(BestSeats.self) private var bestSeats: BestSeats?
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
        .task { await viewModel.begin() }
        .task { await bestSeats?.load() }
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
    @Environment(BestSeats.self) private var bestSeats: BestSeats?

    var body: some View {
        Form {
            if viewModel.isEditingZip {
                ShowtimesZipSection(viewModel: viewModel)
            } else {
                searchSection
                if let bestSeats, bestSeats.loadError != nil, hasTheaters {
                    BestSeatsLoadRows(bestSeats: bestSeats)
                }
                ShowtimesResults(viewModel: viewModel) { theater in
                    TheaterShowtimesView(
                        theater: theater, date: viewModel.date, movieTitle: viewModel.movie.title, bestSeats: bestSeats
                    )
                    if let bestSeats { bestSeatsLink(theater, bestSeats) }
                }
            }
        }
        .navigationTitle("Showtimes")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var hasTheaters: Bool {
        if case .loaded(let response) = viewModel.state { !response.shownTheaters.isEmpty } else { false }
    }

    private func bestSeatsLink(_ theater: TheaterShowtimes, _ bestSeats: BestSeats) -> some View {
        let count = bestSeats.notes(at: theater.id).count
        return NavigationLink {
            TheaterSeatsView(
                bestSeats: bestSeats, theaterId: theater.id, theaterName: theater.name,
                playing: theater.showings.compactMap(\.auditorium)
            )
        } label: {
            LabeledContent("Best Seats") { if count > 0 { Text(count.formatted()) } }
        }
        .accessibilityLabel("Best seats at \(theater.name)")
        .accessibilityValue(count > 0 ? "\(count) saved" : "")
    }

    private var searchSection: some View {
        Section {
            DatePicker("Date", selection: selectedDay, in: firstDay..., displayedComponents: .date)
            ShowtimesPlaceRows(viewModel: viewModel)
        } header: {
            Text(viewModel.movie.title)
                .textCase(nil)
        }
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

/// The theaters found, or why there are none, with the notes and credits that go
/// with them.
struct ShowtimesResults<Theater: View>: View {
    let viewModel: ShowtimesViewModel
    @ViewBuilder let theater: (TheaterShowtimes) -> Theater

    var body: some View {
        switch viewModel.state {
        case .loading:
            Section {
                HStack(spacing: 12) {
                    ProgressView()
                    Text(viewModel.statusText)
                }
                .accessibilityElement(children: .combine)
            }
        case .failed, .busy:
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
            Section { self.theater(theater) }
        }
        Section {
            if !theaters.isEmpty {
                if let missing = response.missingText { Text(missing) }
                if response.isPartial {
                    Text("There are too many showings nearby to list them all, so some theaters are missing.")
                }
                Text("Times can change. Check with the theater before you go.")
                ShowtimesCredits(credits: response.credits)
            }
            if let busy = response.busyText { Text(busy) }
            if let limit = response.limitText { Text(limit) }
            if response.canRetry { retryButton }
        }
        .font(.subheadline)
    }

    private var retryButton: some View {
        Button("Try Again") { viewModel.retry() }
    }
}

/// What a source's terms ask for wherever its times are shown.
struct ShowtimesCredits: View {
    let credits: [ShowtimesSource.Credit]

    var body: some View {
        ForEach(credits, id: \.name) { credit in
            if let link = credit.link {
                Link("Some showtimes by \(credit.name)", destination: link)
                    .accessibilityHint("Opens in your browser")
            } else {
                Text("Some showtimes by \(credit.name)")
            }
        }
    }
}

/// Where the showtimes are, and the ways to look somewhere else.
struct ShowtimesPlaceRows: View {
    let viewModel: ShowtimesViewModel

    var body: some View {
        if let zip = viewModel.search?.zip {
            LabeledContent(viewModel.isAtHome ? "Home ZIP code" : "ZIP code") { Text.zipCode(zip) }
                .accessibilityIdentifier("showtimes-zip")
        }
        Button("Use Another ZIP") { viewModel.editZip() }
        ElsewhereButtons(viewModel: viewModel)
        if let zip = viewModel.zipToSaveAsHome {
            Button("Save \(zip) as Home ZIP") {
                Task {
                    await viewModel.saveAsHome()
                    AccessibilityNotification.Announcement(viewModel.homeError ?? "Home ZIP code saved").post()
                }
            }
            .disabled(viewModel.isSavingHome)
            .accessibilityLabel(Text("Save \(Text.zipCode(zip)) as home ZIP code"))
        }
        if let error = viewModel.homeError { Text(error).foregroundStyle(.red) }
    }
}

/// The current location, and the home ZIP code when the lookup is elsewhere.
private struct ElsewhereButtons: View {
    let viewModel: ShowtimesViewModel

    var body: some View {
        Button {
            Task {
                await viewModel.useCurrentLocation()
                if let error = viewModel.zipError { AccessibilityNotification.Announcement(error).post() }
            }
        } label: {
            if viewModel.isLocating {
                HStack(spacing: 12) {
                    ProgressView()
                    Text("Finding Your Location…")
                }
            } else {
                Text("Use My Current Location")
            }
        }
        .disabled(viewModel.isLocating)
        .accessibilityIdentifier("showtimes-location")
        if let home = viewModel.otherHomeZip {
            Button("Use Home ZIP (\(home))") { viewModel.goHome() }
                .accessibilityLabel(Text("Use home ZIP code, \(Text.zipCode(home))"))
        }
    }
}

extension Text {
    /// VoiceOver reads it digit by digit.
    static func zipCode(_ zip: String) -> Text { Text(verbatim: zip).speechSpellsOutCharacters() }
}

struct ShowtimesZipSection: View {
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
            ElsewhereButtons(viewModel: viewModel)
        } header: {
            Text(viewModel.movie.title)
                .textCase(nil)
        } footer: {
            if let error = viewModel.zipError {
                Text(error)
                    .foregroundStyle(.red)
            } else {
                Text(viewModel.homeZip == nil
                    ? "Enter your ZIP code to find theaters. It’s saved on this device until you sign out."
                    : "Enter a ZIP code to find theaters there. Your home ZIP code stays the same.")
            }
        }
        .onAppear { isFocused = true }
    }
}

struct TheaterShowtimesView: View {
    let theater: TheaterShowtimes
    let date: String
    let movieTitle: String
    /// With these, each time has its auditorium and the person's rows there.
    var bestSeats: BestSeats?

    var body: some View {
        TheaterTimes(theater: theater) { showing($0) } footer: {
            if let link = theater.ticketsLink {
                Link("Get tickets", destination: link)
                    .frame(minHeight: 44)
                    .accessibilityLabel("Get tickets at \(theater.name)")
                    .accessibilityHint("Opens in your browser")
            }
        }
    }

    @ViewBuilder
    private func showing(_ showing: TheaterShowtimes.Showing) -> some View {
        let time = showing.timeText(on: date)
        let auditorium = bestSeats.flatMap { _ in showing.auditorium.map(Auditorium.tidy) }.flatMap { $0.isEmpty ? nil : $0 }
        let rows = bestSeats?.note(for: auditorium, at: theater.id)?.rowsText
        let label = [time, showing.format, auditorium.map { "auditorium \($0)" }, rows.map { "your best seats: \($0)" }]
            .compactMap { $0 }.joined(separator: ", ")
        if let link = showing.bookingLink {
            Link(destination: link) {
                ShowtimeChip(time: time, format: showing.format, auditorium: auditorium, rows: rows)
                    .background(Color.accentColor.opacity(0.15), in: .rect(cornerRadius: 8))
            }
            .accessibilityLabel(label)
            .accessibilityHint("Books \(movieTitle) at \(theater.name) in your browser")
        } else {
            ShowtimeChip(
                time: showing.soldOut ? "\(time) · Sold out" : time, format: showing.format,
                auditorium: auditorium, rows: rows
            )
                .foregroundStyle(.secondary)
                .background(Color(.secondarySystemFill), in: .rect(cornerRadius: 8))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(showing.soldOut ? "\(label), sold out" : label)
        }
    }
}

/// A theater's name and place, over a grid of its times.
struct TheaterTimes<Chip: View, Footer: View>: View {
    let theater: TheaterShowtimes
    @ViewBuilder let chip: (TheaterShowtimes.Showing) -> Chip
    @ViewBuilder let footer: Footer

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
                ForEach(theater.showings) { chip($0) }
            }
            footer
        }
        // Each link responds by itself, not the whole row.
        .buttonStyle(.borderless)
        .padding(.vertical, 4)
    }
}

struct ShowtimeChip: View {
    let time: String
    let format: String?
    var auditorium: String?
    /// The person's own, for that auditorium.
    var rows: String?

    var body: some View {
        VStack(spacing: 2) {
            Text(time)
                .font(.subheadline)
            if let format {
                Text(format)
                    .font(.caption)
            }
            if let auditorium {
                Text("Aud. \(auditorium)")
                    .font(.caption)
            }
            if let rows {
                Text(rows)
                    .font(.caption.bold())
                    .lineLimit(4)
            }
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, minHeight: 44)
    }
}
