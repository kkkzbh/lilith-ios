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

/// 做完以后在灵动岛上再待多久。系统给的工夫一共不到半分钟。
private let stay = Duration.seconds(20)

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
    if let one = living() {
        Task { await one.update(asked.content) }
        return true
    }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
    let one = try? Activity.request(attributes: LilithAttributes(name: asked.name), content: asked.content)
    return one != nil
}

/// 做完了：展开说最后的话，在灵动岛上再待一会儿，之后只留在锁屏上。她不在那里时返回 false。
@MainActor
@_cdecl("lilith_island_finish")
public func finish(_ text: UnsafePointer<CChar>) -> Bool {
    guard let asked = asked(text), let one = living() else { return false }
    let said = AlertConfiguration(title: "\(asked.name)", body: "\(asked.line)", sound: .default)
    // 是系统叫醒 App 来说的，说完它就要让 App 停下，先向它要这一会儿
    let hold = UIApplication.shared.beginBackgroundTask()
    Task { @MainActor in
        await one.update(asked.content, alertConfiguration: said)
        try? await Task.sleep(for: stay)
        // 这中间又接着做了的话就不收
        if one.content.state.pose == .done {
            await one.end(asked.content, dismissalPolicy: .after(.now.addingTimeInterval(asked.lasts)))
        }
        UIApplication.shared.endBackgroundTask(hold)
    }
    return true
}

/// 马上收走。
@MainActor
@_cdecl("lilith_island_leave")
public func leave() {
    for one in Activity<LilithAttributes>.activities {
        Task { await one.end(nil, dismissalPolicy: .immediate) }
    }
}
