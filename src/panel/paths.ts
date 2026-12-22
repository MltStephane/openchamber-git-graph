/** A git path (always with `/`) as its file name and the folder it is in, empty at the root of the repository. */
export const splitPath = (path: string): { directory: string; name: string } => {
  const slash = path.lastIndexOf('/');
  return { directory: path.slice(0, Math.max(slash, 0)), name: path.slice(slash + 1) };
};
