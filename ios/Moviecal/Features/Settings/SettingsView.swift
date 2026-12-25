import SwiftUI

/// Settings tab: account info, sign-out, and (MOV-291/MOV-295) view, add to a
/// calendar, share, and reset (MOV-592) of the calendar subscription link.
struct SettingsView: View {
    let authStore: AuthStore
    private let links: SiteLinks

    @Environment(\.openURL) private var openURL
    @State private var openPage: SitePage?
    @State private var calendarViewModel: CalendarSubscriptionViewModel
    @State private var isSigningOut = false
    @State private var errorMessage: String?

    init(apiClient: APIClient, authStore: AuthStore, links: SiteLinks) {
        self.authStore = authStore
        self.links = links
        _calendarViewModel = State(initialValue: CalendarSubscriptionViewModel(apiClient: apiClient))
    }

    var body: some View {
        NavigationStack {
            Form {
                if case .signedIn(let email) = authStore.state, let email {
                    Section {
                        LabeledContent("Email", value: email)
                        if authStore.appleUserID != nil {
                            Text("Using Sign in with Apple")
                                .foregroundStyle(.secondary)
                                .accessibilityIdentifier("settings.usingApple")
                        }
                    }
                }

                Section("Calendar Subscription") {
                    CalendarSubscriptionSectionView(
                        state: calendarViewModel.state,
                        isConfirmingRotation: calendarViewModel.isConfirmingRotation,
                        isRotating: calendarViewModel.isRotating,
                        rotationErrorMessage: calendarViewModel.rotationErrorMessage,
                        didCopyLink: calendarViewModel.didCopyLink,
                        appleCalendarFailed: calendarViewModel.appleCalendarFailed,
                        onCopyLink: {
                            calendarViewModel.copyLink()
                            AccessibilityNotification.Announcement(
                                CalendarSubscriptionSectionView.copiedMessage
                            ).post()
                        },
                        onOpenAppleCalendar: {
                            calendarViewModel.openInAppleCalendar { url, completion in
                                openURL(url, completion: completion)
                            }
                        },
                        onRetry: { await calendarViewModel.load() },
                        onRequestRotation: { calendarViewModel.requestRotation() },
                        onCancelRotation: { calendarViewModel.cancelRotation() },
                        onConfirmRotation: { await calendarViewModel.confirmRotation() }
                    )
                }

                Section {
                    Button("Privacy Policy") { openPage = links.privacy }
                        .accessibilityIdentifier("settings.privacy")
                }

                Section {
                    Button("Sign Out", role: .destructive) {
                        Task { await signOut() }
                    }
                    .disabled(isSigningOut)
                    .accessibilityIdentifier("settings.signOut")
                }

                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .foregroundStyle(.red)
                    }
                }
            }
            .navigationTitle("Settings")
            .sitePageSheet($openPage)
            .task { await calendarViewModel.load() }
        }
    }

    private func signOut() async {
        isSigningOut = true
        defer { isSigningOut = false }
        do {
            try await authStore.signOut()
        } catch {
            errorMessage = "Unable to sign out. Try again."
        }
    }
}

/// The calendar-subscription section's content, factored out of
/// `SettingsView` so each load state can be rendered and snapshot-tested
/// directly. The real `subscriptionUrl` is a bearer credential for the feed
/// (`docs/api/v1-contract.md`): this view only ever displays a masked
/// representation of it, and the real URL is exposed solely through the
/// user-triggered `ShareLink` share sheet — never logged, never shown as
/// plain text that could be screenshotted and shared unintentionally.
///
/// Rotation's confirmation prompt is rendered inline (rather than a system
/// `.alert`/`.confirmationDialog`) so it participates in the same
/// state-driven rendering — and snapshot coverage — as every other state
/// here.
struct CalendarSubscriptionSectionView: View {
    let state: CalendarSubscriptionViewModel.LoadState
    var isConfirmingRotation: Bool = false
    var isRotating: Bool = false
    var rotationErrorMessage: String?
    var didCopyLink: Bool = false
    var appleCalendarFailed: Bool = false
    var onCopyLink: () -> Void = {}
    var onOpenAppleCalendar: () -> Void = {}
    let onRetry: () async -> Void
    var onRequestRotation: () -> Void = {}
    var onCancelRotation: () -> Void = {}
    var onConfirmRotation: () async -> Void = {}

    static let copiedMessage = "Link copied. Paste it into your calendar app."

    var body: some View {
        Group {
            switch state {
            case .idle, .loading:
                HStack {
                    ProgressView()
                    Text("Loading calendar link…")
                        .foregroundStyle(.secondary)
                }
                .accessibilityIdentifier("settings.calendarSubscription.loading")
            case .loaded(let url):
                LabeledContent("Subscription Link", value: maskedRepresentation(of: url))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Subscription link, hidden")
                    .accessibilityIdentifier("settings.calendarSubscription.link")
                Text("Keep this link private. Anyone who has it can see your calendar until you reset it.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                Button(action: onCopyLink) {
                    Label("Copy Link", systemImage: "doc.on.doc")
                }
                .disabled(isRotating)
                .accessibilityIdentifier("settings.calendarSubscription.copy")
                if didCopyLink {
                    Text(Self.copiedMessage)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("settings.calendarSubscription.copied")
                }
                ShareLink(item: url) {
                    Label("Share Calendar Link", systemImage: "square.and.arrow.up")
                }
                .disabled(isRotating)
                .accessibilityIdentifier("settings.calendarSubscription.share")

                instructions(
                    "Apple Calendar",
                    "Open the link and choose Subscribe. On a Mac, you can also copy it into "
                        + "File → New Calendar Subscription."
                )
                Button(action: onOpenAppleCalendar) {
                    Label("Open in Apple Calendar", systemImage: "calendar.badge.plus")
                }
                .disabled(isRotating)
                .accessibilityIdentifier("settings.calendarSubscription.openApple")
                if appleCalendarFailed {
                    Label(
                        "Could not open Apple Calendar. Copy the link and add it there instead.",
                        systemImage: "exclamationmark.triangle"
                    )
                    .foregroundStyle(.red)
                    .accessibilityIdentifier("settings.calendarSubscription.openApple.error")
                }
                instructions(
                    "Google Calendar",
                    "On the web, choose + next to Other calendars, then From URL. Paste your link "
                        + "and choose Add calendar."
                )
                instructions(
                    "Outlook",
                    "On the web, open Calendar, then Add calendar, then Subscribe from web. Paste "
                        + "your link, name the calendar and choose Import."
                )
                Text(
                    "Subscribe to the link rather than importing a downloaded file, so new dates "
                        + "keep arriving. Your calendar app decides how often it checks."
                )
                .font(.footnote)
                .foregroundStyle(.secondary)

                if isConfirmingRotation {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Reset your calendar link?")
                            .font(.headline)

                        Text(
                            "Calendars using the current link will stop updating. You will need "
                                + "to add the new link to each of them again."
                        )
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("settings.calendarSubscription.rotate.confirmationMessage")

                        HStack {
                            Button("Cancel", role: .cancel) {
                                onCancelRotation()
                            }
                            .accessibilityIdentifier("settings.calendarSubscription.rotate.cancel")

                            Spacer()

                            Button("Yes, reset it", role: .destructive) {
                                Task { await onConfirmRotation() }
                            }
                            .disabled(isRotating)
                            .accessibilityIdentifier("settings.calendarSubscription.rotate.confirm")
                        }
                        // Buttons in a Form row inherit the automatic style,
                        // which can route one row tap to every sibling button.
                        // Keep Cancel and reset as independent controls.
                        .buttonStyle(.borderless)
                    }
                    .accessibilityIdentifier("settings.calendarSubscription.rotate.confirmation")
                } else {
                    Button("Reset Link", role: .destructive) {
                        onRequestRotation()
                    }
                    .disabled(isRotating)
                    .accessibilityIdentifier("settings.calendarSubscription.rotate")
                }

                if let rotationErrorMessage {
                    Label(rotationErrorMessage, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.red)
                        .accessibilityIdentifier("settings.calendarSubscription.rotate.error")
                }
            case .failed(let message):
                Label(message, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.red)
                    .accessibilityIdentifier("settings.calendarSubscription.error")
                Button("Retry") {
                    Task { await onRetry() }
                }
                .accessibilityIdentifier("settings.calendarSubscription.retry")
            }
        }
    }

    private func instructions(_ title: String, _ steps: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.headline)
            Text(steps)
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }

    private func maskedRepresentation(of url: URL) -> String {
        guard let host = url.host else { return "••••••" }
        let scheme = url.scheme.map { "\($0)://" } ?? ""
        return "\(scheme)\(host)/••••••"
    }
}
