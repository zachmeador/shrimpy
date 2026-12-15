/**
 * Pictures known by their bytes: whether a file is a PNG, JPEG, GIF or WebP
 * picture, and how wide and high it shows, read from how each kind starts, and
 * whether it is an AVIF picture. It must not know whose pictures they are or
 * where they go. Safe for browsers.
 */
export { isAvif, type Picture, pictureOf } from "./pictures.ts";
