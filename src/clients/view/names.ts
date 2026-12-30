/** Whether a name fits the start of one: the name starts with it, or a word in the name does. Both are given in the form names are compared in, as `nameKey` has it. */
export const nameFits = (key: string, start: string): boolean => key.startsWith(start) || key.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(start));
