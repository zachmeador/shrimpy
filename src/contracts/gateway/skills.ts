import { arr, bool, bytes, int, method, obj, remote, type Static, str } from "@earendil-works/chord";
import { answerOf } from "./answers.ts";
import { gateway } from "./hosts.ts";

/**
 * Maximum byte size of each chunk transferred when downloading a shared skill
 * file, keeping individual RPC responses small regardless of total file size.
 */
export const SKILL_PIECE_BYTES = 1024 * 1024;

/**
 * Metadata for a file inside a shared skill: `/`-separated relative path,
 * byte size, hex SHA-256 digest, and executable flag.
 */
const SkillFileSchema = obj({ path: str(), size: int(), digest: str(), executable: bool() });
export type SkillFile = Static<typeof SkillFileSchema>;

/** A shared skill hosted by the gateway: its directory name under `skills/` and its files sorted by path. */
const SharedSkillSchema = obj({ folder: str(), files: arr(SkillFileSchema) });
export type SharedSkill = Static<typeof SharedSkillSchema>;

/** Request parameters for reading a byte range from a shared skill file. */
const SkillPieceSchema = obj({ folder: str(), path: str(), offset: int(), length: int() });
export type SkillPiece = Static<typeof SkillPieceSchema>;

/**
 * Shared skills hosted at `gateway()` from `skills/` in the gateway's Shrimpy
 * folder (each a directory containing `SKILL.md`). Agents receive only the
 * skills matching their name via front matter; non-agent callers receive an
 * empty list. State updates automatically within seconds of file changes.
 */
export const SharedSkills = remote("shrimpy.gateway.shared-skills", {
  version: 1,
  params: {},
  hostAddress: () => gateway(),
  state: {
    /** Shared skills assigned to the caller, sorted by folder name. */
    skills: arr(SharedSkillSchema),
  },
  methods: {
    /**
     * Read up to `min(length, SKILL_PIECE_BYTES)` bytes starting at `offset` from
     * a file in one of the caller's assigned shared skills. Returns fewer bytes at
     * EOF and empty bytes past EOF. Reads current file contents on disk, which may
     * be newer than the last state snapshot.
     */
    read: method(SkillPieceSchema, answerOf(bytes())),
  },
});
