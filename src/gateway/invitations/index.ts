/**
 * Invitations: a code that lets one agent, or one device of yours, in over the
 * gateway's entry. Single-use, short-lived and good for what it was made for only
 * (one name, or one person), so whoever holds one can't take another, and
 * wrong codes are limited, so nobody can guess one. It must not know how a code
 * is asked for or handed over, or who the members are.
 */
export { createInvitations, type Invitations } from "./invitations.ts";
