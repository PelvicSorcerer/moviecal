import AppIntents
import SwiftUI

/// Reads the person's best seats. Adding, changing and deleting them stay in the
/// app, where a layout is easier to type (`docs/technical/siri.md`).
struct BestSeatsIntent: AppIntent {
    static let title: LocalizedStringResource = "What Are My Best Seats"
    static let description = IntentDescription(
        """
        Says which rows the person likes best in a movie theater's auditoriums, from the notes they \
        saved, as in "What are my best seats at Rogers Towne in MovieCal?" It only knows what they \
        saved themselves, and can't see which seats are free, or buy or book any. If several \
        theaters fit, it asks which one. Never choose for them. For movie times, use Find Showtimes.
        """,
        searchKeywords: ["seat", "row", "rows", "sit", "where to sit", "auditorium", "screen", "theater", "cinema"]
    )
    static let openAppWhenRun = false
    /// The theaters give away roughly where the person lives.
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    /// As text, so that a theater without notes gets an answer that says so.
    @Parameter(
        title: "Theater",
        description: "The theater's name, such as Rogers Towne. If this action asked which theater, pass on the answer word for word. Leave empty if the person names no theater.",
        optionsProvider: SeatTheaterOptions()
    )
    var theater: String?

    @Parameter(
        title: "Auditorium",
        description: "The auditorium's number in digits, or its name, such as 11 or IMAX. Leave empty unless the person says one."
    )
    var auditorium: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Say my best seats at \(\.$theater)") {
            \.$auditorium
        }
    }

    @Dependency private var seats: SiriSeatService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        switch try await seats.bestSeats(at: theater, auditorium: auditorium) {
        case .ask(let names):
            // Ends this run and starts it again with the answer.
            throw $theater.needsDisambiguationError(among: names, dialog: "Which theater?")
        case .answer(let answer):
            return .result(dialog: "\(answer.spoken)", view: AnswerCard(answer: answer))
        }
    }
}

/// Offers only the theaters that have notes.
struct SeatTheaterOptions: DynamicOptionsProvider {
    @Dependency private var seats: SiriSeatService

    @MainActor
    func results() async throws -> [String] {
        try await seats.theaterNames()
    }
}

@available(iOS 27.3, *)
extension BestSeatsIntent: ToolIntent {}
