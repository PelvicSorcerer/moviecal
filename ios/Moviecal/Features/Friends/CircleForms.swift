import SwiftUI

/// What friends will and won't see. Nobody starts or joins without passing it.
struct WhatFriendsSee: View {
    var body: some View {
        // The same words as the website's invite page (`friends/join/[token]/page.tsx`).
        Section {
            row("Your name", isSeen: true)
            row("Movies you want to see that they do too", isSeen: true)
        } header: {
            Text("They’ll see")
        } footer: {
            Text("Movies you want to see are the ones on My Watchlist, plus any shared list you choose to compare.")
        }
        Section("They won’t see") {
            row("The rest of your movies", isSeen: false)
            row("What you’ve watched", isSeen: false)
            row("Your email or your lists", isSeen: false)
        }
    }

    private func row(_ text: String, isSeen: Bool) -> some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: isSeen ? "checkmark" : "xmark")
                .foregroundStyle(isSeen ? Color.green : Color.secondary)
                .accessibilityHidden(true)
        }
        // Said in full, since the heading may be far back.
        .accessibilityLabel("They \(isSeen ? "will" : "won’t") see: \(text)")
    }
}

/// A name's field, with nothing suggested.
private struct CircleNameField: View {
    let label: String
    let limit: CircleNameLimit
    @Binding var name: String

    var body: some View {
        TextField(label, text: $name)
            .textInputAutocapitalization(.words)
            .autocorrectionDisabled()
            .submitLabel(.done)
        if let problem = limit.problem(with: name) { FormProblem(message: problem) }
    }
}

private struct FormProblem: View {
    let message: String?

    var body: some View {
        if let message {
            Label(message, systemImage: "exclamationmark.circle")
                .foregroundStyle(.red)
                .accessibilityIdentifier("circle-form.error")
                .onChange(of: message, initial: true) { AccessibilityNotification.Announcement(message).post() }
        }
    }
}

/// The large button at the end of a form, past what friends will see.
private struct FormButton: View {
    let title: String
    let working: String
    let isWorking: Bool
    let action: () async -> Void

    var body: some View {
        Button { Task { await action() } } label: {
            HStack {
                if isWorking { ProgressView() }
                Text(isWorking ? working : title)
            }
            .fontWeight(.semibold)
            .frame(maxWidth: .infinity, minHeight: 36)
        }
        .buttonStyle(.borderedProminent)
    }
}

/// The sheet that starts a circle.
struct StartCircleView: View {
    /// Returns what went wrong, or nil when the circle was started.
    let onStart: (_ name: String, _ memberName: String) async -> String?

    @State private var name = ""
    @State private var memberName = ""
    @State private var problem: String?
    @State private var isStarting = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    CircleNameField(label: "Circle’s name", limit: .circle, name: $name)
                        .accessibilityIdentifier("start-circle.name")
                } footer: {
                    Text("Such as “Friday Crew”.")
                }
                Section {
                    CircleNameField(label: "Your name", limit: .person, name: $memberName)
                        .accessibilityIdentifier("start-circle.your-name")
                } footer: {
                    Text("The friends you invite see both names.")
                }
                WhatFriendsSee()
                Section {
                    FormProblem(message: problem)
                    FormButton(title: "Start Circle", working: "Starting…", isWorking: isStarting, action: start)
                        .disabled(!CircleNameLimit.circle.allows(name) || !CircleNameLimit.person.allows(memberName))
                        .accessibilityIdentifier("start-circle.start")
                } footer: {
                    Text("You can leave at any time.")
                }
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            }
            .disabled(isStarting)
            .navigationTitle("Start a Circle")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(isStarting)
                }
            }
        }
        .interactiveDismissDisabled(isStarting)
        .makesWayForInvite(hasUnsavedWork: isStarting || !name.isEmpty || !memberName.isEmpty)
    }

    private func start() async {
        guard !isStarting else { return }
        isStarting = true
        problem = await onStart(name, memberName)
        isStarting = false
        if problem == nil { dismiss() }
    }
}

/// The sheet that joins a circle from a pasted link.
struct JoinCircleView: View {
    @State private var viewModel: JoinCircleViewModel
    @Environment(\.dismiss) private var dismiss

    init(friends: FriendsViewModel) {
        _viewModel = State(initialValue: JoinCircleViewModel(friends: friends))
    }

    var body: some View {
        JoinCircleSheet(viewModel: viewModel, onClose: { dismiss() })
            .makesWayForInvite(hasUnsavedWork: viewModel.isJoining || !viewModel.text.isEmpty)
    }
}

/// What the sheet shows for a pasted or a tapped link.
struct JoinCircleSheet: View {
    let viewModel: JoinCircleViewModel
    let onClose: () -> Void
    /// For a tapped link: the person is in the circle, after closing.
    var onJoined: () -> Void = {}
    /// For a tapped link: brings up the sign-in screen.
    var onSignIn: () -> Void = {}

    var body: some View {
        NavigationStack {
            JoinCircleContentView(viewModel: viewModel, onClose: onClose, onJoined: onJoined, onSignIn: onSignIn)
                .navigationTitle("Join a Circle")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel", action: onClose).disabled(viewModel.isJoining)
                    }
                }
        }
        .interactiveDismissDisabled(viewModel.isJoining)
        .onChange(of: viewModel.step) { _, step in
            if step != .checking { AccessibilityNotification.ScreenChanged().post() }
        }
    }
}

/// The sheet's content, apart from it so each step can be snapshot-tested.
struct JoinCircleContentView: View {
    @Bindable var viewModel: JoinCircleViewModel
    let onClose: () -> Void
    var onJoined: () -> Void = {}
    var onSignIn: () -> Void = {}

    var body: some View {
        switch viewModel.step {
        case .paste, .checking:
            paste
        case .invited(let preview):
            invited(preview)
        case .unavailable:
            ContentUnavailableView {
                Label("This Invite Isn’t Available", systemImage: "link")
            } description: {
                Text("The link may have expired or been replaced. Ask the person who sent it for a new one.")
            } actions: {
                Button("Use Another Link") { viewModel.pasteAnother() }
            }
        case .needsSignIn:
            ContentUnavailableView {
                Label("Sign In to Continue", systemImage: "person.crop.circle")
            } description: {
                Text("You’ve been signed out. Sign in again and your invite will be waiting.")
            } actions: {
                Button("Sign In", action: onSignIn)
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("join-circle.sign-in")
            }
        case .inAnotherCircle(let name, let invitedTo):
            ContentUnavailableView {
                Label("You’re in \(name)", systemImage: "person.2")
            } description: {
                Text("This invite is to \(invitedTo). \(FriendsViewModel.alreadyInCircleMessage)")
            } actions: {
                Button("Done", action: onClose)
                    .accessibilityIdentifier("join-circle.done")
            }
        }
    }

    private var paste: some View {
        Form {
            Section {
                TextField("Invite link", text: $viewModel.text)
                    .keyboardType(.URL)
                    .textContentType(.URL)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .submitLabel(.continue)
                    .onSubmit { Task { await viewModel.check() } }
                    .privacySensitive()
                    .accessibilityIdentifier("join-circle.link")
                FormProblem(message: viewModel.errorMessage)
            } footer: {
                Text("Paste the link you were sent. You’ll see who is in the circle, and what they’ll see, before you join.")
            }
            Section {
                Button(viewModel.step == .checking ? "Checking…" : "Continue") {
                    Task { await viewModel.check() }
                }
                .disabled(viewModel.text.isEmpty)
                .accessibilityIdentifier("join-circle.continue")
            }
        }
        .disabled(viewModel.step == .checking)
    }

    private func invited(_ preview: CirclePreview) -> some View {
        Form {
            VStack(spacing: 12) {
                FriendInitials(names: preview.circle.memberNames, size: .large)
                Text(preview.alreadyJoined ? "You’re in \(preview.circle.name)" : "Join \(preview.circle.name)?")
                    .font(.title.bold())
                    .accessibilityAddTraits(.isHeader)
                Text(preview.whoIsInIt)
                    .foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .listRowBackground(Color.clear)

            if !preview.alreadyJoined {
                Section {
                    CircleNameField(label: "Your name", limit: .person, name: $viewModel.name)
                        .accessibilityIdentifier("join-circle.name")
                } footer: {
                    Text("Type the name your friends know you by.")
                }
                WhatFriendsSee()
            }
            Section {
                FormProblem(message: viewModel.errorMessage)
                FormButton(
                    title: preview.alreadyJoined ? "Done" : "Join", working: "Joining…", isWorking: viewModel.isJoining
                ) {
                    if await viewModel.join() {
                        onClose()
                        onJoined()
                    }
                }
                .disabled(!preview.alreadyJoined && !CircleNameLimit.person.allows(viewModel.name))
                .accessibilityIdentifier("join-circle.join")
                if !preview.alreadyJoined {
                    Button("Not Now", action: onClose)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .accessibilityIdentifier("join-circle.not-now")
                }
            } footer: {
                if !preview.alreadyJoined { Text("You can leave at any time.") }
            }
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
        }
        .disabled(viewModel.isJoining)
    }
}

extension CirclePreview {
    var whoIsInIt: String {
        let names = circle.memberNames
        return names.count == 1
            ? "\(names[0]) uses it to find movies you both want to see."
            : "\(names.formatted(.list(type: .and))) use it to find movies they all want to see."
    }
}

/// The sheet that changes the circle's name or the person's own.
struct CircleNameView: View {
    let title: String
    let label: String
    let footer: String
    let limit: CircleNameLimit
    @State var name: String
    /// Returns what went wrong, or nil when the name was saved.
    let onSave: (String) async -> String?

    @State private var problem: String?
    @State private var isSaving = false
    @State private var hasChanges = false
    @FocusState private var isFocused: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    CircleNameField(label: label, limit: limit, name: $name)
                        .focused($isFocused)
                        .onSubmit { Task { await save() } }
                        .onChange(of: name) { hasChanges = true }
                        .accessibilityIdentifier("circle-name.field")
                    FormProblem(message: problem)
                } footer: {
                    Text(footer)
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }
                        .disabled(!limit.allows(name))
                        .accessibilityIdentifier("circle-name.save")
                }
            }
            .disabled(isSaving)
            .onAppear { isFocused = true }
        }
        .interactiveDismissDisabled(isSaving)
        .makesWayForInvite(hasUnsavedWork: isSaving || hasChanges)
    }

    private func save() async {
        guard !isSaving, limit.allows(name) else { return }
        isSaving = true
        problem = await onSave(name)
        isSaving = false
        if problem == nil { dismiss() }
    }
}
