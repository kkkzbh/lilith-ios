import { open, test } from "nsh/test";

test(
  "scroll bench",
  async () => {
    const app = await open("./App.tsx");
    await app.waitFor("Row 200");
    for (const round of [1, 2]) {
      for (const mode of ["idle", "again", "glide", "grow"]) {
        await app.press("text:[end]");
        await app.wait(700);
        console.log(`@@ ${round} ${mode} start ${Date.now()}`);
        await app.press(`text:[${mode}]`);
        await app.waitFor(`done ${mode}`, { timeout: 90_000 });
        console.log(`@@ ${round} ${mode} end ${Date.now()}`);
      }
    }
  },
  600_000,
);
