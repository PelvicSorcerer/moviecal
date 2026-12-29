import SwiftUI

/// Where a shared list's owner decides who can change its order.
struct WhoCanOrderView: View {
    let onlyOwner: Bool
    var isSaving = false
    var errorMessage: String?
    /// True for "Only me".
    let onChoose: (Bool) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 12) {
                    VStack(spacing: 4) {
                        Text("Who can change the list order?")
                            .font(.title3.bold())
                            .accessibilityAddTraits(.isHeader)
                        Text("The order stays as it is, and people can always make their own.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .multilineTextAlignment(.center)
                    .padding(.bottom, 4)
                    if let errorMessage {
                        Label(errorMessage, systemImage: "exclamationmark.triangle")
                            .font(.subheadline)
                            .foregroundStyle(.red)
                    }
                    OrderChoiceButton(
                        title: "Everyone on the list", detail: "Anyone on it can move movies.", isChosen: !onlyOwner
                    ) { onChoose(false) }
                        .accessibilityIdentifier("everyone-can-order-button")
                    OrderChoiceButton(
                        title: "Only me", detail: "Everyone sees the order, but only you can change it.",
                        isChosen: onlyOwner
                    ) { onChoose(true) }
                        .accessibilityIdentifier("only-owner-can-order-button")
                }
                .padding([.horizontal, .bottom])
            }
            .disabled(isSaving)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(isSaving)
                }
                if isSaving {
                    ToolbarItem(placement: .confirmationAction) { ProgressView() }
                }
            }
        }
        // So that a choice that wasn't saved is never missed.
        .interactiveDismissDisabled(isSaving)
        .onChange(of: errorMessage) { _, message in
            if let message { AccessibilityNotification.Announcement(message).post() }
        }
        // At half height the largest text would hide the second answer.
        .presentationDetents(dynamicTypeSize.isAccessibilitySize ? [.large] : [.medium, .large])
    }
}
