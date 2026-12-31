import ActivityKit
import Foundation

/// 灵动岛和锁屏上写着的。App 和画它的扩展各编一份，系统按名字和内容对上。
struct LilithAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        enum Pose: String, Codable { case thinking, working, done }

        var pose: Pose
        /// 正在做什么；做完了是她说的话。
        var line: String
        /// 从什么时候开始做的；做完了没有。
        var since: Date?
    }

    /// 她叫什么。
    var name: String
}
