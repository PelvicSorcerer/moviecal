import SwiftUI

/// One circle's own screen: who is in it, inviting, names and leaving.
struct CircleView: View {
    let id: FriendCircle.ID
    let viewModel: FriendsViewModel
    /// Nil for a circle whose lists the app can't show yet.
    let onLists: (() -> Void)?
    let onRename: () -> Void
    let onChangeName: () -> Void

    @State private var question: CircleQuestion?
    @State private var isAsking = false

    var body: some View {
        // Empty for a moment while the screen closes, once the circle is gone.
        if let circle = viewModel.circle(id) {
            CircleContentView(
                circle: circle,
                invite: viewModel.link(to: id).invite,
                activity: viewModel.activity(in: id),
                notice: viewModel.notice(in: id),
                errorMessage: viewModel.errorMessage(in: id),
                onInvite: {
                    if viewModel.link(to: id).mayHaveBeenSent {
                        ask(.replaceLink)
                    } else {
                        Task { await viewModel.makeLink(to: id) }
                    }
                },
                onLists: onLists,
                onRename: onRename,
                onChangeName: onChangeName,
                onRemove: { ask(.remove($0)) },
                onLeave: { ask(.leave) },
                onRefresh: { await viewModel.load() }
            )
            .navigationTitle(Text(verbatim: circle.name))
            .navigationBarTitleDisplayMode(.inline)
            .alert(question?.title(in: circle) ?? "", isPresented: $isAsking, presenting: question) { question in
                Button(question.button, role: .destructive) { Task { await act(on: question) } }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text(verbatim: $0.message(in: circle))
            }
        }
    }

    private func ask(_ new: CircleQuestion) {
        question = new
        isAsking = true
    }

    private func act(on question: CircleQuestion) async {
        switch question {
        case .replaceLink: await viewModel.makeLink(to: id)
        case .remove(let member): await viewModel.remove(member, from: id)
        case .leave: await viewModel.leave(id)
        }
    }
}

/// What is asked before something that can't be taken back.
enum CircleQuestion: Equatable {
    case replaceLink
    case remove(FriendCircle.Member)
    case leave

    func title(in circle: FriendCircle) -> String {
        switch self {
        case .replaceLink: "Make a New Invite Link?"
        case .remove(let member): "Remove \(member.name)?"
        case .leave: "Leave \(circle.name)?"
        }
    }

    var button: String {
        switch self {
        case .replaceLink: "Make New Link"
        case .remove: "Remove"
        case .leave: "Leave"
        }
    }

    func message(in circle: FriendCircle) -> String {
        switch self {
        case .replaceLink:
            return "Any link you sent before stops working right away. Everyone in the circle stays."
        case .remove:
            return "They leave the circle right away. Any invite link you sent stops working, so they can’t use it to come back."
        case .leave:
            guard circle.members.count > 1 else {
                return "You’re the only one here, so the circle is deleted."
            }
            let next = circle.isInCharge ? " \(circle.members[1].name) will be in charge." : ""
            return "Your friends stop seeing you here right away.\(next) To come back, you need an invite link."
        }
    }
}

/// The screen's content, apart from it so each state can be snapshot-tested.
/// The link itself is never drawn: only sharing gives it out.
struct CircleContentView: View {
    let circle: FriendCircle
    var invite: CircleInvite?
    var activity: FriendsViewModel.Activity?
    var notice: String?
    var errorMessage: String?
    var onInvite: () -> Void = {}
    var onLists: (() -> Void)? = {}
    var onRename: () -> Void = {}
    var onChangeName: () -> Void = {}
    var onRemove: (FriendCircle.Member) -> Void = { _ in }
    var onLeave: () -> Void = {}
    var onRefresh: () async -> Void = {}

    var body: some View {
        List {
            CircleMessages(notice: notice, errorMessage: errorMessage)
            Section {
                ForEach(circle.members) { row($0) }
            } header: {
                Text("Friends")
            } footer: {
                if !circle.isInCharge, let first = circle.members.first {
                    Text("To invite someone, ask \(first.name). The person who has been here longest is in charge.")
                }
            }
            if circle.isInCharge { inviteSection }
            if let onLists { listsSection(onLists) }
            Section {
                Button("Change Your Name", action: onChangeName)
                    .accessibilityIdentifier("circle.change-name")
                if circle.isInCharge {
                    Button("Rename Circle", action: onRename)
                        .accessibilityIdentifier("circle.rename")
                }
            }
            Section {
                Button(role: .destructive, action: onLeave) {
                    progressLabel("Leave Circle", working: "Leaving…", while: .leaving)
                }
                .accessibilityIdentifier("circle.leave")
            }
        }
        .disabled(activity != nil)
        .refreshable { await onRefresh() }
    }

    private func listsSection(_ onLists: @escaping () -> Void) -> some View {
        Section {
            Button(action: onLists) {
                HStack {
                    Text("Lists to Compare").foregroundStyle(Color.primary)
                    Spacer()
                    RowChevron()
                }
            }
            .accessibilityIdentifier("circle.lists")
        } footer: {
            Text("Choose which of your lists to compare with your circle’s.")
        }
    }

    private func row(_ member: FriendCircle.Member) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: member.name)
                    .font(.headline)
                if let role = role(of: member) {
                    Text(role)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
            .accessibilityElement(children: .combine)
            if circle.isInCharge, !member.isYou {
                Button(role: .destructive) { onRemove(member) } label: {
                    progressLabel("Remove", working: "Removing…", while: .removing(member.id))
                        .frame(minHeight: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Remove \(member.name)")
                .accessibilityIdentifier("circle.remove-\(member.id)")
            }
        }
    }

    private func role(of member: FriendCircle.Member) -> String? {
        switch (member.isYou, member.id == circle.members.first?.id) {
        case (true, true): "You · In charge"
        case (true, false): "You"
        case (false, true): "In charge"
        case (false, false): nil
        }
    }

    private var inviteSection: some View {
        Section {
            if let invite {
                // The preview is given here so that the share sheet doesn't open
                // the invite page to make one.
                ShareLink(item: invite.inviteUrl, preview: SharePreview("Invitation to \(circle.name)")) {
                    Label("Share Invite Link", systemImage: "square.and.arrow.up")
                }
                .accessibilityIdentifier("circle.share")
                Button(action: onInvite) {
                    progressLabel("Replace Invite Link", working: "Replacing…", while: .makingLink)
                }
                .accessibilityIdentifier("circle.replace-link")
            } else {
                Button(action: onInvite) {
                    progressLabel("Invite a Friend", working: "Making a link…", while: .makingLink)
                }
                .accessibilityIdentifier("circle.invite")
            }
        } footer: {
            if let invite {
                Text("Anyone who has the link can join, so send it only to friends. \(invite.expiryText)")
            } else {
                Text("This makes a link to share. One link works for everyone, for seven days.")
            }
        }
    }

    @ViewBuilder
    private func progressLabel(
        _ title: String, working: String, while expected: FriendsViewModel.Activity
    ) -> some View {
        if activity == expected {
            HStack {
                ProgressView()
                Text(working)
            }
        } else {
            Text(title)
        }
    }
}
