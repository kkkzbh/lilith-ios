//! 电脑上不扫码：码就在自己的屏幕上，镜头够不着。组件照样有，放上去就说用不了。

use std::rc::Rc;

use nsh_platform_linux::{
    ComponentContext, Components, NativeComponent,
    gtk4::{self as gtk, prelude::*},
};
use serde_json::{Value, json};

pub fn register(components: &Components) {
    components.register(
        "lilith.scanner",
        Rc::new(|context: ComponentContext| -> Box<dyn NativeComponent> {
            let message = "电脑上不能扫码，粘贴连接地址";
            context.emit("failed", json!({ "denied": false, "message": message }));
            Box::new(Blank(gtk::Box::default()))
        }),
    );
}

struct Blank(gtk::Box);

impl NativeComponent for Blank {
    fn widget(&self) -> gtk::Widget {
        self.0.clone().upcast()
    }

    fn set_prop(&mut self, _name: &str, _value: Option<&Value>) {}
}
