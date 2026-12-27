import SwiftUI

/// Showtimes as Siri shows them, under Apple's limit of 400 points. The app's
/// own screen has the rest of the theaters and the booking links.
struct ShowtimesCard: View {
    static let theaterLimit = 2

    let showtimes: SiriShowtimes

    var body: some View {
        let theaters = showtimes.response.shownTheaters
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 0) {
                Text(showtimes.title)
                    .font(.headline)
                    .lineLimit(2)
                Text("Showtimes \(showtimes.dayText)")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            if showtimes.response.nearbyTheaters.isEmpty {
                Text(showtimes.response.summary(zip: showtimes.zip))
                    .font(.footnote)
            }
            ForEach(theaters.prefix(Self.theaterLimit)) { theater($0) }
            notes(theaters)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
    }

    private func theater(_ theater: TheaterShowtimes) -> some View {
        let times = showtimes.openTimes(at: theater)
        return VStack(alignment: .leading, spacing: 0) {
            Text(theater.name)
                .font(.subheadline.bold())
                .lineLimit(1)
            if !theater.placeText.isEmpty {
                Text(theater.placeText)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Text(times.isEmpty ? "Sold out" : times.joined(separator: " · "))
                .font(.subheadline)
                .lineLimit(3)
                .minimumScaleFactor(0.8)
        }
        .accessibilityElement(children: .combine)
    }

    private func notes(_ theaters: [TheaterShowtimes]) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            if theaters.count > Self.theaterLimit {
                Text("\(theaters.count - Self.theaterLimit) more nearby. See them all in MovieCal.")
            }
            if let missing = showtimes.response.missingText { Text(missing) }
            if let busy = showtimes.response.busyText { Text(busy) }
            if let limit = showtimes.response.limitText { Text(limit) }
            if !theaters.isEmpty {
                Text("Times can change. Check with the theater before you go.")
                // The source's terms ask for a visible credit with a link.
                ForEach(showtimes.response.credits, id: \.name) { credit in
                    if let link = credit.link {
                        Link("Some showtimes by \(credit.name)", destination: link)
                    } else {
                        Text("Some showtimes by \(credit.name)")
                    }
                }
            }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
    }
}
