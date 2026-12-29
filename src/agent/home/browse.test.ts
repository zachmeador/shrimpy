import assert from "node:assert/strict";
import { closeSync, ftruncateSync, mkdirSync, openSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test, type TestContext } from "node:test";
import { MAX_IMAGE_BYTES, MAX_PREVIEW_BYTES, MAX_TEXT_BYTES, type HomePicture } from "../../contracts/agent/index.ts";
import { isRefusal } from "../../lib/refusal/index.ts";
import { tempDir } from "../../lib/testing/index.ts";
import { aPng } from "../testing/index.ts";
import { fileAt, filesIn, folderAt, linesWith, thumbnailAt } from "./browse.ts";
import { homePaths } from "./layout.ts";

/*
 * Whoever may watch an agent can look through its home's files and change nothing. No path leads out of the home, and
 * nothing in state/ is listed or read, since it holds the agent's token and keys.
 */

/** No preview: these tests read only files a preview would not be asked for. */
const noPreview = async (): Promise<HomePicture | undefined> => undefined;

function write(path: string, content: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** A home with a file in it and a file beside it, with links out of it and into what it keeps. */
function homeWithLinks(t: TestContext) {
  const paths = homePaths(join(tempDir(t, "browse"), "scout"));
  const elsewhere = tempDir(t, "elsewhere");
  write(join(elsewhere, "secret.md"), "Not the home's.\n");
  write(paths.soul, "Be brief.\n");
  write(join(paths.vault, "notes.md"), "# Notes\n");
  write(paths.member, '{"token":"kept"}\n');
  write(join(paths.runtime, "endpoint.json"), "{}\n");
  mkdirSync(paths.context);
  symlinkSync(join(paths.vault, "notes.md"), join(paths.context, "notes.md"));
  symlinkSync(join(elsewhere, "secret.md"), join(paths.vault, "out.md"));
  symlinkSync(elsewhere, join(paths.vault, "away"));
  symlinkSync(paths.member, join(paths.vault, "token.json"));
  symlinkSync(dirname(paths.member), join(paths.vault, "kept"));
  symlinkSync(join(paths.root, "gone.md"), join(paths.vault, "gone.md"));
  return { paths, secret: join(elsewhere, "secret.md") };
}

test("no path leaves the home, by .., from / or through a link, and nothing in state/ is listed or read", async (t) => {
  const { paths, secret } = homeWithLinks(t);

  assert.deepEqual((await folderAt(paths, "")).map(({ name }) => name), ["SOUL.md", "context", "vault"]);
  // A link out of the home or into what it keeps is listed as what it is not, a folder or a file, and never followed.
  assert.deepEqual(await folderAt(paths, "vault"), [
    { name: "away", kind: "other", size: null, empty: false },
    { name: "gone.md", kind: "other", size: null, empty: false },
    { name: "kept", kind: "other", size: null, empty: false },
    { name: "notes.md", kind: "file", size: 8, empty: false },
    { name: "out.md", kind: "other", size: null, empty: false },
    { name: "token.json", kind: "other", size: null, empty: false },
  ]);
  // A link that stays in the home is followed.
  assert.deepEqual(await fileAt(paths, "context/notes.md", noPreview), { kind: "text", text: "# Notes\n" });

  const refusedFiles = [
    relative(paths.root, secret),
    secret,
    "vault/../SOUL.md",
    "vault/out.md",
    "vault/away/secret.md",
    "state/member.json",
    "state/runtime/endpoint.json",
    "vault/token.json",
    "vault/kept/member.json",
    "vault/gone.md",
  ];
  for (const path of refusedFiles) await assert.rejects(fileAt(paths, path, noPreview), isRefusal, path);
  for (const path of ["/", "..", "state", "./state/runtime", "vault/away", "vault/kept"]) {
    await assert.rejects(folderAt(paths, path), isRefusal, path);
  }
});

test("a folder with nothing in it is listed as empty, and one with only a hidden file is not", async (t) => {
  const paths = homePaths(join(tempDir(t, "browse"), "scout"));
  mkdirSync(join(paths.vault, "drafts"), { recursive: true });
  write(join(paths.vault, "kept", ".gitkeep"), "");
  assert.deepEqual((await folderAt(paths, "vault")).map(({ name, empty }) => [name, empty]), [["drafts", true], ["kept", false]]);
});

test("a file is read as text or as an image, and anything else, or anything too big, is listed and refused", async (t) => {
  const paths = homePaths(join(tempDir(t, "browse"), "scout"));
  // A PNG of one pixel.
  const png = Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
      "1f15c4890000000d49444154789c63f8cfc0f01f0005000201a1f3c3e90000000049454e44ae426082",
    "hex",
  );
  write(join(paths.vault, "dot.png"), png);
  write(join(paths.vault, "data.bin"), Buffer.from([0x00, 0x01, 0x02, 0xff]));
  write(join(paths.vault, "big.md"), "a".repeat(MAX_TEXT_BYTES + 1));
  write(join(paths.vault, "plan.md"), "# Plan\n\nShip it. 🦐\n");

  assert.deepEqual(await fileAt(paths, "vault/plan.md", noPreview), { kind: "text", text: "# Plan\n\nShip it. 🦐\n" });
  assert.deepEqual(await fileAt(paths, "vault/dot.png", noPreview), { kind: "image", mediaType: "image/png", data: png.toString("base64") });
  for (const path of ["vault/data.bin", "vault/big.md", "vault"]) await assert.rejects(fileAt(paths, path, noPreview), isRefusal, path);
  await assert.rejects(folderAt(paths, "vault/plan.md"), isRefusal);
  assert.deepEqual(
    (await folderAt(paths, "vault")).map(({ name, kind }) => [name, kind]),
    [["big.md", "file"], ["data.bin", "file"], ["dot.png", "file"], ["plan.md", "file"]],
  );
});

test("files lists the home's files and find reads them, never through a link out of the home or into state/", async (t) => {
  const { paths } = homeWithLinks(t);
  symlinkSync(paths.root, join(paths.vault, "loop"));

  assert.deepEqual(await filesIn(paths).then(({ files }) => files.map(({ path, size }) => [path, size])), [
    ["SOUL.md", 10],
    ["context/notes.md", 8],
    ["vault/notes.md", 8],
  ]);
  for (const query of ["kept", "token", "home's"]) assert.deepEqual(await linesWith(paths, query), { lines: [], cut: false }, query);
  assert.deepEqual((await linesWith(paths, "notes")).lines, [
    { path: "context/notes.md", line: 1, text: "# Notes" },
    { path: "vault/notes.md", line: 1, text: "# Notes" },
  ]);
});

test("files gives each file's size and when it last changed, and nothing in a .git or node_modules folder", async (t) => {
  const paths = homePaths(join(tempDir(t, "browse"), "scout"));
  const changed = new Date("2026-12-01T09:30:00Z");
  write(join(paths.vault, "plan.md"), "# Plan\n");
  utimesSync(join(paths.vault, "plan.md"), changed, changed);
  write(join(paths.root, ".git", "HEAD"), "ref: refs/heads/main\n");
  write(join(paths.root, "tools", "node_modules", "left-pad", "index.js"), "module.exports = 1;\n");
  write(join(paths.root, "tools", "run.sh"), "echo hi\n");
  write(join(paths.root, ".obsidian", "app.json"), "{}\n");

  const { files, cut } = await filesIn(paths);
  assert.deepEqual(
    files.map(({ path, size }) => [path, size]),
    [[".obsidian/app.json", 3], ["tools/run.sh", 8], ["vault/plan.md", 7]],
  );
  assert.equal(files.at(-1)?.changed, changed.getTime());
  assert.equal(cut, false);
});

test("find gives the lines of text files that hold every word, quoted words together, newest files first", async (t) => {
  const paths = homePaths(join(tempDir(t, "browse"), "scout"));
  const earlier = new Date("2026-12-01T00:00:00Z");
  write(join(paths.vault, "old.md"), "the quick brown fox\njumps over\nquick fox brown, quick\n");
  utimesSync(join(paths.vault, "old.md"), earlier, earlier);
  write(join(paths.vault, "new.md"), "  Brown fox,   QUICK!\nbrown quick\n");
  write(join(paths.vault, "data.bin"), Buffer.from("quick fox\0"));

  assert.deepEqual(await linesWith(paths, "QUICK fox"), {
    lines: [
      { path: "vault/new.md", line: 1, text: "Brown fox, QUICK!" },
      { path: "vault/old.md", line: 1, text: "the quick brown fox" },
      { path: "vault/old.md", line: 3, text: "quick fox brown, quick" },
    ],
    cut: false,
  });
  assert.deepEqual((await linesWith(paths, '"quick brown" fox')).lines.map(({ path, line }) => [path, line]), [["vault/old.md", 1]]);
  const first = await linesWith(paths, "quick", 2);
  assert.deepEqual([first.lines.map(({ path, line }) => [path, line]), first.cut], [[["vault/new.md", 1], ["vault/new.md", 2]], true]);
  assert.deepEqual(await linesWith(paths, "   "), { lines: [], cut: false });
});

test("files and find stop where they are once whoever asked stops them", async (t) => {
  const paths = homePaths(join(tempDir(t, "browse"), "scout"));
  write(join(paths.vault, "plan.md"), "# Plan\n");
  const stopping = new AbortController();
  const listing = filesIn(paths, stopping.signal);
  const finding = linesWith(paths, "plan", undefined, stopping.signal);
  stopping.abort();

  await Promise.all([assert.rejects(listing, { name: "AbortError" }), assert.rejects(finding, { name: "AbortError" })]);
});

test("a file that is an AVIF picture is read as one, and another ISO media file is not", async (t) => {
  const paths = homePaths(join(tempDir(t, "browse"), "scout"));
  const avif = Buffer.from("\0\0\0\x18ftypmif1\0\0\0\0miafavif", "latin1");
  write(join(paths.vault, "photo.avif"), avif);
  write(join(paths.vault, "clip.mp4"), Buffer.from("\0\0\0\x18ftypisom\0\0\0\0iso2mp41", "latin1"));

  assert.deepEqual(await fileAt(paths, "vault/photo.avif", noPreview), { kind: "image", mediaType: "image/avif", data: avif.toString("base64") });
  await assert.rejects(fileAt(paths, "vault/clip.mp4", noPreview), isRefusal);
});

test("a picture over the image limit comes back as the smaller copy it is handed, and what has no such copy is refused", async (t) => {
  const paths = homePaths(join(tempDir(t, "browse"), "scout"));
  const head = aPng(10, 10);
  const avifHead = Buffer.from("\0\0\0\x18ftypmif1\0\0\0\0miafavif", "latin1");
  write(join(paths.vault, "large.png"), Buffer.concat([head, Buffer.alloc(MAX_IMAGE_BYTES + 1 - head.length)]));
  write(join(paths.vault, "large.avif"), Buffer.concat([avifHead, Buffer.alloc(MAX_IMAGE_BYTES + 1 - avifHead.length)]));
  write(join(paths.vault, "small.png"), head);
  const asked: string[] = [];
  const smaller = { mediaType: "image/png", data: Buffer.from(head).toString("base64") };
  const preview = async (bytes: Uint8Array, mediaType: string): Promise<HomePicture | undefined> => {
    asked.push(`${mediaType}:${bytes.byteLength}`);
    return smaller;
  };

  assert.deepEqual(await fileAt(paths, "vault/large.png", preview), { kind: "image", ...smaller });
  assert.deepEqual(asked, [`image/png:${MAX_IMAGE_BYTES + 1}`], "the large picture is what the preview is asked for");
  assert.deepEqual(await fileAt(paths, "vault/small.png", preview), { kind: "image", mediaType: "image/png", data: Buffer.from(head).toString("base64") });
  assert.deepEqual(asked, [`image/png:${MAX_IMAGE_BYTES + 1}`], "a small picture never reaches the preview");
  // What the preview can't make, and an AVIF it can't shrink, are refused, and neither reaches it.
  await assert.rejects(fileAt(paths, "vault/large.png", async () => undefined), isRefusal);
  await assert.rejects(fileAt(paths, "vault/large.avif", preview), isRefusal);
  assert.deepEqual(asked, [`image/png:${MAX_IMAGE_BYTES + 1}`]);
});

test("a file over the preview limit is refused without being read, and so are a text and a not-a-picture over the image limit", async (t) => {
  const paths = homePaths(join(tempDir(t, "browse"), "scout"));
  mkdirSync(paths.vault, { recursive: true });
  const fd = openSync(join(paths.vault, "huge.png"), "w");
  ftruncateSync(fd, MAX_PREVIEW_BYTES + 1);
  closeSync(fd);
  write(join(paths.vault, "long.md"), "a".repeat(MAX_IMAGE_BYTES + 1));
  write(join(paths.vault, "wide.bin"), Buffer.alloc(MAX_IMAGE_BYTES + 1));
  let asked = 0;
  const never = async (): Promise<HomePicture | undefined> => {
    asked += 1;
    return undefined;
  };
  for (const path of ["vault/huge.png", "vault/long.md", "vault/wide.bin"]) await assert.rejects(fileAt(paths, path, never), isRefusal, path);
  await assert.rejects(thumbnailAt(paths, "vault/huge.png", never), isRefusal, "and the thumbnail of the huge one");
  assert.equal(asked, 0, "the preview is never asked for what it is refused");
});
