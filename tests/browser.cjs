// Run with NODE_PATH pointing to a Playwright installation and PYTHON to the test venv.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const python = process.env.PYTHON || path.join(root, ".venv", "Scripts", "python.exe");
const server = spawn(python, [path.join(__dirname, "preview_server.py")], { cwd: root, stdio: ["ignore", "pipe", "inherit"] });
let browser;
let passed = 0;
const check = (name) => { passed++; console.log(`PASS ${name}`); };

async function main() {
  const lines = createInterface({ input: server.stdout });
  const [base] = await Promise.race([
    once(lines, "line"),
    once(server, "exit").then(([code]) => { throw new Error(`Test server exited: ${code}`); }),
    new Promise((_, reject) => { const timeout = setTimeout(() => reject(new Error("Test server timed out")), 15000); timeout.unref(); }),
  ]);
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge", headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, permissions: ["clipboard-read", "clipboard-write"], acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base);
  await page.locator("#comfy-prompt-picker-button").click();
  await page.locator(".cpp-card").first().waitFor();
  const setSelect = page.locator('[data-ref="set-select"]');
  assert.equal(await setSelect.locator("option:checked").textContent(), "Default");
  assert.equal(await page.locator(".cpp-card").count(), 4);
  await page.waitForTimeout(3600);
  assert.equal(await page.locator("#comfy-prompt-picker-button").count(), 1);
  check("legacy migration opens as one Default set and toolbar stays singular");

  const saved = async (message) => {
    await page.waitForFunction((text) => document.querySelector(".cpp-status")?.textContent === text, message);
  };
  const action = (name) => page.locator(`[data-action="${name}"]`).first();
  const folders = async () => page.locator(".cpp-folder-name").allTextContents();
  const titles = async () => page.locator(".cpp-prompt-title").allTextContents();
  const folder = (id) => page.locator(`.cpp-folder[data-folder-id="${id}"]`);
  const card = (id) => page.locator(`.cpp-card[data-prompt-id="${id}"]`);
  const search = page.locator('[data-ref="search"]');

  assert.equal(await page.getByRole("heading", { name: "Folders", exact: true }).count(), 1);
  assert.equal(await page.getByRole("button", { name: "All Folders", exact: true }).count(), 0);
  await fs.mkdir(path.join(root, "test-results"), { recursive: true });
  for (const row of [card("eagle"), folder("birds")]) {
    const handle = row.locator(":scope > [data-drag]");
    await page.mouse.move(0, 0);
    assert.equal(await handle.evaluate((element) => getComputedStyle(element).opacity), "0");
    const rowBox = await row.boundingBox();
    const handleBox = await handle.boundingBox();
    assert.ok(handleBox.x < rowBox.x && handleBox.x + handleBox.width <= rowBox.x + 1);
    assert.ok(Math.abs(handleBox.height - rowBox.height) <= 1);
    assert.equal(await handle.locator(".pi-ellipsis-v").count(), 1);
    const text = row.locator(".cpp-prompt-title, .cpp-folder-name");
    const before = await text.boundingBox();
    await row.hover();
    assert.equal(await handle.evaluate((element) => getComputedStyle(element).opacity), "1");
    assert.deepEqual(await text.boundingBox(), before);
    await handle.hover();
    assert.equal(await handle.evaluate((element) => getComputedStyle(element).cursor), "grab");
    await page.screenshot({ path: path.join(root, "test-results", `handle-${await handle.getAttribute("data-drag")}-hover.png`) });
    await handle.focus();
    await page.mouse.move(0, 0);
    assert.equal(await handle.evaluate((element) => getComputedStyle(element).opacity), "1");
    await handle.evaluate((element) => element.blur());
  }
  const titleBox = await card("eagle").locator(".cpp-prompt-title").boundingBox();
  const subtitleBox = await card("eagle").locator(".cpp-meta").boundingBox();
  const bodyBox = await card("eagle").locator(".cpp-body-text").boundingBox();
  assert.equal(titleBox.x, bodyBox.x);
  assert.equal(subtitleBox.x, bodyBox.x);
  check("folder heading is static; dotted edge handles reveal without indenting or shifting content");

  await folder("landscapes").locator('[data-action="select-folder"]').click();
  assert.equal(await page.locator(".cpp-card").count(), 1);
  await folder("landscapes").locator('[data-action="select-folder"]').click();
  assert.equal(await page.locator(".cpp-card").count(), 4);
  await folder("landscapes").locator('[data-action="select-folder"]').click();
  await search.fill("Eagle");
  assert.deepEqual(await titles(), ["Eagle portrait"]);
  await search.fill("");
  check("selected folders toggle back to the full set; search still defaults to the full active set");

  await folder("birds").locator('[data-action="select-folder"]').click();
  await card("eagle").locator('[data-action="copy"]').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "detailed eagle portrait");
  await card("owl").locator('[data-action="insert"]').click();
  assert.equal(await page.evaluate(() => window.testApp.canvas.selected_nodes[1].widgets[0].value), "owl in moonlight");
  check("copy and selected-node insertion remain functional");

  await card("owl").locator('[data-drag="prompt"]').focus();
  await page.keyboard.press("ArrowUp");
  assert.deepEqual(await titles(), ["Owl at night", "Eagle portrait", "Robin"]);
  await saved("Order saved");
  const drag = async (source, target) => {
    await source.hover();
    const start = await source.boundingBox();
    const end = await target.boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + 40, start.y + 5, { steps: 6 });
    await page.mouse.move(end.x + end.width / 2, end.y + end.height - 4, { steps: 12 });
    await page.mouse.up();
  };
  await drag(card("owl").locator('[data-drag="prompt"]'), card("robin"));
  assert.deepEqual(await titles(), ["Eagle portrait", "Robin", "Owl at night"]);
  await saved("Order saved");
  await drag(folder("birds").locator('[data-drag="folder"]'), folder("empty"));
  assert.deepEqual(await folders(), ["Landscapes", "Empty", "Birds"]);
  await saved("Order saved");
  await action("reload").click();
  await page.waitForFunction(() => document.querySelector('.cpp-drawer')?.getAttribute('aria-busy') === 'false');
  assert.deepEqual(await folders(), ["Landscapes", "Empty", "Birds"]);
  await folder("birds").locator('[data-action="select-folder"]').click();
  assert.deepEqual(await titles(), ["Eagle portrait", "Robin", "Owl at night"]);
  await search.fill("owl");
  assert.equal(await page.locator('[data-drag="prompt"]').first().isDisabled(), true);
  await search.fill("");
  check("drag and keyboard sorting persist and filtered prompt sorting is disabled");

  const confirmClicks = async (locator, answers) => {
    const seen = [];
    const listener = async (dialog) => {
      seen.push(dialog.message());
      const answer = answers[seen.length - 1];
      if (answer) await dialog.accept(); else await dialog.dismiss();
    };
    page.on("dialog", listener);
    await locator.click();
    await page.waitForTimeout(100);
    page.off("dialog", listener);
    return seen;
  };
  assert.equal((await confirmClicks(folder("empty").locator('[data-action="delete-folder"]'), [false])).length, 1);
  assert.equal(await folder("empty").count(), 1);
  assert.equal((await confirmClicks(folder("birds").locator('[data-action="delete-folder"]'), [true, false])).length, 2);
  assert.equal(await folder("birds").count(), 1);
  assert.equal((await confirmClicks(folder("empty").locator('[data-action="delete-folder"]'), [true])).length, 1);
  await saved("Folder deleted");
  check("empty-folder cancellation and deletion; nonempty second confirmation can cancel");

  await action("new-set").click();
  await page.locator('.cpp-dialog [name="name"]').fill("Age of the Fallen");
  await page.locator('.cpp-dialog [data-action="save"]').click();
  await saved("Set saved");
  const gameId = await setSelect.inputValue();
  assert.equal(await page.locator(".cpp-folder").count(), 0);
  await search.fill("Eagle");
  assert.equal(await page.locator(".cpp-card").count(), 0);
  await search.fill("");
  await action("new-folder").click();
  await page.locator('.cpp-dialog [name="name"]').fill("Characters");
  await page.locator('.cpp-dialog [data-action="save"]').click();
  await saved("Saved");
  await action("new-prompt").click();
  await page.locator('.cpp-dialog [name="title"]').fill("The Warden");
  await page.locator('.cpp-dialog [name="body"]').fill("dark fantasy character, weathered silver armor");
  await page.locator('.cpp-dialog [data-action="save"]').click();
  // Switch immediately, before the debounce: this must flush the correct set.
  await setSelect.selectOption("default");
  await page.waitForFunction(() => document.querySelector('[data-ref="set-select"]')?.value === 'default' && document.querySelector('.cpp-drawer')?.getAttribute('aria-busy') === 'false');
  assert.equal(await page.getByText("The Warden", { exact: true }).count(), 0);
  await setSelect.selectOption(gameId);
  await page.getByText("The Warden", { exact: true }).waitFor();
  check("new sets are isolated and fast switching flushes pending edits to the right file");

  let startDelayed;
  const delayed = new Promise((resolve) => { startDelayed = resolve; });
  let delayFirst = true;
  await page.route(`**/prompt_picker/sets/${gameId}`, async (route) => {
    if (route.request().method() !== "POST" || !delayFirst) { await route.continue(); return; }
    delayFirst = false;
    const response = await route.fetch();
    startDelayed();
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fulfill({ response });
  });
  const editNotes = async (notes) => {
    await page.locator('.cpp-card [data-action="edit-prompt"]').click();
    await page.locator('.cpp-dialog [name="notes"]').fill(notes);
    await page.locator('.cpp-dialog [data-action="save"]').click();
  };
  await editNotes("First edit");
  await delayed;
  await editNotes("Latest edit while saving");
  await page.waitForFunction(async (url) => {
    const data = await (await fetch(url)).json();
    return data.folders[0].prompts[0].notes === 'Latest edit while saving';
  }, `${base}/prompt_picker/sets/${gameId}`);
  await saved("Saved");
  await page.unroute(`**/prompt_picker/sets/${gameId}`);
  await page.reload();
  await page.locator("#comfy-prompt-picker-button").click();
  await page.getByText("The Warden", { exact: true }).waitFor();
  assert.equal(await setSelect.inputValue(), gameId);
  await action("edit-prompt").click();
  assert.equal(await page.locator('.cpp-dialog [name="notes"]').inputValue(), "Latest edit while saving");
  await page.locator('.cpp-dialog [data-action="cancel"]').click();
  check("in-flight save responses cannot erase newer edits; active set survives browser reload");

  await action("edit-set").click();
  await page.locator('.cpp-dialog [name="name"]').fill("Age of the Fallen - Characters");
  await page.locator('.cpp-dialog [data-action="save"]').click();
  await saved("Set saved");
  assert.equal(await setSelect.inputValue(), gameId);
  const downloadEvent = page.waitForEvent("download");
  await action("export").click();
  const download = await downloadEvent;
  const exported = JSON.parse(await fs.readFile(await download.path(), "utf8"));
  assert.equal(exported.name, "Age of the Fallen - Characters");
  assert.equal(exported.folders[0].prompts[0].title, "The Warden");
  assert.equal(exported.folders.length, 1);
  check("set rename keeps its identity and export includes only that set");

  const fileChooserEvent = page.waitForEvent("filechooser");
  await action("import").click();
  await (await fileChooserEvent).setFiles({ name: "shared.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(exported)) });
  await page.locator('.cpp-dialog [name="name"]').fill("Shared Copy");
  await page.locator('.cpp-dialog [data-action="save"]').click();
  await saved("Set imported");
  const sharedId = await setSelect.inputValue();
  assert.notEqual(sharedId, gameId);
  assert.equal(await setSelect.locator("option").count(), 3);
  assert.deepEqual(await titles(), ["The Warden"]);
  check("import creates an independent set without replacing existing libraries");

  // A second client wins a revision; stale browser edits must not overwrite it.
  const remote = await (await context.request.get(`${base}/prompt_picker/sets/${sharedId}`)).json();
  remote.folders[0].name = "Remote edit";
  assert.equal((await context.request.post(`${base}/prompt_picker/sets/${sharedId}`, { data: remote })).status(), 200);
  const row = page.locator(".cpp-folder").first();
  await row.locator('[data-action="edit-folder"]').click();
  await page.locator('.cpp-dialog [name="name"]').fill("Local edit");
  await page.locator('.cpp-dialog [data-action="save"]').click();
  await page.getByText(/Not saved: This set changed/).waitFor();
  assert.equal((await (await context.request.get(`${base}/prompt_picker/sets/${sharedId}`)).json()).folders[0].name, "Remote edit");
  await confirmClicks(action("reload"), [true]);
  await page.getByText("Remote edit", { exact: true }).waitFor();
  check("stale edits are retained locally and explicit reload recovers without overwriting another tab");

  assert.equal((await confirmClicks(page.locator('.cpp-folder [data-action="delete-folder"]').first(), [true, true])).length, 2);
  await saved("Folder deleted");
  await action("reload").click();
  await page.getByText("Create a folder to start collecting prompts.").waitFor();
  assert.equal(await page.locator(".cpp-folder").count(), 0);
  check("nonempty deletion removes contained prompts and deleting the last folder stays empty");

  await action("edit-set").click();
  await confirmClicks(page.getByRole("button", { name: "Delete Set", exact: true }), [false]);
  assert.equal(await page.locator(".cpp-dialog").count(), 1);
  await confirmClicks(page.getByRole("button", { name: "Delete Set", exact: true }), [true]);
  await page.waitForFunction(() => document.querySelector('[data-ref="set-select"]')?.options.length === 2 && document.querySelector('.cpp-drawer')?.getAttribute('aria-busy') === 'false');
  assert.equal(await setSelect.locator(`option[value="${sharedId}"]`).count(), 0);
  check("set deletion supports cancellation and returns to a surviving set");

  await setSelect.selectOption("default");
  await page.getByText("Eagle portrait", { exact: true }).waitFor();
  // Long unbroken names exercise the sidebar and title's shrink constraints.
  await folder("birds").locator('[data-action="edit-folder"]').click();
  await page.locator('.cpp-dialog [name="name"]').fill("A".repeat(120));
  await page.locator('.cpp-dialog [data-action="save"]').click();
  await saved("Saved");
  await fs.mkdir(path.join(root, "test-results"), { recursive: true });
  for (const [width, height] of [[1440, 960], [900, 800], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: path.join(root, "test-results", `panel-${width}.png`) });
    const overflows = await page.evaluate(() => [...document.querySelectorAll('.cpp-drawer, .cpp-sidebar, .cpp-tools, .cpp-card, .cpp-header')]
      .filter((element) => element.scrollWidth > element.clientWidth + 1)
      .map((element) => element.className));
    assert.deepEqual(overflows, [], `Horizontal overflow at ${width}px`);
  }
  check("desktop and mobile layouts fit at 1440, 900, 390, and 320 pixels");
  assert.deepEqual(errors, []);
  console.log(`${passed} browser scenarios passed; no page errors.`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (browser) await browser.close();
  server.kill();
});
