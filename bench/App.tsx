import { List, type ListRef, mount, signal, Text, View } from "nsh";

// Each mode runs STEPS steps, one every 16 ms, and shows "done".
const STEPS = 1500;

function App() {
  const rows = signal(Array.from({ length: 200 }, (_, i) => `Row ${i + 1}`));
  const bar = signal(false);
  const state = signal("idle");
  const heard = signal(0);
  let list: ListRef | undefined;
  let reports = 0;
  const run = (mode: string) => () => {
    let left = STEPS;
    reports = 0;
    state.set(`run ${mode}`);
    const timer = setInterval(() => {
      if (left-- === 0) {
        clearInterval(timer);
        heard.set(reports);
        state.set(`done ${mode}`);
        return;
      }
      if (mode === "idle") return;
      if (mode === "again") list?.scrollToEnd({ animated: false });
      if (mode === "glide") list?.scrollToEnd({ animated: true });
      if (mode === "grow" && left % 6 === 0) {
        if (bar()) rows.update((all) => [...all, `Row ${all.length + 1}`]);
        bar.update((shown) => !shown);
      }
      if (mode === "move") list?.scrollToOffset({ offset: 4000 + (left % 200) * 12, animated: false });
    }, 16);
  };
  return (
    <View style={{ flex: 1, paddingTop: 60 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {["idle", "again", "glide", "grow", "move"].map((mode) => (
          <Text key={mode} testID={mode} style={{ fontSize: 20, padding: 8 }} onPress={run(mode)}>{`[${mode}]`}</Text>
        ))}
        <Text testID="end" style={{ fontSize: 20, padding: 8 }} onPress={() => list?.scrollToEnd({ animated: false })}>[end]</Text>
      </View>
      <Text>{state()}</Text>
      <Text>{`heard ${heard()}`}</Text>
      <List
        ref={(r) => (list = r)}
        testID="list"
        each={rows()}
        keyExtractor={(row) => row}
        estimatedItemSize={50}
        alignment="bottom"
        style={{ height: bar() ? 332 : 400 }}
        onScroll={() => reports++}
        maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 40 }}
      >
        {(row) => <Text style={{ height: 50 }}>{row()}</Text>}
      </List>
    </View>
  );
}

mount(() => <App />);
