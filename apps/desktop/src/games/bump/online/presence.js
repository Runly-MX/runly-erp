// Where Runly Bump is on screen: null (not mounted) or its screen id ("menu", "together", "match", ...). Set by BumpGame,
// read by the notification layer, which must not infer the game's state from the URL: a mounted Bump shows invitations
// itself (banner, lobby list, or the menu counter during a match), so the global toast is skipped only while it is mounted.
let where = null;
export const setBumpPresence = (screen) => { where = screen; };
export const bumpPresence = () => where;
