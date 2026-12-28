import Foundation

/// Who can do what in a plan, and how it is said. The words never press anyone:
/// marking a time is no promise.
extension MoviePlan {
    /// Nil for someone who took the plan over without having been asked.
    var you: Person? { people.first(where: \.isYou) }
    var picked: Time? { times.first { $0.id == pickedTimeId } }

    var canAnswer: Bool { you != nil && pickedTimeId == nil && !isOver }
    var canPick: Bool { canManage && !isOver && times.contains(where: isPickable) }
    var canDropOut: Bool { you?.going == true && picked != nil && !isOver }
    var canJoin: Bool { you?.going == false && picked?.isPast == false && !isOver }

    func isPickable(_ time: Time) -> Bool { !time.isPast && time.id != pickedTimeId }

    /// A mark on a time that has started can still be taken off.
    func canMark(_ time: Time) -> Bool { canAnswer && (!time.isPast || isMarked(time)) }

    func isMarked(_ time: Time) -> Bool { you.map { time.markedBy.contains($0.id) } ?? false }

    // MARK: - The person's answer

    var yourAnswer: PlanAnswer {
        PlanAnswer(timeIds: times.filter(isMarked).map(\.id), notThisTime: you?.answer == .notThisTime)
    }

    /// The answer after tapping a time.
    func answer(tapping time: Time) -> PlanAnswer {
        PlanAnswer(timeIds: times.filter { ($0.id == time.id) != isMarked($0) }.map(\.id))
    }

    /// The plan as it looks with another answer.
    func answered(_ answer: PlanAnswer) -> MoviePlan {
        guard let you else { return self }
        var plan = self
        for index in times.indices {
            plan.times[index].markedBy.removeAll { $0 == you.id }
            if answer.timeIds.contains(times[index].id) { plan.times[index].markedBy.append(you.id) }
        }
        for index in people.indices where people[index].isYou {
            plan.people[index].answer = answer.notThisTime ? .notThisTime : answer.timeIds.isEmpty ? .none : .times
        }
        return plan
    }

    func withYou(going: Bool) -> MoviePlan {
        var plan = self
        for index in people.indices where people[index].isYou { plan.people[index].going = going }
        return plan
    }

    // MARK: - Words

    /// Who marked a time, the person first.
    func marked(_ time: Time) -> [Person] { youFirst(people.filter { time.markedBy.contains($0.id) }) }

    var goingFirst: [Person] {
        let everyone = youFirst(people)
        return everyone.filter { $0.going == true } + everyone.filter { $0.going != true }
    }

    private func youFirst(_ some: [Person]) -> [Person] { some.filter(\.isYou) + some.filter { !$0.isYou } }

    /// Above the picked time.
    var goingText: String {
        if you?.going == true { return "You’re going" }
        return you == nil || you?.answer == Person.Answer.none ? "The time is set" : "You’re not going"
    }

    /// Who picking a time affects.
    func pickText(_ time: Time) -> String {
        let goers = marked(time)
        let losing = youFirst(people.filter { $0.going == true && !time.markedBy.contains($0.id) })
        return [
            goers.isEmpty ? "Nobody marked this time, so nobody would be going yet."
                : "\(goers.map(\.shownName).inWords) would be going.",
            losing.isEmpty ? nil : "\(losing.map(\.shownName).inWords) would no longer be going.",
            "Anyone can still join or drop out.",
        ].compactMap { $0 }.joined(separator: " ")
    }

    var cancelText: String {
        let names = friends.map(\.name)
        let who = names.isEmpty ? "The plan and its times go away." : "It goes away for \(names.inWords) too."
        return [who, notifiedText, "This can’t be undone."].compactMap { $0 }.joined(separator: " ")
    }

    static let notifiesText = "MovieCal notifies friends who turned on notifications."

    /// Who hears that a time is picked or changed, or that the plan is cancelled,
    /// as the server decides it (`docs/api/v1-contract.md`). Read it before the
    /// change: someone going to the old time hears about the new one. Nil when
    /// there is nobody to tell.
    var notifiedText: String? {
        guard !isOver, !friends.isEmpty else { return nil }
        let leftOut = friends.filter { $0.answer == .notThisTime && $0.going != true }
        guard !leftOut.isEmpty else { return Self.notifiesText }
        let names = "\(leftOut.map(\.name).inWords), who said not this time."
        return leftOut.count == friends.count
            ? "MovieCal won’t notify \(names)" : "\(Self.notifiesText.dropLast()), except \(names)"
    }

    /// For the group chat. Reads well on its own.
    var pickedMessage: String {
        guard let picked else { return "" }
        return "The time for \(movie.title) is \(picked.whenText), at \(picked.place). "
            + "If you can’t make it, that’s fine. You can say so on the Friends tab in MovieCal."
    }
}

extension MoviePlan.Time {
    /// "Friday, January 1 at 7:00 PM"
    var whenText: String { TheaterClock.text(startsAt, "EEEE, MMMM d 'at' h:mm a") }
}

extension MoviePlan.Person {
    var shownName: String { isYou ? "You" : name }

    /// Beside their name once a time is picked.
    var goingText: String {
        if going == true { return "Going" }
        return switch answer {
        case .none: "No answer yet"
        case .times: "Not going"
        case .notThisTime: "Not this time"
        }
    }
}
