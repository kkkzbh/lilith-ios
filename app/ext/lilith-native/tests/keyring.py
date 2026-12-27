"""假的密钥环，只给测试用：在当前的消息总线上扮演 Secret Service，存的都在内存里。

用法：dbus-run-session -- python3 keyring.py <命令...>，命令结束就跟着结束，退出状态和它一样。
请对方解锁时马上有回答，`cn.kkkzbh.FakeKeyring.Answer(b)` 定答不答应，开始时是答应。
"""

import subprocess
import sys
import threading

from gi.repository import Gio, GLib

ROOT = "/org/freedesktop/secrets"
SECRET = "org.freedesktop.Secret"
INTERFACES = Gio.DBusNodeInfo.new_for_xml(
    """<node>
<interface name="org.freedesktop.Secret.Service">
  <method name="OpenSession"><arg type="s" direction="in"/><arg type="v" direction="in"/>
    <arg type="v" direction="out"/><arg type="o" direction="out"/></method>
  <method name="SearchItems"><arg type="a{ss}" direction="in"/>
    <arg type="ao" direction="out"/><arg type="ao" direction="out"/></method>
  <method name="Unlock"><arg type="ao" direction="in"/>
    <arg type="ao" direction="out"/><arg type="o" direction="out"/></method>
  <method name="Lock"><arg type="ao" direction="in"/>
    <arg type="ao" direction="out"/><arg type="o" direction="out"/></method>
  <method name="GetSecrets"><arg type="ao" direction="in"/><arg type="o" direction="in"/>
    <arg type="a{o(oayays)}" direction="out"/></method>
  <method name="ReadAlias"><arg type="s" direction="in"/><arg type="o" direction="out"/></method>
  <property name="Collections" type="ao" access="read"/>
</interface>
<interface name="cn.kkkzbh.FakeKeyring">
  <method name="Answer"><arg type="b" direction="in"/></method>
</interface>
<interface name="org.freedesktop.Secret.Collection">
  <method name="CreateItem"><arg type="a{sv}" direction="in"/><arg type="(oayays)" direction="in"/>
    <arg type="b" direction="in"/><arg type="o" direction="out"/><arg type="o" direction="out"/></method>
  <property name="Items" type="ao" access="read"/>
  <property name="Label" type="s" access="read"/>
  <property name="Locked" type="b" access="read"/>
  <property name="Created" type="t" access="read"/>
  <property name="Modified" type="t" access="read"/>
</interface>
<interface name="org.freedesktop.Secret.Item">
  <method name="Delete"><arg type="o" direction="out"/></method>
  <property name="Attributes" type="a{ss}" access="read"/>
  <property name="Label" type="s" access="read"/>
  <property name="Locked" type="b" access="read"/>
  <property name="Created" type="t" access="read"/>
  <property name="Modified" type="t" access="read"/>
</interface>
<interface name="org.freedesktop.Secret.Prompt">
  <method name="Prompt"><arg type="s" direction="in"/></method>
  <method name="Dismiss"/>
  <signal name="Completed"><arg type="b"/><arg type="v"/></signal>
</interface>
</node>"""
)



class Refused(Exception):
    """回给对方的错误：名字和说明。"""


items = {}
prompts = {}
locked = False
answer = True
made = 0


def serve(bus, path, interface, properties=None):
    """在 `path` 上接 `interface` 的调用和属性。"""

    def call(_bus, _sender, path, _interface, method, arguments, invocation):
        try:
            result = METHODS[method](bus, path, *arguments.unpack())
        except Refused as error:
            invocation.return_dbus_error(*error.args)
        else:
            invocation.return_value(result)

    def read(_bus, _sender, path, _interface, name):
        return properties(path, name)

    info = INTERFACES.lookup_interface(interface)
    return bus.register_object_with_closures2(path, info, call, read if properties else None, None)


def open_session(_bus, _path, algorithm, _input):
    if algorithm != "plain":
        raise Refused("org.freedesktop.DBus.Error.NotSupported", algorithm)
    return GLib.Variant("(vo)", (GLib.Variant("s", ""), f"{ROOT}/session/1"))


def search(_bus, _path, wanted):
    found = [path for path, item in items.items() if wanted.items() <= item["attributes"].items()]
    return GLib.Variant("(aoao)", ([], found) if locked else (found, []))


def unlock(bus, _path, wanted):
    if not locked:
        return GLib.Variant("(aoo)", (wanted, "/"))
    prompt = f"{ROOT}/prompt/{number()}"
    serve(bus, prompt, f"{SECRET}.Prompt")
    prompts[prompt] = wanted
    return GLib.Variant("(aoo)", ([], prompt))


def ask(bus, path, _window):
    global locked
    locked = not answer
    result = GLib.Variant("ao", prompts.pop(path) if answer else [])
    completed = GLib.Variant("(bv)", (not answer, result))
    bus.emit_signal(None, path, f"{SECRET}.Prompt", "Completed", completed)


def lock(_bus, _path, wanted):
    global locked
    locked = True
    return GLib.Variant("(aoo)", (wanted, "/"))


def secrets(_bus, _path, wanted, session):
    found = {path: (session, b"", items[path]["value"], "text/plain") for path in wanted}
    return GLib.Variant("(a{o(oayays)})", (found,))


def create(bus, _path, properties, secret, replace):
    if locked:
        raise Refused(f"{SECRET}.Error.IsLocked", "locked")
    attributes = properties[f"{SECRET}.Item.Attributes"]
    same = [path for path, item in items.items() if item["attributes"] == attributes]
    path = same[0] if replace and same else f"{ROOT}/collection/a/{number()}"
    kept = items.setdefault(path, {})
    if not kept:
        kept["served"] = serve(bus, path, f"{SECRET}.Item", item_property)
    kept.update(attributes=attributes, label=properties[f"{SECRET}.Item.Label"], value=bytes(secret[2]))
    return GLib.Variant("(oo)", (path, "/"))


def delete(bus, path):
    bus.unregister_object(items.pop(path)["served"])
    return GLib.Variant("(o)", ("/",))


def set_answer(_bus, _path, value):
    global answer
    answer = value


def number():
    global made
    made += 1
    return made


def item_property(path, name):
    if name == "Attributes":
        return GLib.Variant("a{ss}", items[path]["attributes"])
    return GLib.Variant("s", items[path]["label"]) if name == "Label" else state(path, name)


def state(_path, name):
    if name in ("Items", "Collections"):
        return GLib.Variant("ao", list(items) if name == "Items" else [f"{ROOT}/collection/a"])
    if name == "Label":
        return GLib.Variant("s", "a")
    return GLib.Variant("b", locked) if name == "Locked" else GLib.Variant("t", 0)


METHODS = {
    "OpenSession": open_session,
    "SearchItems": search,
    "Unlock": unlock,
    "Lock": lock,
    "GetSecrets": secrets,
    "ReadAlias": lambda *_: GLib.Variant("(o)", (f"{ROOT}/collection/a",)),
    "Answer": set_answer,
    "CreateItem": create,
    "Delete": delete,
    "Prompt": ask,
    "Dismiss": lambda *_: None,
}


def main():
    loop = GLib.MainLoop()
    status = 1

    def run():
        nonlocal status
        status = subprocess.run(sys.argv[1:]).returncode
        loop.quit()

    def ready(bus, _name):
        serve(bus, ROOT, f"{SECRET}.Service", state)
        serve(bus, ROOT, "cn.kkkzbh.FakeKeyring")
        for path in (f"{ROOT}/collection/a", f"{ROOT}/aliases/default"):
            serve(bus, path, f"{SECRET}.Collection", state)
        threading.Thread(target=run, daemon=True).start()

    flags = Gio.BusNameOwnerFlags.NONE
    Gio.bus_own_name(Gio.BusType.SESSION, "org.freedesktop.secrets", flags, ready, None, None)
    loop.run()
    sys.exit(status)


main()
