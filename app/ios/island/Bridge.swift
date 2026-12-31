import ActivityKit
import Foundation
import UIKit

// 只有 Swift 能叫出灵动岛，App 是 Rust 写的：这几个函数编成一个动态库，App 打开它来用。都在主线程上叫。

/// 说要写什么，见 App 那边的 `away/island.rs`。
private struct Asked: Decodable {
    let name: String
    let pose: LilithAttributes.ContentState.Pose
    let line: String
    /// 毫秒。
    let since: Double?
    /// 这么多秒以后还没有新的消息，就不知道做得怎么样了；也是做完以后留多久。
    let lasts: Double

    var content: ActivityContent<LilithAttributes.ContentState> {
        let since = since.map { Date(timeIntervalSince1970: $0 / 1000) }
        return ActivityContent(
            state: .init(pose: pose, line: line, since: since),
            staleDate: .now.addingTimeInterval(lasts)
        )
    }
}

/// 做完以后在灵动岛上最多再待多久。
private let stay: TimeInterval = 20

/// 系统给的工夫剩下这么多时就该收了：一到点还没收好，App 会被关掉，灵动岛就一直留在那里。
private let spare: TimeInterval = 6

/// 待不满这么久就看不清说了什么，不如让通知来说。
private let least: TimeInterval = 5

/// 正在说的是哪一次的最后一句。换上去要过一会儿才算数，这期间也不能收，所以自己记着。
@MainActor private var saying: UUID?

/// 还在的那一个。
private func living() -> Activity<LilithAttributes>? {
    Activity<LilithAttributes>.activities.first { [.active, .stale].contains($0.activityState) }
}

private func asked(_ text: UnsafePointer<CChar>) -> Asked? {
    try? JSONDecoder().decode(Asked.self, from: Data(String(cString: text).utf8))
}

/// 出现在灵动岛上，已经在了就换成新的。App 看得见时才叫得出来；叫不出来、对方在设置里关了时返回 false。
@MainActor
@_cdecl("lilith_island_show")
public func show(_ text: UnsafePointer<CChar>) -> Bool {
    guard let asked = asked(text) else { return false }
    saying = nil
    if let one = living() {
        Task { await one.update(asked.content) }
        return true
    }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
    let one = try? Activity.request(attributes: LilithAttributes(name: asked.name), content: asked.content)
    return one != nil
}

/// 做完了：展开说最后的话，在灵动岛上再待一会儿，之后只留在锁屏上。她不在那里、剩下的工夫不够说时返回 false，由通知来说。
@MainActor
@_cdecl("lilith_island_finish")
public func finish(_ text: UnsafePointer<CChar>) -> Bool {
    guard let asked = asked(text), let one = living() else { return false }
    let words = Words(one, asked)
    words.hold = UIApplication.shared.beginBackgroundTask { Task { await words.end() } }
    // 离开时剩下的工夫和刚要来的算在一起，可能没有多少了
    let left = UIApplication.shared.backgroundTimeRemaining - spare
    guard left >= least else {
        saying = nil
        Task {
            await one.end(nil, dismissalPolicy: .immediate)
            words.release()
        }
        return false
    }
    saying = words.id
    let said = AlertConfiguration(title: "\(asked.name)", body: "\(asked.line)", sound: .default)
    Task { @MainActor in
        await one.update(asked.content, alertConfiguration: said)
        try? await Task.sleep(for: .seconds(min(stay, left)))
        await words.end()
    }
    return true
}

/// 正在说的最后一句。是系统叫醒 App 来说的，说完它就要让 App 停下，所以先向它要一会儿，说完了还。
@MainActor
private final class Words {
    let id = UUID()
    var hold = UIBackgroundTaskIdentifier.invalid
    private let one: Activity<LilithAttributes>
    private let asked: Asked

    init(_ one: Activity<LilithAttributes>, _ asked: Asked) {
        (self.one, self.asked) = (one, asked)
    }

    /// 从灵动岛上收走，留在锁屏上。
    func end() async {
        // 这中间又接着做了、又说了别的，就不收
        if saying == id {
            saying = nil
            await one.end(asked.content, dismissalPolicy: .after(.now.addingTimeInterval(asked.lasts)))
        }
        release()
    }

    /// 把要来的工夫还给系统。
    func release() {
        guard hold != .invalid else { return }
        UIApplication.shared.endBackgroundTask(hold)
        hold = .invalid
    }
}

/// 刚听说她还在做：写的不变，再过 `lasts` 秒没有新的消息，才算不知道做得怎么样了。
@MainActor
@_cdecl("lilith_island_keep")
public func keep(_ lasts: Double) {
    guard let one = living() else { return }
    let content = ActivityContent(state: one.content.state, staleDate: .now.addingTimeInterval(lasts))
    Task { await one.update(content) }
}

/// 马上收走。`quiet` 是她没在做事了、也没有话要说：正在说最后一句的留着，说完自己会收；说完了留在锁屏上的也留着。
@MainActor
@_cdecl("lilith_island_leave")
public func leave(_ quiet: Bool) {
    if quiet && saying != nil { return }
    saying = nil
    for one in Activity<LilithAttributes>.activities
    where !quiet || [.active, .stale].contains(one.activityState) {
        Task { await one.end(nil, dismissalPolicy: .immediate) }
    }
}
