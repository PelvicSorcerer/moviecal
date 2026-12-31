import SwiftUI

/// Where a vote for a theater will be near, and the ways to choose another place.
struct TheaterPlaceSection: View {
    @Bindable var place: TheaterPlace
    @FocusState private var isFocused: Bool

    var body: some View {
        Section {
            if place.isLoading {
                HStack(spacing: 12) {
                    ProgressView()
                    Text("Getting Your Home ZIP…")
                }
                .accessibilityElement(children: .combine)
            } else if place.isEditing {
                TextField("ZIP code", text: $place.draft)
                    .keyboardType(.numberPad)
                    .textContentType(.postalCode)
                    .focused($isFocused)
                    .onAppear { isFocused = true }
                    .accessibilityIdentifier("vote.zip-field")
            } else if let zip = place.zip {
                LabeledContent(zip == place.home ? "Your home ZIP" : "ZIP code") { Text.zipCode(zip) }
                    .accessibilityIdentifier("vote.zip")
            }
            if !place.isEditing {
                Button("Use Another ZIP", action: place.edit)
                    .accessibilityIdentifier("vote.other-zip")
            }
            Button {
                isFocused = false
                Task {
                    await place.useCurrentLocation()
                    if let problem = place.problem { AccessibilityNotification.Announcement(problem).post() }
                }
            } label: {
                if place.isLocating {
                    HStack(spacing: 12) {
                        ProgressView()
                        Text("Finding Your Location…")
                    }
                } else {
                    Text("Use My Current Location")
                }
            }
            .disabled(place.isLocating)
            .accessibilityIdentifier("vote.location")
            if let home = place.home, place.isEditing || place.zip != home {
                Button("Use Home ZIP (\(home))", action: place.goHome)
                    .accessibilityLabel(Text("Use home ZIP code, \(Text.zipCode(home))"))
            }
        } header: {
            Text("Theaters near")
        } footer: {
            VStack(alignment: .leading, spacing: 4) {
                if let problem = place.problem { Text(problem).foregroundStyle(.red) }
                if place.isEditing, place.home == nil { Text("Enter a ZIP code to find theaters.") }
                Text("Within 30 miles. Everyone voting sees this ZIP code.")
            }
        }
    }
}

/// What the sources of a vote's movies ask for, wherever the movies are shown.
struct VoteCredits: View {
    let tonight: TonightsVote

    var body: some View {
        Section {
            if tonight.area == .home {
                // TMDb asks for this.
                Text("Where movies can be watched at home comes from JustWatch.")
            } else {
                ShowtimesCredits(credits: tonight.credits)
            }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .frame(maxWidth: .infinity)
        .multilineTextAlignment(.center)
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
    }
}

struct VoteMoreButton: View {
    let tonight: TonightsVote
    var isMain = false

    var body: some View {
        let isAtHome = tonight.area == .home
        // Fewer than eight may be left to play tonight.
        VoteButton(title: isAtHome ? "Try 8 More" : "Try More", isMain: isMain) { Task { await tonight.addMore() } }
            .accessibilityIdentifier("vote.more")
    }
}

/// For a vote for a theater that went on until nothing in it plays any more.
struct VoteRanOutView: View {
    let tonight: TonightsVote

    var body: some View {
        VotePage(tonight: tonight) {
            VoteHeading(
                title: "Nothing Left Tonight",
                detail: "The last showing of every movie in this vote has started. You can start another vote, "
                    + "also for watching at home."
            )
            .padding(.top, 60)
        } actions: {
            VoteButton(title: "Start Another Vote", isMain: true) { Task { await tonight.startOver() } }
                .accessibilityIdentifier("vote.another")
            if tonight.onePhone != nil || tonight.vote?.result != nil { VoteMoreButton(tonight: tonight) }
        }
    }
}

/// Whose times to show.
struct VoteTimes: Identifiable {
    let id: OfferedMovie.ID
    let title: String
}

/// All of a movie's showings that the vote knows of. Opening it looks nothing up.
struct VoteTimesView: View {
    let tonight: TonightsVote
    let movie: VoteTimes

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let showings = tonight.movies.first { $0.id == movie.id }?.showings ?? []
        NavigationStack {
            Form {
                if showings.isEmpty {
                    Text("The last showing of this movie has started.")
                }
                ForEach(VoteShowing.theaters(showings)) { theater in
                    Section {
                        TheaterShowtimesView(
                            theater: theater, date: tonight.area.day ?? "", movieTitle: movie.title
                        )
                    }
                }
                Section {
                    Text("Times can change. Check with the theater before you go.")
                    ShowtimesCredits(credits: tonight.credits)
                }
                .font(.subheadline)
            }
            .navigationTitle(movie.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }
}

extension View {
    /// Takes a movie out of the vote the moment its last showing starts, while this
    /// is on screen.
    func leavesOutStartedMovies(of tonight: TonightsVote?) -> some View {
        modifier(StartedMovies(tonight: tonight))
    }
}

private struct StartedMovies: ViewModifier {
    let tonight: TonightsVote?
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content.task(id: scenePhase == .active ? tonight?.nextStart : nil) {
            if scenePhase == .active { await tonight?.waitForNextStart() }
        }
    }
}
