import SwiftUI

/// The best seats of one theater, each with its layout on top to compare with the
/// seat map on a ticket site.
struct TheaterSeatsView: View {
    let bestSeats: BestSeats
    let theaterId: String
    let theaterName: String
    /// The auditoriums in the showtimes this was opened from.
    var playing: [String] = []

    @State private var editing: SeatNoteForm.Subject?
    @State private var deleting: SeatNote?

    var body: some View {
        let notes = bestSeats.notes(at: theaterId)
        let others = bestSeats.withoutNote(playing, at: theaterId)
        Form {
            BestSeatsLoadRows(bestSeats: bestSeats)
            if bestSeats.isLoaded {
                Section {
                    if notes.isEmpty { Text("No best seats saved here yet.") }
                    ForEach(notes) { note in
                        Button { editing = .init(note: note) } label: { SeatNoteRow(note: note) }
                            .accessibilityHint("Opens it to change or delete")
                            .swipeActions {
                                Button("Delete") { deleting = note }.tint(.red)
                            }
                    }
                    Button("Add an Auditorium") { editing = .init() }
                        .accessibilityIdentifier("add-seat-note")
                } header: {
                    Text(theaterName).textCase(nil)
                } footer: {
                    Text("""
                        Describe what the seats look like, and you can recognize the auditorium on the ticket site’s \
                        seat map. Only you can see this.
                        """)
                }
                if !others.isEmpty {
                    Section("In These Showtimes") {
                        ForEach(others, id: \.self) { auditorium in
                            Button("Add Auditorium \(auditorium)") { editing = .init(auditorium: auditorium) }
                        }
                    }
                }
            }
        }
        .navigationTitle("Best Seats")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $editing) {
            SeatNoteForm(bestSeats: bestSeats, theaterId: theaterId, theaterName: theaterName, subject: $0)
        }
        .deletesSeatNote($deleting, from: bestSeats)
    }
}

/// That the notes are loading, or couldn't be.
struct BestSeatsLoadRows: View {
    let bestSeats: BestSeats

    var body: some View {
        if let error = bestSeats.loadError {
            Section {
                Text(error)
                Button("Try Again") { Task { await bestSeats.load() } }
                    .accessibilityLabel("Try loading best seats again")
            }
        } else if !bestSeats.isLoaded {
            Section {
                HStack(spacing: 12) {
                    ProgressView()
                    Text("Loading your best seats…")
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

private struct SeatNoteRow: View {
    let note: SeatNote

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let layout = note.layout {
                Text(layout)
                Text(note.rowsText).font(.headline)
                Text("Auditorium \(note.auditorium)").font(.subheadline).foregroundStyle(.secondary)
            } else {
                Text("Auditorium \(note.auditorium)")
                Text(note.rowsText).font(.headline)
            }
        }
        .foregroundStyle(Color.primary)
        .multilineTextAlignment(.leading)
        .accessibilityElement(children: .combine)
    }
}

/// Adding best seats, or changing them.
struct SeatNoteForm: View {
    struct Subject: Identifiable {
        let id = UUID()
        /// Nil to add one.
        var note: SeatNote?
        var auditorium = ""
    }

    let bestSeats: BestSeats
    let theaterId: String
    let theaterName: String
    private let subject: Subject
    private let original: SeatNoteDraft
    @State private var draft: SeatNoteDraft
    @State private var isSaving = false
    @State private var errorMessage: String?
    @State private var deleting: SeatNote?
    @Environment(\.dismiss) private var dismiss

    init(
        bestSeats: BestSeats, theaterId: String, theaterName: String, subject: Subject, errorMessage: String? = nil
    ) {
        self.bestSeats = bestSeats
        self.theaterId = theaterId
        self.theaterName = theaterName
        self.subject = subject
        original = subject.note.map { SeatNoteDraft($0) } ?? SeatNoteDraft(auditorium: subject.auditorium)
        _draft = State(initialValue: original)
        _errorMessage = State(initialValue: errorMessage)
    }

    var body: some View {
        NavigationStack {
            Form {
                if let errorMessage {
                    Section { Text(errorMessage).foregroundStyle(.red) }
                }
                field("Auditorium Number", "Such as 11", $draft.auditorium, id: "auditorium")
                field("What the Seats Look Like", "Such as two aisles, four seats on each side", $draft.layout, id: "layout")
                field("Rows to Buy In", "Such as F, G", $draft.rows, id: "rows")
                field("Best Row, If There Is One", "Such as F", $draft.bestRow, id: "best-row")
                if let note = subject.note {
                    Section {
                        Button("Delete", role: .destructive) { deleting = note }
                            .disabled(isSaving)
                    }
                }
            }
            .navigationTitle(theaterName)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }
                        .disabled(isSaving || !draft.isComplete)
                }
            }
            .deletesSeatNote($deleting, from: bestSeats) { dismiss() }
        }
        .interactiveDismissDisabled(isSaving || draft != original)
    }

    private func field(_ title: String, _ example: String, _ text: Binding<String>, id: String) -> some View {
        Section {
            TextField(title, text: text, prompt: Text(example), axis: .vertical)
                .autocorrectionDisabled()
                .accessibilityIdentifier("seat-note-\(id)")
        } header: {
            Text(title).textCase(nil)
        }
    }

    private func save() async {
        isSaving = true
        defer { isSaving = false }
        errorMessage = await bestSeats.save(draft, replacing: subject.note?.id, at: theaterId, named: theaterName)
        AccessibilityNotification.Announcement(errorMessage ?? "Best seats saved").post()
        if errorMessage == nil { dismiss() }
    }
}

/// Every theater with best seats, for Settings.
struct SavedSeatsView: View {
    let bestSeats: BestSeats

    var body: some View {
        Form {
            BestSeatsLoadRows(bestSeats: bestSeats)
            if bestSeats.isLoaded {
                Section {
                    if bestSeats.theaters.isEmpty { Text("No best seats saved yet.") }
                    ForEach(bestSeats.theaters) { theater in
                        NavigationLink {
                            TheaterSeatsView(bestSeats: bestSeats, theaterId: theater.id, theaterName: theater.name)
                        } label: {
                            LabeledContent(theater.name, value: theater.notes.count.formatted())
                        }
                    }
                } footer: {
                    Text("To add another theater, open a movie’s showtimes and tap Best Seats under that theater.")
                }
            }
        }
        .navigationTitle("Best Seats")
        .navigationBarTitleDisplayMode(.inline)
        .task { await bestSeats.load() }
    }
}

private extension View {
    /// Asks before deleting, and says when that didn't work.
    func deletesSeatNote(
        _ note: Binding<SeatNote?>, from bestSeats: BestSeats, onDeleted: @escaping () -> Void = {}
    ) -> some View {
        modifier(SeatNoteDeletion(note: note, bestSeats: bestSeats, onDeleted: onDeleted))
    }
}

private struct SeatNoteDeletion: ViewModifier {
    @Binding var note: SeatNote?
    let bestSeats: BestSeats
    let onDeleted: () -> Void
    @State private var errorMessage: String?

    func body(content: Content) -> some View {
        content
            .alert(
                "Delete These Best Seats?", isPresented: isShown($note), presenting: note
            ) { note in
                Button("Delete", role: .destructive) {
                    Task {
                        errorMessage = await bestSeats.delete(note)
                        if errorMessage == nil { onDeleted() }
                    }
                }
                Button("Cancel", role: .cancel) {}
            } message: { note in
                Text("This deletes what you saved for auditorium \(note.auditorium). This cannot be undone.")
            }
            .alert("Couldn’t Delete", isPresented: isShown($errorMessage)) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(errorMessage ?? "")
            }
    }

    private func isShown<Value>(_ value: Binding<Value?>) -> Binding<Bool> {
        Binding(get: { value.wrappedValue != nil }, set: { if !$0 { value.wrappedValue = nil } })
    }
}
