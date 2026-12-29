import AppIntents
import SwiftUI

/// Siri's actions for movie plans. They say other people's names, so they always
/// need an unlocked phone. Starting a plan, adding times, picking or changing the
/// time, joining or dropping out of it, and cancelling stay in the app
/// (`docs/technical/siri.md`).
struct WhenAreWeSeeingMovieIntent: AppIntent {
    static let title: LocalizedStringResource = "When Are We Seeing a Movie"
    static let description = IntentDescription(
        """
        Says when the person and their MovieCal friends are seeing a movie, at which theater and \
        who is going, as in "When are we seeing Dune in MovieCal?" If no time is picked yet, it \
        says how many friends have answered. Without a movie, it tells the next plan coming up. \
        This is about plans with friends. For any showing in theaters, use Find Showtimes instead.
        """,
        searchKeywords: ["plan", "friends", "going", "which time", "what time", "theater", "film"]
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "Title",
        description: "The movie's full title, such as Dune: Part Three. Add the year only if the person says it, as in Dune (1984). Leave empty for the next plan."
    )
    var movieTitle: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Say when we’re seeing \(\.$movieTitle)")
    }

    @Dependency private var plans: SiriPlanService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = try await plans.whenAreWeGoing(movieTitled: movieTitle)
        return .result(dialog: "\(answer.spoken)", view: AnswerCard(answer: answer))
    }
}

/// Always asks first, even in a saved shortcut, because friends see the mark.
struct MarkPlanTimeIntent: AppIntent {
    static let title: LocalizedStringResource = "Mark a Time in a Movie Plan"
    static let description = IntentDescription(
        """
        Marks a showtime that works for the person in a movie plan with their MovieCal friends, as \
        in "I'm in for Friday at 7 for Dune in MovieCal". It is not a promise, a booking or a \
        ticket, so never say that they are going. It asks them to confirm, because friends see it. \
        If several times fit, it asks which one. Never choose for them. If they can't make any of \
        the times, use Say Not This Time to a Movie Plan instead.
        """,
        searchKeywords: ["plan", "friends", "in for", "works for me", "showtime", "available", "film"]
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "Title",
        description: "The movie's full title, such as Dune: Part Three. Add the year only if the person says it, as in Dune (1984). Leave empty if the person names no movie."
    )
    var movieTitle: String?

    @Parameter(title: "Day", description: "The day of the showtime. Leave empty unless the person says a day.", kind: .date)
    var day: Date?

    @Parameter(
        title: "Time",
        description: "When the showtime starts. Movies play in the afternoon and evening, so 7 means 7 PM unless the person says morning. Leave empty unless they say a time.",
        kind: .time
    )
    var time: Date?

    @Parameter(
        title: "Theater",
        description: "The theater's name, or a format such as IMAX. Leave empty unless the person says it."
    )
    var theater: String?

    /// Asked for only when several times fit.
    @Parameter(
        title: "Choice",
        description: "One of the times this action offered, word for word. Leave empty unless it asked which time."
    )
    var choice: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Mark \(\.$day) at \(\.$time) as a time that works for \(\.$movieTitle)") {
            \.$theater
            \.$choice
        }
    }

    @Dependency private var plans: SiriPlanService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let wanted = SiriPlanService.WantedTime(
            movieTitle: movieTitle, day: day, time: time, theater: theater, choice: choice
        )
        let reply = try await plans.mark(wanted) { question in
            try await requestConfirmation(actionName: .markTime, dialog: "\(question.spoken)") {
                AnswerCard(answer: question)
            }
        }
        switch reply {
        case .ask(let question, let choices):
            // Ends this run and starts it again with the answer.
            throw $choice.needsDisambiguationError(among: choices, dialog: "\(question)")
        case .answer(let answer):
            return .result(dialog: "\(answer.spoken)", view: AnswerCard(answer: answer))
        }
    }
}

struct SayNotThisTimeIntent: AppIntent {
    static let title: LocalizedStringResource = "Say Not This Time to a Movie Plan"
    static let description = IntentDescription(
        """
        Tells the friends in a MovieCal movie plan that the person won't join this time, as in \
        "Not this time for Dune in MovieCal". It takes off any times they marked, and asks them to \
        confirm. Only before a time is picked. If several plans fit, it asks which one. Never choose \
        for them, and never ask for a reason.
        """,
        searchKeywords: ["plan", "friends", "can't make it", "decline", "skip", "pass", "film"]
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "Title",
        description: "The movie's full title, such as Dune: Part Three. Add the year only if the person says it, as in Dune (1984). If this action asked which movie or plan, pass on the answer word for word. Leave empty if the person names no movie."
    )
    var movieTitle: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Say not this time to \(\.$movieTitle)")
    }

    @Dependency private var plans: SiriPlanService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let reply = try await plans.notThisTime(movieTitled: movieTitle) { question in
            try await requestConfirmation(actionName: .notThisTime, dialog: "\(question.spoken)")
        }
        switch reply {
        case .ask(let question, let choices):
            throw $movieTitle.needsDisambiguationError(among: choices, dialog: "\(question)")
        case .answer(let answer):
            return .result(dialog: "\(answer.spoken)")
        }
    }
}

struct OpenMoviePlanIntent: AppIntent {
    static let title: LocalizedStringResource = "Open Movie Plan"
    static let description = IntentDescription(
        """
        Brings up the MovieCal app on a plan to see a movie with friends, with its times and \
        answers, as in "Open the plan for Dune in MovieCal". To say when they are going without \
        opening the app, use When Are We Seeing a Movie instead.
        """,
        searchKeywords: ["plan", "friends", "show", "go to", "answers", "film"]
    )
    static let openAppWhenRun = true
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "Title",
        description: "The movie's full title, such as Dune: Part Three. Add the year only if the person says it, as in Dune (1984). Leave empty if the person names no movie."
    )
    var movieTitle: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Open the plan for \(\.$movieTitle)")
    }

    @Dependency private var plans: SiriPlanService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard plans.isSignedIn else { return .result(dialog: OpenMoviePageIntent.signInFirst) }
        let spoken = try await plans.open(movieTitled: movieTitle)
        return .result(dialog: "\(spoken)")
    }
}

/// The buttons under the questions. None says "I'm going".
private extension ConfirmationActionName {
    static var markTime: ConfirmationActionName {
        .custom(
            acceptLabel: "Mark It", acceptAlternatives: ["Yes", "Mark the time"],
            denyLabel: "Cancel", denyAlternatives: ["No"], destructive: false
        )
    }

    static var notThisTime: ConfirmationActionName {
        .custom(
            acceptLabel: "Not This Time", acceptAlternatives: ["Yes", "Say it"],
            denyLabel: "Cancel", denyAlternatives: ["No"], destructive: false
        )
    }
}

@available(iOS 27.3, *)
extension WhenAreWeSeeingMovieIntent: ToolIntent {}

@available(iOS 27.3, *)
extension MarkPlanTimeIntent: ToolIntent {}

@available(iOS 27.3, *)
extension SayNotThisTimeIntent: ToolIntent {}

@available(iOS 27.3, *)
extension OpenMoviePlanIntent: ToolIntent {}
