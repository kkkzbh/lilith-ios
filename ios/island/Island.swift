import ActivityKit
import SwiftUI
import WidgetKit

/// 离开 App 时她还在做事，就待在灵动岛和锁屏上。
@main
struct Island: WidgetBundle {
    var body: some Widget { Beside() }
}

/// 点一下回到对话，见 App 的 `pages/invited.ts`。
private let chat = URL(string: "lilith://chat")

struct Beside: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LilithAttributes.self) { context in
            Banner(name: context.attributes.name, state: context.state, lost: context.isStale)
                .widgetURL(chat)
        } dynamicIsland: { context in
            let (state, lost) = (context.state, context.isStale)
            // 中间那一格会把两边的挤没，所以镜头两侧只放短的，她和那句话占下面一整行
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Text(context.attributes.name)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .padding(.leading, 8)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Passed(state: state, lost: lost).font(.subheadline).padding(.trailing, 8)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 12) {
                        Her(pose: state.pose).frame(height: 62)
                        Said(line: state.line, lost: lost)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(.leading, 4)
                }
            } compactLeading: {
                Her(pose: state.pose).frame(height: 30)
            } compactTrailing: {
                Passed(state: state, lost: lost).font(.footnote)
            } minimal: {
                Her(pose: state.pose)
            }
            .keylineTint(.lilith)
            .widgetURL(chat)
        }
    }
}

/// 锁屏上的一条。她从下边探出头来。
private struct Banner: View {
    let name: String
    let state: LilithAttributes.ContentState
    let lost: Bool

    var body: some View {
        HStack(alignment: .bottom, spacing: 12) {
            Her(pose: state.pose).frame(height: 72)
            Line(name: name, state: state, lost: lost)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 14)
            Passed(state: state, lost: lost).font(.callout).padding(.vertical, 14)
        }
        .padding(.horizontal, 16)
    }
}

private struct Line: View {
    let name: String
    let state: LilithAttributes.ContentState
    let lost: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(name).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            Said(line: state.line, lost: lost)
        }
    }
}

/// 她在做什么，或者说的话。
private struct Said: View {
    let line: String
    let lost: Bool

    var body: some View {
        Text(line)
            .font(.subheadline)
            .lineLimit(3)
            .contentTransition(.opacity)
            .opacity(lost ? 0.5 : 1)
    }
}

/// 做了多久，自己会走；做完了是一个勾。太久没有消息，不知道做得怎么样了，是一个省略号。
private struct Passed: View {
    let state: LilithAttributes.ContentState
    let lost: Bool

    var body: some View {
        if state.pose == .done {
            Image(systemName: "checkmark").foregroundStyle(Color.lilith).accessibilityLabel("做完了")
        } else if let since = state.since, !lost {
            // 这行字自己会占满能占的宽度
            Text(timerInterval: since...since.addingTimeInterval(8 * 3600), countsDown: false)
                .monospacedDigit()
                .multilineTextAlignment(.trailing)
                .frame(maxWidth: 46)
                .foregroundStyle(Color.lilith)
        } else {
            Image(systemName: "ellipsis").foregroundStyle(.secondary).accessibilityLabel("不知道做完了没有")
        }
    }
}

/// 她的样子，图片打包时放在扩展里，叫动作的名字；没带的包里是一颗星。
private struct Her: View {
    let pose: LilithAttributes.ContentState.Pose

    var body: some View {
        if let path = Bundle.main.path(forResource: pose.rawValue, ofType: "png"),
            let picture = UIImage(contentsOfFile: path) {
            Image(uiImage: picture).resizable().scaledToFit().accessibilityHidden(true)
        } else {
            Image(systemName: "sparkle").foregroundStyle(Color.lilith).accessibilityHidden(true)
        }
    }
}

extension ShapeStyle where Self == Color {
    fileprivate static var lilith: Color { Color(red: 0.42, green: 0.61, blue: 0.88) }
}
