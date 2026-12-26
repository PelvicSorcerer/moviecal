import SwiftUI

/// Movies and their dates as Siri shows them, under Apple's limit of 400 points.
/// It brings its own background, because Siri can draw it in dark mode and show it
/// on white. Without movies there is nothing to add to what Siri says.
struct AnswerCard: View {
    let answer: SiriAnswer

    var body: some View {
        if !answer.lines.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text(answer.heading)
                    .font(.headline)
                    .lineLimit(1)
                ForEach(Array(answer.lines.enumerated()), id: \.offset) { _, line in
                    HStack(alignment: .firstTextBaseline) {
                        Text(line.title)
                            .lineLimit(1)
                        Spacer(minLength: 12)
                        Text(line.detail)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .layoutPriority(1)
                    }
                    .font(.subheadline)
                    .accessibilityElement(children: .combine)
                }
                if answer.hidden > 0 {
                    Text("\(answer.hidden) more. See them all in MovieCal.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
            .background(Color(.systemBackground))
        }
    }
}
